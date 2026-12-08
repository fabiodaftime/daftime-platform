// FIABILITÉ DES CHIFFRES DANS LE RAPPORT — module PUR. Les montants du mois qui ne reposent pas sur une pièce
// rapprochée (estimés, saisis à la main, sans pièce, lus par l'IA dans une seule pièce, en conflit) et qui pèsent plus que le seuil de travail de l'audit sont
// signalés au lecteur : une marque sur le chiffre, une note en pied de page. Même règle que la réserve
// automatique de l'audit ; une revue qui justifie le chiffre (« Chiffre justifié ») lève aussi la marque, tant que le
// chiffre n'a pas changé depuis la revue (décisions du mois, decisions.ts).

import { isWeakFigure, materialityOf, proofOf, validPost, type AuditReview, type Proof, type Row } from "./audit.ts";
import { estimateRange, rangeSwingPct } from "./estimateRange.ts";
import { CONTROL_ROW } from "./auditPlan.ts";
import { isSoft, monthVerdict } from "./verdict.ts";
import { fxHypotheses } from "./fx.ts";

export type WeakProof = Extract<Proof, "estime" | "declare" | "sans_piece" | "lu_ia" | "conflit">;
/** Fourchette d'un montant estimé : bornes, et écart le plus grand avec le montant en % du chiffre d'affaires. */
export interface FigureRange { low: number; high: number; swing: number | null }
/** « ecart » : le montant repose sur une pièce, mais un test du mois relève un écart qui le rend incertain. */
export type FragileKind = WeakProof | "ecart";
export interface FragileFigure { id: string; label: string; value: number; unit: string; proof: FragileKind; why: string; range?: FigureRange }
/** `fx` : hypothèses de conversion du mois (taux de secours, devise sans taux), dites sur chaque page (audit C8). */
export interface Reliability { figures: FragileFigure[]; cash: string[]; fx?: string[] }

/** Mot court affiché à côté du chiffre. */
export const FRAGILE_TAGS: Record<FragileKind, string> = { estime: "estimé", declare: "déclaré", sans_piece: "à justifier", lu_ia: "lu par l'IA", conflit: "à trancher", ecart: "à confirmer" };

const WHY: Record<WeakProof, string> = {
  estime: "estimé, aucune pièce du mois ne donne ce montant",
  declare: "déclaré, non rapproché d'une pièce",
  sans_piece: "repris sans pièce qui le justifie",
  lu_ia: "lu par l'IA dans une seule pièce, pas encore confirmé",
  conflit: "les pièces du mois donnent des montants différents, pas encore tranché",
};
// Raisons propres à un poste, quand la raison générale ne dit pas assez.
const WHY_BY_ID: Record<string, Partial<Record<WeakProof, string>>> = {
  cogs: { estime: "estimé, des articles vendus n'ont pas de coût d'achat renseigné" },
  food_cost: { estime: "estimé, faute d'inventaire ou de factures complètes" },
  payment_fees: { estime: "estimés aux tarifs standards, faute de relevés des prestataires de paiement" },
  cash_start: { declare: "déclarée, non rapprochée des relevés bancaires" },
  cash_end: { declare: "déclarée, non rapprochée des relevés bancaires" },
  ads_total: { sans_piece: "repris des plateformes publicitaires, sans facture ni relevé" },
  ads_meta: { sans_piece: "repris de la plateforme publicitaire, sans facture ni relevé" },
  ads_google: { sans_piece: "repris de la plateforme publicitaire, sans facture ni relevé" },
};
// Contrôles de trésorerie en écart : dits au lecteur sur la page qui montre la trésorerie.
const CASH_CONTROLS: Record<string, string> = { cash: "Écart avec les relevés bancaires", psp_payouts: "Encaissements absents des relevés" };
const plain = (s: string) => s.replace(/\s+[—–]\s+/g, " : ").replace(/\s+/g, " ").trim();

