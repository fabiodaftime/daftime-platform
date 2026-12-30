// Prévisionnel : postes par secteur, pré-remplissage, import d'un fichier, prévu face au réalisé, trésorerie projetée.
import { describe, expect, it } from "vitest";
import { actualsFromStandardized, applyForecast, cleanValues, forecastLines, forecastView, monthOfCell, monthRange, parseForecastSheet, projectCash, resultOf, seedFromHistory, type ByMonth } from "../forecast.ts";
import { renderDashboard, type DashPlan } from "../dashboardRender.ts";

const L = forecastLines("restaurant");
// Budget du jeu de données fictif (extrait) : postes en lignes, mois en colonnes, libellés anglais.
const SHEET: unknown[][] = [
  ["Le Pavillon Démo - Budget for the financial year 1 Apr 2026 - 31 Mar 2027 (HKD)"],
  [],
  ["Line", "Aug 2026", "Sep 2026", "Oct 2026", "Nov 2026", "Dec 2026", "Full year"],
  ["Covers (dine-in)", 3500, 3630, 3800, 3800, 4450, 19180],
  ["Total revenue (net sales + service charge)", 1400000, 1450000, 1520000, 1520000, 1780000, 7670000],
  ["Cost of goods consumed (food & beverage)", 427000, 442000, 464000, 464000, 543000, 2340000],
  ["Staff cost", 470000, 470000, 470000, 470000, 495000, 2375000],
  ["Delivery platform commissions", 26500, 27400, 28700, 28700, 33600, 144900],
  ["Payment fees", 21000, 21800, 22800, 22800, 26700, 115100],
  ["Utilities", 41000, 41000, 36000, 36000, 36000, 190000],
  ["Marketing", 15000, 15000, 15000, 15000, 30000, 90000],
  ["Other operating expenses", 60000, 60000, 60000, 60000, 60000, 300000],
  ["Rent, management fee & rates", 232000, 232000, 232000, 232000, 232000, 1160000],
  ["OPERATING RESULT", 107500, 140800, 191500, 191500, 323700, 955000],
  [],
  ["Note: the 13th-month double pay is paid in late January 2027."],
];

describe("postes du prévisionnel", () => {
  it("restaurant : mêmes identifiants que le réalisé, résultat d'exploitation calculé", () => {
    expect(L.map((l) => l.id)).toEqual(["covers", "ca", "food_cost", "payroll", "delivery_fees", "payment_fees", "energy", "marketing", "other_opex", "rent", "ebitda", "cash_other", "cash_end"]);
    expect(resultOf(L, { ca: 1000, food_cost: 300, payroll: 320, rent: 160 })).toBe(220);
    expect(resultOf(L, { food_cost: 300 })).toBeNull();
  });
  it("e-commerce : le palier suivi est la marge après pub", () => {
    expect(forecastLines("ecommerce").find((l) => l.kind === "result")?.id).toBe("cm3");
  });
  it("seuls les postes saisissables sont enregistrés (jamais le résultat ni la trésorerie)", () => {
    expect(cleanValues(L, { ca: 100, ebitda: 50, cash_end: 9, cash_other: -20, foo: 1, payroll: "x" })).toEqual({ ca: 100, cash_other: -20 });
  });
});

