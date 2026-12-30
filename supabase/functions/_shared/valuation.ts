// VALORISATION D'UN DOSSIER — module PUR (aucun accès base), partagé entre l'écran du cockpit et, plus tard, le rapport.
// Méthode : docs/Doctrine_Valorisation_Daftime.md.
//
// Règle de Fabio (29 déc. 2026) : toujours croiser TROIS méthodes, choisies selon le secteur et la situation du
// dossier, appuyées sur des moyennes sectorielles publiées (source et date dites à l'écran : valuationBenchmarks.ts).
//
// Chaîne de calcul :
//   1. base : les 12 derniers mois du dossier (ou du groupe), CA et résultat d'exploitation, croissance observée ;
//   2. retraitements : le résultat est ramené à ce qu'un repreneur trouverait (exceptionnels, rémunération du dirigeant) ;
//   3. choix : chaque méthode dit si elle est applicable et à quel point elle est pertinente ici ; les trois plus
//      pertinentes sont retenues, les autres sont listées avec la raison ;
//   4. chaque méthode donne une fourchette (basse, centrale, haute) en valeur des titres ;
//   5. synthèse : moyenne pondérée, fourchette, et l'écart entre méthodes quand elles divergent.
// Un chiffre saisi ou supposé est une hypothèse : chaque méthode liste les siennes.

import { sectorOf, type Sector } from "./sector.ts";
import { benchFor, type Bench, type SectorBench } from "./valuationBenchmarks.ts";

export type MethodId = "multiple_resultat" | "multiple_ca" | "dcf" | "actif_net" | "par_chambre";
export const METHOD_LABELS: Record<MethodId, string> = {
  multiple_resultat: "Multiple du résultat",
  multiple_ca: "Multiple du chiffre d'affaires",
  dcf: "Flux de trésorerie actualisés (DCF)",
  actif_net: "Actif net (valeur du bilan)",
  par_chambre: "Valeur par chambre",
};

export interface MonthValues { period: string; values: Record<string, number>; validated: boolean }
export interface Range { low: number; mid: number; high: number }

export interface ValuationBase {
  from: string; to: string;
  months: number;             // mois retenus, 12 au plus
  validated: number;          // dont mois validés
  annualised: boolean;        // moins de 12 mois : extrapolé à 12
  revenue: number;            // CA net sur 12 mois
  result: number | null;      // résultat d'exploitation (avant amortissements) sur 12 mois
  margin: number | null;      // résultat / CA
  growth: number | null;      // CA des mois retenus vs les mêmes mois un an plus tôt
  growthMonths: number;       // mois comparables
  /** Facteur qui ramène à 12 mois un montant constaté sur les mois où le résultat est connu (1 sur 12 mois). */
  resultScale: number;
  /** Marge des 3 derniers mois et marge des mois d'avant (6 mois de résultat au moins) : la pente du résultat. */
  trend: { recent: number; earlier: number } | null;
  cash: number | null; inventory: number | null; receivables: number | null; payables: number | null;
  /** Charges que le résultat ne compte jamais sur la période (à vérifier avant de valoriser). */
  missingCosts: string[];
}

/** Ce qui a été CONSTATÉ sur la période, avant d'être ramené à 12 mois : c'est le chiffre que le client retrouve dans
 *  ses comptes. `revenue` est null quand la période couvre déjà 12 mois, `result` quand le résultat est connu sur
 *  12 mois (rien n'a été ramené). `resultMonths` : les mois où le résultat est connu. */
export function baseActuals(b: ValuationBase): { months: number; revenue: number | null; result: number | null; resultMonths: number } {
  const resultMonths = Math.round(12 / b.resultScale);
  return { months: b.months, revenue: b.annualised ? (b.revenue * b.months) / 12 : null,
    result: b.result != null && b.resultScale !== 1 ? b.result / b.resultScale : null, resultMonths };
}

/** La période de la base, telle qu'on la dit au lecteur : « 9 mois d'activité jusqu'à novembre 2026, ramenés à 12 mois »
 *  ou « 12 mois jusqu'à novembre 2026 ». `asOf` : le dernier mois de la base, déjà écrit en clair. Même phrase à
 *  l'écran et dans la présentation. */
export const baseSpan = (b: ValuationBase, asOf: string): string =>
  b.annualised ? `${b.months} mois d'activité jusqu'à ${asOf}, ramenés à 12 mois` : `12 mois jusqu'à ${asOf}`;

export interface Adjustment { label: string; amount: number; why?: string }
export interface ValuationInputs {
  adjustments?: Adjustment[];
  /** Rémunération du dirigeant comptée dans les charges (12 mois), et coût d'un remplaçant salarié. */
  owner_pay?: number | null; owner_market_pay?: number | null;
  years_in_business?: number | null;
  balance?: { cash?: number | null; inventory?: number | null; receivables?: number | null; fixed_assets?: number | null; other_assets?: number | null;
    payables?: number | null; financial_debt?: number | null; other_debt?: number | null };
  rooms?: number | null; owns_walls?: boolean;
  /** Hypothèses du DCF, en % (croissance de l'an 1, marge visée, impôt, investissement et besoin de fonds / CA). */
  growth_next?: number | null; target_margin?: number | null; tax_rate?: number | null; capex_pct?: number | null; wc_pct?: number | null;
  discount_rate?: number | null; terminal_growth?: number | null;
  /** Multiples imposés par le conseiller (sinon : position dans la fourchette du secteur). */
  multiples?: { resultat?: number | null; ca?: number | null; par_chambre?: number | null };
  /** Méthodes imposées (trois), et poids imposés (en %). */
  methods?: MethodId[]; weights?: Partial<Record<MethodId, number>>;
}

