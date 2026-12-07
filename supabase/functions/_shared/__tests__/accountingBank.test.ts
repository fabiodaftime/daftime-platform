// @vitest-environment node
// Banque via le logiciel comptable : réponses Xero / QuickBooks / Zoho Books (formes des exemples officiels)
// → mouvements signés (+ entrée, − sortie) et soldes, puis relecture par le moteur comme un relevé Pennylane.
import { describe, expect, it } from "vitest";
import {
  isOpeningBalance, pickOrg, qboLedgerRows, uniqueKeys, xeroBankSummaryBalances, xeroBankTransactionRows, xeroDate, xeroPaymentRows,
  xeroTransferRows, zohoBalance, zohoBankRows, nangoError,
} from "../accountingBank.ts";
import { bankTxsToPennylaneCsv, isApiBankSource } from "../registry.ts";
import { counterparty, parseFile } from "../parsers.ts";
import * as F from "./fixtures.ts";

const ACC = new Map([
  ["hsbc", { AccountID: "hsbc", Name: "HSBC Business HKD", CurrencyCode: "HKD" }],
  ["usd", { AccountID: "usd", Name: "Airwallex USD", CurrencyCode: "USD" }],
]);

describe("Xero", () => {
  it("lit les dates .NET et ISO", () => {
    expect(xeroDate("/Date(1764547200000+0000)/")).toBe("2025-12-01");
    expect(xeroDate("2026-11-03T00:00:00")).toBe("2026-11-03");
    expect(xeroDate("n'importe quoi")).toBeNull();
  });

  it("signe les opérations saisies selon leur type et écarte les supprimées", () => {
    const rows = xeroBankTransactionRows([
      { BankTransactionID: "b1", Type: "SPEND", Status: "AUTHORISED", Date: "/Date(1762128000000+0000)/", Total: 12500, CurrencyCode: "HKD",
        BankAccount: { AccountID: "hsbc" }, Contact: { Name: "Landlord Ltd" }, Reference: "Loyer nov.", LineItems: [{ Description: "Rent" }] },
      { BankTransactionID: "b2", Type: "RECEIVE", Status: "AUTHORISED", DateString: "2026-11-04T00:00:00", Total: "8 400".replace(" ", ""),
        BankAccount: { AccountID: "hsbc" }, Contact: { Name: "KPay settlement" } },
      { BankTransactionID: "b3", Type: "SPEND-OVERPAYMENT", Status: "AUTHORISED", DateString: "2026-11-05", Total: 100, BankAccount: { AccountID: "hsbc" } },
      { BankTransactionID: "b4", Type: "SPEND", Status: "DELETED", DateString: "2026-11-05", Total: 999, BankAccount: { AccountID: "hsbc" } },
      { BankTransactionID: "b5", Type: "SPEND", Status: "AUTHORISED", DateString: "2026-11-05", Total: 50, BankAccount: { AccountID: "carte-inconnue" } },
    ], ACC);
    expect(rows.map((r) => [r.key, r.amount, r.account])).toEqual([
      ["xero:bt:b1", -12500, "HSBC Business HKD"], ["xero:bt:b2", 8400, "HSBC Business HKD"], ["xero:bt:b3", -100, "HSBC Business HKD"],
    ]);
    expect(rows[0].label).toBe("Landlord Ltd · Loyer nov. · Rent");
    expect(rows[0].date).toBe("2025-11-03");
  });

  it("règlements de factures : client +, fournisseur −, avoir remboursé à l'inverse", () => {
    const rows = xeroPaymentRows([
      { PaymentID: "p1", PaymentType: "ACCRECPAYMENT", Status: "AUTHORISED", DateString: "2026-11-10", Amount: 3200, Account: { AccountID: "hsbc" }, Invoice: { Type: "ACCREC", InvoiceNumber: "INV-7", Contact: { Name: "Traiteur Client" } } },
      { PaymentID: "p2", PaymentType: "ACCPAYPAYMENT", Status: "AUTHORISED", DateString: "2026-11-11", Amount: 4100.5, Account: { AccountID: "hsbc" }, Invoice: { Type: "ACCPAY", Contact: { Name: "Fish Market Co" } } },
      { PaymentID: "p3", PaymentType: "ARCREDITPAYMENT", Status: "AUTHORISED", DateString: "2026-11-12", Amount: 80, Account: { AccountID: "hsbc" }, Invoice: { Type: "ACCRECCREDIT" } },
      { PaymentID: "p4", Status: "AUTHORISED", DateString: "2026-11-12", Amount: 60, Account: { AccountID: "hsbc" }, Invoice: { Type: "ACCPAY" } },
      { PaymentID: "p5", PaymentType: "ACCPAYPAYMENT", Status: "DELETED", DateString: "2026-11-12", Amount: 60, Account: { AccountID: "hsbc" } },
    ], ACC);
    expect(rows.map((r) => r.amount)).toEqual([3200, -4100.5, -80, -60]);
    expect(rows[1].label).toBe("Fish Market Co");
  });

  it("un virement interne donne une sortie et une entrée, net nul", () => {
    const rows = xeroTransferRows([{ BankTransferID: "t1", DateString: "2026-11-15", Amount: 1000,
      FromBankAccount: { AccountID: "usd", Name: "Airwallex USD" }, ToBankAccount: { AccountID: "hsbc", Name: "HSBC Business HKD" } }], ACC);
    expect(rows.map((r) => [r.account, r.amount])).toEqual([["Airwallex USD", -1000], ["HSBC Business HKD", 1000]]);
  });

  it("solde de clôture lu dans BankSummary, colonne repérée par son titre", () => {
    const report = { ReportType: "BankSummary", Rows: [
      { RowType: "Header", Cells: [{ Value: "Bank Accounts" }, { Value: "Opening Balance" }, { Value: "Cash Received" }, { Value: "Cash Spent" }, { Value: "Closing Balance" }] },
      { RowType: "Section", Title: "", Rows: [
        { RowType: "Row", Cells: [{ Value: "HSBC Business HKD", Attributes: [{ Value: "hsbc", Id: "accountID" }] }, { Value: "0.00" }, { Value: "110.00" }, { Value: "100.00" }, { Value: "48210.35" }] },
        { RowType: "SummaryRow", Cells: [{ Value: "Total" }, { Value: "0.00" }, { Value: "110.00" }, { Value: "100.00" }, { Value: "48210.35" }] },
      ] },
    ] };
    expect(xeroBankSummaryBalances(report, ACC)).toEqual([{ account: "HSBC Business HKD", balance: 48210.35, currency: "HKD" }]);
  });
});

