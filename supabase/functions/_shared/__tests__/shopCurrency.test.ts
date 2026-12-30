// @vitest-environment node
// Devise de la boutique ≠ devise du dossier : un shop qui vend en dollars, suivi en euros (cas du 30 déc. 2026).
import { describe, expect, it } from "vitest";
import { parseFile, type ParseCtx } from "../parsers.ts";
import { shopCurrency } from "../clientProfile.ts";
import { conversionsOf, trackConversions } from "../fx.ts";
import { mergeParsed, finalize } from "../standardizeCore.ts";
import type { Catalog } from "../templates.ts";

const USD = 0.9;
const eur = (extra: Partial<ParseCtx> = {}): ParseCtx => ({ reporting: "EUR", factor: { EUR: 1, USD }, period: "2026-11-01", activity: "ecommerce", ...extra });
const inUsd = () => eur({ shopCurrency: "USD" });

const SALES = [`"Month","Orders","Gross sales","Discounts","Returns","Net sales","Shipping charges","Taxes","Total sales"`,
  `"2026-10-01",900,50000,-5000,-1000,44000,2000,500,46500`,
  `"2026-11-01",1000,60000,-6000,-2000,52000,3000,700,55700`].join("\n");
const COGS = [`"Month","Sale ID","Order name","Product title at time of sale","Product variant title at time of sale","Cost of goods sold"`,
  `"2026-10-01",1,"#1","Bar",,5`, `"2026-11-01",2,"#2","Bar",,5`, `"2026-11-01",3,"#3","Bar",,0`, `"2026-11-01",4,"#4","Shampoo",,10`].join("\n");

describe("réglage de la fiche", () => {
  it("ne vaut que si elle est renseignée, bien écrite et différente de la devise du dossier", () => {
    expect(shopCurrency({ currency: "EUR", shop_currency: "usd" })).toBe("USD");
    expect(shopCurrency({ currency: "EUR", shop_currency: "EUR" })).toBeNull();
    expect(shopCurrency({ currency: "EUR", shop_currency: null })).toBeNull();
    expect(shopCurrency({ currency: "EUR", shop_currency: "dollars" })).toBeNull();
    expect(shopCurrency({ currency: "EUR" })).toBeNull();
  });
});

