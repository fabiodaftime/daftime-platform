import { describe, expect, it } from "vitest";
import { buildYear, lineKinds, yearTsv, type YearMonthInput } from "../yearView.ts";
import { buildStandardized, type Catalog } from "../templates.ts";

const CAT: Catalog = {
  slug: "ecommerce",
  sections: [{ key: "pl", label: "Compte de résultat" }, { key: "kpi", label: "Indicateurs" }, { key: "cash", label: "Trésorerie" }],
  lines: [
    { id: "ca", label: "CA net", section: "pl", unit: "CUR" },
    { id: "cogs", label: "Coût des produits", section: "pl", unit: "CUR" },
    { id: "cm2", label: "CM2", section: "pl", unit: "CUR", formula: "ca - cogs" },
    { id: "ads_total", label: "Publicité", section: "pl", unit: "CUR" },
    { id: "cm3", label: "Marge après pub", section: "pl", unit: "CUR", formula: "cm2 - ads_total" },
    { id: "mer", label: "MER", section: "kpi", unit: "x", formula: "ca / ads_total" },
    { id: "breakeven_roas", label: "Point mort pub", section: "kpi", unit: "x", formula: "ca / cm2" },
    { id: "orders", label: "Commandes", section: "kpi", unit: "" },
    { id: "repeat_60d", label: "Rachat à 60 jours", section: "kpi", unit: "%" },
    { id: "cash_start", label: "Trésorerie de début", section: "cash", unit: "CUR" },
    { id: "cash_end", label: "Trésorerie de fin", section: "cash", unit: "CUR" },
  ] as Catalog["lines"],
  checks: [],
};
const p = (i: number) => `2025-${String(i + 1).padStart(2, "0")}-01`;
const month = (i: number, inputs: Record<string, number>, extra: Partial<NonNullable<YearMonthInput["data"]>> = {}): YearMonthInput =>
  ({ period: p(i), data: { ...(buildStandardized(CAT, inputs, {}, "EUR").data as object), meta: { validated: true }, ...extra } as YearMonthInput["data"] });
// Douze mois : CA de 10 000, sauf novembre (30 000) ; pub à 2 000, sauf mars où elle mange toute la marge.
const YEAR = Array.from({ length: 12 }, (_, i) => month(i, {
  ca: i === 10 ? 30000 : 10000, cogs: i === 10 ? 15000 : 5000, ads_total: i === 2 ? 6000 : 2000, orders: 100, repeat_60d: 20,
  cash_start: 1000 + i * 100, cash_end: i === 5 ? 200 : 1100 + i * 100 }));

