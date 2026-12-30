// PORTRAIT DU DOSSIER POUR LA VALORISATION — module PUR (aucun accès base). Ce qui rend la présentation propre à un
// SECTEUR et à une SOCIÉTÉ : les mois de l'activité, où part le chiffre d'affaires (la cascade du secteur), les
// chiffres que le métier regarde, ce qu'un repreneur regarde dans ce secteur, et, pour un groupe, ses dossiers.
// Méthode : docs/Doctrine_Valorisation_Daftime.md, section 11.
//
// Rien n'est estimé ici : chaque chiffre est une somme ou un rapport des mois du dossier, sur la même période que la
// valorisation (ValuationBase). Un repère de marché vient de valuationBenchmarks.ts (publié, sourcé) ou de
// benchmarks.ts (repères de pilotage du métier). Un chiffre qui manque dans le dossier ne s'affiche pas.

import { effectiveBench } from "./benchmarks.ts";
import type { Sector } from "./sector.ts";
import { resultOfMonth, type MonthValues, type Valuation, type ValuationInputs } from "./valuation.ts";
import type { SectorBench } from "./valuationBenchmarks.ts";

/** Les mots du secteur, côté client (tutoiement, pas de sigle). */
export interface SectorWords { label: string; a: string; yours: string; member: string; members: string }
const WORDS: Record<Sector, SectorWords> = {
  ecommerce: { label: "E-commerce", a: "une boutique en ligne", yours: "ta boutique", member: "shop", members: "shops" },
  restaurant: { label: "Restauration", a: "un restaurant", yours: "ton restaurant", member: "restaurant", members: "restaurants" },
  hotel: { label: "Hôtellerie", a: "un hôtel", yours: "ton hôtel", member: "hôtel", members: "hôtels" },
  generic: { label: "", a: "une société comme la tienne", yours: "ta société", member: "société", members: "sociétés" },
};
export const sectorWords = (sector: Sector): SectorWords => WORDS[sector];

export interface Fmt { cur: string; money: (n: number) => string; pct: (ratio: number, digits?: number) => string; num: (n: number, digits?: number) => string }
export interface SeriesPoint { period: string; revenue: number; result: number | null }
export interface Kpi { label: string; value: string; sub: string }
export interface CascadeRow { label: string; share: number; amount: number; kind: "cost" | "result" }
export interface LensPoint { label: string; market: string; you: string | null; score: -1 | 0 | 1 | null }
export interface MemberRow { name: string; revenue: number; share: number; result: number | null; margin: number | null; byMonth: number[] }
export interface Profile {
  series: SeriesPoint[];
  /** Les deux chiffres du métier (commandes et pub, couverts et prime cost, occupation et prix moyen). */
  kpis: Kpi[];
  /** Où part 100 de chiffre d'affaires, sur les mois où le résultat est connu ; null si les charges ne s'additionnent pas. */
  cascade: CascadeRow[] | null;
  lens: { title: string; points: LensPoint[] };
  members: MemberRow[];
}

const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const inWindow = (months: MonthValues[], from: string, to: string) =>
  months.filter((m) => m.period.slice(0, 7) >= from.slice(0, 7) && m.period.slice(0, 7) <= to.slice(0, 7) && num(m.values.ca) != null)
    .sort((a, b) => a.period.localeCompare(b.period));
/** Somme d'une ligne sur les mois où elle est connue, avec le CA de ces mêmes mois (un rapport se lit à périmètre égal). */
const total = (ms: MonthValues[], ...ids: string[]) => {
  let sum = 0, ca = 0, seen = 0;
  for (const m of ms) {
    const xs = ids.map((id) => num(m.values[id])).filter((x): x is number => x != null);
    if (!xs.length) continue;
    sum += xs.reduce((a, b) => a + b, 0); ca += m.values.ca; seen++;
  }
  return seen ? { sum, ca, seen } : null;
};

