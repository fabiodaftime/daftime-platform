// VUE D'ANNÉE — module PUR. Douze mois d'un dossier (ou d'un groupe) côte à côte, et le total de l'année.
//
// Le total n'est jamais une somme de ratios : les postes LUS de chaque mois sont additionnés, puis les marges, taux et
// ratios sont recalculés sur le total par le catalogue du secteur (même règle que la consolidation d'un groupe).
//  - un flux (montant, volume) s'additionne sur les mois ;
//  - un niveau à une date (trésorerie de fin, stock, créances, nombre de chambres) prend la valeur du dernier mois,
//    la trésorerie de début celle du premier ;
//  - un taux saisi ou une durée ne se reporte pas.
// Les « faits de l'année » suivent l'ordre de la doctrine : gagne-t-on de l'argent, l'acquisition est-elle rentable,
// la saisonnalité, la trésorerie. Ce sont des faits calculés, sans IA.

import { buildStandardized, type Catalog } from "./templates.ts";
import type { Row } from "./proof.ts";

const MONTHS_FR = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

// Niveaux à une date : valeur du dernier mois connu de la période.
const LAST = new Set(["cash_end", "inventory_value", "receivables", "payables", "psp_balance", "total_customers", "rooms", "seats", "headcount"]);
const FIRST = new Set(["cash_start"]);
const SKIP = new Set(["avg_lifespan_months", "repeat_60d", "orders_60d"]);

export interface YearMonthInput { period: string; data: { sections?: { rows?: Row[] }[]; meta?: { validated?: boolean }; breakdowns?: Record<string, { rows?: { label: string; values?: Record<string, number> }[] }> } | null }
export interface YearLine { id: string; label: string; unit: string; derived: boolean; total: number | null; share: number | null; months: (number | null)[] }
export interface YearSection { key: string; label: string; lines: YearLine[] }
export interface YearEntity { name: string; ca: number; share: number | null; cm3: number | null; cm3_rate: number | null; mer: number | null; breakeven: number | null; ebitda: number | null }
export interface YearView {
  periods: string[];               // les mois de la fenêtre, du plus ancien au plus récent (mois absents compris)
  present: number; validated: number; missing: string[];
  sections: YearSection[];
  total: Record<string, number>;
  facts: string[];
  entities: YearEntity[];          // dossier « groupe » : ce que chaque dossier apporte sur l'année
}

