import { describe, expect, it } from "vitest";
import {
  accountBalance, accountLabel, bankPattern, checkWithRunningBalance, finverseSince, finverseTxRows, institutionName, loginState, readableAccounts,
} from "../finverse";
import { preferDirectBank } from "../registry";

describe("Finverse : banque, comptes, période", () => {
  it("période lue : premier jour du mois, 13 mois avant", () => {
    expect(finverseSince(new Date("2026-12-06T10:00:00Z"))).toBe("2025-11-01");
    expect(finverseSince(new Date("2026-01-31T23:00:00Z"))).toBe("2024-12-01");
  });
  it("nom de la banque sans mentions juridiques", () => {
    expect(institutionName({ institution_name: "The Hongkong and Shanghai Banking Corporation Limited (Hong Kong)" })).toBe("HSBC");
    expect(institutionName({ institution_name: "Bank of China (Hong Kong) Limited" })).toBe("Bank of China HK");
    expect(institutionName({ institution_name: "Hang Seng Bank Limited" })).toBe("Hang Seng Bank");
    expect(institutionName({ institution_id: "boc_hk" })).toBe("boc hk");
    expect(institutionName(null)).toBe("Banque");
  });
  it("libellé stable : banque, nature, devise, 4 derniers chiffres", () => {
    expect(accountLabel({ account_id: "a1", account_number_masked: "***-***-1234", account_currency: "HKD", account_type: { type: "CURRENT" } }, "HSBC")).toBe("HSBC HKD ···1234");
    expect(accountLabel({ account_id: "a2", account_number_masked: "XXXX5678", balance: { currency: "usd" }, account_type: { type: "CREDIT_CARD" } }, "Hang Seng Bank")).toBe("Hang Seng Bank carte USD ···5678");
    expect(accountLabel({ account_id: "abcdef123", account_currency: "HKD", account_type: { type: "DEPOSIT", subtype: "SAVINGS" } }, "BEA")).toBe("BEA épargne HKD ···abcdef");
  });
  it("comptes lus : ni fermés, ni écartés, pas le parent quand ses sous-comptes sont lus", () => {
    const accs = [
      { account_id: "p", group_id: "g1", is_parent: true }, { account_id: "c1", group_id: "g1" }, { account_id: "c2", group_id: "g1" },
      { account_id: "solo", group_id: "g2", is_parent: true }, { account_id: "closed", is_closed: true }, { account_id: "hidden", is_excluded: true },
    ];
    expect(readableAccounts(accs).map((a) => a.account_id)).toEqual(["c1", "c2", "solo"]);
  });
  it("état de la connexion", () => {
    expect(loginState({ status: "DATA_RETRIEVAL_COMPLETE" })).toBe("ready");
    expect(loginState({ status: "DATA_RETRIEVAL_PARTIALLY_SUCCESSFUL" })).toBe("ready");
    expect(loginState({ status: "DATA_RETRIEVAL_IN_PROGRESS" })).toBe("pending");
    expect(loginState({ status: "CONNECTION_COMPLETE" })).toBe("pending");
    expect(loginState({ status: "ERROR" })).toBe("error");
    expect(loginState({ status: "CONNECTION_FAILED" })).toBe("error");
    expect(loginState(undefined)).toBe("pending");
  });
});

const tx = (id: string, acc: string, date: string, value: number, running?: number, extra: Record<string, unknown> = {}) =>
  ({ transaction_id: id, account_id: acc, posted_date: date, amount: { value, currency: "HKD" }, ...(running === undefined ? {} : { running_balance: { value: running, currency: "HKD" } }), ...extra });