// La cascade du secteur : les charges dans l'ordre où la doctrine les lit. Le reste se déduit (CA − charges − résultat).
const COSTS: Record<Sector, [string, string[]][]> = {
  ecommerce: [["Produits", ["cogs"]], ["Livraison", ["shipping_cost"]], ["Frais de paiement et de plateforme", ["payment_fees", "platform_fees"]],
    ["Publicité", ["ads_total"]], ["Personnel", ["payroll"]]],
  restaurant: [["Matières", ["food_cost"]], ["Personnel", ["payroll"]], ["Loyer", ["rent"]]],
  hotel: [["Commissions de réservation", ["distribution_fees"]], ["Matières de la restauration", ["food_cost"]], ["Personnel", ["payroll"]], ["Loyer", ["rent"]]],
  generic: [["Personnel", ["payroll"]]],
};

function cascadeOf(sector: Sector, ms: MonthValues[]): CascadeRow[] | null {
  const known = ms.filter((m) => resultOfMonth(m.values) != null);
  const ca = known.reduce((t, m) => t + m.values.ca, 0);
  if (!known.length || !(ca > 0)) return null;
  const result = known.reduce((t, m) => t + resultOfMonth(m.values)!, 0);
  const rows: CascadeRow[] = [];
  for (const [label, ids] of COSTS[sector]) {
    const amount = known.reduce((t, m) => t + ids.reduce((a, id) => a + (num(m.values[id]) ?? 0), 0), 0);
    if (amount > 0) rows.push({ label, amount, share: amount / ca, kind: "cost" });
  }
  const rest = ca - rows.reduce((t, r) => t + r.amount, 0) - result;
  // Des charges qui dépassent ce que le résultat laisse : elles se recouvrent ou le dossier est incomplet. Rien n'est montré.
  if (rest < -0.005 * ca) return null;
  if (rest > 0.005 * ca) rows.push({ label: "Autres charges", amount: rest, share: rest / ca, kind: "cost" });
  if (!rows.length) return null;
  rows.push({ label: "Ce qu'il reste : le résultat", amount: result, share: result / ca, kind: "result" });
  return rows;
}

function kpisOf(sector: Sector, ms: MonthValues[], f: Fmt): Kpi[] {
  const out: Kpi[] = [];
  if (sector === "ecommerce") {
    const o = total(ms, "orders"), ads = total(ms, "ads_total");
    if (o && o.sum > 0) out.push({ label: "Commandes", value: f.num(o.sum), sub: `panier moyen de ${f.money(o.ca / o.sum)}` });
    if (ads && ads.sum > 0 && ads.ca > 0) out.push({ label: "Publicité", value: `${f.pct(ads.sum / ads.ca, 1)} du CA`, sub: `1 ${f.cur} de pub ramène ${f.num(ads.ca / ads.sum, 2)} ${f.cur} de ventes` });
  } else if (sector === "restaurant") {
    const c = total(ms, "covers"), food = total(ms, "food_cost"), pay = total(ms, "payroll");
    if (c && c.sum > 0) out.push({ label: "Couverts", value: f.num(c.sum), sub: `ticket moyen de ${f.money(c.ca / c.sum)}` });
    if (food && pay && food.ca > 0 && pay.ca > 0) out.push({ label: "Matières et personnel", value: `${f.pct(food.sum / food.ca + pay.sum / pay.ca, 1)} du CA`, sub: "ce que le métier appelle le prime cost" });
  } else if (sector === "hotel") {
    const sold = total(ms, "room_nights"), avail = total(ms, "available_room_nights"), rev = total(ms, "room_revenue");
    if (sold && avail && avail.sum > 0) out.push({ label: "Occupation", value: f.pct(sold.sum / avail.sum, 1), sub: `${f.num(sold.sum)} nuitées vendues` });
    if (rev && sold && sold.sum > 0) out.push({ label: "Prix moyen par nuit", value: f.money(rev.sum / sold.sum),
      sub: avail && avail.sum > 0 ? `${f.money(rev.sum / avail.sum)} par chambre disponible` : "hébergement seul" });
  }
  return out;
}