const monthIndex = (p: string) => Number(p.slice(0, 4)) * 12 + Number(p.slice(5, 7)) - 1;
const periodOf = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`;
const flatOf = (d: YearMonthInput["data"]): Record<string, number> => {
  const o: Record<string, number> = {};
  for (const s of d?.sections ?? []) for (const r of s.rows ?? []) if (r.id && typeof r.value === "number" && isFinite(r.value)) o[r.id] = r.value;
  return o;
};
const SHORT_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
/** « janv. 25 » : en-tête de colonne. */
export const monthShort = (p: string) => `${SHORT_FR[Number(p.slice(5, 7)) - 1] ?? p.slice(5, 7)} ${p.slice(2, 4)}`;
export const monthName = (p: string) => `${MONTHS_FR[Number(p.slice(5, 7)) - 1] ?? p.slice(5, 7)} ${p.slice(0, 4)}`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => Math.round(n).toLocaleString("fr-FR");
const pct = (n: number, d = 0) => `${n.toFixed(d).replace(".", ",")} %`;

export function buildYear(cat: Catalog, currency: string, all: YearMonthInput[], asOf: string, span = 12): YearView | null {
  const end = monthIndex(asOf);
  const periods = Array.from({ length: span }, (_, k) => periodOf(end - span + 1 + k));
  const byPeriod = new Map(all.map((m) => [m.period.slice(0, 7), m]));
  const months = periods.map((p) => byPeriod.get(p.slice(0, 7)) ?? null);
  const flats = months.map((m) => (m ? flatOf(m.data) : null));
  const present = flats.filter((f) => f && Object.keys(f).length).length;
  if (!present) return null;

  const unitOf = new Map(cat.lines.map((l) => [l.id, l.unit ?? ""]));
  const sums: Record<string, number> = {};
  for (const l of cat.lines) {
    if (l.formula || SKIP.has(l.id)) continue;
    const unit = unitOf.get(l.id);
    if (unit !== "CUR" && unit !== "") continue;
    const vals = flats.map((f) => (f && typeof f[l.id] === "number" ? f[l.id] : null));
    const known = vals.filter((v): v is number => v != null);
    if (!known.length) continue;
    sums[l.id] = round2(FIRST.has(l.id) ? known[0] : LAST.has(l.id) ? known[known.length - 1] : known.reduce((s, v) => s + v, 0));
  }
  const built = buildStandardized(cat, sums, {}, currency).data as { sections: { key: string; label: string; rows: (Row & { derived?: boolean })[] }[] };
  const total: Record<string, number> = {};
  for (const s of built.sections) for (const r of s.rows) if (typeof r.value === "number") total[r.id] = r.value;

  const ca = total.ca;
  const sections: YearSection[] = cat.sections.map((sec) => ({
    key: sec.key, label: sec.label,
    lines: cat.lines.filter((l) => l.section === sec.key && (total[l.id] != null || flats.some((f) => f && f[l.id] != null))).map((l) => {
      const unit = l.unit === "CUR" ? currency : (l.unit ?? "");
      return { id: l.id, label: l.label, unit, derived: !!l.formula, total: total[l.id] ?? null,
        share: l.unit === "CUR" && ca > 0 && total[l.id] != null && l.id !== "ca" ? round2((total[l.id] / ca) * 100) : null,
        months: flats.map((f) => (f && typeof f[l.id] === "number" ? f[l.id] : null)) };
    }),
  })).filter((s) => s.lines.length);

  // Groupe : chaque dossier sur l'année (montants additionnés, ratios recalculés).
  const ent = new Map<string, Record<string, number>>();
  for (const m of months) for (const r of m?.data?.breakdowns?.by_entity?.rows ?? []) {
    if (r.label === "Total du groupe") continue;
    const acc = ent.get(r.label) ?? {};
    for (const k of ["ca", "cm2", "cm3", "ads_total", "ebitda"]) if (typeof r.values?.[k] === "number") acc[k] = (acc[k] ?? 0) + r.values[k];
    ent.set(r.label, acc);
  }
  const entities: YearEntity[] = [...ent.entries()].map(([name, a]) => ({
    name, ca: round2(a.ca ?? 0), share: ca > 0 && a.ca != null ? round2((a.ca / ca) * 100) : null,
    cm3: a.cm3 != null ? round2(a.cm3) : null, cm3_rate: a.cm3 != null && a.ca ? round2((a.cm3 / a.ca) * 100) : null,
    mer: a.ads_total ? round2((a.ca ?? 0) / a.ads_total) : null, breakeven: a.cm2 != null && a.cm2 > 0 && a.ca ? round2(a.ca / a.cm2) : null,
    ebitda: a.ebitda != null ? round2(a.ebitda) : null,
  })).sort((x, y) => y.ca - x.ca);

  return { periods, present, validated: months.filter((m) => m?.data?.meta?.validated).length,
    missing: periods.filter((_, k) => !flats[k] || !Object.keys(flats[k]!).length), sections, total,
    facts: yearFacts(cat, currency, periods, flats, total, entities), entities };
}

/** Faits de l'année, dans l'ordre de la doctrine. Une ligne chacun, des chiffres constatés seulement. */
export function yearFacts(cat: Catalog, currency: string, periods: string[], flats: (Record<string, number> | null)[], total: Record<string, number>, entities: YearEntity[] = []): string[] {
  const out: string[] = [];
  const labelOf = new Map(cat.lines.map((l) => [l.id, l.label]));
  const series = (id: string) => flats.map((f, k) => ({ p: periods[k], v: f && typeof f[id] === "number" ? f[id] : null })).filter((x): x is { p: string; v: number } => x.v != null);
  const ca = total.ca;
  const n = flats.filter((f) => f && typeof f.ca === "number").length;
  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

  // 1. Gagne-t-on de l'argent ? La marge après pub (e-commerce), sinon le résultat d'exploitation.
  const marginId = total.cm3 != null ? "cm3" : total.ebitda != null ? "ebitda" : total.resultat_exploitation != null ? "resultat_exploitation" : null;
  if (marginId && ca > 0) {
    const s = series(marginId), red = s.filter((x) => x.v < 0);
    out.push(`Sur ${n} mois, ${fmt(ca)} ${currency} de CA net laissent ${fmt(total[marginId])} ${currency} de ${lower(labelOf.get(marginId) ?? marginId)}, soit ${pct((total[marginId] / ca) * 100, 1)} du CA${red.length ? ` ; ${red.length} mois dans le rouge (${red.map((x) => monthName(x.p)).join(", ")})` : " ; aucun mois dans le rouge"}.`);
  }
  if (marginId === "cm3" && total.ebitda != null && ca > 0)
    out.push(`Après les charges fixes, il reste ${fmt(total.ebitda)} ${currency} sur l'année (${pct((total.ebitda / ca) * 100, 1)} du CA).`);
  // Groupe : un dossier qui perd de l'argent derrière un total positif.
  const losing = entities.filter((e) => e.cm3 != null && e.cm3 < 0);
  if (losing.length) out.push(`${losing.map((e) => `${e.name} (${fmt(e.cm3!)} ${currency})`).join(", ")} : marge après pub négative sur l'année, cachée par le total du groupe.`);

  // 2. L'acquisition est-elle rentable ? MER de l'année contre le point mort de l'année, et mois par mois.
  if (total.mer != null && total.breakeven_roas != null) {
    const below = flats.map((f, k) => ({ p: periods[k], f })).filter((x) => x.f && typeof x.f.mer === "number" && typeof x.f.breakeven_roas === "number" && x.f.mer < x.f.breakeven_roas);
    out.push(`Publicité : 1 ${currency} dépensé a rapporté ${String(total.mer).replace(".", ",")} ${currency} de CA sur l'année, pour un point mort à ${String(total.breakeven_roas).replace(".", ",")}${below.length ? ` ; sous le point mort ${below.length} mois (${below.map((x) => monthName(x.p)).join(", ")})` : " ; au-dessus du point mort chaque mois"}.`);
  }

  // 3. Saisonnalité : meilleur et moins bon mois, poids des trois meilleurs.
  const cas = series("ca");
  if (cas.length >= 6 && ca > 0) {
    const sorted = [...cas].sort((a, b) => b.v - a.v), best = sorted[0], worst = sorted[sorted.length - 1];
    const top3 = sorted.slice(0, 3).reduce((s, x) => s + x.v, 0);
    out.push(`Saisonnalité : ${monthName(best.p)} est le meilleur mois (${fmt(best.v)} ${currency}), ${monthName(worst.p)} le moins bon (${fmt(worst.v)} ${currency}) ; les trois meilleurs mois font ${pct((top3 / ca) * 100)} du CA.`);
  }

  // 4. Trésorerie : d'où à où, et le point bas des fins de mois.
  const cash = series("cash_end");
  if (cash.length >= 2) {
    const low = [...cash].sort((a, b) => a.v - b.v)[0], first = cash[0], last = cash[cash.length - 1];
    out.push(`Trésorerie : ${fmt(first.v)} ${currency} fin ${monthName(first.p)}, ${fmt(last.v)} ${currency} fin ${monthName(last.p)} ; point bas à ${fmt(low.v)} ${currency} fin ${monthName(low.p)}.`);
  }
  return out;
}

/** Tableau de l'année en texte tabulé (à coller dans un tableur). */
export function yearTsv(v: YearView): string {
  const head = ["Poste", "Unité", ...v.periods.map(monthName), "Année", "% du CA"].join("\t");
  const cell = (n: number | null) => (n == null ? "" : String(n).replace(".", ","));
  const lines = v.sections.flatMap((s) => [s.label, ...s.lines.map((l) => [l.label, l.unit, ...l.months.map(cell), cell(l.total), cell(l.share)].join("\t"))]);
  return [head, ...lines].join("\n");
}
