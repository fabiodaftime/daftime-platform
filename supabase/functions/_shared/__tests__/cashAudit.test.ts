import { describe, expect, it } from "vitest";
import { cashAudit, type CashAuditInput } from "../cashAudit.ts";
import { thresholdsOf, type AuditCarry } from "../auditPlan.ts";
import { parseFile, type BankMove, type StatementFacts } from "../parsers.ts";
import type { PieceFacts } from "../pieceFacts.ts";

// Un mois de banque fabriqué de bout en bout (compte courant, compte d'épargne, pièces qui nomment les fournisseurs et
// les plateformes, report du mois précédent). Tout concorde au départ ; chaque test abîme UNE chose.
const PERIOD = "2026-03-01";
const money = (x: number) => `${Math.round(x)} HKD`;
const CUR = "000-123456-001", SAV = "000-123456-002";
const r2 = (x: number) => Math.round(x * 100) / 100;

type World = { moves: BankMove[]; start: Record<string, number>; v: Record<string, number | undefined>; carry: AuditCarry | null; pieces: { file: string; facts: PieceFacts }[]; fix?: (s: StatementFacts[]) => StatementFacts[]; noStatements?: boolean };
function world(tweak?: (w: World) => void): World {
  const moves: BankMove[] = [
    ["2026-03-02", -150000, "AUTOPAY HARBOUR PROPERTIES LTD RENT MAR26", CUR], ["2026-03-03", 250000, "MERCHANT SETTLEMENT CARDS MID 80012345", CUR],
    ["2026-03-05", -30000, "TRANSFER TO SAVINGS A/C 000-123456-002", CUR], ["2026-03-05", 30000, "TRANSFER FROM CURRENT A/C 000-123456-001", SAV],
    ["2026-03-06", -90000, "FPS TO HARBOUR PRIME MEATS LTD", CUR], ["2026-03-09", 40000, "FOODPANDA HK PAYOUT WK10", CUR], ["2026-03-10", 60000, "CASH DEPOSIT CDM CENTRAL", CUR],
    ["2026-03-12", 250000, "MERCHANT SETTLEMENT CARDS MID 80012345", CUR], ["2026-03-13", -90000, "FPS TO HARBOUR PRIME MEATS LTD", CUR], ["2026-03-16", -20000, "AUTOPAY CLP POWER HONG KONG", CUR],
    ["2026-03-18", -30000, "FPS TO CAVE & TERROIR WINES (HK) LTD", CUR], ["2026-03-20", 250000, "MERCHANT SETTLEMENT CARDS MID 80012345", CUR], ["2026-03-25", -42000, "LOAN REPAYMENT TL-0098231 RENOVATION LOAN", CUR],
    ["2026-03-27", -126000, "AUTOPAY OUT PAYROLL - SALARIES (6 PAYEES) MAR26", CUR], ["2026-03-31", -1100, "MONTHLY SERVICE & TRANSACTION FEES", CUR], ["2026-03-31", 310, "CREDIT INTEREST", SAV],
  ];
  const inv = (supplier: string, amount: number) => ({ date: "2026-03-04", supplier, amount });
  const pieces = [{ file: "08_Ledger.xlsx", facts: { ledgers: [{ title: "Purchases", rows: [inv("Harbour Prime Meats Ltd", 90000), inv("Cave & Terroir Wines (HK) Ltd", 30000)], totals: [] }],
    delivery: [{ date: "2026-03-05", platform: "Foodpanda", gross: 57000, fee: 17000, net: 40000 }] } as PieceFacts }];
  const w: World = { moves, start: { [CUR]: 400000, [SAV]: 200000 }, v: { ca: 1000000, delivery_fees: 17000, payment_fees: 14000 }, carry: { period: "2026-02-01", bankClose: { "000123456001": 400000, "000123456002": 200000 } }, pieces };
  tweak?.(w);
  return w;
}
function statements(w: World): StatementFacts[] {
  return Object.entries(w.start).map(([account, start]) => {
    const ms = w.moves.filter((m) => m[3] === account), inflow = r2(ms.filter((m) => m[1] > 0).reduce((a, m) => a + m[1], 0)), outflow = r2(ms.filter((m) => m[1] < 0).reduce((a, m) => a - m[1], 0)), end = r2(start + inflow - outflow);
    return { account, start, end, opening: start, closing: end, inflow, outflow, n: ms.length, breaks: 0, low: Math.min(start, end), lowAt: "2026-03-02" };
  });
}
function run(tweak?: (w: World) => void, over?: Partial<CashAuditInput>) {
  const w = world(tweak), base = statements(w), sts = w.noStatements ? [] : w.fix ? w.fix(base) : base;
  const v = { cash_end: r2(base.reduce((a, s) => a + (s.end ?? 0), 0)), ...w.v };
  const r = cashAudit({ v, period: PERIOD, pieces: w.pieces, moves: w.moves, hasBank: w.moves.length > 0, statements: sts, carry: w.carry, money, t: thresholdsOf(v.ca), ...over });
  return { ...r, get: (id: string) => r.controls.find((c) => c.id === id), w };
}

