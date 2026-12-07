// @vitest-environment node
// Compte de résultat d'un logiciel comptable (Zoho Books, Xero, QuickBooks) : une source de plus pour le croisement du mois —
// candidat au CA, charges rangées par poste, jamais la seule source lue.
import { describe, expect, it } from "vitest";
import { ACCOUNTING_PNL_PRIORITY, monthRanges, pnlFacts, pnlSkeleton, qboPnl, qboPnlCurrency, restaurantLinesFromAccounts, sameEveryMonth, xeroPnl, zohoPnl, type PnlMonth } from "../accountingPnl.ts";
import { connectorFactsToExtract } from "../shopifyql.ts";
import { costKeysOf, crossSourceControls, runControls } from "../controls.ts";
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

// Xero : lignes typées (en-tête, sections titrées avec comptes et total, sections sans titre pour les soldes).
const xRow = (name: string, value: string) => ({ RowType: "Row", Cells: [{ Value: name, Attributes: [{ Value: "id", Id: "account" }] }, { Value: value, Attributes: [{ Value: "id", Id: "account" }] }] });
const xSum = (name: string, value: string) => ({ RowType: "SummaryRow", Cells: [{ Value: name }, { Value: value }] });
const xSection = (Title: string, Rows: unknown[]) => ({ RowType: "Section", Title, Rows });
const XERO = { Id: "x", Status: "OK", Reports: [{ ReportID: "ProfitAndLoss", ReportName: "Profit and Loss", ReportType: "ProfitLoss", Rows: [
  { RowType: "Header", Cells: [{ Value: "" }, { Value: "30 Nov 26" }] },
  xSection("Income", [xRow("Food Sales", "80000.00"), xRow("Beverage Sales", "20000.00"), xSum("Total Income", "100000.00")]),
  xSection("Less Cost of Sales", [xRow("Food Purchases", "24000.00"), xRow("Beverage Purchases", "6000.00"), xSum("Total Cost of Sales", "30000.00")]),
  xSection("", [xRow("Gross Profit", "70000.00")]),
  xSection("Plus Other Income", [xRow("Interest Income", "500.00"), xSum("Total Other Income", "500.00")]),
  xSection("Less Operating Expenses", [xRow("Wages and Salaries", "30000.00"), xRow("Rent", "12000.00"), xRow("Light, Power, Heating", "2500.00"),
    xRow("Advertising", "1500.00"), xRow("Depreciation", "2000.00"), xRow("General Expenses", "10000.00"), xSum("Total Operating Expenses", "58000.00")]),
  xSection("", [xRow("Net Profit", "12500.00")]),
] }] };

describe("lecture du compte de résultat Xero", () => {
  const p = xeroPnl(XERO)!;
  it("chaque section titrée donne son total, le résultat net vient de la section sans titre", () => {
    expect(p).toMatchObject({ revenue: 100_000, cogs: 30_000, opex: 58_000, otherIncome: 500, otherExpense: 0, net: 12_500 });
  });
  it("les comptes sont gardés avec leur section, sans la marge brute ni les totaux", () => {
    expect(p.accounts.map((a) => a.name)).toEqual(["Food Sales", "Beverage Sales", "Food Purchases", "Beverage Purchases", "Interest Income",
      "Wages and Salaries", "Rent", "Light, Power, Heating", "Advertising", "Depreciation", "General Expenses"]);
    expect(p.accounts.find((a) => a.name === "Rent")).toEqual({ section: "opex", name: "Rent", amount: 12_000 });
  });
  it("mois sans écriture : un mois vide, pas une forme inconnue", () => {
    const empty = xeroPnl({ Reports: [{ Rows: [{ RowType: "Header", Cells: [] }, xSection("Income", []), xSection("", [xRow("Net Profit", "0.00")])] }] })!;
    expect(empty).toMatchObject({ revenue: 0, cogs: 0, opex: 0, accounts: [] });
    expect(pnlFacts({ "2026-11-01": empty }, { client_id: "c", source: "xero_api", doc: "xero:t" })).toEqual([]);
  });
  it("section inconnue qui porte des montants : rien n'est lu plutôt qu'un résultat amputé", () => {
    const odd = { Reports: [{ Rows: [xSection("Income", [xRow("Sales", "10.00"), xSum("Total Income", "10.00")]), xSection("Less Mystery Costs", [xRow("Thing", "4.00"), xSum("Total", "4.00")])] }] };
    expect(xeroPnl(odd)).toBeNull();
    expect(pnlSkeleton(odd)).toBe("sections : income | less mystery costs");
    expect(xeroPnl({ Reports: [] })).toBeNull();
    expect(xeroPnl({ Message: "AuthorizationUnsuccessful" })).toBeNull();
  });
  it("le total de la section fait foi quand il dépasse la somme des comptes", () => {
    const q = xeroPnl({ Reports: [{ Rows: [xSection("Less Operating Expenses", [xRow("Rent", "700.00"), xSum("Total Operating Expenses", "1000.00")])] }] })!;
    expect(q.opex).toBe(1_000);
    expect(q.accounts).toEqual([{ section: "opex", name: "Rent", amount: 700 }, { section: "opex", name: "Autres comptes de la section", amount: 300 }]);
  });
});

