// UN SEUL VERDICT DU MOIS — module PUR (audit de production C28 et C29, choix n° 5 de Fabio du 8 déc. 2026).
//
// Une seule notation des contrôles du mois, avec le seuil unique du dossier (materiality.ts) et les notes de l'équipe
// (month_decisions) : le moteur la range avec le mois à la lecture, et le Contrôle qualité, la conclusion, l'audit
// approfondi, l'accueil et le rapport la refont à l'ouverture avec la même fonction (les notes écrites depuis comptent).
//
//  - Note d'un contrôle : concorde · écart négligeable · écart sous le seuil · écart au-dessus du seuil · écart sans
//    montant (à trancher) · variation à expliquer · non contrôlable (pièce absente).
//  - Une note de l'équipe qui explique un écart, et qui porte encore sur l'écart d'aujourd'hui, compte : l'écart sort
//    du cumul face au seuil ; il reste dit (expliqué, pas corrigé).
//  - Score de fiabilité /100 : la moyenne des contrôles qui ont tourné (concorde 1 ; expliqué 0,9 ; sous le seuil ou
//    variation 0,8 ; au-dessus du seuil ou sans montant 0,6), × la part des débits bancaires classée. Un contrôle
//    non couvert faute de pièce ne compte pas : une pièce absente ne baisse plus le score. La complétude est dite à part.

import type { Control } from "./controls.ts";
import type { AuditNote, AuditReview, Opinion } from "./audit.ts";
import { proofOf, type Row } from "./proof.ts";
import { CYCLE_LABELS, cumulGaps, ENGINE_VARIATIONS, pctText, sum2, type AuditConclusion, type AuditCycle, type FailedCycle, type NotCovered } from "./auditPlan.ts";
import { FLOOR, materiality, materialityBase, type Materiality } from "./materiality.ts";
import { stillJudged } from "./decisions.ts";
import { hasRowChecks, rowChecks } from "./rowChecks.ts";
import type { CashEvent } from "./cashEvents.ts";
import { describeControls } from "./controlOrigin.ts";

export type Grade = "ok" | "negligible" | "minor" | "material" | "open" | "variation" | "not_covered";
export const GRADE_LABELS: Record<Grade, string> = {
  ok: "concorde", negligible: "écart négligeable", minor: "écart sous le seuil", material: "écart au-dessus du seuil",
  open: "écart à trancher", variation: "à expliquer", not_covered: "non contrôlable",
};
export type Graded = Control & {
  grade: Grade;
  /** Une note de l'équipe explique l'écart, et porte encore sur l'écart d'aujourd'hui. */
  explained: boolean;
  /** Note écrite, mais l'écart a changé depuis : à revoir, elle ne compte plus. */
  stale: boolean;
  note: AuditNote | null;
};

/** Variation ou vraisemblance (à expliquer), pas deux montants qui devraient être égaux. */
export const isSoft = (c: { id: string; soft?: boolean }) => !!c.soft || ENGINE_VARIATIONS.has(c.id);
/** La note de l'équipe sur un contrôle (les notes écrites avant le 8 déc. 2026 portaient le préfixe « ctl_ »). */
export const checkNote = (review: AuditReview | null | undefined, id: string): AuditNote | null =>
  review?.checks?.[id] ?? review?.checks?.[`ctl_${id}`] ?? null;
const gapOf = (c: { gap?: unknown }) => (typeof c.gap === "number" && isFinite(c.gap) && c.gap !== 0 ? c.gap : null);

/** Note un contrôle avec le seuil du dossier et la note de l'équipe. */
export function gradeControl(c: Control, m: Materiality | null, review?: AuditReview | null): Graded {
  const gap = gapOf(c);
  const n = c.status === "ecart" ? checkNote(review, c.id) : null;
  const written = !!n?.note?.trim();
  const explained = written && stillJudged(n!.value, gap);
  let grade: Grade;
  if (c.status === "ok") grade = "ok";
  else if (c.status === "non_controlable") grade = "not_covered";
  else if (isSoft(c)) grade = "variation";
  else if (gap == null || !m) grade = "open";
  else if (Math.abs(gap) <= Math.max(m.trivial, FLOOR)) grade = "negligible";
  else if (Math.abs(gap) <= m.overall) grade = "minor";
  else grade = "material";
  return { ...c, grade, explained, stale: written && !explained, note: n };
}
export const gradeControls = (cs: Control[], m: Materiality | null, review?: AuditReview | null) => cs.map((c) => gradeControl(c, m, review));