export interface Criterion { id: string; label: string; reading: string; score: -1 | 0 | 1 }
export interface MethodResult {
  id: MethodId; label: string; why: string; weight: number;
  equity: Range;              // valeur des titres
  enterprise: Range;          // valeur d'entreprise (avant dette et trésorerie)
  lines: string[];            // comment le chiffre est obtenu
  hypotheses: string[];       // ce qui est supposé, pas constaté
  sources: Bench[];
  /** DCF : part de la valeur qui vient de l'après 5 ans, et grille taux × croissance (valeur d'entreprise). */
  terminalShare?: number; grid?: { rate: number; growth: number; value: number }[];
  /** DCF : les flux des 5 prochaines années. Multiples : le multiple retenu (bas, central, haut). */
  flows?: number[]; multiple?: Range;
}
export interface Skipped { id: MethodId; label: string; why: string; applicable: boolean }
export interface Valuation {
  sector: Sector; base: ValuationBase;
  resultAdjusted: number | null;   // après retraitements exceptionnels
  resultNormalised: number | null; // … et dirigeant ramené au coût d'un remplaçant
  sde: number | null;              // résultat avant toute rémunération du dirigeant
  netDebt: number;                 // dette financière − trésorerie
  position: { score: number; criteria: Criterion[] };
  methods: MethodResult[]; skipped: Skipped[];
  equity: Range | null; enterprise: Range | null;
  /** Écart entre la méthode la plus haute et la plus basse, rapporté à la valeur centrale. */
  spread: number | null;
  warnings: string[];
}

const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const r0 = (n: number) => Math.round(n);
const pct = (n: number, d = 0) => `${(n * 100).toFixed(d).replace(".", ",")} %`;
const mult = (n: number) => `${n.toFixed(2).replace(".", ",")}x`;
/** Le poids d'une méthode, sans arrondir un demi-point (17,5 % ne s'écrit pas 18 %). */
export const weightLabel = (w: number) => pct(w, Number.isInteger(Math.round(w * 1000) / 10) ? 0 : 1);
const monthIndex = (p: string) => Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1;
const firstOf = (v: Record<string, number>, ...ids: string[]): number | null => { for (const id of ids) { const x = num(v[id]); if (x != null) return x; } return null; };

/** Résultat d'exploitation avant amortissements du mois, selon le secteur. */
export const resultOfMonth = (v: Record<string, number>): number | null => firstOf(v, "ebitda", "resultat_exploitation", "gop");
// Charges attendues dans un résultat d'exploitation : si aucune n'apparaît sur 12 mois, le résultat est trop beau.
const EXPECTED_COSTS: Record<Sector, { ids: string[]; label: string }[]> = {
  ecommerce: [{ ids: ["payroll"], label: "personnel" }, { ids: ["other_opex"], label: "autres charges fixes" }, { ids: ["cogs"], label: "coût des produits" }],
  restaurant: [{ ids: ["payroll", "staff_cost", "labor_cost"], label: "personnel" }, { ids: ["rent", "loyer"], label: "loyer" }, { ids: ["food_cost", "cogs"], label: "matières" }],
  hotel: [{ ids: ["payroll", "staff_cost", "labor_cost"], label: "personnel" }],
  generic: [{ ids: ["payroll"], label: "personnel" }],
};

/** Les 12 derniers mois jusqu'à `asOf` (inclus), et la croissance vs les mêmes mois un an plus tôt. */
export function buildBase(all: MonthValues[], asOf: string, sector: Sector): ValuationBase | null {
  const end = monthIndex(asOf);
  // Les mois d'avant la première vente ne sont pas des mois d'activité : un shop ouvert en mars n'a pas « 11 mois de
  // chiffres » en novembre parce que l'export annuel de la boutique porte janvier et février à zéro. Les compter
  // ramenait le CA à 12 mois sur 11 et le résultat sur 9, donc une marge fausse. Un mois à zéro APRÈS la première
  // vente reste compté : c'est un vrai mois sans vente.
  const known = all.filter((m) => num(m.values.ca) != null);
  const sold = known.filter((m) => m.values.ca > 0).map((m) => monthIndex(m.period));
  const opened = sold.length ? Math.min(...sold) : -Infinity;
  const byIdx = new Map(known.filter((m) => monthIndex(m.period) >= opened).map((m) => [monthIndex(m.period), m]));
  const win = [...byIdx.entries()].filter(([i]) => i <= end && i > end - 12).sort((a, b) => a[0] - b[0]);
  if (!win.length) return null;
  const n = win.length, k = 12 / n;
  const sum = (f: (v: Record<string, number>) => number | null) => {
    let s = 0, seen = 0;
    for (const [, m] of win) { const x = f(m.values); if (x != null) { s += x; seen++; } }
    return seen ? s : null;
  };
  const revenue = (sum((v) => num(v.ca)) ?? 0) * k;
  const resRaw = sum(resultOfMonth);
  // Résultat connu sur une partie des mois seulement : ramené aux mois où il est connu, puis à 12.
  const resMonths = win.filter(([, m]) => resultOfMonth(m.values) != null).length;
  const result = resRaw == null ? null : (resRaw / resMonths) * 12;
  let cur = 0, prev = 0, pairs = 0;
  for (const [i, m] of win) {
    const p = byIdx.get(i - 12);
    if (!p) continue;
    cur += m.values.ca; prev += p.values.ca; pairs++;
  }
  // Pente : marge des 3 derniers mois de résultat contre celle des mois d'avant. Ramener une période à 12 mois
  // suppose que sa marge moyenne tient ; quand elle baisse sur la fin, c'est à dire avant le chiffre.
  const withRes = win.filter(([, m]) => resultOfMonth(m.values) != null);
  const marginOf = (ms: typeof win) => { const c = ms.reduce((t, [, m]) => t + m.values.ca, 0); return c > 0 ? ms.reduce((t, [, m]) => t + resultOfMonth(m.values)!, 0) / c : null; };
  const recentM = withRes.length >= 6 ? marginOf(withRes.slice(-3)) : null, earlierM = withRes.length >= 6 ? marginOf(withRes.slice(0, -3)) : null;
  const lastKnown = (...ids: string[]) => { for (let j = win.length - 1; j >= 0; j--) { const x = firstOf(win[j][1].values, ...ids); if (x != null) return x; } return null; };
  return {
    from: win[0][1].period, to: win[win.length - 1][1].period, months: n, validated: win.filter(([, m]) => m.validated).length, annualised: n < 12,
    revenue, result, margin: result != null && revenue > 0 ? result / revenue : null,
    growth: pairs >= 6 && prev > 0 ? cur / prev - 1 : null, growthMonths: pairs,
    resultScale: resMonths ? 12 / resMonths : 1, trend: recentM != null && earlierM != null ? { recent: recentM, earlier: earlierM } : null,
    cash: lastKnown("cash_end"), inventory: lastKnown("inventory_value"), receivables: lastKnown("receivables"), payables: lastKnown("payables"),
    missingCosts: EXPECTED_COSTS[sector].filter((c) => !win.some(([, m]) => c.ids.some((id) => num(m.values[id]) != null && m.values[id] !== 0))).map((c) => c.label),
  };
}

