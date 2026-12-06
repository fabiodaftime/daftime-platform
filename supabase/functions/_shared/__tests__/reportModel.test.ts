// Modèle de rapport du dossier : ce qui est repris d'un mois sur l'autre, ce qui suit le standard, ce qui s'ajoute seul.
import { describe, expect, it } from "vitest";
import { applyModel, blockLabel, cleanPages, customCheck, modelFromPlan, newBlock, planPages, unusedStandard, widgetKey, type ModelPage } from "../reportModel.ts";
import { renderDashboard, type DashPlan } from "../dashboardRender.ts";

// Plan standard d'août (2 mois d'historique, pas de relevés bancaires exploitables).
const AUG: ModelPage[] = [
  { key: "mois", title: "Le mois", widgets: [
    { type: "points", title: "Les 3 points du mois" },
    { type: "kpi_row", items: [{ metric: "ebitda" }, { metric: "ca" }] },
    { type: "bridge" },
    { type: "line", title: "CA — 2 derniers mois", metrics: ["ca"] },
    { type: "callout", title: "Lecture", text: "Août : le résultat tient." },
  ] },
  { key: "tresorerie", title: "Trésorerie", widgets: [
    { type: "kpi_row", items: [{ metric: "cash_end" }, { metric: "cash_variation" }] },
    { type: "bar", title: "Trésorerie : début et fin de mois", metrics: ["cash_start", "cash_end"] },
  ] },
  { key: "chiffres", title: "Les chiffres", widgets: [{ type: "table", title: "Ventes", metrics: ["ca"] }] },
];
// Plan standard de novembre : plus d'historique, la prévision à 13 semaines et le prévisionnel sont arrivés.
const NOV: ModelPage[] = [
  { key: "mois", title: "Le mois", widgets: [
    { type: "points", title: "Les 3 points du mois" },
    { type: "kpi_row", items: [{ metric: "ebitda" }, { metric: "ca" }, { metric: "cash_end" }] },
    { type: "bridge" },
    { type: "line", title: "CA — 4 derniers mois", metrics: ["ca"] },
    { type: "callout", title: "Lecture", text: "Novembre : le personnel pèse." },
  ] },
  { key: "tresorerie", title: "Trésorerie", widgets: [
    { type: "kpi_row", items: [{ metric: "cash_end" }, { metric: "cash_variation" }] },
    { type: "cash_forecast" },
    { type: "bar", title: "Trésorerie : début et fin de mois", metrics: ["cash_start", "cash_end"] },
  ] },
  { key: "previsionnel", title: "Prévisionnel", widgets: [{ type: "forecast_kpis" }, { type: "forecast_plan" }] },
  { key: "chiffres", title: "Les chiffres", widgets: [{ type: "table", title: "Ventes", metrics: ["ca"] }] },
];
const types = (p: ModelPage) => p.widgets.map((w) => w.type);

describe("identité et nettoyage des blocs", () => {
  it("un titre « N derniers mois » garde la même identité d'un mois sur l'autre", () => {
    expect(widgetKey(AUG[0].widgets[3])).toBe(widgetKey(NOV[0].widgets[3]));
    expect(widgetKey({ type: "kpi_row", items: [{ metric: "ca" }] })).not.toBe(widgetKey({ type: "kpi_row", items: [{ metric: "cash_end" }] }));
  });
  it("types inconnus et champs douteux écartés, tailles bornées", () => {
    const p = cleanPages([{ title: "  ", widgets: [{ type: "script", text: "x" }, { type: "bar", metrics: ["ca", 3, null], title: " T ", custom: "oui" }, null, "x"] }, "page"]);
    expect(p[0]).toEqual({ title: "Page", widgets: [{ type: "bar", metrics: ["ca"], title: "T" }] });
    expect(p[1]).toEqual({ title: "Page", widgets: [] });
    expect(planPages([{ title: "A", widgets: [] }, { title: "B", widgets: [{ type: "bar", metrics: ["ca"], custom: true }] }])).toEqual([{ title: "B", widgets: [{ type: "bar", metrics: ["ca"] }] }]);
  });
  it("libellé d'un bloc sans titre : son type et ses indicateurs", () => {
    expect(blockLabel({ type: "kpi_row", items: [{ metric: "ca" }, { metric: "ebitda" }] }, { ca: "CA net", ebitda: "Résultat" })).toBe("Chiffres clés : CA net, Résultat");
    expect(blockLabel({ type: "bridge" })).toBe("Pourquoi le résultat a bougé");
    expect(blockLabel({ type: "bar", title: "Mon titre", metrics: ["ca"] })).toBe("Mon titre");
  });
});

