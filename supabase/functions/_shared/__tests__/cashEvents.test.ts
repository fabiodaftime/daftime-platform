// @vitest-environment node
// Échéances de trésorerie du dossier : calendrier, effet mensuel sans double compte, trésorerie à 13 semaines depuis
// les relevés (échéances ajoutées) ou depuis la comptabilité (estimation), et reprise dans le prévisionnel.
import { describe, expect, it } from "vitest";
import { cleanEvents, monthlyEffect, nextOccurrence, occurrences, outlookLead, rhythmLabel, spreadShares, type CashEvent } from "../cashEvents.ts";
import { booksCashForecast, cashOutlook, monthEnd, shiftScenario, withCashEvents } from "../cashOutlook.ts";
import { forecastCash, type Tx } from "../cashForecast.ts";
import { forecastLines, forecastView, projectCash, type ByMonth } from "../forecast.ts";
import { renderDashboard, type DashPlan } from "../dashboardRender.ts";
import { selectRestaurantPoints } from "../restaurant.ts";

const ev = (e: Partial<CashEvent>): CashEvent => ({ label: "Échéance", amount: 1000, direction: "out", first_date: "2027-01-05", every_months: 0, spread_months: 0, ...e });
const RENT = ev({ label: "Loyer annuel", amount: 120_000, every_months: 12, spread_months: 12 });
const OVEN = ev({ label: "Four neuf", amount: 60_000, first_date: "2026-12-15" });
const TAX = ev({ label: "Impôt sur les bénéfices", amount: 45_000, first_date: "2027-02-28", every_months: 3 });

describe("échéances notées au dossier", () => {
  it("nettoyage : libellé, montant positif et date obligatoires ; récurrent déjà compté = intervalle entier", () => {
    const out = cleanEvents([
      { label: " Loyer annuel ", amount: "120000", direction: "out", first_date: "2027-01-05T00:00:00Z", every_months: 12, spread_months: 1 },
      { label: "Subvention", amount: 8000, direction: "in", first_date: "2027-03-01" },
      { label: "", amount: 10, first_date: "2027-01-01" }, { label: "Sans date", amount: 10 }, { label: "Négatif", amount: -5, first_date: "2027-01-01" }, null,
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ label: "Loyer annuel", amount: 120_000, direction: "out", first_date: "2027-01-05", every_months: 12, spread_months: 12 });
    expect(out[1]).toMatchObject({ direction: "in", every_months: 0, spread_months: 0, until_date: null });
    expect(cleanEvents("rien")).toEqual([]);
  });
  it("calendrier : une fois, récurrent, borne de fin, fin de mois courte", () => {
    expect(occurrences([OVEN], "2026-12-01", "2027-12-31").map((o) => [o.date, o.amount])).toEqual([["2026-12-15", -60_000]]);
    expect(occurrences([TAX], "2026-12-01", "2027-12-31").map((o) => o.date)).toEqual(["2027-02-28", "2027-05-28", "2027-08-28", "2027-11-28"]);
    expect(occurrences([ev({ first_date: "2027-01-31", every_months: 1 })], "2027-01-01", "2027-04-30").map((o) => o.date)).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect(occurrences([{ ...TAX, until_date: "2027-06-30" }], "2026-12-01", "2028-12-31").map((o) => o.date)).toEqual(["2027-02-28", "2027-05-28"]);
    // Une échéance commencée il y a longtemps est retrouvée sans dérouler toute son histoire.
    expect(occurrences([ev({ first_date: "2015-03-10", every_months: 12 })], "2027-01-01", "2027-12-31").map((o) => o.date)).toEqual(["2027-03-10"]);
    expect(occurrences([ev({ direction: "in", amount: 500 })], "2027-01-01", "2027-01-31")[0].amount).toBe(500);
    expect(nextOccurrence(RENT, "2027-01-05")).toBe("2028-01-05");
    expect(nextOccurrence(OVEN, "2026-12-31")).toBeNull();
    expect(rhythmLabel(12)).toBe("Tous les ans");
    expect(rhythmLabel(0)).toBe("Une seule fois");
  });
  it("loyer annuel déjà compté chaque mois : la trésorerie ne bouge qu'à la date, rien n'est compté deux fois", () => {
    expect(monthlyEffect([RENT], "2027-01-01")).toBe(-110_000); // paiement, moins la part de janvier déjà dans le résultat
    expect(monthlyEffect([RENT], "2027-02-01")).toBe(10_000);   // la charge du mois ne sort pas
    expect(monthlyEffect([RENT], "2026-12-01")).toBe(10_000);   // avant la date notée : le paiement précédent couvre le mois
    const year = Array.from({ length: 12 }, (_, i) => monthlyEffect([RENT], `2027-${String(i + 1).padStart(2, "0")}-01`));
    expect(year.reduce((a, b) => a + b, 0)).toBe(0);
  });
  it("dépense en plus des charges : toute la somme le mois de l'échéance, rien ailleurs", () => {
    expect(monthlyEffect([OVEN], "2026-12-01")).toBe(-60_000);
    expect(monthlyEffect([OVEN], "2027-01-01")).toBe(0);
    expect(monthlyEffect([TAX, OVEN], "2027-02-01")).toBe(-45_000);
  });
  it("paiement unique déjà compté sur N mois : rendu sur les N mois qui suivent", () => {
    const ins = ev({ label: "Assurance", amount: 24_000, first_date: "2027-01-10", spread_months: 12 });
    expect(spreadShares([ins], "2026-12-01")).toEqual([]);
    expect(monthlyEffect([ins], "2027-01-01")).toBe(-22_000);
    expect(monthlyEffect([ins], "2027-12-01")).toBe(2_000);
    expect(monthlyEffect([ins], "2028-01-01")).toBe(0);
  });
});