// Impôt sur les bénéfices par implantation (taux normal, hypothèse par défaut : à ajuster au dossier).
export const DEFAULT_TAX: Record<string, number> = { dubai: 9, france: 25, portugal: 21, hong_kong: 16.5 };

/** Où placer le dossier dans la fourchette du secteur : −1 (bas) à +1 (haut), d'après ce qu'on sait de lui. */
export function rangePosition(base: ValuationBase, i: ValuationInputs, b: SectorBench, marginNorm: number | null): { score: number; criteria: Criterion[] } {
  const c: Criterion[] = [];
  const y = num(i.years_in_business);
  if (y != null) c.push({ id: "anciennete", label: "Ancienneté", reading: `${String(y).replace(".", ",")} an${y >= 2 ? "s" : ""} d'activité`, score: y < 2 ? -1 : y >= 5 ? 1 : 0 });
  if (base.growth != null) c.push({ id: "croissance", label: "Croissance", reading: `${base.growth >= 0 ? "+" : ""}${pct(base.growth)} sur un an`, score: base.growth < 0 ? -1 : base.growth >= 0.2 ? 1 : 0 });
  if (marginNorm != null && b.margin) {
    const m = marginNorm * 100;
    c.push({ id: "rentabilite", label: "Rentabilité", reading: `marge de ${pct(marginNorm, 1)} pour un secteur à ${String(b.margin.mid).replace(".", ",")} %`, score: m < b.margin.low ? -1 : m > b.margin.high ? 1 : 0 });
  }
  if (base.months < 12) c.push({ id: "historique", label: "Historique", reading: `${base.months} mois de chiffres seulement`, score: -1 });
  // Un critère inconnu compte comme neutre : un seul critère favorable ne pousse pas le dossier en haut de fourchette.
  const score = c.reduce((s, x) => s + x.score, 0) / Math.max(3, c.length);
  return { score, criteria: c };
}
const placed = (b: Bench, score: number): Range => {
  const mid = score >= 0 ? b.mid + score * (b.high - b.mid) : b.mid + score * (b.mid - b.low);
  const half = (b.high - b.low) / 4;
  return { low: Math.max(b.low, mid - half), mid, high: Math.min(b.high, mid + half) };
};

interface Ctx {
  sector: Sector; base: ValuationBase; i: ValuationInputs; b: SectorBench; location?: string | null; currency: string;
  resultNorm: number | null; sde: number | null; netDebt: number; score: number;
  bal: { cash: number | null; inventory: number | null; receivables: number | null; fixed: number | null; other: number | null; payables: number | null; debt: number | null; otherDebt: number | null };
}
// relevance : pour choisir les trois méthodes. weight : part dans la moyenne quand elle diffère (une valeur plancher
// se retient pour borner, sans tirer la moyenne). floor : valeur plancher, hors du calcul de l'écart entre méthodes.
type Outcome = { ok: true; relevance: number; weight?: number; floor?: boolean; why: string; run: () => Omit<MethodResult, "id" | "label" | "why" | "weight"> } | { ok: false; why: string };

const toEquity = (ev: Range, netDebt: number): Range => ({ low: ev.low - netDebt, mid: ev.mid - netDebt, high: ev.high - netDebt });
const money = (n: number, cur: string) => `${r0(n).toLocaleString("fr-FR")} ${cur}`;

// Les transactions publiées de petites sociétés sont américaines : c'est dit comme une hypothèse, pas caché dans la source.
const abroad = (b: Bench): string[] => /États-Unis/.test(b.scope)
  ? ["Ces transactions ont été conclues aux États-Unis : aucun multiple par secteur n'est publié pour la France, le Portugal, les Émirats ou Hong Kong."] : [];

