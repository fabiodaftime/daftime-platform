// PRÉVISIONNEL PAR DOSSIER — module PUR (aucun accès base), partagé par le cockpit (grille de saisie),
// generate-dashboard (page « Prévisionnel » du rapport) et les tests.
//
// Le prévisionnel est une grille mois × postes, saisie et corrigée à la main. Les postes portent les mêmes
// identifiants que le réalisé (CA, matières, personnel, loyer…) : la comparaison prévu / réalisé est directe.
// Les paliers (résultat, trésorerie projetée) sont RECALCULÉS à partir des postes, jamais saisis.

import { sectorOf, type Sector } from "./sector.ts";
import { type CashEvent, type CashOccurrence, monthlyEffect, occurrences } from "./cashEvents.ts";

export type FcKind = "driver" | "revenue" | "cost" | "result" | "cash_move" | "cash";
export interface ForecastLine {
  id: string; label: string; kind: FcKind;
  variable?: boolean;   // charge qui suit le CA (pré-remplie en % du CA) ; sinon charge fixe (pré-remplie en montant)
  hint?: string;
  match?: RegExp;       // reconnaissance du libellé dans un fichier de prévisionnel importé (français ou anglais)
}
export type MonthValues = Record<string, number>;
/** Valeurs par mois ; la clé est le premier jour du mois (AAAA-MM-01). */
export type ByMonth = Record<string, MonthValues>;

