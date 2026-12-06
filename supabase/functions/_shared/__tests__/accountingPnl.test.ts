// @vitest-environment node
// Compte de résultat d'un logiciel comptable (Zoho Books) : une source de plus pour le croisement du mois —
// candidat au CA, charges rangées par poste, jamais la seule source lue.
import { describe, expect, it } from "vitest";
import { ACCOUNTING_PNL_PRIORITY, monthRanges, pnlFacts, pnlSkeleton, restaurantLinesFromAccounts, sameEveryMonth, zohoPnl, type PnlMonth } from "../accountingPnl.ts";
import { connectorFactsToExtract } from "../shopifyql.ts";
import { crossSourceControls, runControls } from "../controls.ts";
import { finalize, mergeParsed, type Merged } from "../standardizeCore.ts";
import type { FileExtract } from "../reconcile.ts";
import type { ParsedExtract } from "../parsers.ts";
import { flatValues } from "../marginBridge.ts";
import { CATALOG, CURRENCY, PERIOD } from "./restaurantFixture.ts";

const leaf = (name: string, total: number) => ({ name, total, account_transactions: [] });
const ZOHO = {
  code: 0, message: "success",
  profit_and_loss: [
    { name: "Gross Profit", total: 70_000, account_transactions: [
      { name: "Operating Income", total: 100_000, account_transactions: [leaf("Food Sales", 80_000), leaf("Beverage Sales", 20_000)] },
      { name: "Cost of Goods Sold", total: 30_000, account_transactions: [leaf("Food Purchases", 24_000), leaf("Beverage Purchases", 6_000)] },
    ] },
    { name: "Operating Profit", total: 12_000, account_transactions: [
      { name: "Operating Expense", total: 58_000, account_transactions: [
        { name: "Staff costs", total: 33_000, account_transactions: [leaf("Salaries and Wages", 30_000), leaf("Staff Welfare", 3_000)] },
        leaf("Rent Expense", 12_000), leaf("Utilities", 2_500), leaf("Advertising And Marketing", 1_500),
        leaf("Card Processing Fees", 1_800), leaf("Delivery Platform Commission", 3_200), leaf("Repairs and Maintenance", 2_000),
        leaf("Depreciation Expense", 2_000),
      ] },
    ] },
    { name: "Net Profit/Loss", total: 11_500, account_transactions: [
      { name: "Non Operating Income", total: 500, account_transactions: [leaf("Interest Income", 500)] },
      { name: "Non Operating Expense", total: 1_000, account_transactions: [leaf("Exchange Gain or Loss", 1_000)] },
    ] },
  ],
};

describe("lecture du compte de résultat Zoho Books", () => {
  const p = zohoPnl(ZOHO)!;
  it("ventes, coût des ventes et charges d'exploitation sont lus par section", () => {
    expect(p).toMatchObject({ revenue: 100_000, cogs: 30_000, opex: 58_000, otherIncome: 500, otherExpense: 1_000, net: 11_500 });
  });
  it("le détail garde les comptes, pas les sous-totaux", () => {
    expect(p.accounts.filter((a) => a.section === "opex").map((a) => a.name)).toEqual(["Salaries and Wages", "Staff Welfare", "Rent Expense", "Utilities",
      "Advertising And Marketing", "Card Processing Fees", "Delivery Platform Commission", "Repairs and Maintenance", "Depreciation Expense"]);
    expect(p.accounts.filter((a) => a.section === "opex").reduce((s, a) => s + a.amount, 0)).toBe(58_000);
  });
  it("un compte parent qui porte ses propres écritures ne fait rien disparaître", () => {
    const q = zohoPnl({ profit_and_loss: [{ name: "Operating Expense", total: 1_000, account_transactions: [leaf("Rent", 700)] }] })!;
    expect(q.accounts).toEqual([{ section: "opex", name: "Rent", amount: 700 }, { section: "opex", name: "Autres comptes de la section", amount: 300 }]);
  });
  it("une forme inconnue ne donne aucun chiffre, et dit ce qu'elle contient", () => {
    expect(zohoPnl({ report: [] })).toBeNull();
    expect(zohoPnl({ profit_and_loss: [{ name: "Section inconnue", total: 5 }] })).toBeNull();
    expect(pnlSkeleton({ report: [], code: 0 })).toBe("clés : report, code");
    expect(pnlSkeleton(ZOHO)).toMatch(/^gross profit \[operating income \| cost of goods sold\]/);
  });
});