const WEIGHT: Record<Exclude<Grade, "not_covered">, number> = { ok: 1, negligible: 1, minor: 0.8, variation: 0.8, material: 0.6, open: 0.6 };
const weightOf = (g: Graded) => (g.grade === "not_covered" ? 0 : Math.max(WEIGHT[g.grade], g.explained ? (g.grade === "variation" ? 1 : 0.9) : 0));
/** Score de fiabilité /100 : contrôles qui ont tourné × débits classés. null quand aucun contrôle n'a pu tourner. */
export function scoreOf(graded: Graded[], classified = 1): { score: number | null; controls: number | null; tested: number } {
  const ran = graded.filter((g) => g.grade !== "not_covered");
  if (!ran.length) return { score: null, controls: null, tested: 0 };
  const w = ran.reduce((s, g) => s + weightOf(g), 0) / ran.length;
  const k = typeof classified === "number" && isFinite(classified) ? Math.min(1, Math.max(0, classified)) : 1;
  return { score: Math.round(100 * w * k), controls: Math.round(w * 100) / 100, tested: ran.length };
}

// --- Conclusion du mois ----------------------------------------------------------------------------------------------
const num = (x: unknown): x is number => typeof x === "number" && isFinite(x);
const cut = (xs: string[], max = 3) => `${xs.slice(0, max).join(", ")}${xs.length > max ? ` et ${xs.length - max} autre${xs.length - max > 1 ? "s" : ""}` : ""}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
const pctFr = (p: number) => `${p.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;
/** « 1 % du CA », « 1,5 % du CA », « 1 % des charges ». */
export const thresholdShort = (m: Materiality) => `${pctFr(m.pct)} ${m.on === "ca" ? "du CA" : "des charges"}`;

// Charges du mois et tests qui lisent leurs pièces (un ratio face au CA n'est pas un test de la charge).
const CHARGE_TESTS: Record<string, { label: string; tests: string[] }> = {
  food_cost: { label: "matières", tests: ["materials_cross", "purch_ledger", "stock_count"] },
  payroll: { label: "personnel", tests: ["pay_register", "pay_bank", "pay_total"] },
  rent: { label: "loyer", tests: ["rent_notice"] },
  energy: { label: "énergie", tests: ["energy_bills"] },
  marketing: { label: "marketing", tests: ["overheads"] },
  other_opex: { label: "autres charges", tests: ["overheads"] },
  payment_fees: { label: "frais de paiement", tests: ["sales_cards"] },
  delivery_fees: { label: "commissions de livraison", tests: ["sales_delivery"] },
};

/** Conclusion du mois : les écarts additionnés face au seuil du dossier (ceux que l'équipe a expliqués à part), les
 *  variations à expliquer, ce qui n'a pas pu être testé et la part des charges appuyée par un test. Un texte pour
 *  l'équipe ; le verdict du Contrôle qualité en découle. */
export function conclusionOf(graded: Graded[], notCovered: NotCovered[], v: Record<string, number | undefined>, m: Materiality | null,
  money: (x: number) => string, failed: FailedCycle[] = []): AuditConclusion {
  const trivial = Math.max(m?.trivial ?? 0, FLOOR);
  const hard = graded.filter((c) => c.status === "ecart" && !isSoft(c));
  const negligible = hard.filter((c) => c.grade === "negligible");
  const byGap = (a: Graded, b: Graded) => Math.abs(b.gap!) - Math.abs(a.gap!);
  const counted = hard.filter((c) => c.grade === "minor" || c.grade === "material" || (c.grade === "open" && gapOf(c) != null)).sort(byGap);
  const todo = counted.filter((c) => !c.explained), told = counted.filter((c) => c.explained);
  const open = hard.filter((c) => c.grade === "open" && gapOf(c) == null && !c.explained);
  const openTold = hard.filter((c) => c.grade === "open" && gapOf(c) == null && c.explained);
  // Cumul : une erreur vue par deux tests n'entre qu'une fois (cumulGaps). Les écarts expliqués sont cumulés à part.
  const cum = (xs: Graded[]) => cumulGaps(xs.map((c) => ({ id: c.id, cycle: c.cycle, gap: c.gap!, gap_parts: c.gap_parts })));
  const { total, twice } = cum(todo);
  const toldTotal = cum(told).total;
  const once = twice ? " (un même montant relevé par plusieurs tests n'est compté qu'une fois)" : "";
  const soft = graded.filter((c) => c.status === "ecart" && isSoft(c));
  const variations = soft.filter((c) => !c.explained).map((c) => c.label);
  const done = graded.filter((c) => c.grade !== "not_covered").length;

  // Part des charges appuyée par un test réalisé.
  const state = (ids: string[]) => { const cs = graded.filter((c) => ids.includes(c.id)); return cs.some((c) => c.status === "ecart") ? "ecart" : cs.some((c) => c.status === "ok") ? "ok" : "none"; };
  const rows = Object.entries(CHARGE_TESTS).filter(([id]) => num(v[id]) && v[id]! > 0).map(([id, c]) => ({ label: c.label, amount: v[id]!, state: state(c.tests) }));
  const sumOf = (s: string) => sum2(rows.filter((r) => r.state === s).map((r) => r.amount));
  const charges = rows.length ? { total: sum2(rows.map((r) => r.amount)), tested: sumOf("ok"), ecart: sumOf("ecart"), untested: sumOf("none"), untested_labels: rows.filter((r) => r.state === "none").map((r) => r.label) } : null;

  const over = !!m && total > m.overall;
  const level: AuditConclusion["level"] = over ? "ecarts_significatifs"
    : open.length || (!m && todo.length) ? "a_trancher"
    : counted.length || openTold.length ? "ecarts_mineurs" : "sans_ecart";
  const down = [...new Set(failed.map((f) => f.cycle))];
  const allTold = !todo.length && !open.length && (told.length + openTold.length) > 0;
  const title = { sans_ecart: down.length ? "Aucun écart relevé sur les cycles qui ont tourné" : "Aucun écart relevé",
    ecarts_mineurs: allTold ? "Écarts expliqués" : "Écarts sous le seuil", ecarts_significatifs: "Écarts au-dessus du seuil", a_trancher: "Écarts à trancher" }[level];
  const heavy = (xs: Graded[]) => cut(xs.map((c) => `${c.label} (${money(Math.abs(c.gap!))})`));
  const seuil = m ? `${money(m.overall)}, ${thresholdShort(m)}` : "";
  const s: string[] = [];
  if (level === "sans_ecart") s.push(`${plural(done, "test réalisé", "tests réalisés")}, aucun écart${negligible.length ? ` au-dessus de ${money(trivial)} (${plural(negligible.length, "écart négligeable", "écarts négligeables")})` : ""}.`);
  if (todo.length && m) s.push(over
    ? `${plural(todo.length, "écart chiffré", "écarts chiffrés")} pour ${money(total)}${todo.length > 1 ? " au total" : ""}${once}, au-dessus du seuil de signification du mois (${seuil}) : à corriger ou à expliquer avant de publier le rapport. ${todo.length > 1 ? "Les plus lourds : " : ""}${heavy(todo)}.`
    : `${plural(todo.length, "écart chiffré", "écarts chiffrés")} pour ${money(total)}${todo.length > 1 ? " au total" : ""}${once}, sous le seuil de signification du mois (${seuil}) : ${heavy(todo)}. Le mois peut être publié, ${todo.length > 1 ? "ces écarts restent" : "cet écart reste"} à suivre.`);
  else if (todo.length) s.push(`${plural(todo.length, "écart chiffré", "écarts chiffrés")} pour ${money(total)}${once}, sans seuil pour ${todo.length > 1 ? "les" : "le"} mesurer (CA non lu) : ${heavy(todo)}.`);
  if (told.length) s.push(`${plural(told.length, "écart expliqué", "écarts expliqués")} par l'équipe pour ${money(toldTotal)}, hors du cumul face au seuil (expliqué ne veut pas dire corrigé) : ${heavy(told)}.`);
  if (open.length) s.push(`${plural(open.length, "écart", "écarts")} sans montant à trancher : ${cut(open.map((c) => c.label))}.`);
  if (openTold.length) s.push(`${plural(openTold.length, "écart sans montant expliqué", "écarts sans montant expliqués")} par l'équipe : ${cut(openTold.map((c) => c.label))}.`);
  if (variations.length) s.push(`${plural(variations.length, "variation", "variations")} à expliquer : ${cut(variations)}.`);
  const softTold = soft.length - variations.length;
  if (softTold) s.push(`${plural(softTold, "variation expliquée", "variations expliquées")} par l'équipe.`);
  if (notCovered.length) s.push(`${plural(notCovered.length, "test non réalisé", "tests non réalisés")} faute de pièce, sans effet sur cette conclusion.`);
  // Un cycle qui n'a pas tourné (erreur du moteur) : la conclusion ne le couvre pas, et le dit (C30).
  if (down.length) s.push(`${down.length > 1 ? "Les cycles" : "Le cycle"} ${down.map((c) => `« ${CYCLE_LABELS[c]} »`).join(", ")} n'${down.length > 1 ? "ont" : "a"} pas tourné (erreur du moteur) : cette conclusion ne ${down.length > 1 ? "les" : "le"} couvre pas. Relance la lecture du mois.`);
  if (charges && charges.total > 0) {
    const share = (charges.tested + charges.ecart) / charges.total;
    s.push(`${pctText(share, 0)} des charges du mois sont appuyées par un test réalisé${charges.untested_labels.length ? ` ; sans test : ${cut(charges.untested_labels, 4)}` : ""}.`);
    if (share < 0.5) s.push("La conclusion ne porte que sur ce qui a pu être testé.");
  }
  return { level, title, text: s.join(" "), threshold: m?.overall ?? null, total,
    gaps: [...counted, ...open, ...openTold].map((c) => ({ id: c.id, label: c.label, ...(c.cycle ? { cycle: c.cycle } : {}), gap: gapOf(c), ...(c.explained ? { explained: true } : {}) })),
    variations, tests: { done, not_covered: notCovered.length }, ...(told.length || openTold.length ? { explained: { count: told.length + openTold.length, total: toldTotal } } : {}),
    ...(down.length ? { failed: down } : {}), ...(charges ? { charges } : {}) };
}

// --- Chiffres à vérifier ---------------------------------------------------------------------------------------------
export type CheckCtx = { currency: string; performance: number };
/** Un chiffre à vérifier à l'œil : sources en conflit ou arbitrées, valeur estimée, poste saisi resté vide, chiffre
 *  tranché dont le moteur ne retient plus la même valeur qu'au moment de la décision (« à revoir »), ou montant lu par
 *  l'IA dans une seule pièce, au-dessus du seuil de travail, que personne n'a encore confirmé (C33). */
export function needsCheck(row: { derived?: boolean; value?: unknown; confidence?: string | null; decision_stale?: unknown; estimate_confirmed?: unknown; unit?: string; origin?: string; read_twice?: boolean },
  ctx?: CheckCtx | null): boolean {
  if (row.derived) return false;
  if (row.value == null || row.value === "") return true;
  if (row.decision_stale) return true;
  if (row.estimate_confirmed) return false; // estimation confirmée : elle reste estimée, mais n'est plus à vérifier
  if (row.confidence === "conflict" || row.confidence === "arbitrated" || row.confidence === "estimated") return true;
  return !!ctx && row.unit === ctx.currency && typeof row.value === "number" && Math.abs(row.value) >= ctx.performance && proofOf(row as Row) === "lu_ia";
}

// --- Verdict du mois -------------------------------------------------------------------------------------------------
export interface VerdictInput {
  /** Notes et décisions du mois (month_decisions → reviewFrom). */
  review?: AuditReview | null;
  /** Seuil du dossier (clients.cost_params.materiality.pct), 1 % par défaut. */
  pct?: number;
  currency?: string;
  period?: string;
  /** Mois lu avant le 8 déc. 2026 (sans recoupements rangés) : mois précédents (du plus récent au plus ancien) et
   *  échéances du dossier, pour les calculer à l'ouverture. */
  prev?: unknown[];
  cashEvents?: CashEvent[];
  money?: (x: number) => string;
  /** Pièces déposées du mois avec leur type (relevés bancaires compris) : pour nommer les pièces d'un contrôle d'un
   *  mois lu avant que le moteur ne les range (C31). */
  pieces?: { file: string; kind?: string | null }[];
}
export interface MonthVerdict {
  materiality: Materiality | null;
  /** Tous les contrôles du mois, notés. */
  checks: Graded[];
  score: number | null;
  scoreParts: { controls: number | null; classified: number; tested: number };
  /** Complétude, dite à part du score : postes clés absents, tests non couverts faute de pièce, cycles en échec. */
  completeness: { missing: string[]; notCovered: number; failed: AuditCycle[] };
  conclusion: AuditConclusion;
  /** Chiffres à vérifier (identifiants). */
  toCheck: string[];
  /** Avis arrêté par l'équipe dans l'audit approfondi. */
  opinion: Opinion | null;
  ready: boolean;
  issues: string[];
}

type Data = { sections?: { rows?: Row[] }[]; controls?: Control[]; reliability?: { classified?: number; missing?: string[]; base?: { ca?: number | null; costs?: number | null } } | null;
  audit_coverage?: { not_covered?: NotCovered[]; failed?: FailedCycle[] } | null;
  meta?: { currency?: string; period?: string; validation?: { blocking?: string[] }; documents?: { file: string; kind?: string | null }[] } };
const rowsOf = (d: unknown): Row[] => ((d as Data | null)?.sections ?? []).flatMap((s) => s?.rows ?? []).filter((r) => r && r.id);
const moneyOf = (currency: string) => (x: number) => { try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(x); } catch { return `${Math.round(x).toLocaleString("fr-FR")} ${currency}`; } };

