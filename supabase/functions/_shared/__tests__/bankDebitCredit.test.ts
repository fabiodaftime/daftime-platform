import { describe, expect, it } from "vitest";
import { debitCreditStatement, parseFile } from "../parsers";
import { runControls } from "../controls";

// Relevé de banque de détail (Hong Kong) : en-tête décalé, deux colonnes de montant, dates jj/mm/aaaa.
const stmt = (acc: string, opening: number, lines: string[]) => [
  "Harbour Commercial Bank (Demo) - Business Integrated Account",
  "Account name,PAVILLON DEMO LIMITED",
  `Account number,${acc} (HKD Current Account)`,
  "Statement period,01 Aug 2026 - 30 Sep 2026",
  `Opening balance (HKD),${opening.toFixed(2)}`,
  "",
  "Date,Transaction Details,Withdrawals (HKD),Deposits (HKD),Balance (HKD)",
  ...lines,
  "",
  "Closing balance (HKD),,,,0",
  "FICTITIOUS SAMPLE DATA",
].join("\n");

const current = stmt("000-123456-001", 455000, [
  "03/08/2026,CARD SETTLEMENT,,12000.00,467000.00",
  "05/08/2026,TRANSFER TO SAVINGS A/C,30000.00,,437000.00",
  "28/08/2026,PAYROLL AUG,80000.00,,357000.00",
  "02/09/2026,CARD SETTLEMENT,,5000.50,362000.50",
]);
const savings = stmt("000-123456-002", 200000, ["05/08/2026,TRANSFER FROM CURRENT A/C,,30000.00,230000.00"]);
const ctx = (period: string) => ({ reporting: "HKD", factor: { HKD: 1 }, period, activity: "restaurant" });

describe("relevé « retraits / dépôts / solde »", () => {
  it("lit la trésorerie exacte du mois : solde d'ouverture, dernier solde, flux", () => {
    const e = parseFile("04_Bank-statement_current-account_2026-08.csv", current, ctx("2026-08-01"))!;
    expect(e.parser).toBe("bank_debit_credit");
    expect(e.role).toBe("bank");
    expect(e.values).toEqual({ cash_start: 455000, cash_end: 357000 });
    // Le virement vers l'épargne compte dans le flux net, pas dans les sorties.
    expect(e.aux).toMatchObject({ bankAccounts: ["000-123456-001"], inflow: 12000, totalDebits: 80000, netFlow: -98000 });
    expect(e.count).toBe(3);
  });

  it("mois suivant du même relevé : le début est le solde avant le premier mouvement", () => {
    const e = debitCreditStatement(current, ctx("2026-09-01"))!;
    expect(e.values).toEqual({ cash_start: 357000, cash_end: 362000.5 });
    expect(e.sources.cash_start).toContain("avant le premier mouvement");
  });

  it("ne lit pas les charges : un libellé bancaire ne dit pas la nature d'une dépense", () => {
    const e = debitCreditStatement(current, ctx("2026-08-01"))!;
    expect(Object.keys(e.values)).toEqual(["cash_start", "cash_end"]);
  });

  it("deux comptes : les flux nets s'additionnent, le virement interne s'annule", () => {
    const a = debitCreditStatement(current, ctx("2026-08-01"))!, b = debitCreditStatement(savings, ctx("2026-08-01"))!;
    a.file = "courant.csv"; b.file = "epargne.csv";
    expect((a.aux!.netFlow as number) + (b.aux!.netFlow as number)).toBe(-68000);
    expect(a.values.cash_end! + b.values.cash_end! - (a.values.cash_start! + b.values.cash_start!)).toBe(-68000);
    expect(b.aux!.inflow).toBe(0); // virement depuis le compte courant : pas un encaissement
    const v = { cash_start: 655000, cash_end: 587000, ca: 12000 };
    // Hors restauration (la restauration le fait dans le cycle trésorerie, cashAudit) : trésorerie face au flux du relevé.
    const cash = runControls(v, null, [a, b], "HKD").find((c) => c.id === "cash")!;
    expect(cash.status).toBe("ok");
  });

  it("ignore les fichiers qui n'en sont pas (caisse, export Pennylane)", () => {
    expect(debitCreditStatement("Date,Covers,Net sales\n01/08/2026,80,24000", ctx("2026-08-01"))).toBeNull();
    const pl = "Date,Wording,Amount,Bank account\n2026-08-03,CARD,12000,Current";
    expect(parseFile("x.csv", pl, ctx("2026-08-01"))?.parser).not.toBe("bank_debit_credit");
  });
});