describe("cycle trésorerie — mois sain", () => {
  const r = run();
  it("quatre tests passent, rien n'est laissé non couvert", () => {
    expect(r.controls.map((c) => [c.id, c.status])).toEqual([["bank_roll", "ok"], ["bank_transfers", "ok"], ["bank_receipts", "ok"], ["bank_unusual", "ok"]]);
    expect(r.notCovered).toEqual([]); expect(r.controls.every((c) => c.cycle === "tresorerie")).toBe(true);
  });
  it("les relevés : soldes, suite des lignes, continuité, trésorerie retenue", () => {
    const d = r.get("bank_roll")!.detail;
    expect(d).toContain("2 comptes, 901210 HKD en fin de mois"); expect(d).toContain("début + mouvements = fin sur chaque compte"); expect(d).toContain("le solde suit chaque ligne");
    expect(d).toContain("chaque compte reprend le solde de fin du mois précédent"); expect(d).toContain("la trésorerie retenue est la somme des 2 comptes");
  });
  it("les virements entre comptes se retrouvent des deux côtés", () => {
    expect(r.get("bank_transfers")!.detail).toContain("2 mouvements entre comptes, 30000 HKD sortis d'un compte · chaque sortie retrouvée en entrée sur l'autre compte, sans effet sur la trésorerie");
  });
  it("les encaissements sont rangés par nature, hors virements internes", () => {
    const d = r.get("bank_receipts")!.detail;
    expect(d).toContain("Encaissements 850310 HKD hors virements internes : cartes 750000 HKD, plateformes 40000 HKD, espèces 60000 HKD, intérêts 310 HKD");
    expect(d).toContain("chaque encaissement a une origine identifiée"); expect(d).toContain("les encaissements de ventes font 88 % des ventes du mois nettes de commissions");
  });
  it("les sorties : chaque sortie importante a sa pièce ou sa nature", () => {
    const d = r.get("bank_unusual")!.detail;
    expect(d).toContain("8 sorties, 549100 HKD hors virements internes"); expect(d).toContain("aucune sortie de plus de 10000 HKD sans pièce identifiée"); expect(d).toContain("aucun paiement en double");
  });
  it("le report : solde de fin de chaque compte", () => {
    expect(r.carry.bankClose).toEqual({ "000123456001": 670900, "000123456002": 230310 });
  });
});