describe("vue d'année", () => {
  const v = buildYear(CAT, "EUR", YEAR, "2025-12-01")!;
  it("additionne les flux, garde le dernier niveau, recalcule les ratios sur le total", () => {
    expect(v.present).toBe(12);
    expect(v.total.ca).toBe(140000);
    expect(v.total.cm3).toBe(140000 - 70000 - 28000);
    expect(v.total.orders).toBe(1200);
    expect(v.total.mer).toBe(5);                       // 140 000 / 28 000, pas la moyenne des MER mensuels
    expect(v.total.breakeven_roas).toBe(2);
    expect(v.total.cash_start).toBe(1000);             // celle du premier mois
    expect(v.total.cash_end).toBe(2200);               // celle du dernier mois
    expect(v.total.repeat_60d).toBeUndefined();        // un taux saisi ne se reporte pas
  });
  it("donne chaque poste mois par mois, avec sa part du CA de l'année", () => {
    const cogs = v.sections[0].lines.find((l) => l.id === "cogs")!;
    expect(cogs.months).toHaveLength(12);
    expect(cogs.months[10]).toBe(15000);
    expect(cogs.share).toBe(50);
    expect(v.sections.map((s) => s.label)).toEqual(["Compte de résultat", "Indicateurs", "Trésorerie"]);
  });
  it("faits de l'année : marge, publicité sous le point mort, saisonnalité, trésorerie", () => {
    expect(v.facts[0]).toContain("42 000 EUR de marge après pub".replace(/ /g, " ").replace("42 000", (42000).toLocaleString("fr-FR")));
    expect(v.facts[0]).toContain("1 mois dans le rouge (mars 2025)");
    expect(v.facts.find((f) => f.startsWith("Publicité"))).toContain("sous le point mort 1 mois (mars 2025)");
    expect(v.facts.find((f) => f.startsWith("Saisonnalité"))).toContain("novembre 2025 est le meilleur mois");
    expect(v.facts.find((f) => f.startsWith("Trésorerie"))).toContain("point bas à 200 EUR fin juin 2025");
  });
  it("mois absents : dits, et le total ne porte que les mois lus", () => {
    const w = buildYear(CAT, "EUR", YEAR.slice(0, 9), "2025-12-01")!;
    expect(w.present).toBe(9);
    expect(w.missing).toEqual(["2025-10-01", "2025-11-01", "2025-12-01"]);
    expect(w.total.ca).toBe(90000);
    expect(buildYear(CAT, "EUR", [], "2025-12-01")).toBeNull();
  });
  it("groupe : chaque dossier sur l'année, ratios recalculés, et le dossier qui perd est nommé", () => {
    const by = (eu: number, mx: number) => ({ breakdowns: { by_entity: { rows: [
      { label: "Europe", values: { ca: 8000, cm2: 4000, cm3: eu, ads_total: 1000 } },
      { label: "Mexique", values: { ca: 2000, cm2: 500, cm3: mx, ads_total: 1000 } },
      { label: "Total du groupe", values: { ca: 10000 } }] } } });
    const g = buildYear(CAT, "EUR", YEAR.map((m, i) => ({ ...m, data: { ...m.data!, ...by(3000, -500) } as YearMonthInput["data"], period: p(i) })), "2025-12-01")!;
    expect(g.entities.map((e) => e.name)).toEqual(["Europe", "Mexique"]);
    expect(g.entities[1].cm3).toBe(-6000);
    expect(g.entities[1].breakeven).toBe(4);           // 24 000 / 6 000
    expect(g.entities[1].mer).toBe(2);
    expect(g.facts.some((f) => f.startsWith("Mexique") && f.includes("cachée par le total du groupe"))).toBe(true);
  });
  it("s'exporte en tableau tabulé", () => {
    const t = yearTsv(v).split("\n");
    expect(t[0].split("\t").slice(0, 3)).toEqual(["Poste", "Unité", "janvier 2025"]);
    expect(t.find((l) => l.startsWith("CA net"))!.split("\t")[14]).toBe("140000");
  });
});