describe("mois lus et garde-fous", () => {
  it("un appel par mois, le dernier arrêté à aujourd'hui", () => {
    expect(monthRanges("2026-09-01", "2026-11-17")).toEqual([
      { period: "2026-09-01", start: "2026-09-01", end: "2026-09-30" },
      { period: "2026-10-01", start: "2026-10-01", end: "2026-10-31" },
      { period: "2026-11-01", start: "2026-11-01", end: "2026-11-17" },
    ]);
  });
  it("le même total chaque mois trahit un filtre de dates ignoré", () => {
    const m = (revenue: number): PnlMonth => ({ revenue, cogs: 10, opex: 20, otherIncome: 0, otherExpense: 0, net: null, accounts: [] });
    expect(sameEveryMonth({ a: m(100), b: m(100), c: m(100) })).toBe(true);
    expect(sameEveryMonth({ a: m(100), b: m(120), c: m(100) })).toBe(false);
    expect(sameEveryMonth({ a: m(100), b: m(100) })).toBe(false);
  });
});

describe("faits du registre", () => {
  const ctx = { client_id: "c1", source: "zoho_books_api", doc: "zoho-books:42" };
  const facts = pnlFacts({ "2026-11-01": zohoPnl(ZOHO)! }, ctx);
  const of = (c: string) => facts.find((f) => f.concept === c);
  it("le CA de la comptabilité est un candidat, sous la caisse (110) et sous un rapport déposé (100)", () => {
    expect(of("ca")).toMatchObject({ amount: 100_000, role: "revenue", exclusive: true, priority: ACCOUNTING_PNL_PRIORITY, file_id: null, basis: "engagement" });
    expect(ACCOUNTING_PNL_PRIORITY).toBeLessThan(100);
  });
  it("charges et comptes ne sont que des faits de contrôle", () => {
    expect(of("_acc_cogs")!.amount).toBe(30_000);
    expect(of("_acc_opex")!.amount).toBe(58_000);
    expect(of("_acct|opex|Rent Expense")!.amount).toBe(12_000);
    expect(facts.filter((f) => !f.concept.startsWith("_")).map((f) => f.concept)).toEqual(["ca"]);
  });
  it("comptabilité pas tenue ce mois : aucun fait ; charges sans ventes : pas de CA à zéro", () => {
    const empty: PnlMonth = { revenue: 0, cogs: 0, opex: 0, otherIncome: 0, otherExpense: 0, net: 0, accounts: [] };
    expect(pnlFacts({ "2026-11-01": empty }, ctx)).toEqual([]);
    const noSales = pnlFacts({ "2026-11-01": { ...empty, opex: 500 } }, ctx);
    expect(noSales.find((f) => f.concept === "ca")).toBeUndefined();
    expect(noSales.find((f) => f.concept === "_acc_opex")!.amount).toBe(500);
  });
  it("devise de la comptabilité convertie au taux du mois ; deux comptes de même nom ne font qu'un fait", () => {
    const m: PnlMonth = { revenue: 1_000, cogs: 0, opex: 300, otherIncome: 0, otherExpense: 0, net: null,
      accounts: [{ section: "opex", name: "Fees", amount: 100 }, { section: "opex", name: "Fees", amount: 200 }] };
    const f = pnlFacts({ "2026-11-01": m }, { ...ctx, factorOf: () => 0.25 });
    expect(f.find((x) => x.concept === "ca")!.amount).toBe(250);
    expect(f.filter((x) => x.concept === "_acct|opex|Fees").map((x) => x.amount)).toEqual([75]);
    expect(new Set(f.map((x) => x.dedup_key)).size).toBe(f.length);
  });

  it("à la lecture du mois, la comptabilité redevient une source avec son détail", () => {
    const [e] = connectorFactsToExtract(facts);
    expect(e.file).toBe("Comptabilité Zoho Books · compte de résultat du mois");
    expect(e).toMatchObject({ revenueCandidate: 100_000, exclusive: true, priority: 90, values: {} });
    expect(e.aux).toMatchObject({ accounting: true, accCogs: 30_000, accOpex: 58_000, accNet: 11_500 });
    expect((e.aux.accounts as unknown[]).length).toBe(15);
  });
});

