import { describe, expect, it } from "vitest";
import { convertFacts, pieceFacts } from "../pieceFacts.ts";
import { debitCreditStatement, type BankMove } from "../parsers.ts";

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

describe("ventes par jour", () => {
  const EN = `Le Pavillon - Daily sales
Date,Day,Covers Lunch,Covers Dinner,Gross Sales,Discounts,Comps & Voids,Net Sales,Food Net Sales,Beverage Net Sales,Service Charge,Total Revenue,Dine-in Net Sales,Takeaway,Delivery Foodpanda,Delivery Keeta,Paid Cards,Paid Octopus,Paid AlipayHK/WeChat,Paid Cash,Note
2026-11-01,Sun,40,60,52000,1500,500,50000,35000,15000,4500,54500,45000,2000,1800,1200,40000,3000,2500,6000,
2026-11-03,Tue,30,50,41500,1000,500,40000,28000,12000,3600,43600,36000,1500,1500,1000,32000,2500,2100,4500,
2026-11-04,Wed,35,55,46800,1300,500,45000,31500,13500,4000,49000,40000,2000,1800,1200,36000,2800,2200,5000,private event
TOTAL,,105,165,140300,3800,1500,135000,94500,40500,12100,147100,121000,5500,5100,3400,108000,8300,6800,15500,`;
  it("colonnes en anglais : jours, familles, canaux, plateformes et modes de paiement", () => {
    const d = pieceFacts("pos_detail", EN)!.days!;
    expect(d).toHaveLength(3);
    expect(d[0]).toEqual({ date: "2026-11-01", gross: 52000, discounts: 1500, comps: 500, net: 50000, service: 4500, total: 54500, food: 35000, beverage: 15000, covers: 100,
      dinein: 45000, takeaway: 2000, delivery: { foodpanda: 1800, keeta: 1200 }, tenders: { cards: 40000, octopus: 3000, "alipayhk/wechat": 2500, cash: 6000 } });
    expect(sum(d.map((x) => x.net!))).toBe(135000);
  });
  it("colonnes en français, séparateur point-virgule, dates jj/mm/aaaa", () => {
    const FR = `Jour;Couverts;Ventes brutes;Remises;Offerts;Ventes nettes;Nourriture;Boissons;Sur place;À emporter;Livraison Deliveroo;Paiement par carte;Paiement en espèces
01/11/2026;90;5 200,00;150,00;50,00;5 000,00;3 500,00;1 500,00;4 300,00;300,00;400,00;3 900,00;700,00
03/11/2026;80;4 150,00;100,00;50,00;4 000,00;2 800,00;1 200,00;3 500,00;200,00;300,00;3 100,00;600,00
04/11/2026;85;4 680,00;130,00;50,00;4 500,00;3 150,00;1 350,00;3 900,00;250,00;350,00;3 500,00;650,00
Total;255;14 030,00;380,00;150,00;13 500,00;9 450,00;4 050,00;11 700,00;750,00;1 050,00;10 500,00;1 950,00`;
    const d = pieceFacts("pos", FR)!.days!;
    expect(d).toHaveLength(3);
    expect(d[1]).toEqual({ date: "2026-11-03", gross: 4150, discounts: 100, comps: 50, net: 4000, food: 2800, beverage: 1200, covers: 80, dinein: 3500, takeaway: 200,
      delivery: { deliveroo: 300 }, tenders: { carte: 3100, especes: 600 } });
  });
  it("tabulations et dates écrites en toutes lettres", () => {
    const d = pieceFacts(null, "Date\tNet sales\tPaid cash\n1 Nov 2026\t1000\t100\n03-nov.-26\t2000\t200\n04.11.2026\t3000\t300")!.days!;
    expect(d.map((x) => [x.date, x.net, x.tenders?.cash])).toEqual([["2026-11-01", 1000, 100], ["2026-11-03", 2000, 200], ["2026-11-04", 3000, 300]]);
  });
  it("un détail par article n'est pas un détail par jour", () => {
    expect(pieceFacts("pos_detail", "Item,Category,Qty Sold,Net Sales\nBurger,Food,120,14400\nFries,Food,80,3200\nBeer,Beverage,200,12000")).toBeNull();
  });
});