// Constaté en production le 30 déc. 2026 sur un vrai dossier : part de nouveaux clients de l'année à 240 %, jours de
// stock à 8 pour 27 sur le dernier mois, « 0,0 % du CA » sur le panier moyen, « cM3 » dans les faits.
describe("vue d'année : niveaux, clients et postes manquants", () => {
  const CAT2: Catalog = {
    slug: "ecommerce",
    sections: [{ key: "pl", label: "Compte de résultat" }, { key: "kpi", label: "Indicateurs" }],
    lines: [
      { id: "ca", label: "CA net", section: "pl", unit: "CUR" },
      { id: "cogs", label: "Coût des produits", section: "pl", unit: "CUR" },
      { id: "cm2", label: "CM2 — marge après opérations", section: "pl", unit: "CUR", formula: "ca - cogs" },
      { id: "ads_total", label: "Dépense publicitaire totale", section: "pl", unit: "CUR" },
      { id: "cm3", label: "CM3 — marge après acquisition", section: "pl", unit: "CUR", formula: "cm2 - coalesce(ads_total, 0)" },
      { id: "orders", label: "Commandes", section: "kpi", unit: "" },
      { id: "aov", label: "Panier moyen", section: "kpi", unit: "CUR", formula: "ca / orders" },
      { id: "new_customers", label: "Nouveaux clients", section: "kpi", unit: "" },
      { id: "returning_customers", label: "Clients récurrents", section: "kpi", unit: "" },
      { id: "total_customers", label: "Clients actifs", section: "kpi", unit: "" },
      { id: "new_customer_share", label: "Part de nouveaux clients", section: "kpi", unit: "%", formula: "new_customers / total_customers * 100" },
      { id: "purchase_frequency", label: "Fréquence d'achat", section: "kpi", unit: "", formula: "orders / total_customers" },
      { id: "inventory_value", label: "Valeur du stock", section: "kpi", unit: "CUR" },
      { id: "stock_days", label: "Jours de stock", section: "kpi", unit: "j", formula: "inventory_value / cogs * 30" },
      { id: "cash_start", label: "Trésorerie de début", section: "kpi", unit: "CUR" },
      { id: "cash_end", label: "Trésorerie de fin", section: "kpi", unit: "CUR" },
      { id: "cash_variation", label: "Variation de trésorerie", section: "kpi", unit: "CUR", formula: "cash_end - cash_start" },
    ] as Catalog["lines"],
    checks: [],
  };
  const m2 = (i: number, inputs: Record<string, number>): YearMonthInput =>
    ({ period: p(i), data: buildStandardized(CAT2, inputs, {}, "EUR").data as YearMonthInput["data"] });
  // Quatre mois : 600 clients actifs par mois dont 400 nouveaux ; stock connu le dernier mois seulement ; pas de pub en janvier.
  const four = Array.from({ length: 4 }, (_, i) => m2(i, {
    ca: 10000, cogs: 4000, orders: 660, new_customers: 400, returning_customers: 200, total_customers: 600,
    cash_start: 1000 + i * 100, cash_end: 1100 + i * 100,
    ...(i > 0 ? { ads_total: 2000 } : {}), ...(i === 3 ? { inventory_value: 8000 } : {}) }));
  const y = buildYear(CAT2, "EUR", four, "2025-04-01", 4)!;
  const line = (id: string) => y.sections.flatMap((s) => s.lines).find((l) => l.id === id)!;

  it("reconnaît un flux, un niveau, et un niveau rapporté à un flux", () => {
    const k = lineKinds(CAT2);
    expect([k.get("cm3"), k.get("inventory_value"), k.get("cash_variation"), k.get("stock_days"), k.get("new_customer_share")]).toEqual(["flow", "level", "level", "mixed", "flow"]);
  });
  it("parts et fréquences de clients : moyenne pondérée des mois, jamais au-dessus de 100 %", () => {
    expect(y.total.new_customer_share).toBeCloseTo(66.67, 1);   // 1 600 / 2 400, pas 1 600 / 600
    expect(y.total.purchase_frequency).toBe(1.1);
    expect(line("total_customers").total).toBeNull();           // pas de total d'année : le même client y serait compté 4 fois
    expect(line("returning_customers").total).toBeNull();
    expect(line("new_customers").total).toBe(1600);
    expect(line("total_customers").months).toEqual([600, 600, 600, 600]);
  });
  it("jours de stock : stock du dernier mois sur le coût des ventes d'un mois moyen", () => {
    expect(y.total.stock_days).toBe(60);                         // 8 000 / 4 000 × 30, pas 8 000 / 16 000 × 30
    expect(line("stock_days").months[3]).toBe(60);
  });
  it("part du CA : ni pour un montant par commande, ni pour un niveau à une date", () => {
    expect(line("cogs").share).toBe(40);
    expect(line("cm3").share).toBe(45);
    expect(line("aov").share).toBeNull();
    expect(line("inventory_value").share).toBeNull();
    expect(line("cash_end").share).toBeNull();
    expect(line("cash_variation").share).toBeNull();
  });
  it("poste de la marge sans montant un mois : dit, le total ne le compte pas", () => {
    expect(y.gaps).toEqual(["Dépense publicitaire totale : aucun montant en janvier 2025."]);
    expect(buildYear(CAT, "EUR", YEAR, "2025-12-01")!.gaps).toEqual([]);
  });
  it("un sigle garde ses capitales dans les faits", () => {
    expect(y.facts[0]).toContain("EUR de CM3 — marge après acquisition");
    expect(y.facts[0]).not.toContain("cM3");
  });
});
