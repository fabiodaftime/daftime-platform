// TRÉSORERIE À 13 SEMAINES DU RAPPORT — module PUR. Deux sources, dans cet ordre :
//  1. les relevés bancaires (cashForecast.ts), quand ils couvrent la fin du mois : c'est la prévision de référence ;
//     les échéances notées au dossier (loyer annuel, impôt, matériel…) y sont ajoutées à leur date, parce que les
//     relevés des derniers mois ne peuvent pas les deviner ;
//  2. à défaut de relevés, une ESTIMATION tirée de la comptabilité : la trésorerie de fin de mois, puis les
//     encaissements et les charges du prévisionnel du dossier (ou, sans prévisionnel, de la moyenne des derniers
//     mois réalisés), répartis jour par jour, avec les mêmes échéances notées.
// Dans les deux cas le résultat a la forme de la prévision bancaire (semaines, point bas daté), avec sa source :
// le rapport dit toujours si la courbe vient des relevés ou de la comptabilité.

import type { CashForecast, CashScenario, Scheduled } from "./cashForecast.ts";
import { type CashEvent, type CashOccurrence, occurrences, spreadShares } from "./cashEvents.ts";
import { type ByMonth, type ForecastLine, type MonthValues, cleanValues, monthKey, seedFromHistory } from "./forecast.ts";

export interface CashOutlook extends CashForecast {
  source?: "bank" | "books";      // relevés bancaires ou comptabilité (absent = relevés, rapports antérieurs)
  events?: CashOccurrence[];      // échéances notées qui tombent dans les 13 semaines
  later?: CashOccurrence[];       // échéances notées au-delà, sur douze mois (pour mémoire)
}

const r0 = (x: number) => Math.round(x);
const fr = (x: number) => r0(Math.abs(x)).toLocaleString("fr-FR");
const num = (x: unknown): x is number => typeof x === "number" && isFinite(x);
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const lastDom = (iso: string) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** Dernier jour du mois d'une période (AAAA-MM-01) : la date de départ de la projection. */
export const monthEnd = (period: string) => `${period.slice(0, 7)}-${String(lastDom(period)).padStart(2, "0")}`;

const listTxt = (occ: CashOccurrence[], max = 3) => occ.slice(0, max).map((o) => `${o.label} ${o.amount < 0 ? "−" : "+"}${fr(o.amount)} le ${dm(o.date)}`).join(", ")
  + (occ.length > max ? ` et ${occ.length - max} autre(s)` : "");
const laterOf = (events: CashEvent[], end: string) => occurrences(events, addDays(end, 1), addDays(end, 365 - 91)).slice(0, 8);

// ---------- 1. relevés bancaires + échéances notées ----------
type Curve = { weeks: { week_start: string; balance: number }[]; low: { date: string; balance: number }; below_zero?: string };

/** Décale une courbe hebdomadaire des échéances notées. Le point bas est recalculé sur ce que la courbe permet de
 *  connaître : le point bas d'origine, chaque fin de semaine, et le jour de chaque sortie notée (solde interpolé
 *  dans sa semaine). C'est une borne prudente, pas un calcul au jour près. */
function shiftCurve<C extends Curve>(c: C, start: { date: string; balance: number }, occ: CashOccurrence[], horizonEnd: string): C {
  if (!occ.length || !c.weeks.length) return c;
  const cum = (date: string) => occ.reduce((s, o) => s + (o.date <= date ? o.amount : 0), 0);
  const ends = c.weeks.map((w, i) => (i + 1 < c.weeks.length ? addDays(c.weeks[i + 1].week_start, -1) : horizonEnd));
  const weeks = c.weeks.map((w, i) => ({ ...w, balance: r0(w.balance + cum(ends[i])) }));
  const cands: { date: string; balance: number }[] = [
    { date: start.date, balance: start.balance },
    { date: c.low.date, balance: c.low.balance + cum(c.low.date) },
    ...weeks.map((w, i) => ({ date: ends[i], balance: w.balance })),
  ];
  for (const o of occ) {
    if (o.amount >= 0) continue;
    const i = ends.findIndex((e) => o.date <= e);
    if (i < 0) continue;
    const from = i === 0 ? start : { date: ends[i - 1], balance: c.weeks[i - 1].balance };
    const span = Math.max(1, (Date.parse(ends[i]) - Date.parse(from.date)) / 86400000), at = (Date.parse(o.date) - Date.parse(from.date)) / 86400000;
    cands.push({ date: o.date, balance: from.balance + (c.weeks[i].balance - from.balance) * (at / span) + cum(o.date) });
  }
  cands.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const low = cands.reduce((m, x) => (x.balance < m.balance ? x : m));
  const neg = cands.find((x) => x.balance < 0)?.date;
  // Le passage sous zéro d'origine reste vrai tant que les échéances notées n'ont rien ajouté avant lui.
  const kept = c.below_zero && cum(c.below_zero) <= 0 ? c.below_zero : undefined;
  const below = [neg, kept].filter((x): x is string => !!x).sort()[0];
  const out = { ...c, weeks, low: { date: low.date, balance: r0(low.balance) } } as C;
  if (below) out.below_zero = below; else delete out.below_zero;
  return out;
}