const CASH_LINES: ForecastLine[] = [
  { id: "cash_other", label: "Autres mouvements de trésorerie", kind: "cash_move",
    hint: "Impôts, emprunt, investissements, primes exceptionnelles : en négatif pour une sortie, en positif pour une entrée." },
  { id: "cash_end", label: "Trésorerie fin de mois", kind: "cash" },
];
const RESULT_RE = /operating (result|profit|income)|r[ée]sultat (d['’ ]\s*exploitation|op[ée]rationnel)|\bebitda\b|\bebe\b|exc[ée]dent brut/i;

const RESTAURANT: ForecastLine[] = [
  { id: "covers", label: "Couverts servis", kind: "driver", match: /couverts?\b|\bcovers?\b/i },
  { id: "ca", label: "CA net", kind: "revenue", match: /chiffre d['’ ]affaires|\bca\b|revenue|net sales|ventes|\bsales\b|turnover/i },
  { id: "food_cost", label: "Matières consommées", kind: "cost", variable: true, match: /cost of (goods|sales)|\bcogs\b|mati[eè]res|food cost|consommations?|achats consomm/i },
  { id: "payroll", label: "Personnel", kind: "cost", match: /\bstaff\b|payroll|personnel|salaires?|wages|labou?r|masse salariale/i },
  { id: "delivery_fees", label: "Commissions de livraison", kind: "cost", variable: true, match: /commissions?.*(livraison|delivery|plate?forme?s?)|(livraison|delivery|plate?forme?s?).*commissions?/i },
  { id: "payment_fees", label: "Frais de paiement", kind: "cost", variable: true, match: /payment fees|frais (de |d['’])?(paiement|encaissement|mon[ée]tique|bancaires)|card fees|merchant fees/i },
  { id: "energy", label: "Énergie & fluides", kind: "cost", match: /utilities|[ée]nergie|[ée]lectricit|electricity|\bgaz\b|\bgas\b|fluides/i },
  { id: "marketing", label: "Marketing & communication", kind: "cost", match: /marketing|publicit|advertis|communication/i },
  { id: "other_opex", label: "Autres charges d'exploitation", kind: "cost", match: /other (operating )?(expenses|costs|charges)|autres (charges|frais)|frais g[ée]n[ée]raux|overheads?/i },
  { id: "rent", label: "Loyer & charges d'occupation", kind: "cost", match: /\brent\b|loyer|occupation|management fee|\bbail\b/i },
  { id: "ebitda", label: "Résultat d'exploitation", kind: "result" },
  ...CASH_LINES,
];
const ECOMMERCE: ForecastLine[] = [
  { id: "orders", label: "Commandes", kind: "driver", match: /commandes?\b|\borders?\b/i },
  { id: "ca", label: "CA net", kind: "revenue", match: /chiffre d['’ ]affaires|\bca\b|revenue|net sales|ventes|\bsales\b|turnover/i },
  { id: "cogs", label: "Coût des marchandises", kind: "cost", variable: true, match: /cost of (goods|sales)|\bcogs\b|marchandises|co[uû]t (des )?produits|achats/i },
  { id: "shipping_cost", label: "Logistique & livraison", kind: "cost", variable: true, match: /shipping|logisti|exp[ée]dition|livraison|transport|fulfil/i },
  { id: "payment_fees", label: "Frais de paiement", kind: "cost", variable: true, match: /payment fees|frais (de |d['’])?(paiement|encaissement|bancaires)|merchant fees/i },
  { id: "ads_total", label: "Publicité", kind: "cost", variable: true, match: /\bads?\b|publicit|advertis|acquisition|marketing/i },
  { id: "cm3", label: "Marge après pub (CM3)", kind: "result" },
  ...CASH_LINES,
];
const GENERIC: ForecastLine[] = [
  { id: "ca", label: "CA net", kind: "revenue", match: /chiffre d['’ ]affaires|\bca\b|revenue|net sales|ventes|\bsales\b|turnover|honoraires/i },
  { id: "cogs", label: "Achats & sous-traitance", kind: "cost", variable: true, match: /cost of (goods|sales)|\bcogs\b|achats|sous-traitance|subcontract/i },
  { id: "payroll", label: "Personnel", kind: "cost", match: /\bstaff\b|payroll|personnel|salaires?|wages|masse salariale/i },
  { id: "rent", label: "Loyer", kind: "cost", match: /\brent\b|loyer|\bbail\b/i },
  { id: "other_opex", label: "Autres charges", kind: "cost", match: /other (operating )?(expenses|costs|charges)|autres (charges|frais)|frais g[ée]n[ée]raux|overheads?/i },
  { id: "ebitda", label: "Résultat d'exploitation", kind: "result" },
  ...CASH_LINES,
];

/** Postes du prévisionnel selon le secteur du dossier (slug d'activité ou secteur déjà résolu). */
export function forecastLines(activity?: string | null): ForecastLine[] {
  const s: Sector = sectorOf(activity);
  return s === "restaurant" ? RESTAURANT : s === "ecommerce" ? ECOMMERCE : GENERIC;
}
export const resultLine = (lines: ForecastLine[]) => lines.find((l) => l.kind === "result")!;
/** Postes que le conseiller saisit (tout sauf les paliers calculés). */
export const inputLines = (lines: ForecastLine[]) => lines.filter((l) => l.kind !== "result" && l.kind !== "cash");

// ---------- mois ----------
export const monthKey = (p: string) => `${p.slice(0, 7)}-01`;
export const shiftMonth = (p: string, k: number) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1 + k, 1)).toISOString().slice(0, 10);
export const monthRange = (start: string, n: number) => Array.from({ length: n }, (_, i) => shiftMonth(monthKey(start), i));
export const monthShort = (p: string) => { try { return new Date(p).toLocaleDateString("fr-FR", { month: "short", year: "2-digit", timeZone: "UTC" }); } catch { return p.slice(0, 7); } };

const num = (x: unknown): x is number => typeof x === "number" && isFinite(x);
const endOfMonth = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10);
const r0 = (x: number) => Math.round(x);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Résultat prévu d'un mois : CA moins les charges saisies. Null tant que le CA n'est pas saisi. */
export function resultOf(lines: ForecastLine[], v: MonthValues | undefined): number | null {
  if (!v || !num(v.ca)) return null;
  return r0(v.ca - sum(lines.filter((l) => l.kind === "cost").map((l) => (num(v[l.id]) ? v[l.id] : 0))));
}
/** Résultat réalisé : celui du moteur s'il est connu (il fait foi), sinon CA moins les charges lues. */
export function actualResultOf(lines: ForecastLine[], v: MonthValues | undefined): number | null {
  const id = resultLine(lines).id;
  if (v && num(v[id])) return v[id];
  return v && lines.some((l) => l.kind === "cost" && num(v[l.id])) ? resultOf(lines, v) : null;
}
/** Ne garde que les postes saisissables, en nombres finis (ce qui est enregistré en base). */
export function cleanValues(lines: ForecastLine[], v: Record<string, unknown> | undefined): MonthValues {
  const out: MonthValues = {};
  for (const l of inputLines(lines)) { const x = v?.[l.id]; if (num(x)) out[l.id] = Math.round(x * 100) / 100; }
  return out;
}

// ---------- pré-remplissage depuis l'historique ----------
/** Les charges variables suivent le CA (même part du CA que sur les derniers mois) ; les charges fixes sont
 *  reconduites à leur moyenne. `growthPct` s'applique au CA (et aux volumes) par rapport à cette moyenne. */
export function seedFromHistory(lines: ForecastLine[], actuals: ByMonth, months: string[], opts: { growthPct?: number; base?: number } = {}): ByMonth {
  const base = Object.keys(actuals).filter((p) => num(actuals[p]?.ca) && actuals[p].ca > 0).sort().slice(-(opts.base ?? 3)).map((p) => actuals[p]);
  if (!base.length) return {};
  const g = 1 + (opts.growthPct ?? 0) / 100;
  const caSum = sum(base.map((m) => m.ca));
  const round = (x: number, step: number) => Math.round(x / step) * step;
  const mean = (id: string) => { const xs = base.map((m) => m[id]).filter(num); return xs.length ? sum(xs) / xs.length : null; };
  const ca = round((caSum / base.length) * g, 100);
  const out: ByMonth = {};
  for (const p of months) {
    const v: MonthValues = {};
    for (const l of inputLines(lines)) {
      if (l.kind === "revenue") v[l.id] = ca;
      else if (l.kind === "driver") { const m = mean(l.id); if (m != null) v[l.id] = Math.round(m * g); }
      else if (l.kind === "cost") {
        const m = mean(l.id);
        if (m == null) continue;
        // Part du CA calculée sur les seuls mois où le poste est lu (un mois sans la pièce ne tire pas le ratio vers zéro).
        const withLine = base.filter((b) => num(b[l.id]));
        v[l.id] = l.variable ? round(ca * (sum(withLine.map((b) => b[l.id])) / sum(withLine.map((b) => b.ca))), 100) : round(m, 100);
      }
    }
    out[monthKey(p)] = v;
  }
  return out;
}

// ---------- import d'un fichier de prévisionnel (grille postes × mois) ----------
export const MONTH_NAMES: [RegExp, number][] = [
  [/^jan/i, 1], [/^(f[ée]v|feb)/i, 2], [/^mar/i, 3], [/^(avr|apr)/i, 4], [/^(mai|may)/i, 5], [/^(juin|jun)/i, 6],
  [/^(juil|jul)/i, 7], [/^(ao[uû]|aug)/i, 8], [/^sep/i, 9], [/^oct/i, 10], [/^nov/i, 11], [/^d[ée]c/i, 12],
];
const pad = (n: number) => String(n).padStart(2, "0");
/** Une en-tête de colonne qui désigne un mois (« Apr 2026 », « avr. 26 », « 2026-04 », « 04/2026 », date) → AAAA-MM-01. */
export function monthOfCell(c: unknown): string | null {
  // Date de tableur : minuit dans le fuseau du poste → décalée de 12 h pour retomber sur le bon jour en UTC.
  if (c instanceof Date && !isNaN(c.getTime())) { const d = new Date(c.getTime() + 12 * 3600e3); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-01`; }
  if (typeof c !== "string") return null;
  const s = c.trim();
  // Année plausible exigée : un montant à décimales (« 1212.02 », « 9697.6 ») a la forme « AAAA.MM » et serait pris
  // pour le mois de février 1212 (vu le 30 déc. 2026 sur un compte de résultat à un mois par ligne).
  const year = (y: number) => y >= 2000 && y <= 2100;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/);
  if (m && year(+m[1]) && +m[2] >= 1 && +m[2] <= 12) return `${m[1]}-${pad(+m[2])}-01`;
  m = s.match(/^(\d{1,2})[-/.](\d{4})$/);
  if (m && year(+m[2]) && +m[1] >= 1 && +m[1] <= 12) return `${m[2]}-${pad(+m[1])}-01`;
  m = s.match(/^([A-Za-zéûÉÛ]{3,9})\.?[\s\-']+(\d{2}|\d{4})$/);
  if (m) {
    const mo = MONTH_NAMES.find(([re]) => re.test(m![1]))?.[1];
    const y = m[2].length === 2 ? 2000 + +m[2] : +m[2];
    if (mo && year(y)) return `${y}-${pad(mo)}-01`;
  }
  return null;
}
const cellNumber = (c: unknown): number | null => {
  if (num(c)) return c;
  if (typeof c !== "string") return null;
  const s = c.replace(/[\s']/g, "").replace(/[^\d,.\-()]/g, "");
  if (!/\d/.test(s)) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith("-");
  const body = s.replace(/[()-]/g, "");
  const n = Number(/,\d{1,2}$/.test(body) ? body.replace(/\./g, "").replace(",", ".") : body.replace(/,/g, ""));
  return isFinite(n) ? (neg ? -n : n) : null;
};

export interface ParsedForecast {
  months: ByMonth;
  matched: { label: string; id: string }[];   // lignes du fichier reconnues, et le poste où elles vont
  ignored: string[];                          // lignes chiffrées non reconnues (à reporter à la main si besoin)
  fileResult: Record<string, number>;         // résultat écrit dans le fichier, pour contrôle
}
/** Lit une feuille « postes en lignes, mois en colonnes ». Les charges sont prises en valeur absolue ; plusieurs
 *  lignes du même poste s'additionnent (deux lignes de personnel), sauf le CA et les volumes (première ligne lue,
 *  pour ne pas compter un sous-total deux fois). Le résultat du fichier n'est jamais importé : il est recalculé. */
export function parseForecastSheet(rows: unknown[][], lines: ForecastLine[]): ParsedForecast {
  const out: ParsedForecast = { months: {}, matched: [], ignored: [], fileResult: {} };
  let header = -1, cols: { i: number; p: string }[] = [];
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const c = (rows[r] ?? []).map((x, i) => ({ i, p: monthOfCell(x) })).filter((x): x is { i: number; p: string } => !!x.p);
    if (c.length >= 3 && c.length > cols.length) { header = r; cols = c; }
  }
  if (header < 0) return out;
  const firstCol = cols[0].i;
  // Ordre de reconnaissance : les charges d'abord (« commissions de livraison » avant « ventes »), le CA en dernier.
  const order = [...lines.filter((l) => l.kind === "cost"), ...lines.filter((l) => l.kind === "driver"), ...lines.filter((l) => l.kind === "revenue")].filter((l) => l.match);
  const seen = new Set<string>();
  for (let r = header + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const label = row.slice(0, firstCol).find((x) => typeof x === "string" && x.trim())?.toString().trim();
    if (!label) continue;
    const vals = cols.map((c) => ({ p: c.p, v: cellNumber(row[c.i]) })).filter((x): x is { p: string; v: number } => x.v != null);
    if (!vals.length) continue;
    if (RESULT_RE.test(label)) { for (const { p, v } of vals) out.fileResult[p] ??= v; continue; }
    const line = order.find((l) => l.match!.test(label));
    if (!line) { out.ignored.push(label); continue; }
    const additive = line.kind === "cost";
    if (!additive && seen.has(line.id)) { out.ignored.push(label); continue; }
    seen.add(line.id);
    out.matched.push({ label, id: line.id });
    for (const { p, v } of vals) {
      const m = (out.months[p] ??= {});
      const x = line.kind === "cost" ? Math.abs(v) : v;
      m[line.id] = additive ? (m[line.id] ?? 0) + x : x;
    }
  }
  return out;
}

// ---------- vue du rapport : prévu face au réalisé, atterrissage, trésorerie projetée ----------
export interface FcRow { id: string; label: string; kind: FcKind; forecast: number | null; actual: number | null; gap: number | null; gap_pct: number | null; good: boolean | null }
export interface ForecastView {
  result_id: string;
  months: string[]; labels: string[];                 // exercice affiché (12 mois)
  lines: { id: string; label: string; kind: FcKind }[];
  forecast: Record<string, (number | null)[]>;        // par poste, mois par mois (résultat et trésorerie compris)
  actual: Record<string, (number | null)[]>;
  month: { period: string; rows: FcRow[] } | null;    // le mois du rapport
  cumul: { from: string; to: string; n: number; rows: FcRow[] } | null; // mois à la fois prévus et réalisés
  landing: { ca: { forecast: number; landing: number }; result: { forecast: number; landing: number }; actual_months: number; total_months: number } | null;
  cash: { labels: string[]; actual: (number | null)[]; projected: (number | null)[]; low: { period: string; value: number } | null;
    events?: CashOccurrence[] } | null;   // échéances notées au dossier, comptées dans la projection
}

const rowOf = (l: ForecastLine, f: number | null, a: number | null): FcRow => {
  const gap = f != null && a != null ? r0(a - f) : null;
  const up = l.kind === "cost" ? false : l.kind === "cash_move" ? null : true; // sens favorable d'un écart positif
  return { id: l.id, label: l.label, kind: l.kind, forecast: f, actual: a, gap,
    gap_pct: gap != null && f ? Math.round((gap / Math.abs(f)) * 1000) / 10 : null,
    good: gap == null || gap === 0 || up == null ? null : (gap > 0) === up };
};

/** Construit la vue du rapport. Null si aucun mois n'est prévu. L'exercice affiché commence au mois de l'année où
 *  commence le prévisionnel (avril pour un exercice avril-mars) et contient le mois du rapport quand c'est possible. */
export function forecastView(inp: { lines: ForecastLine[]; forecast: ByMonth; actuals: ByMonth; period: string; events?: CashEvent[] }): ForecastView | null {
  const { lines } = inp;
  const period = monthKey(inp.period);
  const fc: ByMonth = {};
  for (const [p, v] of Object.entries(inp.forecast)) { const c = cleanValues(lines, v); if (Object.keys(c).length) fc[monthKey(p)] = c; }
  const fMonths = Object.keys(fc).sort();
  if (!fMonths.length) return null;
  const actuals: ByMonth = {};
  for (const [p, v] of Object.entries(inp.actuals)) if (monthKey(p) <= period) actuals[monthKey(p)] = v;

  // Exercice : 12 mois à partir du mois de début du prévisionnel, calé sur celui qui contient le mois du rapport.
  let start = fMonths[0];
  while (shiftMonth(start, 12) <= period) start = shiftMonth(start, 12);
  if (start > fMonths[fMonths.length - 1]) start = fMonths[0];
  const months = monthRange(start, 12);
  const resId = resultLine(lines).id;
  const shown = lines.filter((l) => l.kind !== "cash" && (l.kind === "result" || months.some((p) => num(fc[p]?.[l.id]) || num(actuals[p]?.[l.id]))));

  const fVal = (id: string, p: string): number | null => (id === resId ? resultOf(lines, fc[p]) : num(fc[p]?.[id]) ? fc[p][id] : null);
  const aVal = (id: string, p: string): number | null => (id === resId ? actualResultOf(lines, actuals[p]) : num(actuals[p]?.[id]) ? actuals[p][id] : null);
  const forecast: Record<string, (number | null)[]> = {}, actual: Record<string, (number | null)[]> = {};
  for (const l of shown) { forecast[l.id] = months.map((p) => fVal(l.id, p)); actual[l.id] = months.map((p) => aVal(l.id, p)); }

  const compared = shown.filter((l) => l.kind !== "cash_move");
  const month = fc[period] && actuals[period] ? { period, rows: compared.map((l) => rowOf(l, fVal(l.id, period), aVal(l.id, period))).filter((r) => r.forecast != null || r.actual != null) } : null;
  // Cumul : uniquement les mois à la fois prévus et réalisés, poste par poste comparables.
  const both = months.filter((p) => fc[p] && actuals[p] && num(actuals[p].ca));
  const tot = (get: (id: string, p: string) => number | null, id: string, ps: string[]) => { const xs = ps.map((p) => get(id, p)); return xs.some((x) => x != null) ? r0(sum(xs.map((x) => x ?? 0))) : null; };
  const cumul = both.length >= 2 ? { from: both[0], to: both[both.length - 1], n: both.length,
    rows: compared.map((l) => rowOf(l, tot(fVal, l.id, both), tot(aVal, l.id, both))).filter((r) => r.forecast != null || r.actual != null) } : null;

  // Atterrissage : réalisé sur les mois clos, prévu sur les mois restants.
  const real = (p: string) => !!actuals[p] && num(actuals[p].ca);
  const land = (id: string) => {
    const f = months.map((p) => fVal(id, p)), mix = months.map((p) => (real(p) ? aVal(id, p) : fVal(id, p)));
    return f.every((x) => x != null) && mix.every((x) => x != null) ? { forecast: r0(sum(f as number[])), landing: r0(sum(mix as number[])) } : null;
  };
  const lca = land("ca"), lres = land(resId);
  const landing = lca && lres ? { ca: lca, result: lres, actual_months: months.filter(real).length, total_months: months.length } : null;

  // Trésorerie projetée : dernière trésorerie réalisée, puis résultat prévu, autres mouvements saisis et échéances
  // notées au dossier (loyer annuel, impôt, matériel…), mois après mois.
  const events = inp.events ?? [];
  let cash: ForecastView["cash"] = null;
  const base = Object.keys(actuals).filter((p) => num(actuals[p]?.cash_end)).sort().pop();
  // Point de départ : dans l'exercice affiché, ou le mois juste avant son début (prévisionnel qui commence le mois suivant).
  const from = base && months.includes(base) ? months.indexOf(base) : base && shiftMonth(base, 1) === months[0] ? -1 : null;
  if (base && from != null) {
    const act = months.map((p) => (num(actuals[p]?.cash_end) ? actuals[p].cash_end : null));
    const proj: (number | null)[] = months.map(() => null);
    let run = actuals[base].cash_end, low: { period: string; value: number } | null = null, any = false, lastProj = from;
    if (from >= 0) proj[from] = run;
    for (let i = from + 1; i < months.length; i++) {
      const res = resultOf(lines, fc[months[i]]);
      if (res == null) break;
      run = r0(run + res + (num(fc[months[i]].cash_other) ? fc[months[i]].cash_other : 0) + monthlyEffect(events, months[i]));
      proj[i] = run; any = true; lastProj = i;
      if (!low || run < low.value) low = { period: months[i], value: run };
    }
    const noted = any && events.length ? occurrences(events, months[from + 1], endOfMonth(months[lastProj])) : [];
    if (any) cash = { labels: months.map(monthShort), actual: act, projected: proj, low, ...(noted.length ? { events: noted } : {}) };
  }
  return { result_id: resId, months, labels: months.map(monthShort), lines: shown.map(({ id, label, kind }) => ({ id, label, kind })), forecast, actual, month, cumul, landing, cash };
}

/** Trésorerie projetée de la grille de saisie (cockpit) : même calcul que le rapport, sur les mois affichés. */
export function projectCash(lines: ForecastLine[], months: string[], fc: ByMonth, actuals: ByMonth, events: CashEvent[] = []): (number | null)[] {
  const out: (number | null)[] = months.map(() => null);
  let run: number | null = null;
  months.forEach((p, i) => {
    if (num(actuals[p]?.cash_end)) { run = actuals[p].cash_end; out[i] = run; return; }
    const res = resultOf(lines, fc[p]);
    if (run == null || res == null) { run = null; return; }
    run = r0(run + res + (num(fc[p]?.cash_other) ? fc[p].cash_other : 0) + monthlyEffect(events, p));
    out[i] = run;
  });
  return out;
}

// ---------- le prévisionnel dans le rapport ----------
export const FORECAST_PAGE = "Prévisionnel";
type PlanPage = { key?: string; title: string; widgets: { type: string }[] };

/** Mois réalisés à partir des données standardisées (id du poste → montant). */
export function actualsFromStandardized(rows: { period: string; data: unknown }[]): ByMonth {
  const out: ByMonth = {};
  for (const r of rows) {
    const m: MonthValues = {};
    for (const s of ((r.data as { sections?: { rows?: { id?: string; value?: unknown }[] }[] })?.sections ?? []))
      for (const x of s.rows ?? []) if (x.id && num(x.value)) m[x.id] = x.value as number;
    if (Object.keys(m).length) out[monthKey(r.period)] = m;
  }
  return out;
}

/** Pose (ou retire) le prévisionnel dans un plan de rapport : page « Prévisionnel » juste avant « Les chiffres », et la
 *  trésorerie projetée sur la page Trésorerie. Repart toujours d'un plan nettoyé : sans prévisionnel, rien ne reste. */
export function applyForecast<P extends { pages: PlanPage[] }>(plan: P, view: ForecastView | null | undefined): P {
  const pages: PlanPage[] = plan.pages.filter((p) => p.title !== FORECAST_PAGE)
    .map((p) => ({ ...p, widgets: p.widgets.filter((w) => !w.type.startsWith("forecast_")) }));
  if (view) {
    const widgets: { type: string; metrics?: string[] }[] = [
      { type: "forecast_kpis" },
      { type: "forecast_chart", metrics: ["ca"] },
      { type: "forecast_chart", metrics: ["result"] },
      ...(view.month || view.cumul ? [{ type: "forecast_table" }] : []),
      ...(view.cash ? [{ type: "forecast_cash" }] : []),
      { type: "forecast_plan" },
    ];
    const at = pages.findIndex((p) => p.title === "Les chiffres");
    pages.splice(at >= 0 ? at : pages.length, 0, { key: "previsionnel", title: FORECAST_PAGE, widgets });
    const tp = view.cash ? pages.find((p) => p.title !== FORECAST_PAGE && /tr[ée]so|cash/i.test(p.title)) : undefined;
    if (tp) {
      const after = Math.max(tp.widgets.findIndex((w) => w.type === "cash_forecast"), tp.widgets.findIndex((w) => w.type === "cash_cover"), tp.widgets.findIndex((w) => w.type === "kpi_row"));
      tp.widgets.splice(after + 1, 0, { type: "forecast_cash" });
    }
  }
  return { ...plan, pages };
}