// QuickBooks Online : sections repérées par « group », comptes en lignes « Data », comptes parents en sections imbriquées.
const qData = (name: string, value: string) => ({ ColData: [{ value: name, id: "1" }, { value }], type: "Data" });
const qSection = (group: string, title: string, rows: unknown[], total: string) => ({ Header: { ColData: [{ value: title }, { value: "" }] }, Rows: { Row: rows },
  Summary: { ColData: [{ value: `Total ${title}` }, { value: total }] }, type: "Section", group });
const qTotal = (group: string, title: string, total: string) => ({ Summary: { ColData: [{ value: title }, { value: total }] }, type: "Section", group });
const QBO = {
  Header: { Time: "2026-12-06T10:00:00-08:00", ReportName: "ProfitAndLoss", ReportBasis: "Accrual", StartPeriod: "2026-11-01", EndPeriod: "2026-11-30", SummarizeColumnsBy: "Total", Currency: "USD",
    Option: [{ Name: "AccountingStandard", Value: "GAAP" }, { Name: "NoReportData", Value: "false" }] },
  Columns: { Column: [{ ColTitle: "", ColType: "Account" }, { ColTitle: "Total", ColType: "Money" }] },
  Rows: { Row: [
    qSection("Income", "Income", [qData("Food Sales", "80000.00"), qData("Beverage Sales", "20000.00")], "100000.00"),
    qSection("COGS", "Cost of Goods Sold", [qData("Food Purchases", "30000.00")], "30000.00"),
    qTotal("GrossProfit", "Gross Profit", "70000.00"),
    qSection("Expenses", "Expenses", [
      { Header: { ColData: [{ value: "Payroll Expenses", id: "7" }, { value: "1000.00" }] }, Rows: { Row: [qData("Wages", "29000.00"), qData("Staff Welfare", "3000.00")] },
        Summary: { ColData: [{ value: "Total Payroll Expenses" }, { value: "33000.00" }] }, type: "Section" },
      qData("Rent or Lease", "12000.00"), qData("Utilities", "2500.00"), qData("Advertising", "1500.00"), qData("Office Expenses", "9000.00"),
    ], "58000.00"),
    qTotal("NetOperatingIncome", "Net Operating Income", "12000.00"),
    qSection("OtherExpenses", "Other Expenses", [qData("Depreciation", "2000.00")], "2000.00"),
    qTotal("NetOtherIncome", "Net Other Income", "-2000.00"),
    qTotal("NetIncome", "Net Income", "10000.00"),
  ] },
};