function multipleResultat(x: Ctx): Outcome {
  const bench = x.b.resultMultiple;
  if (!bench) return { ok: false, why: "aucun multiple de résultat publié pour ce secteur" };
  const onSde = bench.basis === "SDE";
  const res = onSde ? x.sde : x.resultNorm;
  if (res == null) return { ok: false, why: "le résultat d'exploitation n'est pas connu sur la période" };
  if (res <= 0) return { ok: false, why: "le résultat est négatif ou nul : un multiple donnerait une valeur sans sens" };
  const forced = num(x.i.multiples?.resultat);
  const m = forced != null ? { low: forced * 0.85, mid: forced, high: forced * 1.15 } : placed(bench, x.score);
  return { ok: true, relevance: x.base.months < 6 ? 60 : 100,
    why: "le dossier dégage un résultat : c'est ce qu'un repreneur achète d'abord",
    run: () => {
      const ev = { low: res * m.low, mid: res * m.mid, high: res * m.high };
      return { enterprise: ev, equity: toEquity(ev, x.netDebt), multiple: m, sources: [bench, ...(bench.also ?? [])],
        lines: [`${onSde ? "Résultat avant rémunération du dirigeant" : "Résultat retraité"} : ${money(res, x.currency)} ${x.base.resultScale !== 1 ? "ramené à 12 mois" : "sur 12 mois"}`,
          `Multiple retenu : ${mult(m.mid)} (fourchette du secteur ${mult(bench.low)} à ${mult(bench.high)})`],
        hypotheses: [forced != null ? `Multiple de ${mult(forced)} fixé par le conseiller.` : "Le dossier se vend comme la moyenne des transactions du secteur, à sa place dans la fourchette.",
          ...(forced != null ? [] : abroad(bench))] };
    } };
}

function multipleCa(x: Ctx): Outcome {
  const bench = x.b.revenueMultiple;
  if (!bench) return { ok: false, why: "aucun multiple de chiffre d'affaires publié pour ce secteur" };
  if (!(x.base.revenue > 0)) return { ok: false, why: "pas de chiffre d'affaires sur la période" };
  const forced = num(x.i.multiples?.ca);
  const m = forced != null ? { low: forced * 0.85, mid: forced, high: forced * 1.15 } : placed(bench, x.score);
  const loss = x.resultNorm != null && x.resultNorm <= 0;
  const relevance = 45 + (loss ? 45 : 0) + ((x.base.growth ?? 0) >= 0.3 ? 20 : 0) + (x.sector === "restaurant" ? 25 : 0);
  return { ok: true, relevance,
    why: loss ? "le résultat est négatif : le chiffre d'affaires reste le seul repère de marché"
      : x.sector === "restaurant" ? "usage du secteur : un fonds de commerce se négocie en proportion du chiffre d'affaires"
      : (x.base.growth ?? 0) >= 0.3 ? "forte croissance : le résultat du moment sous-estime l'activité" : "repère de marché complémentaire au résultat",
    run: () => {
      const ev = { low: x.base.revenue * m.low, mid: x.base.revenue * m.mid, high: x.base.revenue * m.high };
      return { enterprise: ev, equity: toEquity(ev, x.netDebt), multiple: m, sources: [bench],
        lines: [`Chiffre d'affaires : ${money(x.base.revenue, x.currency)} ${x.base.annualised ? "ramené à 12 mois" : "sur 12 mois"}`, `Multiple retenu : ${m.mid.toFixed(2).replace(".", ",")}x (fourchette du secteur ${bench.low.toString().replace(".", ",")}x à ${bench.high.toString().replace(".", ",")}x)`],
        hypotheses: [forced != null ? `Multiple fixé par le conseiller.` : "Le chiffre d'affaires se transforme en marge comme chez les sociétés du secteur : à lire avec la marge réelle du dossier.",
          ...(forced != null ? [] : abroad(bench))] };
    } };
}

export interface DcfParams { revenue: number; margin: number; g1: number; gT: number; tax: number; capex: number; wc: number; rate: number }
/** Valeur d'entreprise par les flux de 5 ans actualisés + valeur après 5 ans (croissance constante). Taux en décimales. */
export function dcfValue(p: DcfParams): { value: number; terminalShare: number; flows: number[] } | null {
  if (!(p.rate > p.gT + 0.005)) return null;
  let prev = p.revenue, pv = 0;
  const flows: number[] = [];
  const flow = (rev: number, before: number) => { const e = rev * p.margin, da = rev * p.capex; return e - Math.max(0, e - da) * p.tax - da - p.wc * (rev - before); };
  for (let t = 1; t <= 5; t++) {
    const g = p.g1 + ((p.gT - p.g1) * (t - 1)) / 4;
    const rev = prev * (1 + g);
    const f = flow(rev, prev);
    flows.push(f); pv += f / (1 + p.rate) ** t; prev = rev;
  }
  const f6 = flow(prev * (1 + p.gT), prev);
  const tv = f6 / (p.rate - p.gT) / (1 + p.rate) ** 5;
  const value = pv + tv;
  return { value, terminalShare: value !== 0 ? tv / value : 0, flows };
}

