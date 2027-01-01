import { describe, expect, it } from "vitest";
import { BANK_ROWS, isBankRows, parseFile, pennylaneTransactions } from "../parsers";
import { detectSource } from "../detectSource";
import { mergeParsed, summedSource } from "../standardizeCore";

// Données INVENTÉES, à la forme de deux exports réels : un relevé de compte en ligne (montant signé, solde courant,
// du plus récent au plus ancien, en-têtes en français) et un export de cartes et de comptes sans colonne de solde.
const ctx = (period: string, extra: Record<string, unknown> = {}) => ({ reporting: "USD", factor: { USD: 1 }, period, activity: "ecommerce", ...extra });

const WISE_HEAD = "Pièce d'identité,Date,Date et heure,Montant,Devise,Description,Référence du paiement,Solde actuel,Convertir depuis,Convertir vers,Taux de change,Total des frais,Nom du payeur,Nom du bénéficiaire,Numéro de compte du bénéficiaire,Commerçant,4 derniers chiffres de la carte,Nom complet du titulaire de la carte,Pièce jointe,Note,Montant vers lequel convertir,Type de transaction,Type d'informations de transaction";
const wiseRow = (id: string, date: string, amount: number, desc: string, bal: number, o: { payee?: string; merchant?: string; payer?: string; kind?: string } = {}) =>
  [id, date, `${date} 10:00:00`, amount, "USD", desc, "", bal, "", "", "", "0", o.payer ?? "", o.payee ?? "", "", o.merchant ?? "", "", "", "", "", "", amount < 0 ? "DEBIT" : "CREDIT", o.kind ?? "TRANSFER"].join(",");
// Du plus récent au plus ancien ; novembre finit à 10 000.
const wise = [WISE_HEAD,
  wiseRow("CARD-9", "2027-01-02", -100, "Paiement par carte à Notion", 12300, { merchant: "Notion", kind: "CARD" }),
  wiseRow("CARD-5", "2026-12-30", -2500, "Paiement par carte à Facebk *AB12CD", 12400, { merchant: "Facebk *AB12CD", kind: "CARD" }),
  wiseRow("TRANSFER-4", "2026-12-20", -1600, "Envoi d'argent à Atelier Nord", 14900, { payee: "Atelier Nord" }),
  wiseRow("DEPOSIT-3", "2026-12-12", 8000, "Argent reçu de Shopify Payments", 16500, { payer: "Shopify Payments", kind: "DEPOSIT" }),
  wiseRow("CARD-2", "2026-12-05", -1000, "Paiement par carte à Google ADS 4455", 8500, { merchant: "Google ADS 4455", kind: "CARD" }),
  wiseRow("CARD-1", "2026-12-02", -500, "Paiement par carte à Facebk *ZZ99", 9500, { merchant: "Facebk *ZZ99", kind: "CARD" }),
  wiseRow("DEPOSIT-0", "2026-11-28", 4000, "Argent reçu de Shopify Payments", 10000, { payer: "Shopify Payments", kind: "DEPOSIT" }),
].join("\n");

const SLASH_HEAD = "Id,Date (UTC),Description,Amount,Foreign Amount,Foreign Currency,Foreign Exchange Rate,Type,Card ID,Last 4,Card Expiry Month,Card Expiry Year,Authorization Date (UTC),Card Name,Card Group Name,Virtual Account ID,Virtual Account Name,Account Type,Order Id,Reference Number,Decline Reason,Status,Memo,External Description,Message from sender,Receiver ID,Note";
const slashRow = (id: string, when: string, desc: string, amount: number, type: string, account: string, accType: string, status = "settled") =>
  [id, when, desc, amount, "", "", "", type, "", "", "", "", "", "", "", "", account, accType, "", "", "", status, "", "", "", "", ""].join(",");
const slash = [SLASH_HEAD,
  slashRow("t9", "2026-12-28 08:02:28AM", "FACEBK *QQ11", -3000, "card_settlement", "", "Credit"),
  slashRow("t8", "2026-12-27 09:00:00AM", "Google ADS 7788", -1200, "card_authorization", "Debit account", "Debit"),
  slashRow("t7", "2026-12-26 10:00:00AM", "FACEBK *QQ12", -700, "card_decline", "", "Credit", "declined"),
  slashRow("t6", "2026-12-24 11:00:00AM", "Card payment", -2500, "loan_transaction", "Primary Account", "Cash"),
  slashRow("t5", "2026-12-24 11:00:00AM", "Card payment", 2500, "loan_transaction", "", "Credit"),
  slashRow("t4", "2026-12-20 01:00:00PM", "Transfer to Debit account", -1500, "between_slash_accounts", "Primary Account", "Cash"),
  slashRow("t3", "2026-12-20 01:00:05PM", "Transfer from Primary Account", 1500, "between_slash_accounts", "Debit account", "Debit"),
  slashRow("t2", "2026-12-15 02:00:00PM", "ACH Withdrawal to Entrepot Sud", -4000, "withdraw_user_funds", "Primary Account", "Cash"),
  slashRow("t1", "2026-12-10 03:00:00PM", "Shopify payout", 20000, "inbound_ach_transfer", "Primary Account", "Cash"),
  slashRow("t0", "2026-12-09 03:00:00PM", "FACEBK *QQ10", -900, "card_authorization", "", "Credit", "pending"),
].join("\n");