describe("cycle trésorerie — relevés", () => {
  it("début + mouvements ne donne pas la fin", () => {
    const c = run((w) => { w.fix = (s) => s.map((x) => (x.account === CUR ? { ...x, end: x.end! + 5000, closing: x.closing! + 5000 } : x)); w.v.cash_end = 906210; }).get("bank_roll")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain(`Compte ${CUR} : début 400000 HKD + entrées 850000 HKD − sorties 579100 HKD ne donne pas la fin 675900 HKD (+5000 HKD)`);
  });
  it("le solde ne suit plus les lignes", () => {
    const c = run((w) => { w.fix = (s) => s.map((x) => (x.account === CUR ? { ...x, breaks: 2, breakAt: "2026-03-13" } : x)); }).get("bank_roll")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain(`Compte ${CUR} : le solde ne suit plus les mouvements à 2 endroits, d'abord le 13 mars`); expect(c.detail).not.toContain("le solde suit chaque ligne");
  });
  it("le solde de clôture affiché n'est pas le dernier solde : relevé tronqué", () => {
    const c = run((w) => { w.fix = (s) => s.map((x) => (x.account === CUR ? { ...x, closing: 650000 } : x)); }).get("bank_roll")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("solde de clôture affiché 650000 HKD, dernier solde des lignes 670900 HKD");
  });
  it("le mois ne démarre pas où le précédent finissait", () => {
    const c = run((w) => { w.carry!.bankClose!["000123456001"] = 412000; }).get("bank_roll")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("le mois démarre à 400000 HKD alors que le mois précédent finissait à 412000 HKD (−12000 HKD)"); expect(c.gap).toBe(-12000);
  });
  it("sans mois précédent : la continuité est listée non couverte, une seule fois", () => {
    const r = run((w) => { w.carry = null; });
    expect(r.get("bank_roll")!.status).toBe("ok");
    expect(r.notCovered).toEqual([{ cycle: "tresorerie", test: "Solde de début de chaque compte = solde de fin du mois précédent", missing: "les relevés du mois précédent" }]);
  });
  it("un compte connu le mois précédent n'a pas de relevé ce mois-ci", () => {
    const r = run((w) => { w.carry!.bankClose!["000123456003"] = 50000; });
    expect(r.notCovered).toEqual([{ cycle: "tresorerie", test: "Relevé du compte 000123456003 (50000 HKD à la fin du mois précédent)", missing: "le relevé de ce compte pour le mois" }]);
  });
  it("la trésorerie retenue n'est pas la somme des comptes", () => {
    const c = run((w) => { w.v.cash_end = 950000; }).get("bank_roll")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Trésorerie retenue 950000 HKD, somme des comptes 901210 HKD (+48790 HKD)");
  });
  it("la trésorerie retenue ne reprend qu'un compte : périmètre noté, pas d'écart", () => {
    const c = run((w) => { w.v.cash_end = 670900; }).get("bank_roll")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("reprend une partie des comptes");
  });
  it("un découvert est signalé", () => {
    const c = run((w) => { w.fix = (s) => s.map((x) => (x.account === CUR ? { ...x, low: -12000, lowAt: "2026-03-27" } : x)); }).get("bank_roll")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain(`Découvert : ${CUR} à -12000 HKD le 27 mars`);
  });
});

describe("cycle trésorerie — relevés sans soldes (ancien contrôle « Trésorerie vs flux bancaire », C34)", () => {
  // Mouvements du mois : +301 210 net sur les deux comptes. Trésorerie déclarée 600 000 → 901 210.
  it("la trésorerie retenue suit les mouvements du mois : concorde, et la continuité reste non couverte", () => {
    const r = run((w) => { w.noStatements = true; w.v = { ...w.v, cash_start: 600000, cash_end: 901210 }; });
    expect(r.get("cash")).toMatchObject({ status: "ok", cycle: "tresorerie" });
    expect(r.get("cash")!.detail).toMatch(/= mouvements du mois sur les relevés \(301210 HKD\)/);
    expect(r.get("bank_roll")).toBeUndefined();
    expect(r.notCovered.map((n) => n.missing)).toContain("un relevé bancaire qui porte les soldes (seuls les mouvements sont connus)");
  });
  it("un compte manque : écart chiffré", () => {
    const r = run((w) => { w.noStatements = true; w.v = { ...w.v, cash_start: 600000, cash_end: 951210 }; });
    expect(r.get("cash")).toMatchObject({ status: "ecart", gap: 50000 });
    expect(r.get("cash")!.action).toMatch(/Un compte manque aux relevés/);
  });
  it("trésorerie de début inconnue : pas de contrôle, rien d'inventé", () => {
    expect(run((w) => { w.noStatements = true; }).get("cash")).toBeUndefined();
  });
});