describe("enregistrer le modèle", () => {
  it("sans modification : rien n'est marqué, les lectures du mois sont écartées", () => {
    const m = modelFromPlan(AUG, AUG);
    expect(m.pages.flatMap((p) => p.widgets).some((w) => w.custom)).toBe(false);
    expect(m.pages[0].widgets.some((w) => w.type === "callout")).toBe(false);
    expect(m.base).toContain(widgetKey({ type: "bridge" }));
    expect(m.base).toContain("@trésorerie");
  });
  it("bloc retitré, modifié ou ajouté : marqué comme repris tel quel ; note fixe gardée", () => {
    const pages = JSON.parse(JSON.stringify(AUG)) as ModelPage[];
    pages[0].widgets[3].title = "Mon chiffre d'affaires";
    pages[1].widgets[0].items = [{ metric: "cash_end" }];
    pages[1].widgets.push(newBlock("callout", { text: "Objectif : 2 mois de charges fixes d'avance." })!);
    const m = modelFromPlan(pages, AUG);
    expect(m.pages[0].widgets[3]).toMatchObject({ title: "Mon chiffre d'affaires", custom: true });
    expect(m.pages[1].widgets[0].custom).toBe(true);
    expect(m.pages[1].widgets[2]).toMatchObject({ type: "callout", keep: true, custom: true });
    expect(m.pages[0].widgets[0].custom).toBeUndefined();
  });
});