/** Courbe d'un scénario voisin (délais de paiement négociés…) décalée des mêmes échéances que la prévision. */
export function shiftScenario<S extends Curve>(s: S | undefined | null, f: CashOutlook): S | undefined {
  if (!s) return undefined;
  if (!f.events?.length || f.source === "books") return s;
  return shiftCurve(s, f.start, f.events, addDays(f.start.date, 91));
}

/** Prévision bancaire complétée des échéances notées au dossier. Sans échéance dans la fenêtre, la prévision est
 *  rendue telle quelle (avec sa source et, pour mémoire, les échéances plus lointaines). */
export function withCashEvents(bank: CashForecast, events: CashEvent[]): CashOutlook {
  const horizon = bank.weeks.length * 7 || 91;
  const end = addDays(bank.start.date, horizon);
  const occ = occurrences(events, addDays(bank.start.date, 1), end);
  const later = laterOf(events, end);
  const base: CashOutlook = { ...bank, source: "bank", ...(later.length ? { later } : {}) };
  if (!occ.length) return base;
  const shifted = shiftCurve({ weeks: bank.weeks, low: bank.low, ...(bank.below_zero ? { below_zero: bank.below_zero } : {}) }, bank.start, occ, end);
  const ends = bank.weeks.map((w, i) => (i + 1 < bank.weeks.length ? addDays(bank.weeks[i + 1].week_start, -1) : end));
  const weeks = shifted.weeks.map((w, i) => {
    const mine = occ.filter((o) => o.date >= w.week_start && o.date <= ends[i]);
    return { ...w, inflow: r0(w.inflow + mine.reduce((s, o) => s + Math.max(0, o.amount), 0)), outflow: r0(w.outflow - mine.reduce((s, o) => s + Math.min(0, o.amount), 0)) };
  });
  const plan: CashScenario | undefined = bank.plan ? shiftCurve(bank.plan, bank.start, occ, end) : undefined;
  const out: CashOutlook = {
    ...base, weeks, low: shifted.low, ...(plan ? { plan } : {}), events: occ,
    hypotheses: [...bank.hypotheses.filter((h) => !/^Non anticipé/.test(h)),
      `${occ.length} échéance(s) notée(s) au dossier ajoutée(s) à leur date : ${listTxt(occ, 4)}.`,
      "Non anticipé : ce qui n'est ni sur les relevés ni noté au dossier (gros achat à venir, levée, décalage d'impôt).",
    ],
  };
  if (shifted.below_zero) out.below_zero = shifted.below_zero; else delete out.below_zero;
  return out;
}

// ---------- 2. estimation depuis la comptabilité ----------
export interface BooksInput {
  period: string;                 // mois du rapport (AAAA-MM-01)
  lines: ForecastLine[];
  forecast: ByMonth;              // prévisionnel du dossier (peut être vide)
  actuals: ByMonth;               // mois réalisés, mois du rapport compris
  events: CashEvent[];
  horizonDays?: number;
}

/** Poste du prévisionnel auquel une échéance « déjà comptée » se rattache (loyer annuel → loyer). Sert seulement à
 *  placer la part mensuelle au bon jour du mois ; sans rattachement, elle est répartie sur le mois. */
const lineOf = (lines: ForecastLine[], label: string) => lines.find((l) => l.kind === "cost" && l.match?.test(label))?.id;

/** Trésorerie à 13 semaines estimée depuis la comptabilité. Null sans trésorerie de fin de mois, ou sans aucun mois
 *  chiffré (ni prévisionnel ni historique) : mieux vaut ne rien montrer qu'une courbe sans fondement. */