function lensOf(sector: Sector, ms: MonthValues[], v: Valuation, inputs: ValuationInputs, b: SectorBench, f: Fmt): Profile["lens"] {
  const crit = (id: string) => v.position.criteria.find((c) => c.id === id);
  const pts: LensPoint[] = [];
  const base = v.base;
  const age = crit("anciennete"), hist = crit("historique");
  const trend = base.trend && base.trend.earlier > 0 ? base.trend : null;
  const trendPoint = (market: string): LensPoint | null => trend
    ? { label: "La tendance", market, you: `marge de ${f.pct(trend.recent, 1)} sur les 3 derniers mois, contre ${f.pct(trend.earlier, 1)} avant`,
      score: trend.recent < trend.earlier * 0.75 ? -1 : trend.recent > trend.earlier * 1.1 ? 1 : 0 }
    : base.growth != null ? { label: "La tendance", market, you: `chiffre d'affaires ${base.growth >= 0 ? "en hausse" : "en recul"} de ${f.pct(Math.abs(base.growth))} sur un an`, score: base.growth < 0 ? -1 : base.growth >= 0.2 ? 1 : 0 }
    : null;
  const marginPoint = (): LensPoint | null => {
    const c = crit("rentabilite");
    return c && b.margin ? { label: "La rentabilité", market: `Les sociétés cotées du secteur gardent ${f.num(b.margin.low, 1)} à ${f.num(b.margin.high, 1)} % de marge d'exploitation.`, you: c.reading.split(" pour ")[0], score: c.score } : null;
  };
  const agePoint = (market: string): LensPoint | null => age || hist
    ? { label: "L'ancienneté", market, you: age ? age.reading : hist!.reading, score: age ? age.score : -1 } : null;
  const push = (...xs: (LensPoint | null)[]) => { for (const x of xs) if (x) pts.push(x); };

  if (sector === "ecommerce") {
    const ads = total(ms, "ads_total");
    push(agePoint("Les fourchettes des courtiers valent pour au moins deux ans d'activité : en dessous, une boutique se vend moins cher."),
      trendPoint("Des ventes ou une marge qui baissent font descendre le multiple, par paliers."),
      ads && ads.sum > 0 && ads.ca > 0 ? { label: "La dépendance à la pub", market: "Des ventes qui tiennent à la pub payante, sans autre canal, se vendent avec une décote.",
        you: `la pub pèse ${f.pct(ads.sum / ads.ca, 1)} du CA : 1 ${f.cur} de pub ramène ${f.num(ads.ca / ads.sum, 2)} ${f.cur} de ventes`, score: null } : null,
      marginPoint());
  } else if (sector === "restaurant") {
    const food = total(ms, "food_cost"), pay = total(ms, "payroll"), rent = total(ms, "rent");
    const pc = effectiveBench("prime_cost_rate", "restaurant"), rb = effectiveBench("rent_rate", "restaurant");
    const prime = food && pay && food.ca > 0 && pay.ca > 0 ? (food.sum / food.ca + pay.sum / pay.ca) * 100 : null;
    const rentRate = rent && rent.ca > 0 && rent.sum > 0 ? (rent.sum / rent.ca) * 100 : null;
    push(prime != null && pc ? { label: "Matières et personnel", market: `Repère du métier : ${pc.good} à ${pc.warn} % du CA au plus pour les deux réunis.`,
        you: `${f.num(prime, 1)} % du CA`, score: prime <= pc.good ? 1 : prime > pc.warn ? -1 : 0 } : null,
      rentRate != null && rb ? { label: "Le loyer", market: `Repère du métier : ${rb.good} % du CA au plus, jusqu'à ${rb.warn} % sur un emplacement cher.`,
        you: `${f.num(rentRate, 1)} % du CA`, score: rentRate <= rb.good ? 1 : rentRate > rb.warn ? -1 : 0 } : null,
      trendPoint("Un restaurant se vend sur un résultat qui tient d'un mois sur l'autre, pas sur un bon mois."),
      marginPoint(), agePoint("Un historique court laisse le repreneur sans saison complète pour juger."));
  } else if (sector === "hotel") {
    const sold = total(ms, "room_nights"), avail = total(ms, "available_room_nights"), rev = total(ms, "room_revenue");
    const rooms = num(inputs.rooms);
    push(sold && avail && avail.sum > 0 ? { label: "Occupation et prix moyen", market: "Le revenu par chambre disponible se lit avec ses deux moteurs : remplir en bradant, ou tenir les prix en laissant des chambres vides.",
        you: `occupation de ${f.pct(sold.sum / avail.sum, 1)}${rev && sold.sum > 0 ? `, prix moyen de ${f.money(rev.sum / sold.sum)} par nuit` : ""}`, score: null } : null,
      { label: "Les murs", market: "Avec ses murs, un hôtel se négocie en prix par chambre ; sans eux, sur son résultat.",
        you: inputs.owns_walls ? `tu possèdes les murs${rooms ? ` (${rooms} chambres)` : ""}` : `exploité sans les murs${rooms ? ` (${rooms} chambres)` : ""}`, score: null },
      marginPoint(), trendPoint("Un résultat qui tient d'une saison à l'autre pèse plus qu'un bon mois."),
      agePoint("Un historique court laisse le repreneur sans saison complète pour juger."));
  } else {
    const g = crit("croissance");
    push(agePoint("Plus l'activité est ancienne, plus son résultat se lit comme durable."),
      trend ? trendPoint("Un résultat qui baisse sur la fin de période fait descendre le multiple.")
        : g ? { label: "La croissance", market: "Une activité en croissance se place en haut de la fourchette du secteur.", you: g.reading, score: g.score } : null,
      marginPoint());
  }
  return { title: `Comment se vend ${WORDS[sector].a}`, points: pts.slice(0, 4) };
}