describe("Finverse : mouvements et sens des montants", () => {
  it("sens confirmé par les soldes courants (montants signés)", () => {
    const txs = [tx("1", "a", "2026-11-01", 1000, 1000), tx("2", "a", "2026-11-02", -200, 800), tx("3", "a", "2026-11-03", -50, 750), tx("4", "a", "2026-11-04", 300, 1050)];
    expect(checkWithRunningBalance(txs)).toEqual({ invert: false, checked: 3, verdict: "ok" });
  });
  it("sens inversé détecté (sorties données en positif)", () => {
    const txs = [tx("1", "a", "2026-11-01", -1000, 1000), tx("2", "a", "2026-11-02", 200, 800), tx("3", "a", "2026-11-03", 50, 750), tx("4", "a", "2026-11-04", -300, 1050)];
    expect(checkWithRunningBalance(txs).verdict).toBe("inverted");
  });
  it("même jour : l'ordre reçu ou l'inverse, celui qui explique les écarts", () => {
    // Reçus du plus récent au plus ancien le même jour.
    const txs = [tx("3", "a", "2026-11-02", -50, 750), tx("2", "a", "2026-11-02", -200, 800), tx("1", "a", "2026-11-01", 1000, 1000), tx("4", "a", "2026-11-03", 100, 850)];
    expect(checkWithRunningBalance(txs)).toMatchObject({ invert: false, verdict: "ok" });
  });
  it("trop peu de soldes : sens non confirmé", () => {
    expect(checkWithRunningBalance([tx("1", "a", "2026-11-01", 10, 10), tx("2", "a", "2026-11-02", 5, 15)]).verdict).toBe("unclear");
    expect(checkWithRunningBalance([tx("1", "a", "2026-11-01", 10), tx("2", "a", "2026-11-02", 5)]).checked).toBe(0);
  });
  it("lignes : comptabilisées, comptes lus, période, libellé, clé par banque reliée", () => {
    const labels = new Map([["a", "HSBC HKD ···1234"]]);
    const rows = finverseTxRows([
      tx("1", "a", "2026-11-03", -120.456, undefined, { description: "FPS PAYMENT", merchant_name: "Wellcome" }),
      tx("2", "a", "2026-11-04", 50, undefined, { is_pending: true }),
      tx("3", "x", "2026-11-04", 50),
      tx("4", "a", "2025-10-31", 70),
      tx("5", "a", "2026-11-05", 0),
      tx("6", "a", "", 80, undefined, { transaction_time: "2026-11-06T08:00:00Z", transaction_reference: "REF6" }),
      tx("7", "a", "2026-11-07", 90, undefined, { description: "Payment WELLCOME", merchant_name: "Wellcome" }),
    ], labels, "li1", "2025-11-01");
    expect(rows).toEqual([
      { account: "HSBC HKD ···1234", date: "2026-11-03", amount: -120.46, currency: "HKD", label: "FPS PAYMENT · Wellcome", key: "finverse_api|li1|1" },
      { account: "HSBC HKD ···1234", date: "2026-11-06", amount: 80, currency: "HKD", label: "REF6", key: "finverse_api|li1|6" },
      { account: "HSBC HKD ···1234", date: "2026-11-07", amount: 90, currency: "HKD", label: "Payment WELLCOME", key: "finverse_api|li1|7" },
    ]);
    expect(finverseTxRows([tx("1", "a", "2026-11-03", -10)], labels, "li1", "2025-11-01", true)[0].amount).toBe(10);
  });
  it("solde de référence : solde, à défaut comptable ; carte et prêt en négatif", () => {
    expect(accountBalance({ balance: { value: 1234.567, currency: "HKD" } }, "HSBC HKD ···1", "2026-12-06")).toEqual({ account: "HSBC HKD ···1", balance: 1234.57, currency: "HKD", date: "2026-12-06" });
    expect(accountBalance({ ledger_balance: { value: "2,000", currency: "usd" } }, "L", "2026-12-06")?.balance).toBe(2000);
    expect(accountBalance({ balance: { value: 500, currency: "HKD" }, account_type: { type: "CREDIT_CARD" } }, "C", "2026-12-06")?.balance).toBe(-500);
    expect(accountBalance({ account_currency: "HKD" }, "V", "2026-12-06")).toBeNull();
  });
});

describe("Finverse : banque en direct préférée aux mêmes comptes du logiciel comptable", () => {
  it("motif de la banque", () => {
    expect(bankPattern("HSBC HKD ···1234")?.test("HSBC Business Integrated - HKD")).toBe(true);
    expect(bankPattern("Hang Seng Bank HKD ···1")?.test("HangSeng current")).toBe(true);
    expect(bankPattern("Banque HKD ···1234")).toBeNull();
    expect(bankPattern("Nanyang Commercial Bank HKD ···9")?.test("NANYANG COMMERCIAL")).toBe(true);
  });
  it("même banque et même devise écartées ; autres banques, autres devises et relevés déposés gardés", () => {
    const txs = [
      { source: "finverse_api", account: "HSBC HKD ···1234", currency: "HKD" },
      { source: "xero_api", account: "HSBC Business HKD", currency: "HKD" },
      { source: "xero_api", account: "HSBC UAE", currency: "AED" },
      { source: "xero_api", account: "Hang Seng 001", currency: "HKD" },
      { source: "hsbc_pdf", account: "HSBC", currency: "HKD" },
    ];
    expect(preferDirectBank(txs).map((t) => `${t.source}:${t.account}`)).toEqual(["finverse_api:HSBC HKD ···1234", "xero_api:HSBC UAE", "xero_api:Hang Seng 001", "hsbc_pdf:HSBC"]);
  });
  it("avec Lean : chaque banque en direct n'écarte que la sienne, les autres banques comptables restent", () => {
    const txs = [{ source: "lean_api", account: "ENBD AED ···1" }, { source: "finverse_api", account: "HSBC HKD ···2" }, { source: "xero_api", account: "Hang Seng" },
      { source: "xero_api", account: "Emirates NBD" }, { source: "xero_api", account: "HSBC HK" }];
    expect(preferDirectBank(txs).map((t) => `${t.source}:${t.account}`)).toEqual(["lean_api:ENBD AED ···1", "finverse_api:HSBC HKD ···2", "xero_api:Hang Seng"]);
  });
});