describe("relevé du terminal de paiement", () => {
  const PSP = `Merchant settlement report - November 2026
Transaction Date,Scheme,Gross Amount,MDR Rate,MDR Fee,Net Settlement,Settlement Date
2026-11-28,Visa/Mastercard,40000.00,1.80%,720.00,39280.00,2026-12-01
2026-11-28,Octopus,3000.00,1.50%,45.00,2955.00,2026-11-30
2026-11-30,Terminal rental,,,955.55,-955.55,2026-11-30
TOTAL,,43000.00,,1720.55,41279.45,`;
  it("lignes, taux, frais fixes à part, dates de règlement", () => {
    const p = pieceFacts("psp", PSP)!.psp!;
    expect(p.otherFees).toBe(955.55);
    expect(p.rows.filter((r) => r.gross > 0)).toEqual([
      { date: "2026-11-28", scheme: "Visa/Mastercard", gross: 40000, fee: 720, net: 39280, rate: 0.018, settle: "2026-12-01" },
      { date: "2026-11-28", scheme: "Octopus", gross: 3000, fee: 45, net: 2955, rate: 0.015, settle: "2026-11-30" },
    ]);
  });
  it("en français, sans colonne de frais : les frais sont le brut moins le net", () => {
    const p = pieceFacts("psp", "Date de transaction;Type de carte;Montant brut;Montant net;Date de versement\n05/11/2026;CB;1 000,00;985,00;07/11/2026\n06/11/2026;CB;2 000,00;1 970,00;08/11/2026")!.psp!;
    expect(p.rows).toEqual([{ date: "2026-11-05", scheme: "CB", gross: 1000, fee: 15, net: 985, settle: "2026-11-07" }, { date: "2026-11-06", scheme: "CB", gross: 2000, fee: 30, net: 1970, settle: "2026-11-08" }]);
  });
});

describe("relevé des plateformes de livraison", () => {
  it("par plateforme, avec taux et date de versement ; la ligne de total est ignorée", () => {
    const d = pieceFacts("delivery", `Order Date,Platform,Orders,Gross Food Sales,Commission Rate,Commission & Fees,Net Payout,Payout Week Ending,Payout Date
2026-11-01,Foodpanda,12,3000.00,30%,900.00,2100.00,2026-11-01,2026-11-04
2026-11-01,Keeta,8,2000.00,25%,500.00,1500.00,2026-11-01,2026-11-05
Total Foodpanda,,12,3000.00,,900.00,2100.00,,`)!.delivery!;
    expect(d).toEqual([
      { date: "2026-11-01", platform: "Foodpanda", gross: 3000, fee: 900, net: 2100, rate: 0.3, payout: "2026-11-04", orders: 12 },
      { date: "2026-11-01", platform: "Keeta", gross: 2000, fee: 500, net: 1500, rate: 0.25, payout: "2026-11-05", orders: 8 },
    ]);
  });
});

describe("nature inconnue, conversion, tableaux non reconnus", () => {
  it("nature inconnue : chaque lecteur est essayé", () => {
    const text = "Transaction Date,Scheme,Gross Amount,MDR Fee,Net Settlement\n2026-11-01,Visa,100,2,98\n2026-11-02,Visa,200,4,196";
    expect(Object.keys(pieceFacts(null, text)!)).toEqual(["psp"]);
    expect(pieceFacts("inventory", text)).toBeNull();
  });
  it("un texte quelconque ne donne rien", () => {
    expect(pieceFacts(null, "Bonjour,\nVoici le bail du local.\nCordialement")).toBeNull();
  });
  it("les montants passent dans la devise du dossier, pas les taux ni les dates", () => {
    const f = pieceFacts("psp", "Transaction Date,Scheme,Gross Amount,MDR Rate,MDR Fee,Net Settlement\n2026-11-01,Visa,100,2%,2,98\n2026-11-02,Visa,200,2%,4,196")!;
    const c = convertFacts(f, (x) => x * 7.8);
    expect(c.psp!.rows[0]).toEqual({ date: "2026-11-01", scheme: "Visa", gross: 780, fee: 15.6, net: 764.4, rate: 0.02 });
  });
});

describe("mouvements bancaires gardés ligne à ligne", () => {
  const STATEMENT = `Account Number,000-123456-001
Currency,HKD
Date,Transaction Details,Withdrawals,Deposits,Balance
01/11/2026,OPENING BALANCE,,,500000.00
02/11/2026,MERCHANT SETTLEMENT CARDS MID 80012345,,39280.00,539280.00
03/11/2026,CASH DEPOSIT - BRANCH,,6000.00,545280.00
04/11/2026,FPS TO FRESH PRODUCE LTD,12000.00,,533280.00
02/12/2026,MERCHANT SETTLEMENT CARDS MID 80012345,,1000.00,534280.00`;
  const ctx = { reporting: "HKD", factor: { HKD: 1 }, period: "2026-11-01" };
  it("pour un restaurant : date, montant signé, libellé, compte, mois du rapport seulement", () => {
    const moves = debitCreditStatement(STATEMENT, { ...ctx, activity: "restaurant" })?.aux?.moves as BankMove[];
    expect(moves.map((m) => [m[0], m[1], m[2]])).toEqual([
      ["2026-11-02", 39280, "MERCHANT SETTLEMENT CARDS MID 80012345"], ["2026-11-03", 6000, "CASH DEPOSIT - BRANCH"], ["2026-11-04", -12000, "FPS TO FRESH PRODUCE LTD"]]);
  });
  it("pour les autres activités : rien n'est gardé", () => {
    expect(debitCreditStatement(STATEMENT, { ...ctx, activity: "ecommerce" })?.aux?.moves).toBeUndefined();
  });
});