describe("QuickBooks Online", () => {
  const col = (key: string, title: string) => ({ ColTitle: title, ColType: key === "subt_nat_amount" ? "Money" : "String", MetaData: [{ Name: "ColKey", Value: key }] });
  const report = {
    Header: { ReportName: "GeneralLedger", StartPeriod: "2026-10-01", EndPeriod: "2026-11-30", Currency: "AED" },
    Columns: { Column: [col("tx_date", "Date"), col("txn_type", "Transaction Type"), col("doc_num", "Num"), col("name", "Name"), col("memo", "Memo/Description"), col("subt_nat_amount", "Amount")] },
    Rows: { Row: [{ type: "Section", Header: { ColData: [{ value: "Emirates NBD Current" }] }, Rows: { Row: [
      { type: "Data", ColData: [{ value: "Beginning Balance" }, { value: "" }, { value: "" }, { value: "" }, { value: "" }, { value: "15000.00" }] },
      { type: "Data", ColData: [{ value: "2026-11-02" }, { value: "Deposit", id: "41" }, { value: "" }, { value: "Network International" }, { value: "Card settlement" }, { value: "9850.25" }] },
      { type: "Data", ColData: [{ value: "2026-11-03" }, { value: "Expense", id: "42" }, { value: "1002" }, { value: "DEWA" }, { value: "" }, { value: "-1230.00" }] },
      { type: "Data", ColData: [{ value: "2026-11-03" }, { value: "Expense", id: "42" }, { value: "1002" }, { value: "DEWA" }, { value: "" }, { value: "-1230.00" }] },
    ] }, Summary: { ColData: [{ value: "Total for Emirates NBD Current" }, { value: "" }, { value: "" }, { value: "" }, { value: "" }, { value: "23620.25" }] } }] },
  };

  it("lit le grand livre du compte : montants signés, solde d'ouverture et totaux écartés", () => {
    const rows = qboLedgerRows(report, { id: "35", name: "Emirates NBD Current", currency: "AED" });
    expect(rows.map((r) => [r.date, r.amount])).toEqual([["2026-11-02", 9850.25], ["2026-11-03", -1230], ["2026-11-03", -1230]]);
    expect(rows[0].label).toBe("Network International · Card settlement · Deposit");
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);   // deux lignes identiques d'une même écriture : deux clés
  });

  it("colonnes sans clé : ordre demandé par défaut", () => {
    const bare = { ...report, Columns: { Column: report.Columns.Column.map((c) => ({ ColTitle: c.ColTitle, ColType: "" })) } };
    expect(qboLedgerRows(bare, { id: "35", name: "ENBD", currency: "AED" }).map((r) => r.amount)).toEqual([9850.25, -1230, -1230]);
  });
});

