// Comptes avec terminal de paiement (Viva.com, SumUp, myPOS) reliés EN PLUS de la banque : l'argent viré de l'un à
// l'autre ne compte qu'une fois, et les commissions prélevées sur ce compte sont des frais de paiement.
import { describe, expect, it } from "vitest";
import { isOwnTransfer, isPaymentAccount, markPaymentTransfers } from "../paymentAccounts.ts";
import { bankTxsToPennylaneCsv } from "../registry.ts";
import { parseFile, type BankMove, type ParsedExtract } from "../parsers.ts";
import { estimatePaymentFees, type Merged } from "../standardizeCore.ts";
import { cashAudit } from "../cashAudit.ts";
import { salesAudit } from "../salesAudit.ts";
import { countryLex } from "../countryParams.ts";
import { guessKind } from "../docKinds.ts";
import { thresholdsOf } from "../auditPlan.ts";
import * as F from "./fixtures.ts";

const VIVA = "Viva.com EUR ···1111", BCP = "Millennium BCP EUR ···2222", PERIOD = "2026-11-01";
const tx = (tx_date: string, amount: number, label: string, account: string, currency = "EUR") => ({ tx_date, amount, label, account, currency });
// Libellés de virement au nom de la société : rien n'y dit « Viva ».
const month = () => [
  tx("2026-11-03", 4000, "VIVA.COM CARDS CLEARANCE", VIVA), tx("2026-11-03", -48, "Sales commission", VIVA),
  tx("2026-11-06", -3900, "Bistro Teste Lda", VIVA), tx("2026-11-09", 3900, "TRF CR SEPA+ DE BISTRO TESTE LDA", BCP),
  tx("2026-11-17", 5000, "VIVA.COM CARDS CLEARANCE", VIVA), tx("2026-11-17", -60, "Sales commission", VIVA),
  tx("2026-11-30", -4900, "Bistro Teste Lda", VIVA), tx("2026-12-02", 4900, "TRF CR SEPA+ DE BISTRO TESTE LDA", BCP),
  tx("2026-11-10", -900, "TRF P/ FORNECEDOR PEIXE", BCP),
];
const read = (txs: ReturnType<typeof month>, over = {}) => parseFile("API Pennylane.csv", bankTxsToPennylaneCsv(txs), { ...F.ctx(PERIOD), activity: "restaurant", bankLabel: "Enable Banking", ...over })!;
const own = (txs: { label: string | null }[]) => txs.filter((t) => isOwnTransfer(t.label)).length;

describe("compte de paiement", () => {
  it("se reconnaît à son nom, sans confondre un restaurant ou une banque qui s'appelle Viva", () => {
    for (const a of [VIVA, "Viva Wallet", "SumUp EUR ···12", "Sum Up", "myPOS", "My POS EUR"]) expect(isPaymentAccount(a), a).toBe(true);
    for (const a of [BCP, "Caja Viva", "Restaurante Viva Lisboa HSBC", "Vivacom Lda", "POS", null]) expect(isPaymentAccount(a), String(a)).toBe(false);
  });
});

describe("virement du compte de paiement vers la banque", () => {
  it("retrouve la sortie et l'entrée, même à cheval sur deux mois", () => {
    const out = markPaymentTransfers(month());
    expect(out.filter((t) => isOwnTransfer(t.label)).map((t) => t.amount)).toEqual([-3900, 3900, -4900, 4900]);
    expect(out.map((t) => t.amount)).toEqual(month().map((t) => t.amount)); // aucun montant touché
    expect(own(markPaymentTransfers(out))).toBe(4); // sans effet la deuxième fois
  });
  it("ne touche à rien sans compte de paiement, ou s'il est seul", () => {
    const bank = month().filter((t) => t.account === BCP), viva = month().filter((t) => t.account === VIVA);
    expect(markPaymentTransfers(bank)).toBe(bank); expect(markPaymentTransfers(viva)).toBe(viva);
  });
  it("écarte une autre devise, une arrivée trop tardive ou antérieure, un remboursement et une commission", () => {
    const pair = (a: Parameters<typeof tx>, b: Parameters<typeof tx>) => own(markPaymentTransfers([tx(...a), tx(...b)]));
    expect(pair(["2026-11-06", -50, "X", VIVA], ["2026-11-10", 50, "Y", BCP])).toBe(2);
    expect(pair(["2026-11-06", -50, "X", VIVA], ["2026-11-06", 50, "Y", BCP, "USD"])).toBe(0);
    expect(pair(["2026-11-06", -50, "X", VIVA], ["2026-11-11", 50, "Y", BCP])).toBe(0);
    expect(pair(["2026-11-06", -50, "X", VIVA], ["2026-11-04", 50, "Y", BCP])).toBe(0);
    expect(pair(["2026-11-06", -50, "Card refund", VIVA], ["2026-11-06", 50, "Y", BCP])).toBe(0);
    expect(pair(["2026-11-06", -50, "Comissão", VIVA], ["2026-11-06", 50, "Y", BCP])).toBe(0);
    // Vente par carte sur Viva et paiement d'un fournisseur du même montant : surtout pas un virement.
    expect(pair(["2026-11-06", 50, "Cards clearance", VIVA], ["2026-11-06", -50, "Fornecedor", BCP])).toBe(0);
  });
  it("une sortie ne sert qu'à une entrée, la plus proche", () => {
    const out = markPaymentTransfers([tx("2026-11-06", -50, "X", VIVA), tx("2026-11-09", 50, "loin", BCP), tx("2026-11-07", 50, "près", BCP)]);
    expect(out.filter((t) => isOwnTransfer(t.label)).map((t) => t.label!.split(" · ")[1])).toEqual(["X", "près"]);
  });
});