describe("comptes rangés dans les postes d'un restaurant", () => {
  const al = restaurantLinesFromAccounts(zohoPnl(ZOHO)!.accounts);
  it("chaque compte va dans son poste, le reste dans les autres charges", () => {
    expect(al.values).toEqual({ ca: 100_000, food_cost: 30_000, payroll: 33_000, rent: 12_000, energy: 2_500, marketing: 1_500,
      payment_fees: 1_800, delivery_fees: 3_200, other_opex: 2_000 });
  });
  it("la provenance nomme les comptes additionnés", () => {
    expect(al.sources.payroll).toBe("compte de résultat du mois · Salaries and Wages 30 000 + Staff Welfare 3 000");
  });
  it("amortissements et hors exploitation ne sont pas des charges du mois, et sont nommés", () => {
    expect(al.excluded.map((a) => a.name)).toEqual(["Depreciation Expense"]);
  });
});

describe("arbitrage en restauration : caisse, comptabilité, banque", () => {
  const rows = (d: unknown) => (d as { sections: { rows: Record<string, unknown>[] }[] }).sections.flatMap((x) => x.rows);
  const bank = { parser: "pennylane_bank", file: "API Zoho Books (connecteur)", role: "bank", source_type: "bank_statement", currency: CURRENCY, values: {}, sources: {} } as unknown as ParsedExtract;
  const merged = (values: Record<string, number>, extra: Partial<Merged> = {}): Merged => ({ values, sources: {}, traces: {}, confidence: {}, flags: [], breakdowns: {},
    kept: [bank], revenueDocs: [], effRoleOf: () => "bank", questions: [], ...extra });
  const base = { tpl: CATALOG, activity: "restaurant", currency: CURRENCY, period: PERIOD, entity: null, factor: {}, fxSource: "test", skipped: [] };
  const al = restaurantLinesFromAccounts(zohoPnl(ZOHO)!.accounts);
  const accounting: FileExtract = { file: "Comptabilité Zoho Books", type: "pnl", kind: "accounting", currency: CURRENCY, values: al.values, sources: al.sources };
  const z: FileExtract = { file: "Z-report.pdf", type: "sales_export", kind: "pos", currency: CURRENCY, values: { ca: 104_000, covers: 2_600 } };

  it("le rapport de caisse fait foi pour le CA, la comptabilité est gardée en contrôle avec son écart", () => {
    const out = finalize({ ...base, merged: merged({ payroll: 29_000 }), llmExtracts: [accounting, z] });
    const ca = rows(out.data).find((r) => r.id === "ca")!;
    expect(ca).toMatchObject({ value: 104_000, confidence: "arbitrated" });
    expect((ca.candidates as { kind: string; value: number; retained: boolean }[]).map((c) => [c.kind, c.value, c.retained])).toEqual([["pos", 104_000, true], ["accounting", 100_000, false]]);
    // Personnel : pas de journal de paie → la comptabilité passe devant les décaissements bancaires.
    const pay = rows(out.data).find((r) => r.id === "payroll")!;
    expect(pay.value).toBe(33_000);
    expect((pay.candidates as { kind: string; value: number }[]).map((c) => [c.kind, c.value])).toEqual([["accounting", 33_000], ["bank", 29_000]]);
  });
  it("sans caisse, le CA vient de la comptabilité : plus de mois bloqué faute de source de CA", () => {
    const out = finalize({ ...base, merged: merged({}), llmExtracts: [accounting] });
    expect(flatValues(out.data as never)).toMatchObject({ ca: 100_000, food_cost: 30_000, rent: 12_000 });
    expect((out.data as { flags: { id: string }[] }).flags.find((f) => f.id === "_no_revenue")).toBeUndefined();
  });
  it("une caisse connectée en direct reste un rapport de caisse et passe devant la comptabilité", () => {
    const till = { parser: "loyverse_api", file: "Caisse Loyverse · ventes du mois recalculées reçu par reçu", role: "revenue", source_type: "sales_export", currency: "",
      values: { covers: 2_500 }, sources: {}, exclusive: true, priority: 110, revenueCandidate: 101_000, aux: { connector: true } } as unknown as ParsedExtract;
    const m = merged({ ca: 101_000, covers: 2_500, payroll: 29_000 }, { kept: [bank, till] });
    const out = finalize({ ...base, merged: m, llmExtracts: [accounting] });
    const ca = rows(out.data).find((r) => r.id === "ca")!;
    expect(ca).toMatchObject({ value: 101_000, confidence: "corroborated" });
    expect((ca.candidates as { kind: string; file: string; retained: boolean }[]).map((c) => [c.kind, c.file, c.retained]))
      .toEqual([["pos", "Caisse Loyverse", true], ["accounting", "Comptabilité Zoho Books", false]]);
  });
});