describe("relevé à montant signé (compte en ligne avec solde)", () => {
  const p = parseFile("statement_12345678_USD_2026-08-18_2026-12-31.csv", wise, ctx("2026-12-01"))!;

  it("est reconnu à ses colonnes et lu comme un relevé bancaire", () => {
    expect(p.parser).toBe(BANK_ROWS);
    expect(isBankRows(p.parser)).toBe(true);
    expect(p.role).toBe("bank");
    expect(p.count).toBe(5);
  });
  it("sort la dépense publicitaire du mois, par régie", () => {
    expect(p.values.ads_total).toBe(4000);
    expect(p.values.ads_meta).toBe(3000);
    expect(p.values.ads_google).toBe(1000);
    expect(p.sources.ads_total).toContain("Wise");
  });
  it("prend la trésorerie dans la colonne de solde, relevé du plus récent au plus ancien", () => {
    expect(p.values.cash_end).toBe(12400);
    expect(p.values.cash_start).toBe(10000);
    expect(p.sources.cash_end).toContain("Solde actuel");
    expect(p.aux?.cashMissing).toBeUndefined();
  });
  it("laisse à qualifier un virement dont la nature est inconnue, au nom du bénéficiaire", () => {
    expect(p.aux?.unqualifiedDebits).toEqual([{ label: "Atelier Nord", value: 1600 }]);
  });
  it("lit aussi un mois plus ancien du même relevé, et ne donne rien pour un mois qu'il ne couvre pas", () => {
    const nov = parseFile("statement.csv", wise, ctx("2026-11-01"))!;
    expect(nov.values.cash_end).toBe(10000);
    const feb = parseFile("statement.csv", wise, ctx("2027-02-01"))!;
    expect(feb.count).toBe(0);
    expect(feb.values.cash_end).toBeUndefined();
    expect(feb.note).toContain("ne couvre pas le mois");
  });
  it("ignore un solde qui ne suit pas les mouvements (la trésorerie se demande alors)", () => {
    const broken = wise.replace(",16500,", ",99999,").replace(",8500,", ",11111,");
    const b = parseFile("statement.csv", broken, ctx("2026-12-01"))!;
    expect(b.values.ads_total).toBe(4000);
    expect(b.values.cash_end).toBeUndefined();
    expect((b.aux?.cashMissing as string[]).length).toBe(1);
  });
  it("lit le même relevé en anglais", () => {
    const en = wise.replace(WISE_HEAD, "TransferWise ID,Date,Date Time,Amount,Currency,Description,Payment Reference,Running Balance,Exchange From,Exchange To,Exchange Rate,Total fees,Payer Name,Payee Name,Payee Account Number,Merchant,Card Last Four Digits,Card Holder Full Name,Attachment,Note,Exchange To Amount,Transaction Type,Transaction Details Type");
    const e = parseFile("statement.csv", en, ctx("2026-12-01"))!;
    expect(e.parser).toBe(BANK_ROWS);
    expect(e.values.ads_total).toBe(4000);
    expect(e.values.cash_end).toBe(12400);
  });
  it("donne ses mouvements au registre", () => {
    const txs = pennylaneTransactions(wise, "statement_12345678_USD.csv")!;
    expect(txs).toHaveLength(7);
    expect(txs[0].account).toBe("Wise USD ···5678");
    expect(txs.filter((t) => t.amount < 0)).toHaveLength(5);
  });
  it("est nommé dans la liste des pièces", () => {
    const d = detectSource("statement_12345678_USD_2026-08-18_2026-12-31.csv", wise);
    expect(d.recognized).toBe(true);
    expect(d.family).toBe("bank");
    expect(d.label).toBe("Relevé bancaire · Wise");
  });
});