export function booksCashForecast(inp: BooksInput): CashOutlook | null {
  const period = monthKey(inp.period), horizon = inp.horizonDays ?? 91, asOf = monthEnd(period);
  const start = inp.actuals[period]?.cash_end;
  if (!num(start)) return null;
  const past: ByMonth = {};
  for (const [p, v] of Object.entries(inp.actuals)) if (monthKey(p) <= period) past[monthKey(p)] = v;

  // Chiffres de chaque mois traversé : le prévisionnel s'il est saisi, sinon la moyenne des derniers mois réalisés.
  const months = [...new Set(Array.from({ length: horizon }, (_, i) => monthKey(addDays(asOf, i + 1))))];
  const values: Record<string, MonthValues> = {};
  let planned = 0;
  for (const p of months) {
    const f = cleanValues(inp.lines, inp.forecast[p]);
    if (num(f.ca)) { values[p] = f; planned++; continue; }
    const seeded = seedFromHistory(inp.lines, past, [p])[p];
    if (!seeded || !num(seeded.ca)) return null;
    values[p] = seeded;
  }

  const costs = inp.lines.filter((l) => l.kind === "cost");
  const END = new Set(["payroll"]), FIRST = new Set(["rent"]);
  // Par mois : ce qui sort le 1er, le dernier jour, et chaque jour ; la part des échéances déjà comptées est retirée
  // du poste auquel elle se rattache (elle ne sort pas ce mois-là, elle sort à la date notée).
  const monthPlan = (p: string) => {
    const v = values[p], amount: Record<string, number> = {};
    for (const l of costs) amount[l.id] = num(v[l.id]) ? v[l.id] : 0;
    let loose = 0;
    for (const { event, share } of spreadShares(inp.events, p)) {
      const id = lineOf(inp.lines, event.label);
      if (id && share > 0 && amount[id] > 0) { const cut = Math.min(share, amount[id]); amount[id] -= cut; loose += share - cut; }
      else loose += share;
    }
    const other = num(v.cash_other) ? v.cash_other : 0;
    const first = costs.filter((l) => FIRST.has(l.id)).reduce((s, l) => s + amount[l.id], 0) + Math.max(0, -other);
    const last = costs.filter((l) => END.has(l.id)).reduce((s, l) => s + amount[l.id], 0);
    const daily = costs.filter((l) => !FIRST.has(l.id) && !END.has(l.id)).reduce((s, l) => s + amount[l.id], 0) - loose;
    return { ca: v.ca, first, last, lastIn: Math.max(0, other), daily, payroll: amount.payroll ?? 0, rent: amount.rent ?? 0 };
  };
  const plans = Object.fromEntries(months.map((p) => [p, monthPlan(p)]));

  const end = addDays(asOf, horizon);
  const occ = occurrences(inp.events, addDays(asOf, 1), end);
  let bal = start, low = { date: asOf, balance: start }; let belowZero: string | undefined;
  const weeks: CashForecast["weeks"] = [];
  let wIn = 0, wOut = 0, wStart = addDays(asOf, 1), totIn = 0, totOut = 0;
  for (let i = 1; i <= horizon; i++) {
    const day = addDays(asOf, i), dom = Number(day.slice(8, 10)), n = lastDom(day), m = plans[monthKey(day)];
    const ev = occ.filter((o) => o.date === day);
    const evIn = ev.reduce((s, o) => s + Math.max(0, o.amount), 0), evOut = -ev.reduce((s, o) => s + Math.min(0, o.amount), 0);
    const flowIn = m.ca / n + (dom === n ? m.lastIn : 0), flowOut = m.daily / n;
    const inD = flowIn + evIn, outD = flowOut + (dom === 1 ? m.first : 0) + (dom === n ? m.last : 0) + evOut;
    totIn += flowIn; totOut += flowOut;
    bal += inD - outD; wIn += inD; wOut += outD;
    if (bal < low.balance) low = { date: day, balance: bal };
    if (bal < 0 && !belowZero) belowZero = day;
    if (i % 7 === 0 || i === horizon) { weeks.push({ week_start: wStart, inflow: r0(wIn), outflow: r0(wOut), balance: r0(bal) }); wIn = 0; wOut = 0; wStart = addDays(day, 1); }
  }

  const next = plans[months[0]];
  const label = (id: string, fallback: string) => inp.lines.find((l) => l.id === id)?.label ?? fallback;
  const scheduled: Scheduled[] = [
    ...(next.payroll > 0 ? [{ counterparty: `${label("payroll", "Personnel")} (fin de mois)`, days: [31], amount: r0(next.payroll) }] : []),
    ...(next.rent > 0 ? [{ counterparty: `${label("rent", "Loyer")} (le 1er)`, days: [1], amount: r0(next.rent) }] : []),
  ];
  const later = laterOf(inp.events, end);
  const basis = planned === months.length ? "du prévisionnel du dossier"
    : planned === 0 ? "de la moyenne des 3 derniers mois réalisés" : "du prévisionnel du dossier, complété par la moyenne des derniers mois réalisés";
  return {
    source: "books",
    start: { date: asOf, balance: r0(start) }, weeks, low: { date: low.date, balance: r0(low.balance) }, ...(belowZero ? { below_zero: belowZero } : {}),
    run_rate: { inflow_week: r0((totIn / horizon) * 7), outflow_week: r0((totOut / horizon) * 7) },
    scheduled, ...(occ.length ? { events: occ } : {}), ...(later.length ? { later } : {}),
    hypotheses: [
      `Estimation tirée de la comptabilité (pas de relevés bancaires sur la fin du mois) : encaissements et charges courantes ${basis}, répartis jour par jour.`,
      "Personnel payé le dernier jour du mois, loyer le 1er ; les autres charges sortent au fil du mois.",
      ...(occ.length ? [`${occ.length} échéance(s) notée(s) au dossier posée(s) à leur date : ${listTxt(occ, 4)}.`] : []),
      "Non modélisé : délais de paiement des fournisseurs et des plateformes, impôts et échéances non notés au dossier.",
    ],
  };
}

/** La trésorerie à 13 semaines du rapport : relevés bancaires d'abord, comptabilité à défaut. */
export function cashOutlook(bank: CashForecast | null | undefined, books: BooksInput): CashOutlook | null {
  if (bank?.weeks?.length) return withCashEvents(bank, books.events);
  return booksCashForecast(books);
}