describe("cycle trésorerie — virements entre comptes", () => {
  it("la contrepartie manque alors que les deux comptes sont au dossier", () => {
    const c = run((w) => { w.moves = w.moves.filter((m) => !/TRANSFER FROM/.test(m[2])); }).get("bank_transfers")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Virement interne sans contrepartie sur les comptes du dossier : 30000 HKD le 5 mars (sortie)"); expect(c.gap).toBe(-30000);
  });
  it("les deux côtés ne portent pas le même montant", () => {
    const c = run((w) => { w.moves.find((m) => /TRANSFER FROM/.test(m[2]))![1] = 29000; }).get("bank_transfers")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("30000 HKD le 5 mars (sortie) ; 29000 HKD le 5 mars (entrée)");
  });
  it("un seul compte au dossier : la contrepartie est notée et listée non couverte", () => {
    const r = run((w) => { w.moves = w.moves.filter((m) => m[3] === CUR); delete w.start[SAV]; delete w.carry!.bankClose!["000123456002"]; });
    expect(r.get("bank_transfers")!.status).toBe("ok"); expect(r.get("bank_transfers")!.detail).toContain("Virement interne dont l'autre compte n'est pas au dossier");
    expect(r.notCovered).toContainEqual({ cycle: "tresorerie", test: "Virements entre comptes : contrepartie retrouvée", missing: "le relevé de l'autre compte (épargne, second compte)" });
  });
});

describe("cycle trésorerie — encaissements", () => {
  it("un encaissement important sans origine", () => {
    const c = run((w) => { w.moves.push(["2026-03-17", 25000, "FPS FROM WONG KA MING", CUR]); }).get("bank_receipts")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Encaissements sans origine identifiée, 25000 HKD : FPS FROM WONG KA MING (25000 HKD le 17 mars)"); expect(c.gap).toBe(25000);
  });
  it("un petit encaissement sans origine est noté", () => {
    const c = run((w) => { w.moves.push(["2026-03-17", 3000, "FPS FROM WONG KA MING", CUR]); }).get("bank_receipts")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("Encaissements sans origine identifiée, 3000 HKD");
  });
  it("un emprunt, un remboursement fournisseur : rangés, hors chiffre d'affaires", () => {
    const c = run((w) => { w.moves.push(["2026-03-11", 100000, "LOAN DRAWDOWN TL-0098777", CUR], ["2026-03-12", 4200, "FPS FROM HARBOUR PRIME MEATS LTD CREDIT NOTE", CUR]); }).get("bank_receipts")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("remboursements 4200 HKD"); expect(c.detail).toContain("apports et emprunts 100000 HKD");
    expect(c.detail).toContain("100000 HKD d'apports ou d'emprunts reçus : hors chiffre d'affaires");
  });
  it("des encaissements de ventes loin des ventes du mois", () => {
    const c = run((w) => { w.moves = w.moves.filter((m) => !(m[0] === "2026-03-12" || m[0] === "2026-03-20")); }).get("bank_receipts")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("Les encaissements de ventes (350000 HKD) représentent 36 % des ventes du mois nettes de commissions (969000 HKD)");
  });
});