// ---------- le prévisionnel reprend les échéances ----------
const L = forecastLines("restaurant");
const month = (ca: number) => ({ ca, food_cost: ca * 0.3, payroll: 30_000, rent: 10_000, other_opex: 5_000 });
const FC: ByMonth = Object.fromEntries(["2026-10-01", "2026-11-01", "2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01"].map((p) => [p, month(100_000)]));
const ACT: ByMonth = { "2026-10-01": { ...month(98_000), cash_end: 180_000 }, "2026-11-01": { ...month(100_000), cash_end: 200_000 } };

describe("le prévisionnel reprend les échéances notées", () => {
  it("trésorerie projetée : résultat prévu, puis échéances à leur mois", () => {
    const plain = forecastView({ lines: L, forecast: FC, actuals: ACT, period: "2026-11-01" })!;
    const withEv = forecastView({ lines: L, forecast: FC, actuals: ACT, period: "2026-11-01", events: [RENT, OVEN] })!;
    const i = plain.months.indexOf("2026-12-01");
    // Résultat prévu : 100 000 − 30 000 − 30 000 − 10 000 − 5 000 = 25 000 par mois.
    expect(plain.cash!.projected.slice(i, i + 3)).toEqual([225_000, 250_000, 275_000]);
    // Décembre : four −60 000, loyer du mois non décaissé +10 000 ; janvier : loyer annuel −110 000 net.
    expect(withEv.cash!.projected.slice(i, i + 3)).toEqual([175_000, 90_000, 125_000]);
    expect(withEv.cash!.low).toEqual({ period: "2027-01-01", value: 90_000 });
    expect(withEv.cash!.events!.map((o) => o.label)).toEqual(["Four neuf", "Loyer annuel"]);
    expect(plain.cash!.events).toBeUndefined();
  });
  it("grille du cockpit : même projection", () => {
    const months = ["2026-11-01", "2026-12-01", "2027-01-01"];
    expect(projectCash(L, months, FC, ACT, [RENT, OVEN])).toEqual([200_000, 175_000, 90_000]);
    expect(projectCash(L, months, FC, ACT)).toEqual([200_000, 225_000, 250_000]);
  });
});