describe("lecture du mois", () => {
  it("encaissements comptés une fois, flux des comptes inchangés, commissions en frais de paiement", () => {
    const raw = read(month()), p = read(markPaymentTransfers(month()));
    expect(raw.aux?.inflow).toBe(12900); // le double comptage d'avant
    expect(p.aux?.inflow).toBe(9000);
    expect(p.aux?.netFlow).toBe(raw.aux?.netFlow);
    expect(p.values.payment_fees).toBe(108);
    expect(p.values.other_opex).toBeUndefined();
    expect((p.aux?.unqualifiedDebits as { value: number }[]).map((d) => d.value)).toEqual([900]);
    expect(p.note).toContain("virements internes");
  });
  it("la règle du conseiller passe avant, et une commission de la banque reste un frais bancaire", () => {
    expect(read(month(), { categoryRules: [{ match: "sales commission", category: "outils" }] }).values.payment_fees).toBeUndefined();
    const b = read([tx("2026-11-03", -12, "Commission de gestion", BCP)]);
    expect(b.values).toMatchObject({ other_opex: 12 }); expect(b.values.payment_fees).toBeUndefined();
  });
  it("prestataire sans tarif connu : le dit au lieu de se taire", () => {
    const m = { values: { ca: 9000 }, sources: {}, traces: {}, confidence: {}, flags: [], breakdowns: {}, questions: [], revenueDocs: [], effRoleOf: () => "bank",
      kept: [{ parser: "pennylane_bank", role: "bank", values: {}, sources: {}, aux: { pspInflows: { "Viva.com": { gross: 0, net: 9000, n: 2 } } } } as unknown as ParsedExtract] } as Merged;
    estimatePaymentFees(m, "EUR");
    expect(m.values.payment_fees).toBeUndefined(); expect(m.flags[0].label).toContain("Viva.com");
    m.flags.length = 0; estimatePaymentFees(m, "EUR", { "viva.com": { pct: 1 } });
    expect(m.values.payment_fees).toBeCloseTo(90.91, 2);
  });
});

describe("contrôles du mois", () => {
  const moves = (marked: boolean) => (read(marked ? markPaymentTransfers(month()) : month()).aux?.moves ?? []) as BankMove[];
  const money = (x: number) => `${Math.round(x)} EUR`, base = { v: { ca: 9000 }, period: PERIOD, hasBank: true, money, t: thresholdsOf(9000), country: countryLex("portugal") };
  it("trésorerie : pas d'encaissement en trop, pas de fausse alerte pour l'arrivée du mois suivant", () => {
    const run = (marked: boolean) => cashAudit({ ...base, pieces: [], moves: moves(marked) }).controls;
    expect(run(false).find((c) => c.id === "bank_receipts")!.status).toBe("ecart");
    expect(run(true).find((c) => c.id === "bank_receipts")).toMatchObject({ status: "ok", detail: expect.stringContaining("cartes 9000 EUR") });
    expect(run(true).find((c) => c.id === "bank_transfers")!.status).toBe("ok");
  });
  it("cartes : les versements du terminal se comparent au compte Viva, pas aux virements vers la banque", () => {
    const psp = { rows: [{ date: "2026-11-02", scheme: "Visa", gross: 4000, fee: 0, net: 4000, settle: "2026-11-03" }, { date: "2026-11-16", scheme: "Visa", gross: 5000, fee: 0, net: 5000, settle: "2026-11-17" }], otherFees: 0 };
    const c = salesAudit({ ...base, tenders: null, pieces: [{ file: "viva.csv", facts: { psp } }], moves: moves(true) } as never).controls.find((x) => x.id === "sales_cards")!;
    expect(c).toMatchObject({ status: "ok", detail: expect.stringContaining("versements en banque 9000 EUR") });
  });
});

describe("noms au Portugal", () => {
  it("libellés de règlement par carte", () => {
    const { cards } = countryLex("portugal");
    for (const l of ["trf de viva.com", "viva wallet", "viva payment services", "sumup payments", "sum up", "mypos europe", "my pos"]) expect(cards.test(l), l).toBe(true);
    for (const l of ["restaurante viva lisboa", "vivacom", "aviva seguros"]) expect(cards.test(l), l).toBe(false);
  });
  it("pièces déposées : terminal, sauf relevé de compte", () => {
    for (const n of ["MyPOS novembro.pdf", "viva.com_2026-11.csv", "Vendas TPA novembro.xlsx", "SumUp report.csv"]) expect(guessKind(n)?.kind, n).toBe("psp");
    for (const n of ["myPOS account statement.pdf", "Extrato de conta Viva Wallet.pdf", "Extrato Millennium 11-2026.pdf"]) expect(guessKind(n)?.kind, n).toBe("bank");
  });
});