/** Les contrôles du mois : ceux rangés par le moteur, plus les recoupements des chiffres quand le mois a été lu avant
 *  qu'ils ne soient rangés (calculés alors avec la même fonction). Chacun dit ce qu'il prouve, ses pièces et son geste
 *  (règle (b)) : rangés par le moteur depuis le 8 déc. 2026, calculés ici sinon. */
export function monthControls(data: unknown, inp: Pick<VerdictInput, "pct" | "currency" | "period" | "prev" | "cashEvents" | "pieces"> = {}): Control[] {
  const d = (data ?? {}) as Data;
  const stored = [...(d.controls ?? [])];
  const rows = rowsOf(data), currency = inp.currency ?? d.meta?.currency ?? "EUR";
  let controls = stored;
  if (!hasRowChecks(data) && inp.period) {
    const m = materiality(materialityBase(rows, currency), inp.pct);
    controls = [...stored, ...rowChecks({ rows, period: inp.period, prev: (inp.prev ?? []).map(rowsOf), currency, cashEvents: inp.cashEvents,
      t: m ? { overall: m.overall, trivial: m.trivial } : null, engine: stored })];
  }
  return controls.every((c) => c.nature && (c.status === "ok" || c.gesture)) ? controls
    : describeControls(controls, { rows, documents: [...(d.meta?.documents ?? []), ...(inp.pieces ?? [])] });
}