describe("import d'un fichier de prévisionnel", () => {
  it("reconnaît les mois écrits de plusieurs façons", () => {
    expect(monthOfCell("Apr 2026")).toBe("2026-04-01");
    expect(monthOfCell("avr. 26")).toBe("2026-04-01");
    expect(monthOfCell("Août 2026")).toBe("2026-08-01");
    expect(monthOfCell("2026-12")).toBe("2026-12-01");
    // Un montant à décimales n'est pas un mois : l'année doit être plausible.
    expect(monthOfCell("1212.2")).toBeNull();
    expect(monthOfCell("9697.6")).toBeNull();
    expect(monthOfCell("1579.06")).toBeNull();
    expect(monthOfCell("04.2026")).toBe("2026-04-01");
    expect(monthOfCell("03/2027")).toBe("2027-03-01");
    expect(monthOfCell(new Date(Date.UTC(2027, 0, 1)))).toBe("2027-01-01");
    expect(monthOfCell("Full year")).toBeNull();
    expect(monthOfCell("Line")).toBeNull();
  });
  const parsed = parseForecastSheet(SHEET, L);
  it("lit la grille postes × mois et range chaque ligne dans son poste", () => {
    expect(Object.keys(parsed.months).sort()).toEqual(["2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01", "2026-12-01"]);
    expect(parsed.months["2026-11-01"]).toEqual({ covers: 3800, ca: 1520000, food_cost: 464000, payroll: 470000, delivery_fees: 28700, payment_fees: 22800, energy: 36000, marketing: 15000, other_opex: 60000, rent: 232000 });
    expect(parsed.ignored).toEqual([]);
    expect(parsed.matched.find((m) => m.label.startsWith("Delivery"))?.id).toBe("delivery_fees");
  });
  it("le résultat du fichier n'est pas importé : il est recalculé et retombe sur le même chiffre", () => {
    expect(parsed.fileResult["2026-11-01"]).toBe(191500);
    expect(resultOf(L, parsed.months["2026-11-01"])).toBe(191500);
    expect(resultOf(L, parsed.months["2026-12-01"])).toBe(323700);
  });
  it("charges négatives ou en texte, deux lignes du même poste, ligne inconnue", () => {
    const p = parseForecastSheet([
      ["Poste", "janv. 2027", "févr. 2027", "mars 2027"],
      ["Chiffre d'affaires", "1 200 000", "1 250 000,50", "1 300 000"],
      ["Salaires", -300000, -300000, -300000],
      ["Extras (personnel)", -20000, -25000, -20000],
      ["Honoraires comptables", 5000, 5000, 5000],
      ["Ventes à emporter", 40000, 40000, 40000],
    ], L);
    expect(p.months["2027-02-01"]).toEqual({ ca: 1250000.5, payroll: 325000 });
    expect(p.ignored).toEqual(["Honoraires comptables", "Ventes à emporter"]);
  });
  it("feuille sans colonnes de mois : rien n'est lu", () => {
    expect(parseForecastSheet([["Indicator", "Target"], ["Staff cost / revenue", "32% or less"]], L).months).toEqual({});
  });
});

const ACTUALS: ByMonth = {
  "2026-08-01": { ca: 1365000, covers: 3480, food_cost: 418000, payroll: 470000, delivery_fees: 24800, payment_fees: 20500, energy: 41000, marketing: 15000, other_opex: 60000, rent: 232000, ebitda: 83700, cash_end: 749552 },
  "2026-09-01": { ca: 1452000, covers: 3700, food_cost: 441000, payroll: 472000, delivery_fees: 25900, payment_fees: 21800, energy: 36000, marketing: 15000, other_opex: 60000, rent: 232000, ebitda: 148300, cash_end: 794620 },
};

describe("pré-remplissage depuis l'historique", () => {
  const seed = seedFromHistory(L, ACTUALS, ["2026-10-01", "2026-11-01"], { growthPct: 0 });
  it("CA à la moyenne, charges variables en part du CA, charges fixes reconduites", () => {
    const m = seed["2026-10-01"];
    expect(m.ca).toBe(1408500);
    expect(m.food_cost).toBe(Math.round((1408500 * (859000 / 2817000)) / 100) * 100);
    expect(m.payroll).toBe(471000);
    expect(m.rent).toBe(232000);
    expect(m.covers).toBe(3590);
    expect(m.ebitda).toBeUndefined();
    expect(seed["2026-11-01"]).toEqual(m);
  });
  it("hypothèse de croissance appliquée au CA et aux volumes, pas aux charges fixes", () => {
    const up = seedFromHistory(L, ACTUALS, ["2026-10-01"], { growthPct: 10 })["2026-10-01"];
    expect(up.ca).toBe(1549400);
    expect(up.rent).toBe(232000);
    expect(up.covers).toBe(3949);
  });
  it("sans historique : rien à proposer", () => {
    expect(seedFromHistory(L, {}, ["2026-10-01"])).toEqual({});
  });
});