describe("exports Shopify d'une boutique en dollars dans un dossier en euros", () => {
  it("sans réglage : rien ne change (montants pris dans la devise du dossier)", () => {
    const p = parseFile("Total sales over time - 2026-01-01 - 2026-12-29.csv", SALES, eur())!;
    expect(p.values).toMatchObject({ ca: 52000, gross_sales: 60000, refunds: 2000, orders: 1000, shipping_billed: 3000 });
    expect(p.sources.ca).not.toContain("converti");
    expect(p.note).toContain("EUR");
    expect(parseFile("Total sales over time - 2026-01-01 - 2026-12-29.csv", SALES, eur({ shopCurrency: "EUR" }))).toEqual(p);
    expect(parseFile("Total sales over time - 2026-01-01 - 2026-12-29.csv", SALES, eur({ shopCurrency: null }))).toEqual(p);
  });
  it("ventes : montants convertis, commandes intactes, conversion dite dans l'origine", () => {
    const p = parseFile("Total sales over time - 2026-01-01 - 2026-12-29.csv", SALES, inUsd())!;
    expect(p.currency).toBe("EUR");
    expect(p.values).toEqual({ ca: 46800, gross_sales: 54000, refunds: 1800, orders: 1000, shipping_billed: 2700 });
    expect(p.revenueCandidate).toBe(46800);
    expect(p.sources.ca).toMatch(/colonne «Net sales».* · converti de USD en EUR$/);
    expect(p.sources.orders).not.toContain("converti");
    // Contrôles croisés (encaissements, taxes) : convertis aussi.
    expect(p.aux).toEqual({ salesTTC: 50130, taxesCollected: 630 });
    // La note cite les montants du fichier, dans SA devise.
    expect(p.note).toContain("USD");
    expect(p.note).not.toContain("EUR");
  });
  it("coût des marchandises : total et coûts observés convertis, décomptes intacts", () => {
    const p = parseFile("Cost of goods sold by order - 2026-01-01 - 2026-12-29.csv", COGS, inUsd())!;
    expect(p.values).toEqual({ cogs: 13.5 });
    expect(p.aux).toMatchObject({ cogsLines: 3, cogsZeroLines: { Bar: 1 }, cogsObserved: { Bar: 4.5, "Bar§": 4.5 }, soldByProduct: { BAR: 2, SHAMPOO: 1 } });
  });
  it("commandes ligne à ligne : ventes par jour et par produit converties, nombre de commandes intact", () => {
    const csv = [`"Day","Order name","Product title at time of sale","Net sales","Gross sales","Returns"`,
      `"2026-11-03","#10","Bar",100,110,0`, `"2026-11-03","#11","Shampoo",50,50,0`, `"2026-11-09","#12","Bar",200,200,-20`].join("\n");
    const p = parseFile("Net sales by order - 2026-11-01 - 2026-11-30.csv", csv, inUsd())!;
    expect(p.values).toEqual({ ca: 315, orders: 3, units: 3, gross_sales: 324, refunds: 18 });
    expect(p.breakdowns?.daily_sales.rows).toEqual([{ label: "2026-11-03", value: 135 }, { label: "2026-11-09", value: 180 }]);
    expect(p.breakdowns?.top_products.rows).toEqual([{ label: "Bar", value: 270 }, { label: "Shampoo", value: 45 }]);
  });
  it("marge par produit d'un cumul : montants convertis, taux intact", () => {
    const csv = [`"Product title","Net sales","Cost of goods sold","Gross profit"`, `"Bar",1000,250,750`, `"Shampoo",500,100,400`].join("\n");
    const p = parseFile("Gross profit by product - 2026-01-01 - 2026-11-30.csv", csv, inUsd())!;
    const rows = p.breakdowns?.product_margin_period.rows ?? [];
    expect(rows[0]).toEqual({ label: "Bar", value: 900, values: { net_sales: 900, cogs: 225, gross_profit: 675, margin: 75 } });
  });
  it("sessions et clients : jamais convertis", () => {
    const traffic = [`"Month","Sessions","Sessions with cart additions","Conversion rate"`, `"2026-11-01",120000,9000,0.04`].join("\n");
    expect(parseFile("Conversion rate over time - 2026-01-01 - 2026-12-29.csv", traffic, inUsd())!.values).toEqual({ sessions: 120000, add_to_carts: 9000 });
    const cust = [`"Month","New or returning customer","Customers"`, `"2026-11-01","New",700`, `"2026-11-01","Returning",300`].join("\n");
    expect(parseFile("New vs returning customers - 2026-01-01 - 2026-12-29.csv", cust, inUsd())!.values).toEqual({ new_customers: 700, returning_customers: 300, total_customers: 1000 });
  });
  it("la conversion est notée dans le mois : devise convertie, ou devise sans cours", () => {
    const factor = trackConversions({ EUR: 1, USD }, "EUR");
    parseFile("Total sales over time - 2026-01-01 - 2026-12-29.csv", SALES, { ...inUsd(), factor });
    expect(conversionsOf(factor)).toEqual({ converted: ["USD"], missing: [] });
    const none = trackConversions({ EUR: 1 }, "EUR");
    parseFile("Total sales over time - 2026-01-01 - 2026-12-29.csv", SALES, { ...eur({ shopCurrency: "QAR" }), factor: none });
    expect(conversionsOf(none)).toEqual({ converted: [], missing: ["QAR"] });
  });
  it("devise sans cours : montants laissés tels quels, sans dire qu'ils sont convertis", () => {
    const p = parseFile("Total sales over time - 2026-01-01 - 2026-12-29.csv", SALES, eur({ shopCurrency: "QAR" }))!;
    expect(p.values.ca).toBe(52000);
    expect(p.sources.ca).not.toContain("converti");
  });
});

describe("mois complet : exports convertis une seule fois, à côté d'un compte de résultat en dollars lu par l'IA", () => {
  const TPL: Catalog = { sections: [{ key: "pnl", label: "Compte de résultat" }, { key: "kpi", label: "Indicateurs" }],
    lines: [{ id: "ca", label: "Chiffre d'affaires net", section: "pnl", unit: "CUR", core: true },
      { id: "ads_total", label: "Dépense publicitaire totale", section: "pnl", unit: "CUR" },
      { id: "orders", label: "Nombre de commandes", section: "kpi", unit: "" }], checks: [] };
  it("ventes, pub et commandes dans la même devise, sans double conversion", () => {
    const factor = trackConversions({ EUR: 1, USD }, "EUR");
    const name = "Total sales over time - 2026-01-01 - 2026-12-29.csv";
    const p = { ...parseFile(name, SALES, { ...inUsd(), factor })!, file: name };
    const out = finalize({ tpl: TPL, activity: "ecommerce", currency: "EUR", period: "2026-11-01", entity: null, merged: mergeParsed([p], new Map(), (id) => id, "EUR"),
      llmExtracts: [{ file: "pnl.xlsx", type: "pnl", values: { ads_total: 20000 }, currency: "USD", by: "ia" }],
      factor, fxSource: "BCE", fxDay: "2026-11-27", skipped: [] });
    const rows = (out.data as { sections: { rows: { id: string; value: number }[] }[] }).sections.flatMap((x) => x.rows);
    const v = (id: string) => rows.find((r) => r.id === id)?.value;
    expect(v("ca")).toBe(46800);
    expect(v("ads_total")).toBe(18000);
    expect(v("orders")).toBe(1000);
    expect((out.data as { meta: { fx: { converted?: string[] } } }).meta.fx.converted).toEqual(["USD"]);
  });
});
