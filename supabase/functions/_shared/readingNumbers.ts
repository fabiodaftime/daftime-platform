// CONTRÔLE DES CHIFFRES DES « LECTURES » ÉCRITES PAR L'IA (audit de production C36) — module PUR.
// Règle de la doctrine : l'IA rédige, elle ne chiffre pas. Une lecture de page ne peut citer que des chiffres qu'on lui
// a donnés (indicateurs du mois, pont d'écarts, 3 points, trésorerie à 13 semaines, consignes…), arrondis compris :
// « 116,8 k€ » ou « 117 000 € » pour 116 752 €, « 32 % » pour 32,4 %. Un chiffre introuvable (un écart calculé par
// l'IA, un montant inventé) retire la phrase qui le cite (la lecture entière si plus rien ne reste) : le rapport sort
// sans elle, et l'équipe voit pourquoi dans l'historique du rapport.

import { numbersIn } from "./chatProposal.ts";

/** Un nombre écrit dans un texte, avec ses lectures possibles et la marge d'arrondi qu'implique son écriture. */
interface Written { raw: string; reads: { value: number; step: number }[]; checked: boolean }

const SP = "[ \\u00a0\\u202f]";
const NUM = new RegExp(
  `(\\d{1,3}(?:${SP}\\d{3})+|\\d+)(?:([.,])(\\d+))?(?:${SP}?(k|m|millions?|milliers?)(?![a-zà-ÿ]))?(${SP}?(?:%|€|\\$|£|eur\\b|usd\\b|hkd\\b|aed\\b|gbp\\b|chf\\b))?`, "gi");

/** Nombres écrits dans un texte. Les petits entiers nus (comptes, jours, « 13 semaines », « CM2 ») et les années ne sont pas contrôlés. */
export function writtenNumbers(text: string): Written[] {
  const out: Written[] = [];
  for (const m of String(text ?? "").matchAll(NUM)) {
    const prev = m.index! > 0 ? text[m.index! - 1] : "";
    if (/[\d.,]/.test(prev)) continue; // suite d'un nombre déjà lu
    const int = m[1].replace(new RegExp(SP, "g"), ""), sep = m[2], dec = m[3] ?? "";
    const unit = (m[4] ?? "").toLowerCase();
    const mult = unit === "k" || unit.startsWith("millier") ? 1e3 : unit ? 1e6 : 1;
    const tagged = !!m[5] || mult !== 1;
    const reads: { value: number; step: number }[] = [];
    if (sep) {
      reads.push({ value: Number(`${int}.${dec}`) * mult, step: 0.5 * 10 ** -dec.length * mult });
      // « 116,752 » ou « 1.250 » : peut-être des milliers (écriture à l'anglaise ou à l'allemande).
      if (dec.length === 3 && !m[1].match(new RegExp(SP))) reads.push({ value: Number(int + dec) * mult, step: 0.5 * mult });
    } else {
      // « 12 000 » pour 12 400, « 2 000 » pour 1 980 : un entier rond couvre l'arrondi à ses zéros, sans dépasser 5 %.
      const zeros = mult === 1 && /[1-9]0{2,}$/.test(int) ? int.length - int.replace(/0+$/, "").length : 0;
      const value = Number(int) * mult;
      reads.push({ value, step: Math.max(0.5 * mult, zeros ? Math.min(0.5 * 10 ** zeros, value * 0.05) : 0) });
    }
    const v = reads[0].value;
    const bareSmall = !tagged && !sep && v <= 31;
    const year = !tagged && !sep && v >= 1990 && v <= 2100;
    out.push({ raw: m[0].trim(), reads, checked: !bareSmall && !year });
  }
  return out;
}

/** Valeurs des chiffres fournis à l'IA (toutes les lectures possibles ; un ratio entre 0 et 1 compte aussi en %). */
export function factValues(facts: string): number[] {
  const vals = numbersIn(facts).map(Math.abs);
  return [...vals, ...vals.filter((v) => v > 0 && v < 1).map((v) => v * 100)];
}

/** Le nombre écrit se retrouve-t-il dans les faits (à l'arrondi de son écriture près, ou à 1 % près) ? */
const grounded = (w: Written, facts: number[]) =>
  w.reads.some(({ value, step }) => { const a = Math.abs(value); return facts.some((f) => Math.abs(a - f) <= step + 1e-9 || Math.abs(a - f) <= f * 0.01); });

/** Chiffres d'un texte introuvables dans les faits (vide : le texte ne cite que des chiffres fournis). */
export function ungroundedNumbers(text: string, facts: number[]): string[] {
  return writtenNumbers(text).filter((w) => w.checked && !grounded(w, facts)).map((w) => w.raw);
}

/**
 * Lecture contrôlée : les phrases qui citent un chiffre introuvable sont retirées, le reste est gardé.
 * `text` null : plus rien à dire, la lecture est écartée. `removed` : les chiffres en cause, pour l'équipe.
 */
export function checkReading(text: string, facts: number[]): { text: string | null; removed: string[] } {
  const sentences = String(text ?? "").trim().split(/(?<=[.!?…])\s+(?=[A-ZÀ-ÝÉÈÊ«"(])/);
  const removed: string[] = [];
  const kept = sentences.filter((s) => { const bad = ungroundedNumbers(s, facts); removed.push(...bad); return !bad.length; });
  const out = kept.join(" ").trim();
  return { text: removed.length ? (out && /[a-zà-ÿ]{3}/i.test(out) ? out : null) : text.trim(), removed };
}

export interface DroppedReading { page: string; numbers: string[]; whole: boolean }
/** Phrase courte pour l'équipe (historique du rapport) : quelles lectures ont été écartées, et pourquoi. */
export function readingCheckNote(dropped: DroppedReading[], total: number): string | null {
  if (!dropped.length) return null;
  const whole = dropped.filter((d) => d.whole).length;
  const list = dropped.map((d) => `« ${d.page} »${d.whole ? " (écartée)" : ""} : ${d.numbers.slice(0, 3).join(", ")}`).join(" ; ");
  return `Contrôle des chiffres : ${dropped.length} lecture${dropped.length > 1 ? "s" : ""} sur ${total} citai${dropped.length > 1 ? "ent" : "t"} un chiffre absent des données du mois (calculé ou inventé par l'IA) ; ${whole ? `${whole} écartée${whole > 1 ? "s" : ""}, ` : ""}les phrases en cause sont retirées. ${list}.`;
}