describe("vue du rapport", () => {
  const forecast = parseForecastSheet(SHEET, L).months;
  forecast["2026-12-01"].cash_other = -30000;
  const v = forecastView({ lines: L, forecast, actuals: ACTUALS, period: "2026-09-01" })!;
  it("exercice de 12 mois à partir du début du prévisionnel", () => {
    expect(v.months).toEqual(monthRange("2026-08-01", 12));
    expect(v.result_id).toBe("ebitda");
    expect(v.lines.some((l) => l.id === "cash_end")).toBe(false);
  });
  it("mois du rapport : écarts au prévu, favorables ou non selon le poste", () => {
    const row = (id: string) => v.month!.rows.find((r) => r.id === id)!;
    expect(row("ca")).toMatchObject({ forecast: 1450000, actual: 1452000, gap: 2000, good: true });
    expect(row("payroll")).toMatchObject({ forecast: 470000, actual: 472000, gap: 2000, good: false });
    expect(row("energy")).toMatchObject({ gap: -5000, good: true });
    expect(row("ebitda")).toMatchObject({ forecast: 140800, actual: 148300, gap: 7500, good: true });
    expect(row("ebitda").gap_pct).toBe(5.3);
  });
  it("cumul sur les mois à la fois prévus et réalisés", () => {
    expect(v.cumul).toMatchObject({ from: "2026-08-01", to: "2026-09-01", n: 2 });
    expect(v.cumul!.rows.find((r) => r.id === "ebitda")).toMatchObject({ forecast: 248300, actual: 232000, gap: -16300, good: false });
  });
  it("pas d'atterrissage tant que l'exercice n'est pas prévu en entier", () => {
    expect(v.landing).toBeNull();
  });
  it("trésorerie projetée : dernière trésorerie réalisée + résultat prévu + autres mouvements", () => {
    expect(v.cash!.actual.slice(0, 3)).toEqual([749552, 794620, null]);
    expect(v.cash!.projected.slice(0, 6)).toEqual([null, 794620, 794620 + 191500, 794620 + 383000, 794620 + 383000 + 323700 - 30000, null]);
    expect(v.cash!.low).toEqual({ period: "2026-10-01", value: 986120 });
  });
  it("atterrissage : réalisé sur les mois clos, prévu sur le reste", () => {
    const full: ByMonth = {};
    for (const p of monthRange("2026-08-01", 12)) full[p] = { ca: 1000, food_cost: 300, payroll: 400 };
    const w = forecastView({ lines: L, forecast: full, actuals: { "2026-08-01": { ca: 1200, food_cost: 330, payroll: 400, ebitda: 470 } }, period: "2026-08-01" })!;
    expect(w.landing).toEqual({ ca: { forecast: 12000, landing: 12200 }, result: { forecast: 3600, landing: 3770 }, actual_months: 1, total_months: 12 });
  });
  it("prévisionnel qui commence le mois suivant : pas de comparaison, mais la trésorerie est projetée", () => {
    const w = forecastView({ lines: L, forecast: { "2026-10-01": { ca: 1000, payroll: 400 }, "2026-11-01": { ca: 1000, payroll: 700 } }, actuals: ACTUALS, period: "2026-09-01" })!;
    expect(w.month).toBeNull();
    expect(w.cumul).toBeNull();
    expect(w.cash!.projected.slice(0, 3)).toEqual([795220, 795520, null]);
  });
  it("aucun mois prévu : pas de vue", () => {
    expect(forecastView({ lines: L, forecast: { "2026-10-01": {} }, actuals: ACTUALS, period: "2026-09-01" })).toBeNull();
  });
  it("grille du cockpit : même projection, mois par mois", () => {
    expect(projectCash(L, ["2026-09-01", "2026-10-01", "2026-11-01"], forecast, ACTUALS)).toEqual([794620, 986120, 1177620]);
  });
});