describe("contrôles : sources croisées", () => {
  const ex = (aux: Record<string, unknown>, extra: Partial<ParsedExtract> = {}): ParsedExtract => ({ parser: "x", role: "bank", source_type: "other", currency: "EUR", values: {}, sources: {}, aux, ...extra });
  const bank = ex({ inflow: 112_000 });
  const acc = ex({ accounting: true, accCogs: 30_000, accOpex: 58_000 });
  const byId = (cs: ReturnType<typeof crossSourceControls>) => Object.fromEntries(cs.map((c) => [c.id, c]));

  it("caisse, comptabilité et banque côte à côte : écart signalé au-delà de 2 %", () => {
    const srcs = [{ label: "Z-report.pdf", value: 104_000, retained: true }, { label: "Comptabilité Zoho Books", value: 100_000, retained: false, accounting: true }];
    const c = byId(crossSourceControls({ ca: 104_000 }, [bank, acc], "EUR", { caSources: srcs })).ca_sources;
    expect(c.status).toBe("ecart");
    expect(c.detail).toMatch(/Z-report\.pdf 104\s000\s€ \(retenu\) · Comptabilité Zoho Books 100\s000\s€ \(−3,8 %\) · encaissements en banque 112\s000\s€ \(108 % du CA/);
    expect(c.action).toMatch(/Tranche dans Données/);
  });
  it("écart sous 2 % avec la comptabilité : les sources concordent", () => {
    const srcs = [{ label: "Caisse", value: 100_000, retained: true }, { label: "Comptabilité", value: 99_000, retained: false, accounting: true }];
    expect(byId(crossSourceControls({ ca: 100_000 }, [], "EUR", { caSources: srcs })).ca_sources.status).toBe("ok");
  });
  it("deux rapports sans comptabilité : déjà comparés ailleurs, pas de contrôle en double", () => {
    const srcs = [{ label: "Rapport A", value: 100_000, retained: true }, { label: "Rapport B", value: 90_000, retained: false }];
    expect(byId(crossSourceControls({ ca: 100_000 }, [bank], "EUR", { caSources: srcs })).ca_sources).toBeUndefined();
  });
  it("une seule source de CA : pas de contrôle inventé", () => {
    expect(byId(crossSourceControls({ ca: 100_000 }, [bank], "EUR", { caSources: [{ label: "Caisse", value: 100_000, retained: true }] })).ca_sources).toBeUndefined();
  });
  it("hors restauration : la boutique est retenue, la comptabilité la recoupe", () => {
    const shop = ex({}, { file: "API Shopify · rapport", role: "revenue", exclusive: true, priority: 110, revenueCandidate: 100_000 });
    const books = ex({ accounting: true }, { file: "Comptabilité Zoho Books · compte de résultat du mois", role: "revenue", exclusive: true, priority: 90, revenueCandidate: 91_000 });
    const c = byId(runControls({ ca: 100_000 }, null, [shop, books], "EUR", { revenueDocs: [books, shop] })).ca_sources;
    expect(c.status).toBe("ecart");
    expect(c.detail).toMatch(/^API Shopify 100\s000\s€ \(retenu\) · Comptabilité Zoho Books 91\s000\s€ \(−9 %\)/);
  });
  it("charges retenues face à la comptabilité : dans les 10 % ou à expliquer", () => {
    const keys = ["food_cost", "payroll", "rent"];
    expect(byId(crossSourceControls({ food_cost: 30_000, payroll: 33_000, rent: 22_000 }, [acc], "EUR", { costKeys: keys })).acc_costs.status).toBe("ok");
    const low = byId(crossSourceControls({ food_cost: 30_000, payroll: 20_000 }, [acc], "EUR", { costKeys: keys })).acc_costs;
    expect(low.status).toBe("ecart");
    expect(low.action).toMatch(/ne sont pas dans la lecture/);
    expect(byId(crossSourceControls({ food_cost: 30_000 }, [bank], "EUR", { costKeys: keys })).acc_costs).toBeUndefined();
  });
  it("charges reprises de la comptabilité elle-même : rien n'est prouvé, le contrôle le dit", () => {
    const keys = ["food_cost", "payroll", "rent"];
    const v = { food_cost: 30_000, payroll: 33_000, rent: 25_000 };
    const self = byId(crossSourceControls(v, [acc], "EUR", { costKeys: keys, costsFromAccounting: 88_000 })).acc_costs;
    expect(self.status).toBe("non_controlable");
    expect(self.detail).toMatch(/viennent de la comptabilité elle-même/);
    const mixed = byId(crossSourceControls(v, [acc], "EUR", { costKeys: keys, costsFromAccounting: 25_000 })).acc_costs;
    expect(mixed.status).toBe("ok");
    expect(mixed.detail).toMatch(/dont 25\s000\s€ repris de la comptabilité/);
  });
});

describe("fusion hors restauration : la comptabilité recoupe le CA", () => {
  const mk = (file: string, priority: number, ca: number, aux: Record<string, unknown> = {}): ParsedExtract =>
    ({ parser: file, file, role: "revenue", source_type: "sales_export", currency: "EUR", values: {}, sources: {}, exclusive: true, priority, revenueCandidate: ca, aux }) as ParsedExtract;
  const run = (books: number) => mergeParsed([mk("Shopify", 110, 100_000), mk("Comptabilité Zoho Books", 90, books, { accounting: true })], new Map(), (id) => id, "EUR");
  it("à 1,5 % près : recoupé, la boutique reste retenue", () => {
    const m = run(98_500);
    expect(m.values.ca).toBe(100_000);
    expect(m.confidence.ca).toBe("corroborated");
    expect(m.traces.ca.map((t) => t.value)).toEqual([100_000, 98_500]);
  });
  it("au-delà de 2 % : conflit à trancher", () => {
    const m = run(90_000);
    expect(m.confidence.ca).toBe("conflict");
    expect(m.flags.find((f) => f.id === "_conflict_ca")!.label).toMatch(/Comptabilité Zoho Books/);
  });
  it("seule source : le CA vient de la comptabilité", () => {
    const m = mergeParsed([mk("Comptabilité Zoho Books", 90, 42_000, { accounting: true })], new Map(), (id) => id, "EUR");
    expect(m.values.ca).toBe(42_000);
  });
});
