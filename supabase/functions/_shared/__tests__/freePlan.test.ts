// @vitest-environment node
// Dossiers « hors cascade » (audit de production C37, choix n° 11 de Fabio) : structure fixe construite par le code,
// aucun verdict, repères posés comme des questions.
import { describe, expect, it } from "vitest";
import { briefPages, buildFreePlan, referenceLines } from "../freePlan.ts";
import type { ReportData } from "../reportData.ts";

const M = (value: number, unit = "EUR", label = "x") => ({ value, unit, label });
const base = (over: Partial<ReportData> = {}): ReportData => ({
  sector: "generic",
  sections: [
    { label: "Compte de résultat", rows: [{ id: "ca", value: 1 }, { id: "ebitda", value: 1 }] },
    { label: "Trésorerie", rows: [{ id: "cash_end", value: 1 }] },
  ],
  metrics: {
    ca: M(1000, "EUR", "CA"), marge_brute: M(600, "EUR", "Marge brute"), ebitda: M(-200, "EUR", "EBITDA"), resultat_net: M(-210, "EUR", "Résultat net"),
    contractors: M(500, "EUR", "Intervenants"), payroll: M(250, "EUR", "Salaires"), other_opex: M(50, "EUR", "Autres"),
    cash_start: M(900), cash_end: M(800), cash_variation: M(-100), ad_spend: M(80, "EUR", "Pub"), roas: M(2, "x", "ROAS"), mrr: M(300),
  },
  history: { months: ["mai", "juin"], series: { ca: [900, 1000], ebitda: [-100, -200], cash_end: [900, 800] }, labels: {} },
  breakdowns: undefined, targets: {}, curMap: {}, prevMap: {},
  bridgePrev: null, bridgeAvg: null, mainBridge: null, pointFacts: [], cashForecast: null, paymentLevers: null,
  ...over,
} as ReportData);

// Extrait du catalogue « coach » (activity_types.config.dashboard).
const COACH = briefPages({ dashboard: { pages: [
  { title: "Vue d'ensemble", must: ["ca", "marge_brute", "ebitda", "resultat_net", "cash_end"], ideas: "" },
  { title: "Acquisition & rentabilité pub", must: ["ad_spend", "new_customers", "cac", "roas"], ideas: "" },
  { title: "Abonnement & récurrence", must: ["mrr", "active_subs", "churn_rate"], ideas: "" },
  { title: "Canaux", must: ["ca"], ideas: "Table par canal (breakdown sales_by_channel) et carte (sales_by_country)." },
] } });