// ---------- trésorerie à 13 semaines ----------
describe("trésorerie à 13 semaines estimée depuis la comptabilité", () => {
  const base = { period: "2026-11-01", lines: L, forecast: FC, actuals: ACT, events: [] as CashEvent[] };
  it("sans échéance : trésorerie de fin de mois, puis le résultat prévu mois après mois", () => {
    const f = booksCashForecast(base)!;
    expect(f.source).toBe("books");
    expect(f.start).toEqual({ date: "2026-11-30", balance: 200_000 });
    expect(f.weeks).toHaveLength(13);
    // 91 jours = décembre, janvier, février et le 1er mars : trois mois pleins de résultat (+75 000), puis le loyer
    // du 1er mars (−10 000) et un jour d'activité.
    const day = (100_000 - 30_000 - 5_000) / 31;
    expect(f.weeks[12].balance).toBe(Math.round(200_000 + 75_000 - 10_000 + day));
    // Le loyer sort le 1er : le point bas est le premier jour (encaissements d'une journée, loyer du mois).
    expect(f.low.date).toBe("2026-12-01");
    expect(f.low.balance).toBe(Math.round(200_000 - 10_000 + day));
    expect(f.scheduled.map((s) => [s.days, s.amount])).toEqual([[[31], 30_000], [[1], 10_000]]);
    expect(f.hypotheses[0]).toMatch(/^Estimation tirée de la comptabilité .* du prévisionnel du dossier/);
    expect(f.below_zero).toBeUndefined();
  });
  it("échéances notées : posées à leur date ; le loyer annuel remplace le loyer mensuel", () => {
    const f = booksCashForecast({ ...base, events: [RENT, OVEN] })!;
    expect(f.events!.map((o) => [o.date, o.amount])).toEqual([["2026-12-15", -60_000], ["2027-01-05", -120_000]]);
    // Plus de loyer mensuel au 1er (il est payé une fois l'an) : seule la paie reste une échéance fixe.
    expect(f.scheduled.map((s) => s.counterparty)).toEqual(["Personnel (fin de mois)"]);
    // Fin de fenêtre : +3 × (25 000 + 10 000 de loyer non décaissé) − 60 000 − 120 000, plus un jour de mars.
    expect(f.weeks[12].balance).toBe(Math.round(200_000 + 105_000 - 180_000 + (100_000 - 30_000 - 5_000) / 31));
    // Point bas le jour du loyer annuel : 175 000 fin décembre, cinq jours d'activité, moins 120 000.
    expect(f.low).toEqual({ date: "2027-01-05", balance: Math.round(175_000 + (5 * 65_000) / 31 - 120_000) });
    expect(f.hypotheses.some((h) => /2 échéance\(s\) notée\(s\)/.test(h))).toBe(true);
  });
  it("sans prévisionnel : moyenne des derniers mois réalisés ; sans trésorerie ni historique : rien", () => {
    const f = booksCashForecast({ ...base, forecast: {} })!;
    expect(f.hypotheses[0]).toMatch(/moyenne des 3 derniers mois réalisés/);
    expect(f.weeks[12].balance).toBeGreaterThan(200_000);
    expect(booksCashForecast({ ...base, actuals: { "2026-11-01": month(100_000) } })).toBeNull();
    expect(booksCashForecast({ ...base, forecast: {}, actuals: { "2026-11-01": { cash_end: 5_000 } } })).toBeNull();
  });
  it("échéance lourde : passage sous zéro daté", () => {
    const f = booksCashForecast({ ...base, events: [ev({ label: "Travaux", amount: 400_000, first_date: "2026-12-20" })] })!;
    expect(f.below_zero).toBe("2026-12-20");
    expect(f.low.balance).toBeLessThan(0);
    expect(monthEnd("2027-02-01")).toBe("2027-02-28");
  });
});