function dcf(x: Ctx): Outcome {
  const rateBench = x.b.discountRate, gBench = x.b.terminalGrowth;
  const rate = num(x.i.discount_rate) ?? (rateBench ? rateBench.mid + (x.b.sizePremium?.mid ?? 0) : null);
  const gT = num(x.i.terminal_growth) ?? gBench?.mid ?? null;
  if (rate == null || gT == null) return { ok: false, why: "taux d'actualisation ou croissance à long terme non renseignés" };
  if (!(x.base.revenue > 0)) return { ok: false, why: "pas de chiffre d'affaires sur la période" };
  const marginIn = num(x.i.target_margin);
  const margin = marginIn != null ? marginIn / 100 : x.resultNorm != null ? x.resultNorm / x.base.revenue : null;
  if (margin == null) return { ok: false, why: "ni résultat connu ni marge visée : les flux ne peuvent pas être projetés" };
  if (margin <= 0) return { ok: false, why: "marge négative et aucune marge visée saisie : les flux projetés seraient négatifs" };
  const g1In = num(x.i.growth_next);
  const g1 = g1In != null ? g1In / 100 : x.base.growth != null ? Math.max(-0.1, Math.min(0.3, x.base.growth)) : gT / 100;
  const tax = (num(x.i.tax_rate) ?? DEFAULT_TAX[x.location ?? ""] ?? 25) / 100;
  const capex = (num(x.i.capex_pct) ?? 2) / 100;
  const wcIn = num(x.i.wc_pct);
  const wcObserved = x.base.inventory != null || x.base.receivables != null
    ? Math.max(0, ((x.base.inventory ?? 0) + (x.base.receivables ?? 0) - (x.base.payables ?? 0)) / x.base.revenue) : null;
  const wc = wcIn != null ? wcIn / 100 : wcObserved ?? 0;
  const p: DcfParams = { revenue: x.base.revenue, margin, g1, gT: gT / 100, tax, capex, wc, rate: rate / 100 };
  if (!dcfValue(p)) return { ok: false, why: "taux d'actualisation trop proche de la croissance à long terme" };
  const relevance = x.base.months < 12 ? 55 : g1In == null && x.base.growth == null ? 60 : 80;
  return { ok: true, relevance,
    why: x.base.months < 12 ? "la valeur vient des flux à venir ; l'historique étant court, son poids est réduit" : "la valeur d'une activité, c'est la trésorerie qu'elle dégagera",
    run: () => {
      const mid = dcfValue(p)!;
      const at = (dr: number, dg: number) => dcfValue({ ...p, rate: p.rate + dr, gT: p.gT + dg })?.value ?? null;
      const low = at(0.01, -0.005) ?? mid.value, high = at(-0.01, 0.005) ?? mid.value;
      const grid = [-0.01, 0, 0.01].flatMap((dr) => [-0.005, 0, 0.005].map((dg) => ({ rate: (p.rate + dr) * 100, growth: (p.gT + dg) * 100, value: at(dr, dg) })))
        .filter((c): c is { rate: number; growth: number; value: number } => c.value != null);
      const ev = { low: Math.min(low, high), mid: mid.value, high: Math.max(low, high) };
      const hyp = [
        g1In != null ? `Croissance de la première année : ${pct(g1, 1)} (saisie), ramenée à ${pct(p.gT, 1)} en 5 ans.`
          : x.base.growth != null ? `Croissance de la première année : celle observée (${pct(x.base.growth)}), bornée entre −10 % et +30 %, ramenée à ${pct(p.gT, 1)} en 5 ans.`
          : `Croissance : ${pct(p.gT, 1)} par an dès la première année, faute de croissance observée.`,
        marginIn != null ? `Marge visée : ${pct(margin, 1)} (saisie).` : `Marge maintenue à son niveau retraité : ${pct(margin, 1)}.`,
        `Impôt de ${pct(tax, 1)}, investissements de ${pct(capex, 1)} du chiffre d'affaires, besoin de financement de l'activité de ${pct(wc, 1)} du chiffre d'affaires en plus${wcIn == null && wcObserved != null ? " (observé sur le dossier)" : ""}.`,
        num(x.i.discount_rate) != null ? `Taux d'actualisation de ${pct(p.rate, 1)} fixé par le conseiller.`
          : `Taux d'actualisation de ${pct(p.rate, 1)} : coût du capital du secteur (${String(rateBench!.mid).replace(".", ",")} %)${x.b.sizePremium ? ` + ${String(x.b.sizePremium.mid).replace(".", ",")} points pour une société non cotée de petite taille` : ""}.`,
      ];
      return { enterprise: ev, equity: toEquity(ev, x.netDebt), terminalShare: mid.terminalShare, grid, flows: mid.flows,
        sources: [rateBench, x.b.sizePremium, gBench].filter((s): s is Bench => !!s),
        lines: [`Flux des 5 prochaines années : ${mid.flows.map((f) => r0(f).toLocaleString("fr-FR")).join(" · ")} ${x.currency}`,
          `${pct(mid.terminalShare)} de la valeur vient de l'après 5 ans`, `Fourchette : taux ± 1 point, croissance à long terme ± 0,5 point`],
        hypotheses: hyp };
    } };
}