describe("lecture du compte de résultat QuickBooks", () => {
  const p = qboPnl(QBO)!;
  it("les sections sont repérées par leur groupe, les sous-totaux ne sont pas des sections", () => {
    expect(p).toMatchObject({ revenue: 100_000, cogs: 30_000, opex: 58_000, otherIncome: 0, otherExpense: 2_000, net: 10_000 });
    expect(qboPnlCurrency(QBO)).toBe("USD");
  });
  it("un compte parent garde ses propres écritures et ses sous-comptes, sans son total", () => {
    const opex = p.accounts.filter((a) => a.section === "opex");
    expect(opex.map((a) => `${a.name} ${a.amount}`)).toEqual(["Payroll Expenses 1000", "Wages 29000", "Staff Welfare 3000", "Rent or Lease 12000", "Utilities 2500", "Advertising 1500", "Office Expenses 9000"]);
    expect(opex.reduce((t, a) => t + a.amount, 0)).toBe(58_000);
  });
  it("mois sans écriture : un mois vide, pas une forme inconnue", () => {
    const empty = qboPnl({ Header: { ReportName: "ProfitAndLoss", Currency: "USD", Option: [{ Name: "NoReportData", Value: "true" }] }, Columns: { Column: [] }, Rows: {} })!;
    expect(empty).toMatchObject({ revenue: 0, cogs: 0, opex: 0, net: null, accounts: [] });
  });
  it("groupe absent : le titre de la section sert de repère ; groupe inconnu avec des lignes : rien n'est lu", () => {
    const untagged = { Header: {}, Rows: { Row: [{ ...qSection("", "Income", [qData("Sales", "10.00")], "10.00"), group: undefined }, { ...qTotal("", "Net Income", "10.00"), group: undefined }] } };
    expect(qboPnl(untagged)).toMatchObject({ revenue: 10, net: 10 });
    const odd = { Header: {}, Rows: { Row: [qSection("Mystery", "Mystery", [qData("Thing", "4.00")], "4.00")] } };
    expect(qboPnl(odd)).toBeNull();
    expect(pnlSkeleton(odd)).toBe("groupes : Mystery");
    expect(qboPnl({ Fault: { Error: [{ Message: "AuthorizationFailed" }] } })).toBeNull();
  });
});