describe("Zoho Books", () => {
  const list = [
    { transaction_id: "1", imported_transaction_id: "imp1", date: "2026-11-02", amount: 2000, debit_or_credit: "debit", status: "categorized", payee: "Talabat", description: "Payout", currency_code: "AED" },
    { transaction_id: "2", date: "2026-11-03", amount: 750, debit_or_credit: "credit", status: "uncategorized", description: "SALIK", currency_code: "AED" },
    { transaction_id: "3", imported_transaction_id: "imp1", date: "2026-11-02", amount: 2000, debit_or_credit: "debit", status: "matched", payee: "Talabat" },
    { transaction_id: "4", date: "2026-11-04", amount: 99, debit_or_credit: "credit", status: "excluded" },
  ];
  it("débit d'un compte de banque = entrée ; ligne rapprochée comptée une fois ; exclues écartées", () => {
    const rows = zohoBankRows(list, { name: "Mashreq NEOBiz", currency: "AED" });
    expect(rows.map((r) => [r.amount, r.label])).toEqual([[2000, "Talabat · Payout"], [-750, "SALIK"]]);
  });
  it("solde de la banque si le compte a un flux, solde comptable sinon", () => {
    expect(zohoBalance({ balance: 100, bank_balance: 250, feed_status: "active", feeds_last_refresh_date: "2026-12-05" })).toBe(250);
    // relevés importés à la main (Wio, Pemo…) : Zoho laisse bank_balance à 0
    expect(zohoBalance({ balance: 9355.44, bank_balance: 0, feed_status: "", feeds_last_refresh_date: "" })).toBe(9355.44);
    expect(zohoBalance({ balance: 871.67 })).toBe(871.67);
  });
});

describe("solde d'ouverture", () => {
  it("n'est pas un encaissement : écarté partout, sans toucher aux libellés qui le mentionnent seulement", () => {
    expect(isOpeningBalance("Opening Balance")).toBe(true);
    expect(isOpeningBalance("", "opening balance equity")).toBe(true);
    expect(isOpeningBalance("Bob's Burger Joint", "Opening balance top-up for new shop")).toBe(false);
    const col = (key: string) => ({ ColTitle: key, MetaData: [{ Name: "ColKey", Value: key }] });
    const rep = { Columns: { Column: ["tx_date", "txn_type", "doc_num", "name", "memo", "subt_nat_amount"].map(col) },
      Rows: { Row: [
        { type: "Data", ColData: [{ value: "2026-06-26" }, { value: "Deposit", id: "1" }, { value: "" }, { value: "Opening Balance" }, { value: "" }, { value: "5000.00" }] },
        { type: "Data", ColData: [{ value: "2026-07-02" }, { value: "Expense", id: "2" }, { value: "75" }, { value: "Hicks Hardware" }, { value: "" }, { value: "-228.75" }] },
      ] } };
    expect(qboLedgerRows(rep, { id: "35", name: "Checking", currency: "USD" }).map((r) => r.amount)).toEqual([-228.75]);
    expect(zohoBankRows([
      { transaction_id: "1", date: "2026-03-05", amount: 1000, debit_or_credit: "debit", transaction_type: "opening_balance" },
      { transaction_id: "2", date: "2026-03-06", amount: 50, debit_or_credit: "credit", payee: "DEWA" },
    ], { name: "WIO AED", currency: "AED" }).map((r) => r.amount)).toEqual([-50]);
    expect(xeroBankTransactionRows([
      { BankTransactionID: "o", Type: "RECEIVE", Status: "AUTHORISED", DateString: "2026-01-01", Total: 900, BankAccount: { AccountID: "hsbc" }, Reference: "Opening Balance" },
    ], ACC)).toEqual([]);
  });
});

describe("organisation", () => {
  const orgs = [{ id: "1", name: "Daftime" }, { id: "2", name: "Client A" }];
  it("garde celle retenue pour le dossier, prend la seule autorisée, sinon demande", () => {
    expect(pickOrg(orgs, "2")).toEqual({ org: orgs[1] });
    expect(pickOrg([orgs[0]], null)).toEqual({ org: orgs[0] });
    expect(pickOrg(orgs, null)).toEqual({ choose: orgs });
    expect(pickOrg(orgs, "disparue")).toEqual({ choose: orgs });
    expect(pickOrg([], null)).toEqual({});
  });
});