describe("relevé à montant signé (cartes et comptes, sans solde)", () => {
  const p = parseFile("Transactions-2025-2026.csv", slash, ctx("2026-12-01"))!;

  it("compte la pub payée par carte, sans les paiements refusés", () => {
    expect(p.parser).toBe(BANK_ROWS);
    expect(p.values.ads_total).toBe(5100);       // 3 000 + 1 200 + 900 en attente ; le paiement refusé de 700 est écarté
    expect(p.values.ads_meta).toBe(3900);
    expect(p.values.ads_google).toBe(1200);
    expect(p.note).toContain("1 mouvement(s) refusé(s) ou annulé(s)");
    expect(p.note).toContain("1 mouvement(s) encore en attente");
  });
  it("ne prend pas pour une dépense le remboursement de la carte ni un virement entre ses comptes", () => {
    expect(p.aux?.unqualifiedDebits).toEqual([{ label: "Entrepot Sud", value: 4000 }]);
    expect(p.aux?.inflow).toBe(20000);
    expect(p.note).toMatch(/virements internes 4\s000/);
  });
  it("demande un solde de référence par compte, faute de colonne de solde", () => {
    expect(p.values.cash_end).toBeUndefined();
    expect(p.aux?.cashMissing).toEqual(["Primary Account (Cash)", "Slash (Credit)", "Debit account (Debit)"].sort((a, b) => (p.aux?.bankAccounts as string[]).indexOf(a) - (p.aux?.bankAccounts as string[]).indexOf(b)));
  });
  it("chiffre la trésorerie quand chaque compte a son solde de référence", () => {
    const anchors = [
      { account: "Primary Account (Cash)", date: "2026-12-31", balance: 50000 },
      { account: "Debit account (Debit)", date: "2026-12-31", balance: 300 },
      { account: "Slash (Credit)", date: "2026-12-31", balance: -1400 },
    ];
    const a = parseFile("Transactions.csv", slash, ctx("2026-12-01", { bankAnchors: anchors }))!;
    expect(a.values.cash_end).toBe(48900);
    expect(a.values.cash_start).toBe(48900 - (20000 - 4000 - 3000 - 1200 - 900));
  });
});

describe("plusieurs relevés dans le mois", () => {
  const labelOf = (id: string) => id;
  const read = (name: string, text: string) => { const p = parseFile(name, text, ctx("2026-12-01"))!; p.file = name; return p; };

  it("additionne la pub des relevés, et ne présente pas la trésorerie d'une partie des comptes comme celle du dossier", () => {
    const m = mergeParsed([read("wise.csv", wise), read("slash.csv", slash)], new Map(), labelOf, "USD");
    expect(m.values.ads_total).toBe(9100);
    expect(m.values.cash_end).toBeUndefined();
    const flag = m.flags.find((f) => f.id === "_cash_partial")!;
    expect(flag.label).toMatch(/12\s400 USD \(wise\.csv\)/);
    expect(flag.label).toContain("Primary Account (Cash)");
  });
  it("dit l'origine d'un poste additionné : chaque relevé et sa part, pas seulement le premier", () => {
    const m = mergeParsed([read("wise.csv", wise), read("slash.csv", slash)], new Map(), labelOf, "USD");
    expect(m.sources.ads_total).toMatch(/^somme de 2 pièces : wise\.csv 4\s000 \(relevé bancaire \(Wise\)/);
    expect(m.sources.ads_total).toMatch(/\+ slash\.csv 5\s100 \(relevé bancaire \(Slash\)/);
    // Un poste lu dans une seule pièce garde son origine telle quelle.
    const one = mergeParsed([read("wise.csv", wise)], new Map(), labelOf, "USD");
    expect(one.sources.ads_total).toMatch(/^relevé bancaire \(Wise\)/);
  });
  it("résume l'origine quand les pièces sont nombreuses ou lues de la même façon", () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ file: `facture-${i + 1}.csv`, value: 100, how: "total de la facture" }));
    expect(summedSource(five)).toBe("somme de 5 pièces : facture-1.csv 100 + facture-2.csv 100 + facture-3.csv 100 + facture-4.csv 100 + 1 autre(s) · total de la facture");
    expect(summedSource([{ file: "a.csv", value: 1, how: "x" }, { file: "b.csv", value: 2 }])).toBe("somme de 2 pièces : a.csv 1 + b.csv 2 · x");
  });
  it("garde la trésorerie quand tous les relevés donnent leur solde", () => {
    const m = mergeParsed([read("wise.csv", wise)], new Map(), labelOf, "USD");
    expect(m.values.cash_end).toBe(12400);
    expect(m.flags.some((f) => f.id === "_cash_partial")).toBe(false);
  });
});

describe("ce qui n'est pas un relevé reste lu autrement", () => {
  it("une liste datée de montants sans colonne de banque", () => {
    const sales = ["Date,Description,Amount", "2026-12-01,Commande 1,-20", "2026-12-02,Commande 2,35", "2026-12-03,Commande 3,40"].join("\n");
    expect(parseFile("ventes.csv", sales, ctx("2026-12-01"))).toBeNull();
  });
  it("un export de ventes, tout en positif, même avec une colonne de solde", () => {
    const list = ["Date,Description,Amount,Balance", "2026-12-01,Vente,20,20", "2026-12-02,Vente,35,55", "2026-12-03,Vente,40,95"].join("\n");
    expect(parseFile("liste.csv", list, ctx("2026-12-01"))).toBeNull();
  });
  it("un restaurant garde sa lecture par nature de document", () => {
    expect(parseFile("statement.csv", wise, { ...ctx("2026-12-01"), activity: "restaurant" })).toBeNull();
  });
});