describe("appliquer le modèle au mois", () => {
  it("modèle identique au standard : le rapport suit le standard du mois (titres, indicateurs, lectures)", () => {
    const r = applyModel(modelFromPlan(AUG, AUG), NOV);
    expect(r.pages[0].widgets[3].title).toBe("CA — 4 derniers mois");
    expect(r.pages[0].widgets[1].items).toHaveLength(3);
    expect(r.pages[0].widgets.at(-1)).toMatchObject({ type: "callout", text: "Novembre : le personnel pèse." });
  });
  it("ce qui est nouveau depuis le modèle s'ajoute seul, à sa place", () => {
    const r = applyModel(modelFromPlan(AUG, AUG), NOV);
    expect(r.pages.map((p) => p.title)).toEqual(["Le mois", "Trésorerie", "Prévisionnel", "Les chiffres"]);
    expect(types(r.pages[1])).toEqual(["kpi_row", "cash_forecast", "bar"]);
    expect(r.added).toEqual([{ page: "Trésorerie", label: "Trésorerie à 13 semaines" }, { page: "Prévisionnel", label: "Prévisionnel : écarts et atterrissage" }, { page: "Prévisionnel", label: "Prévisionnel : l'exercice mois par mois" }]);
  });
  it("ce que l'équipe a retiré, déplacé ou réordonné reste tel quel", () => {
    const pages = JSON.parse(JSON.stringify(AUG)) as ModelPage[];
    pages[0].widgets = [pages[0].widgets[1], pages[0].widgets[0], pages[0].widgets[3]]; // chiffres clés d'abord, pont retiré
    pages.splice(1, 1); // page Trésorerie retirée
    pages[0].widgets.push({ type: "bar", title: "Trésorerie : début et fin de mois", metrics: ["cash_start", "cash_end"] }); // bloc déplacé
    const r = applyModel(modelFromPlan(pages, AUG), NOV);
    expect(r.pages.map((p) => p.title)).toEqual(["Le mois", "Prévisionnel", "Les chiffres"]); // Trésorerie non recréée
    // la prévision à 13 semaines, nouvelle, rejoint le bloc de trésorerie que l'équipe a gardé (à sa place d'origine : juste avant)
    expect(types(r.pages[0])).toEqual(["kpi_row", "points", "line", "cash_forecast", "bar", "callout"]);
    expect(r.added.map((a) => a.page)).toEqual(["Le mois", "Prévisionnel", "Prévisionnel"]);
  });
  it("page retirée en entier : elle n'est pas recréée, même si de nouveaux blocs y arrivent", () => {
    const pages = JSON.parse(JSON.stringify(AUG)) as ModelPage[];
    pages.splice(1, 1);
    const r = applyModel(modelFromPlan(pages, AUG), NOV);
    expect(r.pages.map((p) => p.title)).toEqual(["Le mois", "Prévisionnel", "Les chiffres"]);
    expect(r.pages.flatMap(types)).not.toContain("cash_forecast");
  });
  it("page renommée : elle reçoit toujours les nouveaux blocs et la lecture du mois", () => {
    const pages = JSON.parse(JSON.stringify(AUG)) as ModelPage[];
    pages[0].title = "L'essentiel"; pages[1].title = "Ta caisse";
    const r = applyModel(modelFromPlan(pages, AUG), NOV);
    expect(r.pages.map((p) => p.title)).toEqual(["L'essentiel", "Ta caisse", "Prévisionnel", "Les chiffres"]);
    expect(types(r.pages[1])).toEqual(["kpi_row", "cash_forecast", "bar"]);
    expect(r.pages[0].widgets.at(-1)).toMatchObject({ type: "callout", text: "Novembre : le personnel pèse." });
    expect(r.added[0]).toEqual({ page: "Ta caisse", label: "Trésorerie à 13 semaines" });
  });
  it("bloc standard présent sur deux pages : ajouté aux deux, chacun sur la sienne", () => {
    const nov = JSON.parse(JSON.stringify(NOV)) as ModelPage[];
    nov[1].widgets.push({ type: "forecast_cash" }); nov[2].widgets.splice(1, 0, { type: "forecast_cash" });
    const r = applyModel(modelFromPlan(AUG, AUG), nov, { cash_end: "Trésorerie fin de mois" });
    expect(types(r.pages[1])).toEqual(["kpi_row", "cash_forecast", "bar", "forecast_cash"]);
    expect(types(r.pages[2])).toEqual(["forecast_kpis", "forecast_cash", "forecast_plan"]);
  });
  it("bloc modifié à la main : repris tel quel, même si le standard a changé", () => {
    const pages = JSON.parse(JSON.stringify(AUG)) as ModelPage[];
    pages[0].widgets[1] = { type: "kpi_row", items: [{ metric: "ebitda" }, { metric: "covers" }] };
    const r = applyModel(modelFromPlan(pages, AUG), NOV);
    expect(r.pages[0].widgets[1].items).toEqual([{ metric: "ebitda" }, { metric: "covers" }]);
    expect(r.pages[0].widgets[1].custom).toBeUndefined();
    expect(r.pages[0].widgets.filter((w) => w.type === "kpi_row")).toHaveLength(1);
  });
  it("modèle enregistré avec le prévisionnel : sa page reste là où l'équipe l'a mise", () => {
    const pages = JSON.parse(JSON.stringify(NOV)) as ModelPage[];
    const [prev] = pages.splice(2, 1); pages.splice(1, 0, prev); prev.widgets.reverse();
    const r = applyModel(modelFromPlan(pages, NOV), NOV);
    expect(r.pages.map((p) => p.title)).toEqual(["Le mois", "Prévisionnel", "Trésorerie", "Les chiffres"]);
    expect(types(r.pages[1])).toEqual(["forecast_plan", "forecast_kpis"]);
    expect(r.added).toEqual([]);
  });
});