describe("Xero et QuickBooks alimentent le même croisement que Zoho Books", () => {
  it("mêmes faits : CA candidat à la priorité de la comptabilité, charges et comptes en contrôle, source et pièce nommées", () => {
    const facts = pnlFacts({ [PERIOD]: xeroPnl(XERO)! }, { client_id: "c", source: "xero_api", doc: "xero:tenant-1" });
    const ca = facts.find((f) => f.concept === "ca")!;
    expect(ca).toMatchObject({ amount: 100_000, source: "xero_api", source_doc: "xero:tenant-1", priority: ACCOUNTING_PNL_PRIORITY, exclusive: true });
    expect(facts.find((f) => f.concept === "_acc_opex")?.amount).toBe(58_000);
    expect(facts.some((f) => f.concept === "_acct|opex|Rent")).toBe(true);
  });
  it("à la lecture du mois, la source porte le nom du logiciel et ses comptes sont rangés par poste", () => {
    for (const [source, label, pnl] of [["xero_api", "Xero", xeroPnl(XERO)!], ["quickbooks_api", "QuickBooks", qboPnl(QBO)!]] as const) {
      const facts = pnlFacts({ [PERIOD]: pnl }, { client_id: "c", source, doc: `${source}:1` });
      const [ex] = connectorFactsToExtract(facts, PERIOD);
      expect(ex.file).toBe(`Comptabilité ${label} · compte de résultat du mois`);
      expect(ex.aux?.accounting).toBe(true);
      const lines = restaurantLinesFromAccounts(ex.aux!.accounts as never, { revenue: pnl.revenue });
      expect(lines.values.ca).toBe(100_000);
      expect(lines.values.rent).toBe(12_000);
      expect(lines.values.food_cost).toBe(30_000);
    }
  });
  it("QuickBooks en dollars, dossier en euros : converti au taux du mois", () => {
    const facts = pnlFacts({ [PERIOD]: qboPnl(QBO)! }, { client_id: "c", source: "quickbooks_api", doc: "quickbooks:9", factorOf: () => 0.9 });
    expect(facts.find((f) => f.concept === "ca")?.amount).toBe(90_000);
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

describe("charges croisées dans tous les secteurs : lecture, comptabilité, banque", () => {
  const ex = (aux: Record<string, unknown>, extra: Partial<ParsedExtract> = {}): ParsedExtract => ({ parser: "x", role: "bank", source_type: "other", currency: "EUR", values: {}, sources: {}, aux, ...extra });
  const line = (id: string, section: string, formula?: string, label = id) => ({ id, label, section, ...(formula ? { formula } : {}) });
  const ECOM = [line("ca", "pnl"), line("cogs", "pnl"), line("marge_brute", "pnl", "ca - cogs"), line("shipping_cost", "pnl"), line("payment_fees", "pnl"), line("platform_fees", "pnl"),
    line("ads_total", "pnl"), line("payroll", "pnl"), line("other_opex", "pnl"), line("total_opex", "pnl", "x"), line("da", "pnl"), line("financial_result", "pnl"), line("taxes", "pnl"),
    line("stock_variation", "pnl"), line("orders", "orders"), line("cash_end", "cash")];
  const keys = costKeysOf(ECOM);
  const cost = (c: ReturnType<typeof crossSourceControls>) => c.find((x) => x.id === "acc_costs");

  it("e-commerce : les postes de charges sont les lignes saisies du compte de résultat, hors produits et hors exploitation", () => {
    expect(keys).toEqual(["cogs", "shipping_cost", "payment_fees", "platform_fees", "ads_total", "payroll", "other_opex"]);
  });
  it("restauration : la section des coûts, sans les lignes « dont »", () => {
    expect(costKeysOf(CATALOG.lines)).toEqual(CATALOG.lines.filter((l) => l.section === "couts" && !l.formula && !/^dont\b/i.test(l.label)).map((l) => l.id));
    expect(costKeysOf([line("food_cost", "couts"), line("kitchen", "couts", undefined, "dont cuisine"), line("da", "pnl"), line("taxes", "pnl")])).toEqual(["food_cost"]);
  });
  it("débits pas encore classés : l'écart est signalé, la banque dit d'où il vient", () => {
    const books = ex({ accounting: true, accCogs: 0, accOpex: 12_604 });
    const bank = ex({ totalDebits: 11_388, unqualifiedTotal: 11_359 });
    const c = cost(crossSourceControls({ platform_fees: 29 }, [bank, books], "EUR", { costKeys: keys }))!;
    expect(c.status).toBe("ecart");
    expect(c.detail).toMatch(/Charges retenues 29\s€ vs 12\s604\s€ dans la comptabilité \(−99,8 %\).*décaissements en banque 11\s388\s€, toutes natures confondues \(dont 11\s359\s€ à qualifier\)/);
    expect(c.action).toMatch(/^11\s359\s€ de débits bancaires ne sont pas encore classés : classe-les \(Contreparties\), ils couvrent l'essentiel de l'écart \(12\s575\s€\)/);
  });
  it("aucune charge lue : non contrôlable, et la banque est quand même montrée", () => {
    const c = cost(crossSourceControls({}, [ex({ totalDebits: 9_000, unqualifiedTotal: 9_000 }), ex({ accounting: true, accOpex: 10_000 })], "EUR", { costKeys: keys }))!;
    expect(c.status).toBe("non_controlable");
    expect(c.detail).toMatch(/aucune charge lue dans le mois · décaissements en banque 9\s000\s€/);
    expect(c.action).toMatch(/9\s000\s€ de débits bancaires ne sont pas encore classés/);
  });
  it("débits classés : les charges lues recoupent la comptabilité, amortissements mis de côté", () => {
    const books = ex({ accounting: true, accCogs: 40_000, accOpex: 32_000, accounts: [
      { section: "cogs", name: "Purchases", amount: 40_000 }, { section: "opex", name: "Advertising", amount: 20_000 },
      { section: "opex", name: "Wages", amount: 10_000 }, { section: "opex", name: "Depreciation", amount: 2_000 }] });
    const bank = ex({ totalDebits: 95_000 });
    const c = cost(crossSourceControls({ cogs: 41_000, ads_total: 19_500, payroll: 10_000, da: 2_000, taxes: 5_000 }, [bank, books], "EUR", { costKeys: keys }))!;
    expect(c.status).toBe("ok");
    expect(c.detail).toMatch(/Charges retenues 70\s500\s€ vs 70\s000\s€ dans la comptabilité hors amortissements et provisions \(2\s000\s€\) \(\+0,7 %\)/);
    expect(c.detail).toMatch(/décaissements en banque 95\s000\s€, toutes natures confondues\.$/);
  });
  it("sans comptabilité connectée : aucun contrôle ajouté", () => {
    expect(cost(crossSourceControls({ cogs: 41_000 }, [ex({ totalDebits: 95_000 })], "EUR", { costKeys: keys }))).toBeUndefined();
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