describe("trésorerie à 13 semaines des relevés, complétée des échéances notées", () => {
  const txs: Tx[] = [];
  for (let d = new Date(Date.UTC(2026, 8, 1)); d <= new Date(Date.UTC(2026, 10, 30)); d.setUTCDate(d.getUTCDate() + 1)) {
    const iso = d.toISOString().slice(0, 10);
    txs.push({ tx_date: iso, amount: 3_000, counterparty: "Encaissements carte" });
    txs.push({ tx_date: iso, amount: -2_500, counterparty: "Fournisseurs" });
  }
  const bank = forecastCash(txs, "2026-11-30", 200_000)!;
  it("sans échéance dans la fenêtre : prévision inchangée, source dite", () => {
    const f = withCashEvents(bank, [ev({ first_date: "2027-09-01", label: "Assurance" })]);
    expect(f.weeks).toEqual(bank.weeks);
    expect(f.low).toEqual(bank.low);
    expect(f.source).toBe("bank");
    expect(f.events).toBeUndefined();
    expect(f.later!.map((o) => o.label)).toEqual(["Assurance"]);
  });
  it("échéance dans la fenêtre : courbe décalée à partir de sa semaine, point bas recalculé", () => {
    const f = withCashEvents(bank, [RENT, OVEN]);
    expect(f.weeks[0].balance).toBe(bank.weeks[0].balance);                 // 1er au 7 déc. : rien encore
    expect(f.weeks[2].balance).toBe(bank.weeks[2].balance - 60_000);        // semaine du 15 déc.
    expect(f.weeks[2].outflow).toBe(bank.weeks[2].outflow + 60_000);
    expect(f.weeks[12].balance).toBe(bank.weeks[12].balance - 180_000);
    expect(f.low.date).toBe("2027-01-05");
    // 36 jours à +500, moins les deux échéances.
    expect(f.low.balance).toBe(200_000 + 36 * 500 - 180_000);
    expect(f.hypotheses.join(" ")).toMatch(/2 échéance\(s\) notée\(s\) au dossier ajoutée\(s\)/);
    expect(outlookLead(f)).toBe("À rythme constant, échéances notées comprises");
  });
  it("échéance qui fait passer sous zéro ; scénario voisin décalé de la même façon", () => {
    const f = withCashEvents(bank, [ev({ label: "Travaux", amount: 400_000, first_date: "2026-12-20" })]);
    expect(f.below_zero).toBe("2026-12-20");
    const sc = shiftScenario({ weeks: bank.weeks.map((w) => ({ week_start: w.week_start, balance: w.balance + 10_000 })), low: { date: "2026-11-30", balance: 200_000 } }, f)!;
    expect(sc.weeks[12].balance).toBe(bank.weeks[12].balance + 10_000 - 400_000);
    expect(sc.below_zero).toBe("2026-12-20");
  });
  it("choix de la source : relevés d'abord, comptabilité à défaut", () => {
    const books = { period: "2026-11-01", lines: L, forecast: FC, actuals: ACT, events: [OVEN] };
    expect(cashOutlook(bank, books)!.source).toBe("bank");
    expect(cashOutlook(null, books)!.source).toBe("books");
    expect(outlookLead(cashOutlook(null, books))).toMatch(/^D'après ta comptabilité/);
    expect(cashOutlook(null, { ...books, actuals: {} })).toBeNull();
  });
});

describe("les échéances dans le rapport", () => {
  const f = booksCashForecast({ period: "2026-11-01", lines: L, forecast: FC, actuals: ACT, events: [RENT, OVEN, ev({ label: "Assurance", amount: 24_000, first_date: "2027-06-10", every_months: 12 })] })!;
  const plan: DashPlan = { pages: [{ title: "Trésorerie", widgets: [{ type: "cash_forecast" }, { type: "scheduled" }] }] };
  const html = renderDashboard({ client: "Le Pavillon Démo", period: "2026-11-01", currency: "HKD", activity: "restaurant",
    metrics: { cash_end: { value: 200_000, label: "Trésorerie fin de mois", unit: "CUR" } }, history: { months: [], series: {}, labels: {} }, cashForecast: f }, plan);
  it("courbe : source dite, échéances notées citées", () => {
    expect(html).toContain("Trésorerie à 13 semaines (estimée depuis la comptabilité)");
    expect(html).toContain("Estimation tirée de la comptabilité");
    expect(html).toContain("Échéances notées à ton dossier, comptées à leur date : Four neuf");
    expect(html).not.toContain("Projection (hypothèse) : Estimation");
  });
  it("tableau des échéances : paie, échéances notées datées, puis celles au-delà de 13 semaines", () => {
    expect(html).toContain("Tes échéances à venir");
    expect(html).toMatch(/15\/12<\/td><td>Four neuf <span[^>]*>\(ponctuel\)/);
    expect(html).toMatch(/05\/01<\/td><td>Loyer annuel <span[^>]*>\(tous les ans\)/);
    expect(html).toContain("Au-delà de 13 semaines");
    expect(html).toMatch(/10\/06\/27<\/td><td>Assurance/);
    expect(html).toContain("pas de relevés bancaires sur la période");
  });
  it("point du mois : la source et l'échéance la plus lourde sont dites", () => {
    const tense = booksCashForecast({ period: "2026-11-01", lines: L, forecast: FC, actuals: ACT, events: [ev({ label: "Travaux", amount: 400_000, first_date: "2026-12-20" })] })!;
    const pts = selectRestaurantPoints({ ca: 100_000, cash_end: 200_000 }, null, "HKD", tense);
    const t = pts.find((p) => p.key === "tresorerie")!;
    expect(t.text).toMatch(/^D'après ta comptabilité \(estimation, faute de relevés bancaires\), ta trésorerie passe sous zéro le 20\/12/);
    expect(t.text).toContain("Échéance notée : Travaux");
  });
});