describe("éditeur", () => {
  it("bloc personnalisé : absent du standard ou modifié ; une lecture du mois ne l'est jamais", () => {
    const perso = customCheck(NOV);
    expect(perso({ type: "line", title: "CA — 2 derniers mois", metrics: ["ca"] })).toBe(false); // même bloc, autre mois
    expect(perso({ type: "line", title: "CA — 4 derniers mois", metrics: ["ca", "ebitda"] })).toBe(true);
    expect(perso({ type: "bar", title: "Mes ventes", metrics: ["ca", "ebitda"] })).toBe(true);
    expect(perso({ type: "callout", title: "Lecture", text: "…" })).toBe(false);
  });
  it("blocs standard absents de la mise en page", () => {
    const pages = JSON.parse(JSON.stringify(NOV)) as ModelPage[];
    pages[1].widgets.splice(1, 1); pages.splice(2, 1);
    expect(unusedStandard(pages, NOV).map((u) => `${u.page} · ${u.widget.type}`)).toEqual(["Trésorerie · cash_forecast", "Prévisionnel · forecast_kpis", "Prévisionnel · forecast_plan"]);
  });
  it("création d'un bloc : bornes et champs requis", () => {
    expect(newBlock("kpi_row", { metrics: ["ca", "ca", "ebitda"] })).toEqual({ type: "kpi_row", items: [{ metric: "ca" }, { metric: "ebitda" }], custom: true });
    expect(newBlock("bar", { metrics: ["ca"] })).toBeNull();
    expect(newBlock("ranking", { breakdown: "sales_by_channel", title: " Canaux " })).toEqual({ type: "ranking", title: "Canaux", breakdown: "sales_by_channel", custom: true });
    expect(newBlock("callout", { text: " " })).toBeNull();
    expect(newBlock("pnl", {})).toBeNull();
  });
  it("le plan issu d'un modèle se rend : note fixe affichée, blocs sans donnée ignorés", () => {
    const pages = JSON.parse(JSON.stringify(AUG)) as ModelPage[];
    pages[0].widgets.push(newBlock("callout", { title: "Objectif", text: "Tenir 30 % de coût matière." })!);
    const r = applyModel(modelFromPlan(pages, AUG), NOV);
    const html = renderDashboard({ client: "Restaurant Exemple", period: "2026-11-01", currency: "HKD", metrics: { ca: { value: 1460000, label: "CA net", unit: "CUR" }, ebitda: { value: 123500, label: "Résultat d'exploitation", unit: "CUR" } },
      history: { months: [], series: {}, labels: {} } }, { pages: r.pages } as DashPlan);
    expect(html).toContain("Tenir 30 % de coût matière.");
    expect(html).not.toContain("Prévisionnel"); // aucun prévisionnel dans ce rendu : la page vide n'est pas affichée
  });
});

describe("largeur des blocs", () => {
  it("une largeur valide est gardée, une largeur inconnue est écartée", () => {
    const p = cleanPages([{ title: "P", widgets: [{ type: "donut", metrics: ["a", "b"], width: "half" }, { type: "bar", metrics: ["a", "b"], width: "huge" }] }]);
    expect(p[0].widgets[0].width).toBe("half");
    expect(p[0].widgets[1]).not.toHaveProperty("width");
  });
  it("rétrécir un bloc standard ne le rend pas personnalisé : il suit le standard du mois et garde sa largeur", () => {
    const pages = JSON.parse(JSON.stringify(AUG)) as ModelPage[];
    pages[0].widgets[3] = { ...pages[0].widgets[3], width: "half" }; // la courbe du CA
    expect(customCheck(AUG)(pages[0].widgets[3])).toBe(false);
    const m = modelFromPlan(pages, AUG);
    expect(m.pages[0].widgets[3]).toMatchObject({ width: "half" });
    expect(m.pages[0].widgets[3]).not.toHaveProperty("custom");
    const r = applyModel(m, NOV);
    expect(r.pages[0].widgets[3]).toMatchObject({ title: "CA — 4 derniers mois", width: "half" });
  });
  it("un bloc personnalisé garde aussi sa largeur", () => {
    const pages = JSON.parse(JSON.stringify(AUG)) as ModelPage[];
    pages[1].widgets.push({ type: "kpi_row", title: "Staff ratio", items: [{ metric: "payroll_rate" }], width: "half" });
    const r = applyModel(modelFromPlan(pages, AUG), NOV);
    expect(r.pages[1].widgets.find((w) => w.title === "Staff ratio")).toMatchObject({ width: "half" });
  });
});
