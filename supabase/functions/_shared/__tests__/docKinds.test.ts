// @vitest-environment node
// Classement des documents par nature, et arbitrage des sources qui en découle (restauration).
import { describe, expect, it } from "vitest";
import { feedsOf, guessKind, kindRank, lineSources, whyRetained } from "../docKinds.ts";
import { detectSource, keepKind, withKind } from "../detectSource.ts";
import { reconcile, type FileExtract } from "../reconcile.ts";
import { finalize, type Merged } from "../standardizeCore.ts";
import { flatValues } from "../marginBridge.ts";
import { CATALOG, CURRENCY, NOV, PERIOD } from "./restaurantFixture.ts";

const label = (id: string) => id;
const kindOfName = (n: string, text = "") => guessKind(n, text)?.kind ?? null;

describe("classement par le nom et le contenu", () => {
  it("les 12 pièces mensuelles d'un restaurant sont classées sans IA", () => {
    expect(kindOfName("01_POS_Z-report_2026-09.pdf")).toBe("pos");
    expect(kindOfName("02_POS_daily-sales_2026-09.csv", "Date,Day,Covers Lunch,Covers Dinner,Covers Total,Gross Sales,Discounts,Net Sales")).toBe("pos_detail");
    expect(kindOfName("03_POS_item-sales_2026-09.csv", "Item,Department,Category,Menu Price,Quantity Sold,Net Sales (HKD)")).toBe("pos_detail");
    expect(kindOfName("04_Bank-statement_current-account_2026-09.csv")).toBe("bank");
    expect(kindOfName("05_Bank-statement_savings-account_2026-09.csv")).toBe("bank");
    expect(kindOfName("06_Card-terminal_settlement-report_2026-09.csv")).toBe("psp");
    expect(kindOfName("07_Delivery-platforms_statement_2026-09.csv")).toBe("delivery");
    expect(kindOfName("08_Purchases-and-overheads_ledger_2026-09.xlsx")).toBe("purchases");
    expect(kindOfName("09_Payroll-register_2026-09.xlsx")).toBe("payroll");
    expect(kindOfName("10_Rent_debit-note_2026-09.pdf")).toBe("rent");
    expect(kindOfName("11_Utilities_bills-summary_2026-09.pdf")).toBe("utilities");
    expect(kindOfName("12_Inventory-count_2026-09-30.xlsx")).toBe("inventory");
  });
  it("le dossier permanent est mis de côté : ce ne sont pas des données du mois", () => {
    for (const n of ["Budget-and-cash-plan_FY2026-27.xlsx", "Loan-schedule_TL-0098231.csv", "Restaurant-fact-sheet.pdf", "Tenancy-agreement_key-terms.pdf", "Contexte-client_Le-Pavillon-Demo.md"])
      expect(kindOfName(n)).toBe("reference");
  });
  it("noms français, et pièges de mots voisins", () => {
    expect(kindOfName("Z de caisse septembre.pdf")).toBe("pos");
    expect(kindOfName("Journal de paie 2026-09.xlsx")).toBe("payroll");
    expect(kindOfName("fiche de paie Dupont.pdf")).toBe("payroll");
    expect(kindOfName("Relevé de compte BNP.pdf")).toBe("bank");
    expect(kindOfName("Compte de résultat 2026.pdf")).toBe("accounting");
    expect(kindOfName("Facture EDF.pdf")).toBe("utilities");
    expect(kindOfName("Inventaire fin de mois.xlsx")).toBe("inventory");
    expect(kindOfName("scan0012.pdf")).toBeNull();
  });
  it("le contenu tranche quand le nom ne dit rien", () => {
    expect(guessKind("export.csv", "Transaction Date,Scheme,Gross Amount,MDR Rate,MDR Fee,Net Settlement,Settlement Date")).toEqual({ kind: "psp", by: "contenu" });
    expect(guessKind("export.csv", "Employee,Basic Salary,Overtime,Employer MPF,Net Pay")).toEqual({ kind: "payroll", by: "contenu" });
  });
});

describe("ce qu'une nature peut renseigner", () => {
  it("chaque document n'est lu que pour ses postes ; un document de référence pour aucun", () => {
    expect(feedsOf("inventory", "restaurant")).toEqual(["food_cost", "beverage_cost"]);
    expect(feedsOf("psp", "restaurant")).toEqual(["payment_fees"]);
    expect(feedsOf("payroll", "restaurant")).toEqual(["payroll", "labor_hours", "headcount"]);
    expect(feedsOf("reference", "restaurant")).toEqual([]);
    expect(feedsOf("other", "restaurant")).toBeNull();
    expect(feedsOf("inventory", "ecommerce")).toBeNull();
    expect(feedsOf("bank", "restaurant")).toContain("cash_end");
    expect(feedsOf("bank", "restaurant")).not.toContain("ca");
  });
  it("ordre de confiance : l'inventaire avant les achats, la paie avant la banque", () => {
    expect(kindRank("food_cost", "inventory", "restaurant")).toBe(0);
    expect(kindRank("food_cost", "purchases", "restaurant")).toBeGreaterThan(0);
    expect(kindRank("payroll", "bank", "restaurant")).toBeGreaterThan(kindRank("payroll", "payroll", "restaurant")!);
    expect(kindRank("food_cost", "inventory", "ecommerce")).toBeNull();
    expect(whyRetained("food_cost", "inventory", "restaurant")).toMatch(/fait foi/);
    expect(lineSources("ecommerce")).toBeNull();
  });
});