function actifNet(x: Ctx): Outcome {
  const { bal } = x;
  const assetsKnown = [bal.cash, bal.inventory, bal.receivables, bal.fixed, bal.other].filter((v) => v != null).length;
  if (!assetsKnown) return { ok: false, why: "aucun élément du bilan connu : saisis trésorerie, stock, créances, immobilisations et dettes" };
  const assets = (bal.cash ?? 0) + (bal.inventory ?? 0) + (bal.receivables ?? 0) + (bal.fixed ?? 0) + (bal.other ?? 0);
  const debts = (bal.payables ?? 0) + (bal.debt ?? 0) + (bal.otherDebt ?? 0);
  const heavy = x.base.revenue > 0 && ((bal.inventory ?? 0) + (bal.fixed ?? 0)) / x.base.revenue > 0.25;
  const loss = x.resultNorm != null && x.resultNorm <= 0;
  const weighty = heavy || (x.sector === "hotel" && !!x.i.owns_walls);
  const relevance = 50 + (loss ? 30 : 0) + (weighty ? 20 : 0);
  // Activité rentable et légère en actifs : le bilan borne la valeur par le bas, il ne la fait pas.
  const floor = !loss && !weighty;
  const missing = [bal.fixed == null && "immobilisations", bal.debt == null && "dettes financières", bal.payables == null && "dettes fournisseurs", bal.otherDebt == null && "dettes fiscales et sociales"].filter(Boolean) as string[];
  return { ok: true, relevance, ...(floor ? { weight: 25, floor: true } : {}),
    why: loss ? "sans résultat, le bilan donne la valeur plancher" : weighty ? "stock, immobilisations ou murs pèsent lourd face au chiffre d'affaires : le bilan compte"
      : "valeur plancher : ce que valent les actifs moins les dettes (elle pèse peu dans la moyenne, l'activité vaut par son résultat)",
    run: () => {
      const mid = assets - debts;
      const low = mid - 0.3 * (bal.inventory ?? 0) - 0.1 * (bal.receivables ?? 0);
      const eq = { low, mid, high: mid };
      return { equity: eq, enterprise: { low: eq.low + x.netDebt, mid: eq.mid + x.netDebt, high: eq.high + x.netDebt }, sources: [],
        lines: [`Actifs : ${money(assets, x.currency)} (trésorerie, stock, créances, immobilisations)`, `Dettes : ${money(debts, x.currency)}`,
          `Valeur basse : stock décoté de 30 %, créances de 10 %`],
        hypotheses: ["Valeurs du bilan reprises telles quelles ; ni la marque, ni la clientèle, ni le savoir-faire ne sont comptés.",
          ...(missing.length ? [`Non renseigné, compté pour zéro : ${missing.join(", ")}.`] : [])] };
    } };
}

function parChambre(x: Ctx): Outcome {
  if (x.sector !== "hotel") return { ok: false, why: "méthode propre à l'hôtellerie" };
  const bench = x.b.perRoom;
  if (!bench) return { ok: false, why: "aucun prix par chambre publié pour cette zone" };
  const rooms = num(x.i.rooms);
  if (!rooms || rooms <= 0) return { ok: false, why: "nombre de chambres non renseigné" };
  const forced = num(x.i.multiples?.par_chambre);
  // Les prix publiés portent sur des hôtels vendus avec leurs murs, dans la devise de la source : sans les murs, ou dans
  // une autre devise, ils ne s'appliquent pas tels quels. Le conseiller peut saisir un prix par chambre et sa source.
  if (forced == null && !x.i.owns_walls) return { ok: false, why: "les prix par chambre publiés portent sur des hôtels vendus avec leurs murs" };
  if (forced == null && bench.currency && bench.currency !== x.currency) return { ok: false, why: `prix par chambre publié en ${bench.currency} : saisis-le dans la devise du dossier` };
  const m = forced != null ? { low: forced * 0.85, mid: forced, high: forced * 1.15 } : placed(bench, x.score);
  return { ok: true, relevance: x.i.owns_walls ? 90 : 60,
    why: x.i.owns_walls ? "l'hôtel possède ses murs : le marché raisonne en prix par chambre" : "prix par chambre saisi par le conseiller (à lire avec prudence sans les murs)",
    run: () => {
      const ev = { low: rooms * m.low, mid: rooms * m.mid, high: rooms * m.high };
      return { enterprise: ev, equity: toEquity(ev, x.netDebt), sources: [bench],
        lines: [`${rooms} chambres × ${money(m.mid, x.currency)}`],
        hypotheses: [forced != null ? "Prix par chambre saisi par le conseiller : c'est son hypothèse, à sourcer." : "Prix par chambre des transactions publiées, placé dans la fourchette d'après le dossier.",
          ...(x.i.owns_walls ? [] : ["Ces transactions portent le plus souvent sur des hôtels vendus avec leurs murs."])] };
    } };
}

const METHODS: Record<MethodId, (x: Ctx) => Outcome> = { multiple_resultat: multipleResultat, dcf, actif_net: actifNet, multiple_ca: multipleCa, par_chambre: parChambre };
const ORDER: MethodId[] = ["multiple_resultat", "dcf", "actif_net", "multiple_ca", "par_chambre"];

