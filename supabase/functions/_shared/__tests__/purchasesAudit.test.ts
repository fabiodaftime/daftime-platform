import { describe, expect, it } from "vitest";
import { pieceFacts } from "../pieceFacts.ts";
import { purchasesAudit, supplierKey, type PurchasesAuditInput } from "../purchasesAudit.ts";
import { thresholdsOf, type AuditCarry } from "../auditPlan.ts";
import type { BankMove } from "../parsers.ts";

// Un mois d'achats fabriqué de bout en bout (grand livre, frais généraux, inventaire, banque). Tout concorde au
// départ ; chaque test abîme UNE chose et vérifie que le bon contrôle la voit.
const PERIOD = "2026-03-01";
const money = (x: number) => `${Math.round(x)} HKD`;
const r2 = (x: number) => Math.round(x * 100) / 100;

type Inv = { date: string; supplier: string; ref: string; cat: string; amount: number; due: string; status: "Paid" | "Outstanding" };
type Oh = { date: string; supplier: string; ref: string; type: string; amount: number; paidOn: string };
type Item = { cat: string; item: string; unit: string; qty: number; cost: number; value: number };
type World = { inv: Inv[]; oh: Oh[]; items: Item[]; moves: BankMove[]; total?: number; stockTotal?: number };
const MEAT = "Harbour Prime Meats Ltd", BEV = "Kowloon Beverage Supply", VEG = "Green Basket Produce", WINE = "Cave & Terroir Wines (HK) Ltd";
function world(tweak?: (w: World) => void): World {
  const inv: Inv[] = [
    { date: "2026-03-02", supplier: MEAT, ref: "HPM-1", cat: "Food", amount: 15000, due: "2026-03-16", status: "Paid" },
    { date: "2026-03-09", supplier: MEAT, ref: "HPM-2", cat: "Food", amount: 16000, due: "2026-03-23", status: "Paid" },
    { date: "2026-03-23", supplier: MEAT, ref: "HPM-3", cat: "Food", amount: 17000, due: "2026-04-06", status: "Outstanding" },
    { date: "2026-03-03", supplier: VEG, ref: "GBP-1", cat: "Food", amount: 5000, due: "2026-03-10", status: "Paid" },
    { date: "2026-03-17", supplier: VEG, ref: "GBP-2", cat: "Food", amount: 5200, due: "2026-03-24", status: "Paid" },
    { date: "2026-03-30", supplier: VEG, ref: "GBP-3", cat: "Food", amount: 4800, due: "2026-04-06", status: "Outstanding" },
    { date: "2026-03-04", supplier: BEV, ref: "KBS-1", cat: "Beverage", amount: 6000, due: "2026-04-03", status: "Outstanding" },
    { date: "2026-03-18", supplier: BEV, ref: "KBS-2", cat: "Beverage", amount: 7000, due: "2026-04-17", status: "Outstanding" },
    { date: "2026-03-05", supplier: WINE, ref: "CTW-1", cat: "Beverage", amount: 30000, due: "2026-04-04", status: "Outstanding" },
  ];
  const oh: Oh[] = [
    { date: "2026-03-02", supplier: "BrightClean Services", ref: "OH-1", type: "Cleaning & pest control", amount: 9500, paidOn: "2026-03-09" },
    { date: "2026-03-16", supplier: "CoolTech Engineering", ref: "OH-2", type: "Repairs & maintenance", amount: 9800, paidOn: "2026-03-23" },
    { date: "2026-03-31", supplier: "Harbour Commercial Bank", ref: "-", type: "Bank charges", amount: 1100, paidOn: "2026-03-31" },
  ];
  const items: Item[] = [
    { cat: "Food", item: "Beef ribeye", unit: "kg", qty: 20, cost: 300, value: 6000 }, { cat: "Food", item: "Duck breast", unit: "kg", qty: 10, cost: 180, value: 1800 },
    { cat: "Food", item: "Butter", unit: "kg", qty: 40, cost: 80, value: 3200 }, { cat: "Beverage", item: "House red wine", unit: "btl", qty: 100, cost: 90, value: 9000 },
    { cat: "Beverage", item: "Draught beer", unit: "keg", qty: 5, cost: 800, value: 4000 }, { cat: "Beverage", item: "Bar sundries (lot)", unit: "lot", qty: 1, cost: 2000, value: 2000 },
  ];
  const moves: BankMove[] = [
    ...inv.filter((i) => i.status === "Paid").map((i): BankMove => [i.due, -i.amount, `FPS TO ${i.supplier.toUpperCase()}`, "current"]),
    ["2026-03-09", -9500, "FPS TO BRIGHTCLEAN SERVICES", "current"], ["2026-03-23", -9800, "FPS TO COOLTECH ENGINEERING", "current"],
    ["2026-03-31", -1100, "MONTHLY SERVICE & TRANSACTION FEES", "current"], ["2026-03-05", -232000, "AUTOPAY LANDLORD RENT MAR26", "current"], ["2026-03-06", 40000, "MERCHANT SETTLEMENT CARDS", "current"],
  ];
  const w = { inv, oh, items, moves };
  tweak?.(w);
  return w;
}
const q = (x: string | number) => (/[,"]/.test(String(x)) ? `"${x}"` : String(x));
const csv = (rows: (string | number)[][]) => rows.map((r) => r.map(q).join(",")).join("\n");
const ledgerText = (w: World) => `# Feuille: Food & beverage purchases\n${csv([["Le Pavillon - Food & beverage purchase ledger - Mar 2026"], [],
  ["Invoice date", "Supplier", "Invoice no.", "Category", "Description", "Amount (HKD)", "Terms", "Due date", "Status at month end"],
  ...w.inv.map((i) => [i.date, i.supplier, i.ref, i.cat, "goods", i.amount, "14 days", i.due, i.status]),
  ["", "", "", "TOTAL PURCHASES (goods received in the month)", "", w.total ?? r2(w.inv.reduce((a, i) => a + i.amount, 0)), "", "", ""]])}

# Feuille: Overheads\n${csv([["Le Pavillon - Overheads ledger (excl. food & beverage, payroll, rent and utilities) - Mar 2026"], [],
  ["Invoice date", "Supplier", "Invoice no.", "Expense type", "Description", "Amount (HKD)", "Paid on"],
  ...w.oh.map((o) => [o.date, o.supplier, o.ref, o.type, "service", o.amount, o.paidOn]),
  ["", "", "", "TOTAL OVERHEADS", "", r2(w.oh.reduce((a, o) => a + o.amount, 0)), ""]])}`;
const stockText = (w: World) => csv([["Le Pavillon - Month-end stock count - 31 Mar 2026"], [], ["Category", "Item", "Unit", "Quantity on hand", "Unit cost (HKD)", "Value (HKD)"],
  ...w.items.map((i) => [i.cat, i.item, i.unit, i.qty, i.cost, i.value]), ["", "TOTAL STOCK AT COST", "", "", "", w.stockTotal ?? r2(w.items.reduce((a, i) => a + i.value, 0))]]);
const PREV: AuditCarry = { period: "2026-02-01", payables: { [supplierKey(MEAT)]: 0, [supplierKey(VEG)]: 0, [supplierKey(BEV)]: 0, [supplierKey(WINE)]: 0 }, stockClose: 24000,
  unitCosts: { "food|beef ribeye": 300, "food|duck breast": 180, "food|butter": 80, "beverage|house red wine": 90, "beverage|draught beer": 800 } };
const V = { ca: 400000, food_cost: 104000, beverage_cost: 32000, food_sales: 220000, beverage_sales: 120000 };
function run(w: World, over: Partial<PurchasesAuditInput> = {}) {
  const pieces = [{ file: "08.xlsx", facts: pieceFacts("purchases", ledgerText(w))! }, { file: "12.xlsx", facts: pieceFacts("inventory", stockText(w))! }];
  return purchasesAudit({ v: V, period: PERIOD, pieces, moves: w.moves, hasBank: true, money, t: thresholdsOf(V.ca), carry: PREV,
    materials: { purchases: { value: 106000, file: "08" }, stockOpen: { value: 24000, file: "12" }, stockClose: { value: 26000, file: "12" } }, ...over });
}
const ctl = (r: ReturnType<typeof run>, id: string) => r.controls.find((c) => c.id === id)!;
const status = (r: ReturnType<typeof run>) => Object.fromEntries(r.controls.map((c) => [c.id, c.status]));
const ALL_OK = { purch_ledger: "ok", purch_bank: "ok", stock_count: "ok", cost_family: "ok" };

describe("cycle achats : tout concorde", () => {
  it("les quatre tests passent, rangés dans le cycle achats", () => {
    const r = run(world());
    expect(status(r)).toEqual(ALL_OK);
    expect(r.notCovered).toEqual([]);
    expect(r.controls.every((c) => c.cycle === "achats" && c.assertions?.length && c.gap == null)).toBe(true);
    expect(ctl(r, "purch_ledger").detail).toContain("12 factures, 126400 HKD dont 106000 HKD de matières");
    expect(ctl(r, "purch_ledger").detail).toContain("les lignes redonnent les totaux affichés");
    expect(ctl(r, "purch_bank").detail).toContain("chaque fournisseur est payé pour ses factures du mois et ses dettes du mois précédent");
    expect(ctl(r, "purch_bank").detail).toContain("dettes fournisseurs à la fin du mois 64800 HKD");
    expect(ctl(r, "stock_count").detail).toContain("le stock de début (24000 HKD) est bien celui de la fin du mois précédent");
    expect(ctl(r, "stock_count").detail).toContain("coûts unitaires stables");
    expect(ctl(r, "cost_family").detail).toContain("Cuisine 32,7 % de ses ventes · Boissons 26,7 % de ses ventes");
  });
  it("laisse au mois suivant les dettes par fournisseur, le stock de fin et les coûts unitaires (hors lignes « lot »)", () => {
    const r = run(world());
    expect(r.carry.payables).toEqual({ [supplierKey(MEAT)]: 17000, [supplierKey(VEG)]: 4800, [supplierKey(BEV)]: 13000, [supplierKey(WINE)]: 30000 });
    expect(r.carry.stockClose).toBe(26000);
    expect(Object.keys(r.carry.unitCosts!)).toHaveLength(5);
    expect(r.carry.unitCosts!["beverage|house red wine"]).toBe(90);
  });
  it("les dettes du mois précédent payées ce mois-ci sont reconnues ; un libellé sans nom est rattaché au montant", () => {
    const carry = { ...PREV, payables: { ...PREV.payables, [supplierKey(WINE)]: 28000 } };
    const r = run(world((w) => { w.moves.push(["2026-03-04", -28000, "FPS TO CAVE & TERROIR WINES (HK) LTD", "current"]); }), { carry });
    expect(ctl(r, "purch_bank").status).toBe("ok");
    // Les frais bancaires n'ont pas le nom du fournisseur dans leur libellé : retrouvés par le montant et la date.
    // Retirés des relevés, ils ne se retrouvent ni par le nom ni par le montant : le test ne conclut pas pour ces
    // fournisseurs (C32), au lieu de compter tout leur montant en écart.
    const gone = run(world((w) => { w.moves = w.moves.filter((m) => !/SERVICE/.test(m[2])); }));
    const c = ctl(gone, "purch_bank");
    expect(c.status).toBe("ok");
    expect(c.gap).toBeUndefined();
    expect(c.detail).toContain("Paiements non retrouvés en banque, ni par le nom du fournisseur ni au montant d'une facture : BrightClean Services (9500 HKD) ; Harbour Commercial Bank (1100 HKD)");
    expect(gone.notCovered).toContainEqual({ cycle: "achats", test: "Fournisseurs : paiements retrouvés en banque (BrightClean Services ; Harbour Commercial Bank)",
      missing: "les preuves de paiement des fournisseurs (ou le relevé du compte qui les paie)" });
  });
  it("un paiement retrouvé mais plus petit que les factures notées payées reste un écart", () => {
    const r = run(world((w) => { const i = w.moves.findIndex((m) => /SERVICE/.test(m[2]) && m[1] < -5000); w.moves[i] = [w.moves[i][0], w.moves[i][1] + 2000, w.moves[i][2], w.moves[i][3]]; }));
    const c = ctl(r, "purch_bank");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Factures notées payées non retrouvées en banque");
  });
  it("sans le mois précédent : ce qui est payé en plus est annoncé comme des factures antérieures, sans écart", () => {
    const r = run(world((w) => { w.moves.push(["2026-03-04", -28000, "FPS TO CAVE & TERROIR WINES (HK) LTD", "current"]); }), { carry: null });
    expect(ctl(r, "purch_bank").status).toBe("ok");
    expect(ctl(r, "purch_bank").detail).toContain("dont 28000 HKD pour des factures antérieures");
    expect(r.notCovered.map((n) => n.test)).toEqual(["Stock de début = stock de fin du mois précédent"]);
  });
});

describe("cycle achats : jeu avec erreurs volontaires", () => {
  it("le total affiché ne correspond pas aux lignes", () => {
    const c = ctl(run(world((w) => { w.total = 109000; })), "purch_ledger");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("affiche 109000 HKD pour 106000 HKD de lignes (−3000 HKD)");
  });
  it("une facture en double", () => {
    const c = ctl(run(world((w) => { w.inv.push({ ...w.inv[1] }); w.total = 106000; }), { materials: { purchases: { value: 122000, file: "08" } } }), "purch_ledger");
    expect(c.detail).toContain("Facture en double : Harbour Prime Meats Ltd HPM-2 (16000 HKD)");
    expect(c.gap).toBe(16000);   // la facture en double et le total qui ne suit plus : une seule erreur
  });
  it("une facture de matières datée du mois précédent", () => {
    const c = ctl(run(world((w) => { w.inv[3].date = "2026-02-26"; })), "purch_ledger");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("1 facture de matières datée d'un autre mois, 5000 HKD : Green Basket Produce du 26 févr.");
    expect(c.gap).toBe(5000);
  });
  it("le total des achats repris ne correspond pas à la somme des factures", () => {
    const c = ctl(run(world(), { materials: { purchases: { value: 96000, file: "08" } } }), "purch_ledger");
    expect(c.detail).toContain("Achats de matières lus 96000 HKD, somme des factures de matières 106000 HKD (−10000 HKD)");
  });
  it("une facture notée payée, introuvable en banque", () => {
    const r = run(world((w) => { w.moves = w.moves.filter((m) => !(m[1] === -16000)); }));
    const c = ctl(r, "purch_bank");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Factures notées payées non retrouvées en banque : Harbour Prime Meats Ltd (31000 HKD notés payés, 15000 HKD en banque)");
    expect(c.gap).toBe(-16000);
    expect(c.action).toContain("preuve de paiement");
  });
  it("un paiement à un fournisseur sans facture en face", () => {
    const c = ctl(run(world((w) => { w.moves.push(["2026-03-20", -12000, "FPS TO KOWLOON BEVERAGE SUPPLY", "current"]); })), "purch_bank");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Paiements sans facture en face : Kowloon Beverage Supply (12000 HKD payés pour 0 HKD de factures connues)");
    expect(c.gap).toBe(12000);
  });
  it("une dette du mois précédent toujours impayée : signalée, reportée, sans écart", () => {
    const r = run(world(), { carry: { ...PREV, payables: { ...PREV.payables, [supplierKey(BEV)]: 9000 } } });
    const c = ctl(r, "purch_bank");
    expect(c.status).toBe("ok");
    expect(c.detail).toContain("Dettes du mois précédent toujours impayées : Kowloon Beverage Supply (9000 HKD)");
    expect(r.carry.payables![supplierKey(BEV)]).toBe(22000);
  });
  it("des factures échues restées impayées : signalées avec la question à poser", () => {
    const c = ctl(run(world((w) => { w.inv[6].due = "2026-03-20"; })), "purch_bank");
    expect(c.status).toBe("ok");
    expect(c.detail).toContain("6000 HKD de factures échues restent impayées à la fin du mois (1 facture)");
    expect(c.action).toContain("Fais confirmer que les factures échues restent dues");
  });
  it("une ligne d'inventaire dont la valeur ne suit pas la quantité", () => {
    const c = ctl(run(world((w) => { w.items[0].value = 7500; w.stockTotal = 27500; }), { materials: { purchases: { value: 106000, file: "08" }, stockOpen: { value: 24000, file: "12" }, stockClose: { value: 27500, file: "12" } } }), "stock_count");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Quantité × coût unitaire ne donne pas la valeur pour Beef ribeye (7500 HKD au lieu de 6000 HKD)");
    expect(c.gap).toBe(1500);
  });
  it("le total de l'inventaire ne tombe pas, et le stock retenu n'est pas le comptage", () => {
    const c = ctl(run(world((w) => { w.stockTotal = 29000; })), "stock_count");
    expect(c.detail).toContain("« TOTAL STOCK AT COST » affiche 29000 HKD pour 26000 HKD d'articles");
    const d = ctl(run(world(), { materials: { stockOpen: { value: 24000, file: "12" }, stockClose: { value: 31000, file: "12" } } }), "stock_count");
    expect(d.detail).toContain("Stock de fin retenu 31000 HKD, comptage 26000 HKD (+5000 HKD)");
  });
  it("le stock de début n'est pas le stock de fin du mois précédent", () => {
    const c = ctl(run(world(), { carry: { ...PREV, stockClose: 21000 } }), "stock_count");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Stock de début 24000 HKD, stock de fin du mois précédent 21000 HKD (+3000 HKD)");
    expect(c.gap).toBe(3000);
  });
  it("un coût unitaire qui saute, une quantité négative", () => {
    const c = ctl(run(world((w) => { w.items[3].cost = 135; w.items[3].value = 13500; w.stockTotal = 30500; w.items[2].qty = -4; w.items[2].value = -320; w.stockTotal = 30500 - 3520; }),
      { materials: { stockOpen: { value: 24000, file: "12" } } }), "stock_count");
    expect(c.detail).toContain("Coût unitaire qui change de plus de 25 % : House red wine (90 HKD → 135 HKD, +4500 HKD sur le stock)");
    expect(c.detail).toContain("Articles à quantité négative ou sans coût : Butter");
  });
  it("un coût cuisine hors des repères, un coût boissons qui bouge de plus de 3 points", () => {
    const c = ctl(run(world(), { v: { ...V, food_cost: 140000 }, prev: { food_cost: 100000, beverage_cost: 36000, food_sales: 215000, beverage_sales: 118000 } }), "cost_family");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Cuisine à 49,1 % : hors des bornes plausibles du métier (20 à 42 % ; repère cuisine 28-32 %)"); // bornes et repère : benchmarks.ts (C35)
    expect(c.detail).toContain("Boissons baisse de 3,8 points en un mois");
  });
});

describe("cycle achats : pièces manquantes, jamais bloquant", () => {
  it("sans aucune pièce en tableau : seul le coût matières global tourne, les tests sont listés avec la pièce qui manque", () => {
    const r = purchasesAudit({ v: { ca: 400000, food_cost: 100000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, money });
    // Sans partage nourriture / boissons : le coût matières global sur le CA (l'ancien « Matières vs CA », C34).
    expect(r.controls.map((c) => [c.id, c.status, c.label])).toEqual([["cost_family", "ok", "Coût matières sur le CA"]]);
    expect(r.notCovered.map((n) => n.test)).toEqual(["Grand livre d'achats : additions, factures en double, factures d'un autre mois",
      "Inventaire : chaque ligne recalculée, total, coûts unitaires", "Coût matières par famille (cuisine, boissons)"]);
    expect(r.notCovered.every((n) => n.cycle === "achats")).toBe(true);
    expect(r.carry).toEqual({});
  });
  it("coût matières global anormalement bas : écart avec la piste des factures manquantes", () => {
    const r = purchasesAudit({ v: { ca: 400000, food_cost: 40000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, money });
    expect(ctl(r, "cost_family")).toMatchObject({ status: "ecart" });
    expect(ctl(r, "cost_family").action).toMatch(/factures fournisseurs manquent/);
    expect(purchasesAudit({ v: { food_cost: 40000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, money }).controls).toEqual([]); // sans CA : rien
  });
  it("sans relevé bancaire : les dettes sont suivies, la banque est listée non couverte", () => {
    const r = run(world(), { moves: [], hasBank: false });
    expect(ctl(r, "purch_bank").status).toBe("ok");
    expect(ctl(r, "purch_bank").detail).toContain("dettes fournisseurs à la fin du mois 64800 HKD");
    expect(r.notCovered.map((n) => n.missing)).toContain("les relevés bancaires du mois");
  });
  it("un grand livre sans statut de paiement : additions et doublons tournent, le rapprochement bancaire est non couvert", () => {
    const text = csv([["Date", "Fournisseur", "N° facture", "Montant"], ["2026-03-02", "Metro", "F1", 1000], ["2026-03-09", "Metro", "F2", 2000], ["2026-03-09", "Metro", "F2", 2000]]);
    const r = purchasesAudit({ v: { ca: 100000 }, period: PERIOD, pieces: [{ file: "achats.csv", facts: pieceFacts("purchases", text)! }], moves: [["2026-03-10", -1000, "VIR METRO", "c"]], hasBank: true, money });
    expect(ctl(r, "purch_ledger").detail).toContain("Facture en double : Metro F2 (2000 HKD)");
    expect(r.controls.find((c) => c.id === "purch_bank")).toBeUndefined();
    expect(r.notCovered.map((n) => n.missing)).toContain("un grand livre qui dit quelles factures sont payées (statut ou date de paiement)");
  });
  it("sans détail du comptage : le stock de début reste comparé au stock de fin précédent", () => {
    const base = { v: { ca: 400000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, money };
    const ok = purchasesAudit({ ...base, carry: PREV, materials: { stockOpen: { value: 24000, file: "pdf" }, stockClose: { value: 26000, file: "pdf" } } });
    expect(ok.controls).toEqual([]);
    expect(ok.carry.stockClose).toBe(26000);
    const bad = purchasesAudit({ ...base, carry: PREV, materials: { stockOpen: { value: 20000, file: "pdf" } } });
    expect(bad.controls.map((c) => [c.id, c.status, c.gap])).toEqual([["stock_count", "ecart", -4000]]);
  });
});

describe("lecteurs : grand livre et inventaire", () => {
  it("grand livre en français, point-virgule, statut et date de paiement", () => {
    const f = pieceFacts("purchases", `Journal des achats mars 2026
Date facture;Fournisseur;N° facture;Famille;Montant TTC;Échéance;Statut;Date de paiement
02/03/2026;Metro Cash & Carry;FA-101;Alimentaire;1 250,50;16/03/2026;Payée;14/03/2026
09/03/2026;France Boissons;FB-77;Boissons;980,00;08/04/2026;À payer;
15/03/2026;Metro Cash & Carry;AV-12;Alimentaire;-120,00;;Payée;15/03/2026
;;;Total;2 110,50;;;`)!.ledgers!;
    expect(f).toHaveLength(1);
    expect(f[0].title).toBe("Journal des achats mars 2026");
    expect(f[0].rows).toEqual([
      { date: "2026-03-02", supplier: "Metro Cash & Carry", amount: 1250.5, ref: "FA-101", cat: "Alimentaire", due: "2026-03-16", status: "paid", paidOn: "2026-03-14" },
      { date: "2026-03-09", supplier: "France Boissons", amount: 980, ref: "FB-77", cat: "Boissons", due: "2026-04-08", status: "open" },
      { date: "2026-03-15", supplier: "Metro Cash & Carry", amount: -120, ref: "AV-12", cat: "Alimentaire", status: "paid", paidOn: "2026-03-15" },
    ]);
    expect(f[0].totals).toEqual([{ label: "Total", amount: 2110.5 }]);
  });
  it("un classeur à deux feuilles : les deux tableaux de factures sont gardés", () => {
    const f = pieceFacts("purchases", ledgerText(world()))!.ledgers!;
    expect(f.map((l) => [l.rows.length, l.totals[0].amount])).toEqual([[9, 106000], [3, 20400]]);
    expect(f[1].rows[2]).toEqual({ date: "2026-03-31", supplier: "Harbour Commercial Bank", amount: 1100, cat: "Bank charges", desc: "service", status: "paid", paidOn: "2026-03-31" });
  });
  it("fiche d'inventaire en français, sans colonne de valeur", () => {
    const s = pieceFacts("inventory", "Désignation;Unité;Quantité;Prix unitaire\nFilet de boeuf;kg;12,5;42,00\nBeurre;kg;30;8,50\nVin rouge maison;bt;60;6,20")!.stock!;
    expect(s.items).toEqual([{ item: "Filet de boeuf", qty: 12.5, unit: "kg", unitCost: 42 }, { item: "Beurre", qty: 30, unit: "kg", unitCost: 8.5 }, { item: "Vin rouge maison", qty: 60, unit: "bt", unitCost: 6.2 }]);
    expect(s.totals).toEqual([]);
  });
  it("un inventaire n'est pas lu comme un grand livre, et inversement", () => {
    expect(pieceFacts("purchases", stockText(world()))).toBeNull();
    expect(pieceFacts("inventory", ledgerText(world()))).toBeNull();
  });
  it("clé d'un fournisseur : formes juridiques et mots vides retirés", () => {
    expect(supplierKey("Cave & Terroir Wines (HK) Ltd")).toBe("cave terroir wines");
    expect(supplierKey("Épicerie du Port Ltd")).toBe("epicerie port");
    expect(supplierKey("Pearl Delta Seafood Co.")).toBe("pearl delta seafood");
  });
});