describe("le prévisionnel dans le rapport", () => {
  const forecast = parseForecastSheet(SHEET, L).months;
  const v = forecastView({ lines: L, forecast, actuals: ACTUALS, period: "2026-09-01" })!;
  const base = (): DashPlan => ({ pages: [
    { title: "Le mois", widgets: [{ type: "kpi_row", items: [{ metric: "ca" }] }] },
    { title: "Trésorerie", widgets: [{ type: "kpi_row", items: [{ metric: "cash_end" }] }, { type: "line", metrics: ["cash_end"] }] },
    { title: "Les chiffres", widgets: [{ type: "table", metrics: ["ca"] }] },
  ] });
  it("mois réalisés lus dans les données standardisées", () => {
    expect(actualsFromStandardized([{ period: "2026-09-15", data: { sections: [{ rows: [{ id: "ca", value: 1452000 }, { id: "note", value: "x" }, { value: 3 }] }] } }, { period: "2026-08-01", data: {} }]))
      .toEqual({ "2026-09-01": { ca: 1452000 } });
  });
  it("page Prévisionnel juste avant Les chiffres, trésorerie projetée sur la page Trésorerie", () => {
    const p = applyForecast(base(), v);
    expect(p.pages.map((x) => x.title)).toEqual(["Le mois", "Trésorerie", "Prévisionnel", "Les chiffres"]);
    expect(p.pages[2].widgets.map((w) => w.type)).toEqual(["forecast_kpis", "forecast_chart", "forecast_chart", "forecast_table", "forecast_cash", "forecast_plan"]);
    expect(p.pages[1].widgets.map((w) => w.type)).toEqual(["kpi_row", "forecast_cash", "line"]);
  });
  it("reposer le prévisionnel ne double rien ; sans prévisionnel, tout est retiré", () => {
    const twice = applyForecast(applyForecast(base(), v), v);
    expect(twice.pages.filter((x) => x.title === "Prévisionnel")).toHaveLength(1);
    expect(twice.pages[1].widgets.filter((w) => w.type === "forecast_cash")).toHaveLength(1);
    const none = applyForecast(twice, null);
    expect(none.pages.map((x) => x.title)).toEqual(["Le mois", "Trésorerie", "Les chiffres"]);
    expect(none.pages.flatMap((x) => x.widgets).some((w) => w.type.startsWith("forecast_"))).toBe(false);
  });
  it("rendu : écarts, tableau prévu / réalisé, trésorerie projetée et plan de l'exercice", () => {
    const metrics = { ca: { value: 1452000, label: "CA net", unit: "CUR" }, cash_end: { value: 794620, label: "Trésorerie fin de mois", unit: "CUR" } };
    const html = renderDashboard({ client: "Restaurant Exemple", period: "2026-09-01", currency: "HKD", activity: "restaurant", metrics,
      history: { months: [], series: {}, labels: {} }, forecast: v }, applyForecast(base(), v));
    for (const t of ["Prévisionnel", "CA du mois : écart au prévu", "Résultat du mois : écart au prévu", "Résultat cumulé : écart au prévu", "Point bas de trésorerie projetée",
      "Réalisé face au prévisionnel, poste par poste", "Trésorerie projetée sur l&#39;exercice", "L&#39;exercice mois par mois"]) expect(html).toContain(t);
    expect(html).not.toContain("Atterrissage"); // exercice pas prévu en entier
    expect(html).toContain('"dash":true');
  });
  it("rendu sans prévisionnel : aucun bloc, même si le plan en contient", () => {
    const html = renderDashboard({ client: "Restaurant Exemple", period: "2026-09-01", currency: "HKD", metrics: { ca: { value: 1, label: "CA net", unit: "CUR" } },
      history: { months: [], series: {}, labels: {} } }, applyForecast(base(), v));
    expect(html).not.toContain("écart au prévu");
    expect(html).not.toContain("exercice mois par mois");
  });
});