describe("cycle trésorerie — sorties", () => {
  it("une sortie importante sans pièce", () => {
    const c = run((w) => { w.moves.push(["2026-03-19", -20000, "FPS TO CHAN SIU FAI", CUR]); }).get("bank_unusual")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Sortie importante sans pièce identifiée, 20000 HKD : FPS TO CHAN SIU FAI (20000 HKD le 19 mars)"); expect(c.gap).toBe(-20000);
  });
  it("sous le seuil, une sortie sans pièce n'est pas relevée", () => {
    expect(run((w) => { w.moves.push(["2026-03-19", -8000, "FPS TO CHAN SIU FAI", CUR]); }).get("bank_unusual")!.status).toBe("ok");
  });
  it("un paiement en double le même jour", () => {
    const c = run((w) => { w.moves.push(["2026-03-13", -90000, "FPS TO HARBOUR PRIME MEATS LTD", CUR]); }).get("bank_unusual")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Paiement en double possible : FPS TO HARBOUR PRIME MEATS LTD, deux fois 90000 HKD le 13 mars"); expect(c.gap).toBe(-90000);
  });
  it("retraits d'espèces, impôt et dividende : notés avec leur nature, sans écart", () => {
    const c = run((w) => { w.moves.push(["2026-03-08", -5000, "ATM CASH WITHDRAWAL CENTRAL", CUR], ["2026-03-15", -30000, "INLAND REVENUE DEPARTMENT TAX 2025/26", CUR], ["2026-03-16", -60000, "DIVIDEND PAYMENT - SHAREHOLDER", CUR]); }).get("bank_unusual")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("5000 HKD retirés en espèces"); expect(c.detail).toContain("30000 HKD payés à l'administration fiscale"); expect(c.detail).toContain("60000 HKD versés aux associés ou au dirigeant");
  });
  it("sans grand livre : le rattachement aux pièces est listé non couvert, les doublons restent testés", () => {
    const r = run((w) => { w.pieces = []; });
    expect(r.get("bank_unusual")!.status).toBe("ok"); expect(r.get("bank_unusual")!.detail).toContain("aucun paiement en double");
    expect(r.notCovered).toContainEqual({ cycle: "tresorerie", test: "Sorties importantes rattachées à une pièce", missing: "un grand livre des achats et des frais (pour reconnaître les fournisseurs payés)" });
  });
});