type SdData = { meta?: { fx?: Parameters<typeof fxHypotheses>[0] }; sections?: { rows?: Row[] }[]; controls?: { id?: string; label?: string; status?: string; detail?: string; action?: string; gap?: number; nature?: string }[]; flags?: { id?: string; label?: string }[];
  audit_coverage?: { conclusion?: { level?: string } | null; not_covered?: { cycle?: string; test: string; missing: string }[] } | null };

/** Chiffres fragiles du mois et notes de trésorerie. `null` quand rien n'est à signaler. pct : seuil du dossier. */
export function reportReliability(sdData: unknown, currency: string, review?: AuditReview | null, pct?: number): Reliability | null {
  const d = (sdData ?? {}) as SdData;
  const rows = (d.sections ?? []).flatMap((s) => s.rows ?? []).filter((r) => r && r.id);
  const m = materialityOf(rows, currency, pct);
  const ca = rows.find((r) => r.id === "ca" && r.unit === currency)?.value;
  const revenue = typeof ca === "number" ? ca : null;
  const figures: FragileFigure[] = rows
    // « Chiffre justifié » lève la marque, tant qu'il porte sur le chiffre d'aujourd'hui (sinon : à revoir).
    .filter((r) => !r.derived && isWeakFigure(r, currency, m.performance) && validPost(review, r.id, r.value)?.status !== "ok")
    .map((r) => {
      const proof = proofOf(r) as WeakProof;
      // Fourchette : la part estimée à ±25 % (estimation), ou les montants extrêmes lus dans les pièces (conflit).
      // Une lecture de l'IA n'en a pas : son risque est une ligne mal lue, pas une marge (doctrine : pas de chiffre inventé).
      const rg = proof === "estime" ? estimateRange(r, d.flags) : proof === "conflit" ? conflictRange(r) : null;
      const value = r.value as number;
      return { id: r.id, label: r.label ?? r.id, value, unit: r.unit ?? currency, proof, why: WHY_BY_ID[r.id]?.[proof] ?? WHY[proof],
        ...(rg ? { range: { low: rg.low, high: rg.high, swing: rangeSwingPct(value, rg, revenue) } } : {}) };
    });
  // Tests du mois en écart : le poste qu'ils portent est dit « à confirmer » quand l'écart pèse (seuil de travail), ou
  // dès qu'il dépasse l'écart négligeable quand les écarts du mois, ensemble, passent le seuil de signification. Même
  // verdict que le Contrôle qualité (verdict.ts) : un écart que l'équipe a expliqué ne marque plus le chiffre.
  const verdict = d.audit_coverage ? monthVerdict(sdData, { review, pct, currency }) : null; // dossiers suivis par le programme d'audit
  const allGaps = verdict?.conclusion.level === "ecarts_significatifs";
  const byRow = new Map<string, number>();
  for (const c of verdict?.checks ?? []) {
    const row = CONTROL_ROW[c.id] ?? (c.measure === "amount" && !isSoft(c) ? c.row : undefined);
    const g = typeof c.gap === "number" && isFinite(c.gap) ? Math.abs(c.gap) : 0;
    if (!row || c.status !== "ecart" || c.explained || !(g >= m.performance || (allGaps && g > m.trivial))) continue;
    byRow.set(row, Math.max(byRow.get(row) ?? 0, g));
  }
  for (const [id, g] of byRow) {
    const r = rows.find((x) => x.id === id);
    if (!r || typeof r.value !== "number" || validPost(review, id, r.value)?.status === "ok") continue;
    const why = `un contrôle du mois relève un écart de ${Math.round(g).toLocaleString("fr-FR")} ${currency} qui reste à éclaircir`;
    const known = figures.find((f) => f.id === id);
    if (known) known.why = `${known.why} ; ${why}`;
    else figures.push({ id, label: r.label ?? id, value: r.value, unit: r.unit ?? currency, proof: "ecart", why });
  }
  figures.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const cash = (d.controls ?? []).filter((c) => c.status === "ecart" && c.id && CASH_CONTROLS[c.id] && c.detail)
    .map((c) => `${CASH_CONTROLS[c.id!]} : ${plain(String(c.detail)).replace(/\.$/, "")}.`);
  const fx = fxHypotheses(d.meta?.fx);
  return figures.length || cash.length || fx.length ? { figures, cash, ...(fx.length ? { fx } : {}) } : null;
}