export function valuate(o: { activity?: string | null; location?: string | null; currency: string; months: MonthValues[]; asOf: string; inputs?: ValuationInputs; bench?: SectorBench }): Valuation | null {
  const sector = sectorOf(o.activity);
  const base = buildBase(o.months, o.asOf, sector);
  if (!base) return null;
  const i = o.inputs ?? {};
  const b = o.bench ?? benchFor(sector);
  // Un exceptionnel est saisi pour son montant constaté sur la période : sur moins de 12 mois, il est retiré AVANT
  // de ramener à 12 (le résultat ramené à 12 le compte déjà 12/n fois). Sur 12 mois, le facteur vaut 1.
  const adj = (i.adjustments ?? []).reduce((s, a) => s + (num(a.amount) ?? 0), 0) * base.resultScale;
  const resultAdjusted = base.result == null ? null : base.result + adj;
  const ownerPay = num(i.owner_pay) ?? 0, marketPay = num(i.owner_market_pay) ?? 0;
  const sde = resultAdjusted == null ? null : resultAdjusted + ownerPay;
  const resultNormalised = sde == null ? null : sde - marketPay;
  const bal = { cash: num(i.balance?.cash) ?? base.cash, inventory: num(i.balance?.inventory) ?? base.inventory, receivables: num(i.balance?.receivables) ?? base.receivables,
    fixed: num(i.balance?.fixed_assets), other: num(i.balance?.other_assets), payables: num(i.balance?.payables) ?? base.payables,
    debt: num(i.balance?.financial_debt), otherDebt: num(i.balance?.other_debt) };
  const netDebt = (bal.debt ?? 0) - (bal.cash ?? 0);
  const marginNorm = resultNormalised != null && base.revenue > 0 ? resultNormalised / base.revenue : null;
  const position = rangePosition(base, i, b, marginNorm);
  const x: Ctx = { sector, base, i, b, location: o.location, currency: o.currency, resultNorm: resultNormalised, sde, netDebt, score: position.score, bal };

  const outcomes = ORDER.map((id) => ({ id, out: METHODS[id](x) }));
  const usable = outcomes.filter((m): m is { id: MethodId; out: Extract<Outcome, { ok: true }> } => m.out.ok);
  const forced = (i.methods ?? []).filter((id) => usable.some((m) => m.id === id));
  const chosen = forced.length
    ? usable.filter((m) => forced.includes(m.id)).slice(0, 3)
    : [...usable].sort((a, c) => c.out.relevance - a.out.relevance).slice(0, 3);
  const rawWeight = (m: (typeof chosen)[number]) => num(i.weights?.[m.id]) ?? m.out.weight ?? m.out.relevance;
  const totalRel = chosen.reduce((s, m) => s + rawWeight(m), 0);
  const methods: MethodResult[] = chosen.map((m) => {
    const w = rawWeight(m) / (totalRel || 1);
    return { id: m.id, label: METHOD_LABELS[m.id], why: m.out.why, weight: w, ...m.out.run() };
  });
  const skipped: Skipped[] = outcomes.filter((m) => !chosen.some((c) => c.id === m.id) && !(m.id === "par_chambre" && sector !== "hotel"))
    .map((m) => ({ id: m.id, label: METHOD_LABELS[m.id], applicable: m.out.ok,
      why: m.out.ok ? "applicable, mais moins parlante ici que les trois retenues" : m.out.why }));

  const wavg = (f: (m: MethodResult) => number) => methods.reduce((s, m) => s + f(m) * m.weight, 0);
  const equity = methods.length ? { low: wavg((m) => m.equity.low), mid: wavg((m) => m.equity.mid), high: wavg((m) => m.equity.high) } : null;
  const enterprise = methods.length ? { low: wavg((m) => m.enterprise.low), mid: wavg((m) => m.enterprise.mid), high: wavg((m) => m.enterprise.high) } : null;
  // Écart entre méthodes : la valeur plancher n'y entre pas (elle est sous les autres par nature), sauf si elle les dépasse.
  const floors = new Set(chosen.filter((m) => m.out.floor).map((m) => m.id));
  const core = methods.filter((m) => !floors.has(m.id)), coreMax = Math.max(...core.map((m) => m.equity.mid));
  const compared = methods.filter((m) => !floors.has(m.id) || m.equity.mid > coreMax);
  const mids = compared.map((m) => m.equity.mid);
  const spread = equity && compared.length > 1 && equity.mid !== 0 ? (Math.max(...mids) - Math.min(...mids)) / Math.abs(equity.mid) : null;
  const above = methods.filter((m) => floors.has(m.id) && core.length > 0 && m.equity.mid > coreMax);

  const warnings: string[] = [];
  if (methods.length < 3) warnings.push(`${methods.length ? `Seulement ${methods.length} méthode${methods.length > 1 ? "s" : ""} possible${methods.length > 1 ? "s" : ""}` : "Aucune méthode possible"} : la règle est d'en croiser trois. Complète ce qui manque aux autres.`);
  if (base.annualised) warnings.push(`${base.months} mois de chiffres, ramenés à 12 : la saisonnalité n'est pas prise en compte.`);
  if (base.validated < base.months) warnings.push(`${base.months - base.validated} mois sur ${base.months} ne sont pas validés : la valorisation repose sur des chiffres non relus.`);
  if (base.trend && base.trend.earlier > 0 && base.trend.recent < base.trend.earlier * 0.75) warnings.push(`La marge baisse : ${pct(base.trend.recent, 1)} sur les 3 derniers mois, contre ${pct(base.trend.earlier, 1)} avant. La valeur suppose que la marge de la période tient : regarde le mois suivant avant de donner un prix.`);
  if (base.missingCosts.length) warnings.push(`Le résultat ne compte jamais ${base.missingCosts.map((c) => (/^[aeiouyhéèêàâîô]/i.test(c) ? `d'${c}` : `de ${c}`)).join(", ni ")} sur la période : vérifie qu'il n'est pas trop beau avant de valoriser.`);
  if (ownerPay === 0 && marketPay === 0) warnings.push("Rémunération du dirigeant non renseignée : si elle n'est pas dans les charges, le résultat est surévalué du coût d'un remplaçant.");
  if (bal.debt == null) warnings.push("Dettes financières non renseignées : la valeur des titres suppose qu'il n'y en a pas.");
  if (above.length) warnings.push("L'actif net dépasse la valeur tirée du résultat : l'activité rapporte moins que ce que valent ses actifs. À regarder avant tout le reste.");
  if (spread != null && spread > 0.5) warnings.push(`Les méthodes divergent de ${pct(spread)} : la fourchette est large, explique l'écart avant de donner un prix.`);
  const d = methods.find((m) => m.id === "dcf");
  if (d?.terminalShare != null && d.terminalShare > 0.75) warnings.push(`${pct(d.terminalShare)} de la valeur des flux actualisés vient de l'après 5 ans : elle repose surtout sur les hypothèses de long terme.`);
  if (equity && equity.mid < 0) warnings.push("La dette dépasse la valeur de l'activité : la valeur des titres ressort négative.");

  return { sector, base, resultAdjusted, resultNormalised, sde, netDebt, position, methods, skipped, equity, enterprise, spread, warnings };
}

export interface Scenario { id: "marge" | "milieu"; label: string; detail: string; equity: Range }
/** Ce qui ferait bouger la valeur : le même calcul, refait avec UNE hypothèse changée (rien n'est estimé à part).
 *  « marge » : un point de marge en plus sur le chiffre d'affaires. « milieu » : le dossier vendu au milieu de la
 *  fourchette du secteur, quand le multiple du résultat retenu en est éloigné. */
export function valuationScenarios(o: Parameters<typeof valuate>[0], v: Valuation): Scenario[] {
  const out: Scenario[] = [], i = o.inputs ?? {};
  if (!v.equity) return out;
  if (v.base.result != null && v.base.revenue > 0) {
    const gain = v.base.revenue * 0.01;
    const w = valuate({ ...o, inputs: { ...i, adjustments: [...(i.adjustments ?? []), { label: "", amount: gain / v.base.resultScale }] } });
    if (w?.equity && r0(w.equity.mid) !== r0(v.equity.mid)) out.push({ id: "marge", label: "Un point de marge en plus",
      detail: `${money(gain, o.currency)} de résultat en plus sur 12 mois, à chiffre d'affaires égal`, equity: w.equity });
  }
  const b = (o.bench ?? benchFor(v.sector)).resultMultiple, used = v.methods.find((m) => m.id === "multiple_resultat")?.multiple;
  if (b && used && Math.abs(used.mid - b.mid) / b.mid > 0.05) {
    const w = valuate({ ...o, inputs: { ...i, multiples: { ...(i.multiples ?? {}), resultat: b.mid } } });
    if (w?.equity) out.push({ id: "milieu", label: "Au milieu de la fourchette du secteur",
      detail: `multiple du résultat de ${mult(b.mid)} au lieu de ${mult(used.mid)}`, equity: w.equity });
  }
  return out;
}

/** Synthèse en clair, à copier dans un mail ou une note. Fait, hypothèse et sources sont distingués. */
export function valuationSummary(v: Valuation, currency: string, name: string, benchDate?: string): string {
  const m = (n: number) => money(n, currency);
  const out: string[] = [`Valorisation de ${name}`, `Base : ${v.base.months} mois, de ${v.base.from.slice(0, 7)} à ${v.base.to.slice(0, 7)}.`, ""];
  if (v.equity) out.push(`Valeur des titres : ${m(v.equity.mid)} (fourchette ${m(v.equity.low)} à ${m(v.equity.high)}).`);
  if (v.enterprise) out.push(`Valeur d'entreprise, avant dette et trésorerie : ${m(v.enterprise.mid)}.`, "");
  // Sur moins de 12 mois, le constaté d'abord (ce que le client retrouve dans ses comptes), puis le ramené à 12 mois.
  const act = baseActuals(v.base);
  out.push("Les faits (12 mois) :", `- Chiffre d'affaires : ${m(v.base.revenue)}${act.revenue != null ? ` (${m(act.revenue)} constatés sur ${act.months} mois, ramenés à 12)` : ""}`);
  if (v.base.result != null) out.push(`- Résultat d'exploitation : ${m(v.base.result)}${act.result != null ? ` (${m(act.result)} constatés sur ${act.resultMonths} mois, ramenés à 12)` : ""}${v.resultNormalised != null && r0(v.resultNormalised) !== r0(v.base.result) ? `, ${m(v.resultNormalised)} après retraitements` : ""}`);
  if (v.base.growth != null) out.push(`- Croissance sur un an : ${v.base.growth >= 0 ? "+" : ""}${pct(v.base.growth)}`);
  out.push("", "Les trois méthodes :");
  for (const x of v.methods) {
    out.push(`- ${x.label} (${weightLabel(x.weight)} du poids) : ${m(x.equity.mid)}, de ${m(x.equity.low)} à ${m(x.equity.high)}. Retenue parce que ${x.why}.`);
    for (const l of x.lines) out.push(`    ${l}`);
    for (const h of x.hypotheses) out.push(`    Hypothèse : ${h}`);
  }
  if (v.warnings.length) out.push("", "À garder en tête :", ...v.warnings.map((w) => `- ${w}`));
  const src = [...new Map(v.methods.flatMap((x) => x.sources).map((s) => [s.url + s.source, s])).values()];
  if (src.length) out.push("", `Repères sectoriels${benchDate ? ` (relevés le ${benchDate})` : ""} :`, ...src.map((s) => `- ${s.source}, ${s.date} : ${s.scope}`));
  return out.join("\n");
}