/** Le verdict du mois, tel que le Contrôle qualité, la conclusion, l'audit approfondi et le rapport le lisent. */
export function monthVerdict(data: unknown, inp: VerdictInput = {}): MonthVerdict {
  const d = (data ?? {}) as Data;
  const rows = rowsOf(data);
  const currency = inp.currency ?? d.meta?.currency ?? "EUR";
  // Sans les chiffres (accueil, qui ne charge que les contrôles), la base rangée par le moteur avec la fiabilité.
  const m = materiality(rows.length ? materialityBase(rows, currency) : (d.reliability?.base ?? {}), inp.pct);
  const checks = gradeControls(monthControls(data, { ...inp, currency }), m, inp.review);
  const classified = typeof d.reliability?.classified === "number" ? d.reliability.classified : 1;
  const sc = scoreOf(checks, classified);
  const notCovered = d.audit_coverage?.not_covered ?? [];
  const failed = d.audit_coverage?.failed ?? [];
  const v: Record<string, number | undefined> = {};
  for (const r of rows) if (typeof r.value === "number" && isFinite(r.value)) v[r.id] = r.value;
  const conclusion = conclusionOf(checks, notCovered, v, m, inp.money ?? moneyOf(currency), failed);
  const ctx = m ? { currency, performance: m.performance } : null;
  const toCheck = rows.filter((r) => needsCheck(r, ctx)).map((r) => r.id);
  const opinion = inp.review?.conclusion?.opinion ?? null;
  const blocking = (d.meta?.validation?.blocking ?? []).length;
  const down = [...new Set(failed.map((f) => f.cycle))];
  const open = conclusion.gaps.filter((g) => g.gap == null && !g.explained).length;
  const issues = [
    down.length ? plural(down.length, "cycle d'audit non tourné", "cycles d'audit non tournés") : "",
    toCheck.length ? `${plural(toCheck.length, "chiffre")} à vérifier` : "",
    conclusion.level === "ecarts_significatifs" && m ? `écarts au-dessus du seuil (${moneyOf(currency)(conclusion.total)} pour un seuil de ${moneyOf(currency)(m.overall)})` : "",
    open ? `${plural(open, "écart")} à trancher` : conclusion.level === "a_trancher" ? "écarts sans seuil pour les mesurer (CA non lu)" : "",
    conclusion.variations.length ? `${plural(conclusion.variations.length, "variation")} à expliquer` : "",
    sc.score == null && rows.length ? "aucun contrôle n'a pu tourner" : "",
    sc.score != null && sc.score < 90 ? `fiabilité ${sc.score} sur 100` : "",
    blocking ? plural(blocking, "point bloquant", "points bloquants") : "",
    opinion === "defavorable" || opinion === "impossible" ? `avis de l'équipe : ${opinion === "defavorable" ? "défavorable" : "impossibilité de conclure"}` : "",
  ].filter(Boolean);
  return { materiality: m, checks, score: sc.score, scoreParts: { controls: sc.controls, classified, tested: sc.tested },
    completeness: { missing: d.reliability?.missing ?? [], notCovered: notCovered.length, failed: down }, conclusion,
    toCheck, opinion, ready: !issues.length, issues };
}

/** Verdict de la relecture avant envoi (Contrôle qualité) : prêt quand le mois n'a ni cycle en échec, ni chiffre à
 *  vérifier, ni écart au-dessus du seuil ou à trancher, ni variation inexpliquée, ni point bloquant, et que la
 *  fiabilité atteint 90. Le même verdict sert à l'écran du contrôle et au fil du mois. */
export function qcVerdict(data: unknown, inp: VerdictInput = {}): { ready: boolean; issues: string[] } {
  const v = monthVerdict(data, inp);
  return { ready: v.ready, issues: v.issues };
}

/** Score du mois tel que l'accueil le montre : notes et seuil d'aujourd'hui sur les contrôles rangés. */
export function liveScore(data: unknown, inp: Pick<VerdictInput, "review" | "pct" | "currency"> = {}): number | null {
  return monthVerdict(data, inp).score;
}