describe("détection au dépôt", () => {
  it("un export de caisse n'est plus pris pour un rapport Shopify en restauration", () => {
    const csv = "Date,Day,Covers Total,Gross Sales,Discounts,Net Sales\n2026-09-01,Tue,113,40314.00,904.00,38769.00\n2026-09-02,Wed,119,47678.00,1034.00,45924.00";
    expect(detectSource("02_POS_daily-sales_2026-09.csv", csv, "ecommerce").parser).toBe("shopify");
    const d = detectSource("02_POS_daily-sales_2026-09.csv", csv, "restaurant");
    expect(d).toMatchObject({ recognized: false, kind: "pos_detail", kind_by: "nom", family: "sales" });
    expect(d.label).toMatch(/Détail des ventes/);
  });
  it("une nature choisie à la main ou par l'IA survit à une nouvelle détection", () => {
    const prev = withKind({ recognized: false, family: "other", label: "" }, "inventory", "manuel");
    const next = detectSource("scan0012.pdf", "", "restaurant");
    expect(next.kind).toBeUndefined();
    expect(keepKind(next, prev)).toMatchObject({ kind: "inventory", kind_by: "manuel", family: "inventory" });
    expect(keepKind(next, withKind(prev, "pos", "nom")).kind).toBeUndefined();
  });
});