describe("cycle trésorerie — pièces manquantes : rien ne bloque", () => {
  it("une banque connectée sans solde : les mouvements sont testés, les soldes listés non couverts", () => {
    const r = run((w) => { w.noStatements = true; });
    expect(r.controls.map((c) => c.id)).toEqual(["bank_transfers", "bank_receipts", "bank_unusual"]);
    expect(r.notCovered[0]).toEqual({ cycle: "tresorerie", test: "Relevés : solde de début + mouvements = solde de fin, continuité d'un mois sur l'autre", missing: "un relevé bancaire qui porte les soldes (seuls les mouvements sont connus)" });
    expect(r.carry.bankClose).toBeUndefined();
  });
  it("aucune banque : rien n'est testé, la pièce est demandée si une trésorerie est retenue", () => {
    const r = cashAudit({ v: { ca: 500000, cash_end: 80000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, carry: null, money });
    expect(r.controls).toEqual([]); expect(r.notCovered.map((n) => n.missing)).toEqual(["les relevés bancaires du mois"]);
    expect(cashAudit({ v: { ca: 500000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, carry: null, money }).notCovered).toEqual([]);
  });
});

describe("lecteur de relevé : soldes par compte", () => {
  const head = ["Harbour Commercial Bank - Business Account", "Account number,000-123456-001 (HKD Current Account)", "Opening balance (HKD),1000.00", "", "Date,Transaction Details,Withdrawals (HKD),Deposits (HKD),Balance (HKD)"];
  const ctx = { period: PERIOD, activity: "restaurant", reporting: "HKD", factor: { HKD: 1 } } as Parameters<typeof parseFile>[2];
  it("soldes de début et de fin, entrées, sorties, point bas, clôture affichée", () => {
    const t = [...head, "02/03/2026,MERCHANT SETTLEMENT,,500.00,1500.00", "03/03/2026,FPS TO SUPPLIER,1200.00,,300.00", "05/03/2026,CASH DEPOSIT,,200.00,500.00", "", "Closing balance (HKD),,,,500.00"].join("\n");
    const s = parseFile("releve.csv", t, ctx)!.aux!.statement as StatementFacts;
    expect(s).toEqual({ account: "000-123456-001", start: 1000, end: 500, opening: 1000, closing: 500, inflow: 700, outflow: 1200, n: 3, breaks: 0, low: 300, lowAt: "2026-03-03" });
  });
  it("une ligne retirée du relevé : le solde ne suit plus", () => {
    const t = [...head, "02/03/2026,MERCHANT SETTLEMENT,,500.00,1500.00", "05/03/2026,CASH DEPOSIT,,200.00,500.00", "", "Closing balance (HKD),,,,500.00"].join("\n");
    const s = parseFile("releve.csv", t, ctx)!.aux!.statement as StatementFacts;
    expect(s.breaks).toBe(1); expect(s.breakAt).toBe("2026-03-05");
    const r = cashAudit({ v: { ca: 100000 }, period: PERIOD, pieces: [], moves: parseFile("releve.csv", t, ctx)!.aux!.moves as BankMove[], hasBank: true, statements: [s], carry: null, money, t: thresholdsOf(100000) });
    expect(r.controls[0]).toMatchObject({ id: "bank_roll", status: "ecart" }); expect(r.controls[0].detail).toContain("ne donne pas la fin"); expect(r.controls[0].detail).toContain("le solde ne suit plus les mouvements le 5 mars");
  });
});

describe("cycle trésorerie — flux hors exploitation remis à la revue d'ensemble", () => {
  it("mois sain : l'emprunt et les intérêts sont isolés, les virements internes se soldent", () => {
    expect(run().flows).toEqual({ funding: 0, interest: 310, loans: 42000, owners: 0, tax: 0, internal: 0 });
  });
  it("apport, dividende, impôt, virement vers un compte hors dossier : chacun dans sa case", () => {
    const r = run((w) => { w.moves.push(["2026-03-11", 200000, "SHAREHOLDER LOAN FROM MR LEUNG", CUR], ["2026-03-21", -50000, "DIVIDEND PAYMENT TO SHAREHOLDERS", CUR], ["2026-03-23", -12000, "INLAND REVENUE DEPT PROFITS TAX", CUR],
      ["2026-03-24", -15000, "TRANSFER TO SAVINGS A/C 000-999999-009", CUR]); });
    expect(r.flows).toEqual({ funding: 200000, interest: 310, loans: 42000, owners: 50000, tax: 12000, internal: -15000 });
  });
  it("sans mouvement bancaire : pas de flux", () => {
    expect(run((w) => { w.moves = []; }).flows).toBeUndefined();
  });
});

describe("cycle trésorerie — une erreur vue sous plusieurs angles", () => {
  it("un solde de début faux : le compte et la jonction décrochent, le montant n'est compté qu'une fois", () => {
    const c = run((w) => { w.fix = (s) => s.map((x) => (x.account === SAV ? { ...x, start: x.start! - 10000, opening: x.opening! - 10000 } : x)); }).get("bank_roll")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("ne donne pas la fin"); expect(c.detail).toContain("alors que le mois précédent finissait à 200000 HKD (−10000 HKD)");
    expect(c.gap).toBe(-10000);
  });
  it("deux comptes faux de montants différents : les deux écarts s'additionnent et sont gardés un à un", () => {
    const c = run((w) => { w.carry!.bankClose!["000123456001"] = 412000; w.carry!.bankClose!["000123456002"] = 195000; }).get("bank_roll")!;
    expect(c.gap).toBe(-7000); expect(c.gap_parts).toEqual([-12000, 5000]);
  });
  it("sorties : chaque montant est gardé à part, deux sorties égales restent deux erreurs", () => {
    const c = run((w) => { w.moves.push(["2026-03-19", -20000, "FPS TO CHAN SIU FAI", CUR], ["2026-03-20", -20000, "FPS TO CHAN SIU FAI", CUR], ["2026-03-13", -90000, "FPS TO HARBOUR PRIME MEATS LTD", CUR]); }).get("bank_unusual")!;
    expect(c.gap).toBe(-130000); expect(c.gap_parts).toEqual([-90000, -20000, -20000]);
  });
  it("une phrase qui finit par une date abrégée ne reçoit pas deux points", () => {
    const c = run((w) => { w.fix = (s) => s.map((x) => (x.account === CUR ? { ...x, breaks: 1, breakAt: "2026-11-05" } : x)); }).get("bank_roll")!;
    expect(c.detail).toContain("le 5 nov."); expect(c.detail).not.toContain("..");
  });
});