describe("mise en page hors cascade : fixe, construite par le code", () => {
  it("deux générations du même mois donnent exactement la même structure (aucun tirage)", () => {
    expect(JSON.stringify(buildFreePlan(base(), COACH))).toBe(JSON.stringify(buildFreePlan(base(), COACH)));
  });

  it("ordre : le mois (3 points, marge et résultat d'abord) → pages du catalogue → trésorerie → les chiffres", () => {
    const plan = buildFreePlan(base(), COACH);
    expect(plan.pages[0].title).toBe("Le mois");
    expect(plan.pages[0].widgets.map((w) => w.type)).toEqual(["points", "kpi_row", "waterfall", "share", "line"]);
    expect(plan.pages[0].widgets[1].items!.map((i) => i.metric)).toEqual(["ebitda", "resultat_net", "marge_brute", "cash_end", "ca"]);
    expect(plan.pages.map((p) => p.title)).toEqual(["Le mois", "Acquisition & rentabilité pub", "Trésorerie", "Les chiffres"]);
  });

  it("une page du catalogue sans assez de données n'est pas posée (jamais une page vide)", () => {
    const plan = buildFreePlan(base(), COACH);
    expect(plan.pages.some((p) => p.title === "Abonnement & récurrence")).toBe(false); // un seul indicateur, aucun graphe
  });

  it("aucun verdict : pas de « Diagnostic du mois », ni de bloc choisi par l'IA", () => {
    const plan = buildFreePlan(base(), COACH, [{ type: "scorecard" }]);
    expect(plan.pages.flatMap((p) => p.widgets).some((w) => w.type === "scorecard")).toBe(false);
    expect(plan.pages.flatMap((p) => p.widgets).some((w) => w.type === "callout")).toBe(false);
  });

  it("répartitions : nommées par une page du catalogue → sur cette page ; à colonnes → tableau, par pays → carte", () => {
    const d = base({ breakdowns: {
      sales_by_channel: { label: "Canaux", rows: [{ label: "Site", value: 1, values: { ca: 1, marge: 1 } }], columns: [{ key: "ca", label: "CA" }, { key: "marge", label: "Marge" }] },
      sales_by_country: { label: "Pays", rows: [{ label: "FR", value: 3 }] },
      top_products: { label: "Produits", rows: [{ label: "A", value: 3 }, { label: "B", value: 2 }] },
    } });
    const plan = buildFreePlan(d, COACH);
    const canaux = plan.pages.find((p) => p.title === "Canaux")!;
    expect(canaux.widgets.map((w) => w.type)).toEqual(["kpi_row", "matrix_table", "map"]);
    // Une seule répartition restée sans page : elle rejoint « Le mois » (pas de page à un seul bloc).
    expect(plan.pages[0].widgets.some((w) => w.type === "ranking" && w.breakdown === "top_products")).toBe(true);
    expect(plan.pages.flatMap((p) => p.widgets).filter((w) => w.breakdown === "sales_by_country").length).toBe(1);
  });

  it("restaurant sans matières (ex. Test Zoho : CA, personnel, trésorerie) : un rapport lisible quand même", () => {
    const d = base({ sector: "restaurant", metrics: { ca: M(11081.74, "EUR", "CA"), payroll: M(6958.45), other_opex: M(10677.86), payroll_rate: M(62.79, "%", "Personnel / CA"),
      cash_start: M(99681.74), cash_end: M(87004.61), cash_variation: M(-12677.13) }, history: { months: ["nov."], series: {}, labels: {} } });
    const resto = briefPages({ dashboard: { pages: [
      { title: "Le mois", must: ["ebitda", "prime_cost_rate", "covers_per_day", "ca", "cash_end"] },
      { title: "Coûts & marges", must: ["food_cost_rate", "payroll_rate", "rent_rate"] },
      { title: "Trésorerie", must: ["cash_end"] },
    ] } });
    const plan = buildFreePlan(d, resto);
    expect(plan.pages.map((p) => p.title)).toEqual(["Le mois", "Trésorerie", "Les chiffres"]);
    expect(plan.pages[0].widgets.map((w) => w.type)).toEqual(["points", "kpi_row"]);
    expect(plan.pages[1].widgets[0].items!.map((i) => i.metric)).toEqual(["cash_end", "cash_variation", "cash_start"]);
  });

  it("trésorerie à 13 semaines : sur la page trésorerie du catalogue, une seule fois", () => {
    const d = base({ cashForecast: { low: { balance: 1, date: "2026-07-01" } } as unknown as ReportData["cashForecast"] });
    const withCash = [...COACH, { title: "Trésorerie", must: ["cash_end", "cash_variation"], ideas: "" }];
    const plan = buildFreePlan(d, withCash);
    const all = plan.pages.flatMap((p) => p.widgets.map((w) => ({ page: p.title, type: w.type })));
    expect(all.filter((x) => x.type === "cash_forecast")).toEqual([{ page: "Trésorerie", type: "cash_forecast" }]);
  });

  it("graphique obligatoire du client : ajouté s'il a sa donnée et apporte du neuf", () => {
    const plan = buildFreePlan(base(), COACH, [{ type: "bar", metrics: ["mrr"] }, { type: "kpi_row", metrics: ["ca"] }, { type: "line", metrics: ["churn_rate"] }]);
    const all = plan.pages.flatMap((p) => p.widgets);
    expect(all.some((w) => w.type === "bar" && w.metrics?.[0] === "mrr")).toBe(true);
    expect(all.some((w) => w.type === "kpi_row" && w.metrics?.[0] === "ca")).toBe(false); // déjà en tuile
    expect(all.some((w) => w.type === "line" && w.metrics?.[0] === "churn_rate")).toBe(false); // donnée absente
  });

  it("sans catalogue d'activité : le mois, la trésorerie et les chiffres", () => {
    expect(buildFreePlan(base(), []).pages.map((p) => p.title)).toEqual(["Le mois", "Trésorerie", "Les chiffres"]);
  });
});

describe("repères des lectures hors cascade : une question, jamais un verdict", () => {
  it("valeur et repère, sans mot de jugement ni niveau", () => {
    const lines = referenceLines({ marge_ebitda: M(-20, "%", "Marge d'EBITDA"), taux_marge_brute: M(60, "%", "Taux de marge brute"), ca: M(1000) }, "coach");
    expect(lines).toEqual(["- Marge d'EBITDA = -20 % · repère : > 10 %", "- Taux de marge brute = 60 % · repère : > 40 %"]);
    expect(lines.join(" ")).not.toMatch(/BON|MOYEN|ALERTE|sain|à surveiller|trop élevé/i);
  });
  it("repères ajustés du dossier pris en compte ; repère désactivé ou sans chiffre : rien", () => {
    expect(referenceLines({ marge_ebitda: M(5, "%", "Marge") }, "coach", { marge_ebitda: { ref: "objectif du dossier 5-8 %" } }))
      .toEqual(["- Marge = 5 % · repère : objectif du dossier 5-8 %"]);
    expect(referenceLines({ marge_ebitda: M(5, "%", "Marge") }, "coach", { marge_ebitda: { off: true } })).toEqual([]);
    expect(referenceLines({ new_customer_share: M(90, "%", "Nouveaux") }, "ecommerce")).toEqual([]);
  });
});