/** Fourchette d'un chiffre en conflit : du plus petit au plus grand montant lu dans les pièces. */
function conflictRange(r: Row): { low: number; high: number } | null {
  const vs = (r.candidates ?? []).map((c) => c.value).filter((v) => typeof v === "number" && isFinite(v));
  if (vs.length < 2) return null;
  const low = Math.min(...vs), high = Math.max(...vs);
  return high > low ? { low: Math.round(low), high: Math.round(high) } : null;
}

/** « Fourchette : 114 177 € à 123 112 €, soit jusqu'à 1,8 % du chiffre d'affaires ». Chaîne vide sans fourchette. */
export function rangeText(f: FragileFigure, money: (n: number) => string = (n) => Math.round(n).toLocaleString("fr-FR")): string {
  if (!f.range) return "";
  const sw = f.range.swing != null && f.range.swing >= 0.05 ? `, soit jusqu'à ${f.range.swing.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % du chiffre d'affaires` : "";
  return `Fourchette : ${money(f.range.low)} à ${money(f.range.high)}${sw}`;
}

// --- Textes écrits par l'IA ------------------------------------------------------------------------------------------
// L'IA qui écrit les lectures (et l'assistant du rapport) reçoit la liste des montants fragiles et la façon d'en
// parler ; un garde-fou relit ensuite chaque lecture, car une consigne ne garantit rien.

/** Consigne jointe aux chiffres envoyés à l'IA. Chaîne vide quand rien n'est à signaler. */
export function reliabilityBrief(rel: Reliability | null | undefined): string {
  if (!rel || (!rel.figures.length && !rel.cash.length && !rel.fx?.length)) return "";
  const lines = [
    ...rel.figures.map((f) => `- ${f.id} (${f.label}) : ${f.why}${f.range ? `. ${rangeText(f)}` : ""}`),
    ...rel.cash.map((c) => `- trésorerie : ${c}`),
    ...(rel.fx ?? []).map((c) => `- conversion : ${c} Les montants concernés sont des hypothèses : ne les présente pas comme des faits.`),
  ];
  return "FIABILITÉ DES CHIFFRES (le rapport marque déjà ces montants à côté du chiffre : tes textes doivent dire la même chose) :\n" +
    lines.join("\n") +
    "\nRÈGLES : quand un texte s'appuie sur l'un de ces montants, ou sur une marge ou un ratio calculé avec lui, dis-le en quelques mots dans la phrase " +
    "(« estimé », « déclaré », « à justifier », « lu par l'IA », « à trancher », « à confirmer ») et ne conclus pas fermement dessus : pas de ton \"good\", cause au conditionnel, et si c'est utile la pièce " +
    "qui lèverait le doute. Quand une fourchette est donnée, tu peux la citer (« entre X et Y ») plutôt que le montant seul. " +
    "Une mention courte suffit, ne recopie pas cette liste. Les autres chiffres se commentent normalement.";
}