describe("arbitrage par nature de document", () => {
  const ex = (file: string, kind: FileExtract["kind"], values: Record<string, number>, type: FileExtract["type"] = "other"): FileExtract => ({ file, kind, type, values, currency: "HKD" });
  const opts = { reporting: "HKD", activity: "restaurant" };

  it("septembre du test : la caisse, l'inventaire et la somme des comptes sont retenus", () => {
    const r = reconcile([
      ex("03_POS_item-sales.csv", "pos_detail", { ca: 1_082_050 }, "sales_export"),
      ex("01_POS_Z-report.pdf", "pos", { ca: 1_452_000 }, "sales_export"),
      ex("08_Purchases.xlsx", "purchases", { food_cost: 355_000, beverage_cost: 99_000 }, "invoice"),
      ex("12_Inventory.xlsx", "inventory", { food_cost: 441_000, beverage_cost: 90_000 }),
      ex("09_Payroll.xlsx", "payroll", { payroll: 472_000 }, "payroll"),
      ex("04_Bank_current.csv", "bank", { cash_end: 534_302.02, payroll: 441_500 }, "bank_statement"),
      ex("05_Bank_savings.csv", "bank", { cash_end: 260_318 }, "bank_statement"),
    ], label, opts);
    expect(r.values).toMatchObject({ ca: 1_452_000, food_cost: 441_000, beverage_cost: 90_000, payroll: 472_000, cash_end: 794_620.02 });
    expect(r.confidence).toMatchObject({ ca: "arbitrated", food_cost: "arbitrated", payroll: "arbitrated", cash_end: "single" });
    expect(r.sources.cash_end).toMatch(/additionnés \(2 documents/);
    expect(r.candidates.food_cost.map((c) => [c.kind, c.value, c.retained])).toEqual([["inventory", 441_000, true], ["purchases", 355_000, false]]);
    expect(r.candidates.cash_end.every((c) => c.retained && c.summed)).toBe(true);
    expect(r.why.food_cost).toMatch(/inventaire › comptabilité › achats/);
    expect(r.conflicts.every((c) => c.severity === "info")).toBe(true);
  });
  it("sans source qui fait foi, l'écart reste un conflit à trancher", () => {
    const r = reconcile([ex("achats.xlsx", "purchases", { food_cost: 355_000 }), ex("banque.csv", "bank", { food_cost: 300_000 })], label, opts);
    expect(r.values.food_cost).toBe(355_000);
    expect(r.confidence.food_cost).toBe("conflict");
    expect(r.conflicts[0]).toMatchObject({ id: "food_cost", severity: "warn" });
  });
  it("deux rapports de caisse du même mois ne s'additionnent pas ; deux plateformes de livraison, si", () => {
    const r = reconcile([ex("z1.pdf", "pos", { ca: 100 }), ex("z2.pdf", "pos", { ca: 140 }),
      ex("foodpanda.csv", "delivery", { delivery_fees: 30 }), ex("keeta.csv", "delivery", { delivery_fees: 20 })], label, opts);
    expect(r.values.ca).toBe(100);
    expect(r.confidence.ca).toBe("conflict");
    expect(r.values.delivery_fees).toBe(50);
  });
  it("le même relevé déposé sous deux noms ne double pas la trésorerie", () => {
    const r = reconcile([ex("releve.csv", "bank", { cash_end: 500 }), ex("releve (1).csv", "bank", { cash_end: 500 }), ex("epargne.csv", "bank", { cash_end: 200 })], label, opts);
    expect(r.values.cash_end).toBe(700);
    expect(r.candidates.cash_end.filter((c) => c.retained)).toHaveLength(2);
    expect(r.why.cash_end).toMatch(/doublon/);
  });
  it("document de nature inconnue : il passe après les sources classées", () => {
    const r = reconcile([ex("scan.pdf", null, { food_cost: 10 }, "sales_export"), ex("inventaire.xlsx", "inventory", { food_cost: 12 })], label, opts);
    expect(r.values.food_cost).toBe(12);
  });
  it("hors restauration, la priorité par type de source est inchangée", () => {
    const r = reconcile([ex("banque.csv", "bank", { ca: 90 }, "bank_statement"), ex("ventes.csv", "pos", { ca: 100 }, "sales_export")], label, { reporting: "EUR", activity: "ecommerce" });
    expect(r.values.ca).toBe(100);
    expect(r.confidence.ca).toBe("conflict");
  });
});

describe("finalisation en restauration", () => {
  const rows = (d: unknown) => (d as { sections: { rows: Record<string, unknown>[] }[] }).sections.flatMap((x) => x.rows);
  const merged = (values: Record<string, number>, extra: Partial<Merged> = {}): Merged => ({ values, sources: {}, traces: {}, confidence: {}, flags: [], breakdowns: {},
    kept: [{ parser: "pennylane_bank", file: "Bank-transactions_platform-format.csv", role: "bank", source_type: "bank_statement", currency: CURRENCY, values: {}, sources: {} }] as never,
    revenueDocs: [], effRoleOf: () => "bank", questions: [], ...extra });
  const base = { tpl: CATALOG, activity: "restaurant", currency: CURRENCY, period: PERIOD, entity: null, factor: {}, fxSource: "test", skipped: [] };
  const { food_cost: _f, payroll: _p, cash_end: _c, ...rest } = NOV;
  const docs: FileExtract[] = [
    { file: "pieces.pdf", type: "other", kind: null, values: rest, currency: CURRENCY },
    { file: "12_Inventory.xlsx", type: "other", kind: "inventory", values: { food_cost: NOV.food_cost }, sources: { food_cost: "feuille Summary, ligne Total consumed" }, currency: CURRENCY },
    { file: "09_Payroll.xlsx", type: "payroll", kind: "payroll", values: { payroll: NOV.payroll }, currency: CURRENCY },
  ];

  it("la banque lue par le lecteur automatique ne prime plus sur l'inventaire ni sur la paie", () => {
    const out = finalize({ ...base, merged: merged({ food_cost: 380_000, payroll: 450_000, cash_end: NOV.cash_end }), llmExtracts: docs });
    const v = flatValues(out.data as never);
    expect(v).toMatchObject({ food_cost: NOV.food_cost, payroll: NOV.payroll, cash_end: NOV.cash_end });
    const food = rows(out.data).find((r) => r.id === "food_cost")!;
    expect(food.confidence).toBe("arbitrated");
    expect((food.candidates as { kind: string; value: number; retained: boolean }[]).map((c) => [c.kind, c.value, c.retained])).toEqual([["inventory", NOV.food_cost, true], ["bank", 380_000, false]]);
    expect(food.why).toMatch(/fait foi/);
    expect((food.trace as { src: string }[]).map((t) => t.src)).toEqual(["12_Inventory.xlsx — feuille Summary, ligne Total consumed", expect.stringMatching(/\(contrôle\)$/)]);
    const flags = (out.data as { flags: { id: string; label: string }[] }).flags;
    expect(flags.find((f) => f.id === "_no_revenue")).toBeUndefined();
    expect(flags.find((f) => f.id === "_classif")!.label).toMatch(/Inventaire : 12_Inventory\.xlsx/);
  });
  it("une correction du conseiller reste au-dessus, et l'Audit garde les valeurs lues pour pouvoir revenir en arrière", () => {
    const m = merged({ food_cost: 400_000, payroll: 450_000, cash_end: NOV.cash_end }, { confidence: { food_cost: "manual" }, sources: { food_cost: "correction du conseiller : audit" },
      traces: { food_cost: [{ src: "correction du conseiller : audit", value: 400_000 }, { src: "banque (remplacé)", value: 380_000 }] }, replaced: { food_cost: { value: 380_000, source: "débits fournisseurs" } } });
    const out = finalize({ ...base, merged: m, llmExtracts: docs });
    const food = rows(out.data).find((r) => r.id === "food_cost")!;
    expect(food).toMatchObject({ value: 400_000, confidence: "manual", auto: NOV.food_cost });
    expect((food.candidates as unknown[]).length).toBe(2);
    expect((food.trace as { src: string }[])[0].src).toMatch(/correction du conseiller/);
    expect((out.data as { flags: { id: string; label: string }[] }).flags.some((f) => /food_cost|Matières/.test(f.label) && /Écart arbitré|Conflit/.test(f.label))).toBe(false);
  });
});