/** Le portrait du dossier sur la période de la valorisation. `members` : les dossiers d'un groupe, dans sa devise. */
export function valuationProfile(o: { months: MonthValues[]; v: Valuation; inputs?: ValuationInputs; bench: SectorBench; fmt: Fmt;
  members?: { name: string; months: MonthValues[] }[] }): Profile {
  const { v } = o, sector = v.sector;
  const ms = inWindow(o.months, v.base.from, v.base.to);
  const series = ms.map((m) => ({ period: m.period, revenue: m.values.ca, result: resultOfMonth(m.values) }));
  const rows = (o.members ?? []).map((g) => {
    const w = inWindow(g.months, v.base.from, v.base.to);
    const revenue = w.reduce((t, m) => t + m.values.ca, 0);
    const known = w.filter((m) => resultOfMonth(m.values) != null);
    const result = known.length ? known.reduce((t, m) => t + resultOfMonth(m.values)!, 0) : null;
    const caKnown = known.reduce((t, m) => t + m.values.ca, 0);
    // Le CA de chaque mois de la période (zéro avant l'ouverture du dossier), dans l'ordre des mois du groupe.
    const byMonth = ms.map((x) => w.find((y) => y.period.slice(0, 7) === x.period.slice(0, 7))?.values.ca ?? 0);
    return { name: g.name, revenue, share: 0, result, margin: result != null && caKnown > 0 ? result / caKnown : null, byMonth };
  }).filter((r) => r.revenue > 0).sort((a, b) => b.revenue - a.revenue);
  const all = rows.reduce((t, r) => t + r.revenue, 0);
  for (const r of rows) r.share = all > 0 ? r.revenue / all : 0;
  return { series, kpis: kpisOf(sector, ms, o.fmt), cascade: cascadeOf(sector, ms), lens: lensOf(sector, ms, v, o.inputs ?? {}, o.bench, o.fmt), members: rows.length > 1 ? rows : [] };
}