const QUALIFIED = /estim|d[ée]clar|justifi|sans pi[èe]ce|non rapproch|[àa] confirmer|[àa] trancher|lu par l'IA|sous r[ée]serve|incertain|provisoire|hypoth[èe]se|taux de secours/i;
const lowerFirst = (s: string) => (/^[A-ZÀ-Ý][a-zà-ÿ]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** Montants cités dans un texte, en valeur (« 116 752 € », « 116,8 k€ », « 1,2 M€ »). */
function amountsIn(text: string): number[] {
  const out: number[] = [];
  const re = /(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[.,](\d+))?[ \u00a0\u202f]?((?:k|m)(?![a-zà-ÿ])|millions?|milliers?)?/gi;
  for (const m of text.matchAll(re)) {
    const n = Number(m[1].replace(/[ \u00a0\u202f]/g, "") + (m[2] ? "." + m[2] : ""));
    const u = (m[3] ?? "").toLowerCase();
    out.push(n * (u === "k" || u.startsWith("millier") ? 1e3 : u ? 1e6 : 1));
  }
  return out;
}

/** Montants fragiles qu'un texte cite (à 0,6 % près, pour couvrir « 116,8 k€ »). Les petits nombres ne comptent pas. */
export function fragileCited(text: string, rel: Reliability | null | undefined): FragileFigure[] {
  if (!rel?.figures.length || !text) return [];
  const nums = amountsIn(text).filter((n) => n >= 100);
  return rel.figures.filter((f) => { const v = Math.abs(f.value); return v >= 100 && nums.some((n) => Math.abs(n - v) <= v * 0.006); });
}

/**
 * Garde-fou d'une lecture écrite par l'IA : si elle cite un montant fragile, elle ne sort pas en ton « bon », et si
 * elle n'en dit rien, une phrase courte le dit à sa place. Un texte qui ne cite aucun montant fragile sort tel quel.
 */
export function qualifyReading(text: string, tone: string | undefined, rel: Reliability | null | undefined): { text: string; tone: string | undefined } {
  const cited = fragileCited(text, rel);
  if (!cited.length) return { text, tone };
  const safeTone = tone === "good" ? "info" : tone;
  if (QUALIFIED.test(text)) return { text, tone: safeTone };
  const t = text.trim();
  const said = cited.slice(0, 2).map((f) => `${lowerFirst(f.label)} : ${f.why}`).join(" ; ");
  return { text: `${t}${/[.!?…]$/.test(t) ? "" : "."} À lire avec prudence, ${said}.`, tone: safeTone };
}

// --- Pièces à demander au client -------------------------------------------------------------------------------------
// Chaque montant fragile dit quelle pièce le justifierait. Le libellé et la note partent chez le client (liste des
// données attendues, page de dépôt, relances) : tutoiement (comme toute la plateforme), pas de tiret long, pas de vocabulaire d'audit.

export interface PieceAsk {
  key: string;
  /** Libellé de la demande, tel que le client le lira. */
  label: string;
  /** Pourquoi on la demande, dit au client. */
  note: string;
  /** Côté équipe : les chiffres (ou écarts) que cette pièce justifierait. */
  lifts: string[];
  /** Contrôles du mois qui n'ont pas pu tourner faute de cette pièce, et qu'elle ferait tourner (règle (b), C31). */
  tests?: string[];
}

const ADS_NAMES: Record<string, string> = { ads_meta: "Meta", ads_google: "Google", ads_tiktok: "TikTok", ads_pinterest: "Pinterest", ads_snapchat: "Snapchat" };
const ASK_OF: Record<string, "bank" | "psp" | "cogs" | "inventory" | "ads"> = {
  cash_start: "bank", cash_end: "bank", payment_fees: "psp", cogs: "cogs", food_cost: "inventory", ads_total: "ads",
};
const askOf = (id: string) => ASK_OF[id] ?? (/^ads_/.test(id) ? "ads" : null);
// Contrôles de trésorerie en écart → pièces qui l'expliqueraient.
const ASKS_OF_CONTROL: Record<string, ("bank" | "psp")[]> = { cash: ["bank"], psp_payouts: ["psp", "bank"] };

/** Pièces à demander au client pour justifier les montants fragiles du mois, la plus utile d'abord. */
export function piecesToRequest(sdData: unknown, currency: string, review: AuditReview | null | undefined, month: string, pct?: number): PieceAsk[] {
  const rel = reportReliability(sdData, currency, review, pct);
  const d = (sdData ?? {}) as SdData;
  const controls = (d.controls ?? []).filter((c) => c.status === "ecart" && c.id && ASKS_OF_CONTROL[c.id]);
  const figures = rel?.figures ?? [];
  const ads = figures.map((f) => ADS_NAMES[f.id]).filter(Boolean);
  const of = /^[aeiouyhàâéèêîôû]/i.test(month) ? `d'${month}` : `de ${month}`; // « d'août », « de juillet »
  const text: Record<string, { label: string; note: string }> = {
    bank: { label: `Relevés bancaires de tous les comptes, du premier au dernier jour ${of}`, note: "Pour confirmer la trésorerie, aujourd'hui déclarée sans relevé complet." },
    psp: { label: `Relevés des prestataires de paiement ${of} (Shopify Payments, PayPal, Stripe), avec les frais et les versements`, note: "Pour reprendre les frais réels et retrouver les versements sur tes comptes." },
    cogs: { label: "Coût d'achat de chaque article vendu (export des produits avec leur coût, ou factures d'achat)", note: "Pour calculer tes marges sur les coûts réels plutôt que sur une estimation." },
    inventory: { label: `Inventaire de fin de mois et factures fournisseurs ${of}`, note: "Pour calculer le coût matières réel plutôt qu'une estimation." },
    ads: { label: `Factures publicitaires ${of}${ads.length ? ` (${ads.join(", ")})` : ""}`, note: "Pour confirmer les dépenses publicitaires relevées sur les plateformes." },
  };
  const out = new Map<string, PieceAsk>();
  const add = (key: string, t: { label: string; note: string }, lift: string) => {
    const a = out.get(key) ?? { key, ...t, lifts: [] };
    if (!a.lifts.includes(lift)) a.lifts.push(lift);
    out.set(key, a);
  };
  for (const f of figures) {
    // Un écart ou un conflit entre deux pièces, une lecture de l'IA à confirmer : se règlent avec l'équipe, pas par une pièce de plus.
    if (f.proof === "ecart" || f.proof === "conflit" || f.proof === "lu_ia") continue;
    const k = askOf(f.id);
    const lift = `${f.label} (${FRAGILE_TAGS[f.proof]})`;
    if (k) add(k, text[k], lift);
    else add(`fig:${f.id}`, { label: `Justificatif de « ${f.label} » pour ${month} (facture, relevé ou export)`, note: "Pour confirmer ce montant, aujourd'hui sans justificatif." }, lift);
  }
  for (const c of controls) for (const k of ASKS_OF_CONTROL[c.id!]) add(k, text[k], CASH_CONTROLS[c.id!]);
  // « Demander cette pièce » (C31) : la pièce qui ferait tourner un contrôle du mois resté sans elle. Les tests non
  // réalisés disent la pièce qui manque ; un contrôle non contrôlable la dit dans son action (« Dépose … »). Les relevés
  // bancaires rejoignent la demande de relevés déjà faite, une seule fois.
  const runs = (key: string, t: { label: string; note: string }, test: string) => {
    const a = out.get(key) ?? { key, ...t, lifts: [] };
    a.tests = [...new Set([...(a.tests ?? []), test])];
    out.set(key, a);
  };
  // Relevés de ce mois, quel que soit le compte : la demande de relevés de tous les comptes les couvre. Ceux du mois
  // précédent restent une demande à part.
  const isBank = (s: string) => !/mois précédent/i.test(s) && /relev[ée]s? bancaires?|relevé de (ce|l'autre) compte/i.test(s);
  const bankRun = { label: text.bank.label, note: "Pour rapprocher tes ventes, tes paiements et ta trésorerie de ce qui passe vraiment sur tes comptes." };
  const piece = (what: string) => {
    const w = what.trim().replace(/\.$/, "").replace(/\bdu mois\b(?! précédent)/, of);
    return { label: w.charAt(0).toUpperCase() + w.slice(1), note: "Pour vérifier les chiffres du mois qui en dépendent." };
  };
  const keyOf = (s: string) => `nc:${s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim()}`;
  for (const n of d.audit_coverage?.not_covered ?? []) {
    if (!n?.missing || !n.test) continue;
    if (isBank(n.missing)) runs("bank", bankRun, n.test); else runs(keyOf(n.missing), piece(n.missing), n.test);
  }
  for (const c of d.controls ?? []) {
    if (c.status !== "non_controlable" || c.nature === "historique" || !/^Dépose /.test(c.action ?? "")) continue;
    const what = c.action!.replace(/^Dépose /, "");
    if (isBank(what)) runs("bank", bankRun, c.label ?? c.id ?? ""); else runs(keyOf(what), piece(what), c.label ?? c.id ?? "");
  }
  return [...out.values()];
}