describe("registre et moteur", () => {
  it("clés uniques dans un lot", () => {
    const t = { account: "a", date: "2026-11-01", amount: 1, currency: null, label: "", key: "k" };
    expect(uniqueKeys([t, t, { ...t, key: "j" }]).map((x) => x.key)).toEqual(["k", "k#1", "j"]);
  });
  it("les quatre sources comptables sont des sources bancaires API, pas le relevé déposé", () => {
    for (const s of ["pennylane_api", "xero_api", "quickbooks_api", "zoho_books_api"]) expect(isApiBankSource(s)).toBe(true);
    expect(isApiBankSource("pennylane_file")).toBe(false);
  });
  it("contrepartie = nom du contact seul, sans numéro de facture ni mémo", () => {
    const pay = xeroPaymentRows([{ PaymentID: "p1", PaymentType: "ACCRECPAYMENT", Status: "AUTHORISED", DateString: "2026-11-10", Amount: 3200,
      Account: { AccountID: "hsbc" }, Invoice: { Type: "ACCREC", InvoiceNumber: "INV-0009", Contact: { Name: "Ridgeway University" } } }], ACC);
    expect(pay[0].label).toBe("Ridgeway University · INV-0009");
    expect(counterparty(pay[0].label)).toBe("Ridgeway University");
    expect(counterparty("Network International · Card settlement · Deposit")).toBe("Network International");
    expect(counterparty("Talabat · Payout")).toBe("Talabat");
    // libellé de relevé ordinaire : inchangé
    expect(counterparty("VIR SEPA DE: ACME SARL MOTIF facture")).toBe("ACME SARL");
  });
  it("des mouvements Zoho relus par le moteur comme un relevé Pennylane", () => {
    const rows = zohoBankRows([
      { transaction_id: "1", date: "2026-08-02", amount: 2000, debit_or_credit: "debit", payee: "Talabat payout" },
      { transaction_id: "2", date: "2026-08-03", amount: 750, debit_or_credit: "credit", payee: "DEWA" },
    ], { name: "Mashreq NEOBiz", currency: "EUR" });
    const p = parseFile("API Pennylane.csv", bankTxsToPennylaneCsv(rows.map((r) => ({ tx_date: r.date, amount: r.amount, label: r.label, account: r.account, currency: r.currency }))), F.ctx("2026-08-01"));
    expect(p).toBeTruthy();
    expect(p!.parser).toBe("pennylane_bank");
  });
  it("la provenance nomme la source réellement lue, pas « Pennylane »", () => {
    const csv = bankTxsToPennylaneCsv([
      { tx_date: "2026-08-03", amount: -120, label: "GOOGLE ADS", account: "HSBC", currency: "EUR" },
      { tx_date: "2026-08-04", amount: 900, label: "Client", account: "HSBC", currency: "EUR" },
    ]);
    const anchors = [{ account: "HSBC", date: "2026-08-31", balance: 5_000 }];
    const xero = parseFile("API Pennylane.csv", csv, { ...F.ctx("2026-08-01"), bankAnchors: anchors, bankLabel: "Xero" })!;
    expect(xero.sources.ads_total).toMatch(/^relevé bancaire \(Xero\), débits de 2026-08/);
    expect(xero.sources.cash_end).toMatch(/± mouvements Xero jusqu'au 2026-08-31/);
    // export Pennylane déposé ou API Pennylane : libellé inchangé
    const penny = parseFile("API Pennylane.csv", csv, { ...F.ctx("2026-08-01"), bankAnchors: anchors })!;
    expect(penny.sources.ads_total).toMatch(/^relevé bancaire \(Pennylane\)/);
    expect(penny.sources.cash_end).toMatch(/± mouvements Pennylane/);
    expect(penny.values).toEqual(xero.values);
  });
});

describe("connexion illisible chez Nango", () => {
  it("le code et le message de Nango sont dits, pas le reste de la réponse", () => {
    expect(nangoError(424, JSON.stringify({ error: { code: "refresh_token_external_error", message: "The external API returned an error when trying to refresh the access token.", payload: { secret: "x" } } })))
      .toBe("Nango 424 : refresh_token_external_error : The external API returned an error when trying to refresh the access token.");
    expect(nangoError(404, JSON.stringify({ error: "unknown_connection" }))).toBe("Nango 404 : unknown_connection");
  });
  it("réponse vide ou illisible : le statut seul, ou le début du texte", () => {
    expect(nangoError(502, "")).toBe("Nango 502");
    expect(nangoError(400, "{}")).toBe("Nango 400");
    expect(nangoError(500, "Bad\n  Gateway")).toBe("Nango 500 : Bad Gateway");
    expect(nangoError(500, "x".repeat(400)).length).toBeLessThanOrEqual("Nango 500 : ".length + 160);
  });
});
