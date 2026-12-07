// @vitest-environment node
// Matières : la marge théorique de la caisse croisée avec les achats et les stocks (restauration).
import { describe, expect, it } from "vitest";
import { carriesItemCosts, materialAuxLines, materialMeasures, materialsControl, splitMaterialAux, type MaterialMeasures } from "../materialsCross.ts";
import { itemCostsFromTable } from "../itemCosts.ts";
import { runControls } from "../controls.ts";
import type { FileExtract } from "../reconcile.ts";

const money = (x: number) => `${Math.round(x).toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ")} HKD`;

describe("repères lus en plus des postes", () => {
  it("demande le coût théorique à la caisse et les stocks à l'inventaire", () => {
    expect(materialAuxLines("pos_detail").map((l) => l.id)).toEqual(["_theoretical_cost"]);
    expect(materialAuxLines("pos").map((l) => l.id)).toEqual(["_theoretical_cost"]);
    expect(materialAuxLines("inventory").map((l) => l.id)).toEqual(["_stock_open", "_stock_close", "_purchases_inv", "_wastage", "_staff_meals"]);
    expect(materialAuxLines("bank")).toEqual([]);
    expect(materialAuxLines("purchases")).toEqual([]);
    expect(materialAuxLines(null).length).toBe(6); // nature inconnue : la lecture classe le document dans le même appel
    expect(carriesItemCosts("pos_detail")).toBe(true);
    expect(carriesItemCosts("inventory")).toBe(false);
  });

  it("retire les repères des pièces avant l'arbitrage et écarte ceux d'une autre nature", () => {
    const inv: FileExtract = { file: "inventaire.xlsx", type: "other", kind: "inventory", currency: "HKD",
      values: { food_cost: 452000, beverage_cost: 91000, _stock_open: 182000, _stock_close: 202500, _purchases_inv: 472500, _theoretical_cost: 999 },
      sources: { food_cost: "feuille Stock movement, ligne 7", _stock_open: "ligne 4" } };
    const bank: FileExtract = { file: "releve.csv", type: "bank_statement", kind: "bank", values: { food_cost: 430000 } };
    const unknown: FileExtract = { file: "divers.pdf", type: "other", values: { rent: 100, _stock_close: 5 } };
    const { docs, aux } = splitMaterialAux([inv, bank, unknown]);
    expect(docs[0].values).toEqual({ food_cost: 452000, beverage_cost: 91000 });
    expect(docs[0].sources).toEqual({ food_cost: "feuille Stock movement, ligne 7" });
    expect(docs[1]).toBe(bank);
    expect(docs[2].values).toEqual({ rent: 100 });
    // Lus par l'IA (défaut d'une pièce lue) : repères à confirmer, le croisement le dira.
    expect(aux).toEqual([{ file: "inventaire.xlsx", kind: "inventory", currency: "HKD",
      values: { _stock_open: 182000, _stock_close: 202500, _purchases_inv: 472500 }, sources: { _stock_open: "ligne 4" }, ai: true }]);
    // Lus par un connecteur : rien à confirmer.
    expect(splitMaterialAux([{ ...inv, by: "connecteur" }]).aux[0].ai).toBeUndefined();
  });
});

describe("coût théorique additionné depuis le détail des ventes", () => {
  it("multiplie les quantités par le coût unitaire", () => {
    const csv = ["Item,Department,Menu Price,Quantity Sold,Unit Cost (HKD),Net Sales (HKD),% of Department",
      "Magret de canard,Food,298.00,356,92.50,101774.00,10.2%", "Steak frites,Food,268.00,311,81.00,79897.00,8.0%",
      "Verre de vin,Beverage,88.00,900,21.00,76032.00,30.1%", "TOTAL,,,1567,,257703.00,"].join("\n");
    const r = itemCostsFromTable(csv)!;
    expect(r.cost).toBe(356 * 92.5 + 311 * 81 + 900 * 21);
    expect(r.sales).toBe(101774 + 79897 + 76032);
    expect(r.items).toBe(3);
    expect(r.how).toBe("« Quantity Sold » × « Unit Cost (HKD) », 3 articles");
  });

  it("préfère la colonne de coût total quand elle existe, et ignore les pourcentages", () => {
    // CSV à virgules : les montants à virgule décimale sont entre guillemets, comme dans un vrai export.
    const quoted = ["Article,Qté vendue,Coût unitaire,Coût total,Food cost %,Ventes nettes", 'Entrecôte,120,"9,50","1 140,00",31 %,"3 600,00"',
      'Tarte tatin,80,"2,10","168,00",21 %,"800,00"', 'Plats total,200,,"1 308,00",,"4 400,00"', 'Total,200,,"1 308,00",,"4 400,00"'].join("\n");
    const r = itemCostsFromTable(quoted)!;
    expect(r.cost).toBe(1308);
    expect(r.sales).toBe(4400);
    expect(r.how).toBe("somme de la colonne « Coût total », 2 articles");
  });

  it("tranche une colonne « Cost » sans précision grâce aux ventes de la pièce", () => {
    const unit = ["Item,Qty,Cost,Sales", "A,10,3,100", "B,20,2,150"].join("\n");
    expect(itemCostsFromTable(unit)!.cost).toBe(70);
    const total = ["Item,Qty,Cost,Sales", "A,10,30,100", "B,20,40,150"].join("\n"); // 10×30 + 20×40 = 1 100 > 250 de ventes
    expect(itemCostsFromTable(total)!.cost).toBe(70);
    expect(itemCostsFromTable(["Item,Qty,Cost", "A,10,3", "B,20,2"].join("\n"))).toBeNull(); // sans ventes : indécidable
  });

  it("ne lit rien sans coût par article, ni dans un comptage de stock, ni si le coût dépasse les ventes", () => {
    const noCost = ["Item,Department,Category,Menu Price,Quantity Sold,Net Sales (HKD),% of Department", "Magret,Food,Mains,298.00,356,101774.00,10.2%", "Steak,Food,Mains,268.00,311,79897.00,8.0%"].join("\n");
    expect(itemCostsFromTable(noCost)).toBeNull();
    const stock = ["Category,Item,Unit,Quantity on hand,Unit cost (HKD),Value (HKD)", "Food,Beef,kg,27.9,310,8649", "Food,Duck,kg,26,185,4810"].join("\n");
    expect(itemCostsFromTable(stock)).toBeNull();
    const absurd = ["Item,Quantity Sold,Unit Cost,Net Sales", "A,10,50,100", "B,10,60,200"].join("\n");
    expect(itemCostsFromTable(absurd)).toBeNull();
  });

  it("lit la bonne feuille d'un tableur à plusieurs feuilles", () => {
    const text = ["# Feuille: Résumé", "Mois,Novembre", "", "# Feuille: Articles", "Export caisse", "Item,Quantity Sold,Total Cost,Net Sales", "A,10,30,100", "B,20,45,150", "C,5,10,60"].join("\n");
    const r = itemCostsFromTable(text)!;
    expect(r.cost).toBe(85);
    expect(r.items).toBe(3);
  });
});

describe("mesures du mois", () => {
  const docs: FileExtract[] = [
    { file: "Comptabilité Xero", type: "pnl", kind: "accounting", currency: "HKD", values: { food_cost: 470000 } },
    { file: "12_Inventory-count.xlsx", type: "other", kind: "inventory", currency: "HKD", values: { food_cost: 452000, beverage_cost: 91000 } },
    { file: "08_Purchases-ledger.xlsx", type: "invoice", kind: "purchases", currency: "HKD", values: { food_cost: 472500, energy: 30000 } },
    { file: "08_Purchases-ledger (copie).xlsx", type: "invoice", kind: "purchases", currency: "HKD", values: { food_cost: 472500 } },
  ];
  const aux = splitMaterialAux([
    { file: "12_Inventory-count.xlsx", type: "other", kind: "inventory", currency: "HKD", values: { _stock_open: 182000, _stock_close: 202500, _purchases_inv: 472500, _wastage: 4332, _staff_meals: 7581 } },
    { file: "01_Z-report.pdf", type: "sales_export", kind: "pos", currency: "HKD", values: { ca: 1500000, _theoretical_cost: 400000 } },
    { file: "03_item-sales.csv", type: "sales_export", kind: "pos_detail", currency: "HKD", values: { ca: 1490000, _theoretical_cost: 431000, _theoretical_sales: 1490000 }, sources: { _theoretical_cost: "« Quantity Sold » × « Unit Cost », 64 articles" } },
  ]).aux;

  it("prend une mesure par nature, additionne les grands livres d'achats sans compter deux fois la même pièce", () => {
    const m = materialMeasures(docs, aux, {}, { value: 455000, file: "relevé bancaire" });
    expect(m.consumed).toEqual({ value: 452000, file: "12_Inventory-count.xlsx" });
    expect(m.purchases).toEqual({ value: 472500, file: "08_Purchases-ledger.xlsx + 08_Purchases-ledger (copie).xlsx" });
    expect(m.accounting?.value).toBe(470000);
    expect(m.bank?.value).toBe(455000);
    expect(m.stockOpen?.value).toBe(182000);
    expect(m.stockClose?.value).toBe(202500);
    expect(m.purchasesInv?.value).toBe(472500);
    expect(m.wastage?.value).toBe(4332);
    // Le détail des ventes par article passe avant le rapport de caisse.
    expect(m.theoretical).toEqual({ value: 431000, file: "03_item-sales.csv", note: "« Quantity Sold » × « Unit Cost », 64 articles", sales: 1490000, ai: true });
  });

  it("convertit dans la devise du dossier", () => {
    const m = materialMeasures([{ file: "inv.xlsx", type: "other", kind: "inventory", currency: "HKD", values: { food_cost: 1000 } }],
      [{ file: "inv.xlsx", kind: "inventory", currency: "HKD", values: { _stock_close: 2000 }, sources: {} }], { HKD: 0.5 });
    expect(m.consumed?.value).toBe(500);
    expect(m.stockClose?.value).toBe(1000);
  });
});

describe("contrôle « Matières : caisse, inventaire, achats »", () => {
  const nov: MaterialMeasures = {
    consumed: { value: 452000, file: "inventaire" }, purchases: { value: 472500, file: "grand livre" }, purchasesInv: { value: 472500, file: "inventaire" },
    stockOpen: { value: 182000, file: "inventaire" }, stockClose: { value: 202500, file: "inventaire" },
    wastage: { value: 4332, file: "inventaire" }, staffMeals: { value: 7581, file: "inventaire" }, bank: { value: 455000, file: "relevé bancaire" },
  };
  const CA = 1_500_000;

  it("n'est pas émis avec une seule mesure indépendante (la banque ne recoupe rien)", () => {
    expect(materialsControl(null, CA, 452000, money)).toBeNull();
    expect(materialsControl({ purchases: nov.purchases, bank: nov.bank }, CA, 472500, money)).toBeNull();
    expect(materialsControl({ theoretical: { value: 430000, file: "caisse" } }, CA, null, money)).toBeNull();
  });

  it("novembre de la simulation : achats 472 500, consommé 452 000, stock +20 500 → tout concorde", () => {
    const c = materialsControl(nov, CA, 452000, money)!;
    expect(c.status).toBe("ok");
    expect(c.action).toBeUndefined();
    expect(c.detail).toContain("Matières retenues 452 000 HKD (30,1 % du CA)");
    expect(c.detail).toContain("consommées selon l'inventaire 452 000 HKD");
    expect(c.detail).toContain("achats du mois 472 500 HKD");
    expect(c.detail).not.toContain("achats repris dans l'inventaire"); // identiques au grand livre : pas répétés
    expect(c.detail).toContain("stock 182 000 HKD → 202 500 HKD (+20 500 HKD, soit environ 13 jours de consommation en stock)");
    expect(c.detail).toContain("payé aux fournisseurs en banque 455 000 HKD");
    expect(c.detail).toContain("coût théorique non lu");
  });

  it("théorique proche du consommé : les pertes enregistrées expliquent l'écart", () => {
    const c = materialsControl({ ...nov, theoretical: { value: 431000, file: "item-sales", sales: 1_490_000 } }, CA, 452000, money)!;
    expect(c.status).toBe("ok");
    expect(c.detail).toContain("coût théorique de la caisse 431 000 HKD (28,9 % des ventes de la pièce)");
    expect(c.detail).toContain("écart sur le théorique +21 000 HKD (1,4 point de CA), dont 11 913 HKD de pertes et de repas du personnel enregistrés et 9 087 HKD sans explication");
  });

  it("consommé très au-dessus du théorique : écart à expliquer", () => {
    const c = materialsControl({ ...nov, theoretical: { value: 380000, file: "item-sales" } }, CA, 452000, money)!;
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Les matières consommées dépassent le coût théorique de 72 000 HKD (4,8 points de CA)");
    expect(c.action).toContain("portions, casse et offerts");
  });

  it("consommé sous le théorique : stock de fin surévalué ou achats manquants", () => {
    const c = materialsControl({ consumed: nov.consumed, theoretical: { value: 480000, file: "item-sales" } }, CA, 452000, money)!;
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Les matières consommées sont inférieures au coût théorique de 28 000 HKD");
    expect(c.action).toContain("stock de fin surévalué");
  });

  it("sans inventaire, les achats servent de réel avec une tolérance plus large", () => {
    const ok = materialsControl({ purchases: nov.purchases, theoretical: { value: 431000, file: "item-sales" } }, CA, 472500, money)!;
    expect(ok.status).toBe("ok"); // 41 500 = 2,8 points de CA : sous le seuil de 4 points sans inventaire
    const ko = materialsControl({ purchases: { value: 520000, file: "grand livre" }, theoretical: { value: 431000, file: "item-sales" } }, CA, 520000, money)!;
    expect(ko.status).toBe("ecart");
    expect(ko.detail).toContain("Les achats du mois dépassent le coût théorique de 89 000 HKD");
    expect(ko.action).toContain("demande l'inventaire de fin de mois");
  });

  it("inventaire qui ne boucle pas", () => {
    const c = materialsControl({ ...nov, stockClose: { value: 232500, file: "inventaire" } }, CA, 452000, money)!;
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("L'inventaire ne boucle pas : stock de début + achats − stock de fin = 422 000 HKD, la fiche annonce 452 000 HKD de matières consommées (+30 000 HKD)");
  });

  it("grand livre d'achats différent des achats repris dans l'inventaire", () => {
    const c = materialsControl({ ...nov, purchases: { value: 430000, file: "grand livre" } }, CA, 452000, money)!;
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("achats repris dans l'inventaire 472 500 HKD");
    expect(c.detail).toContain("Le grand livre d'achats compte 430 000 HKD, l'inventaire en reprend 472 500 HKD (−42 500 HKD)");
  });

  it("variation de stock déduite quand les valeurs de stock manquent, signalée au-delà d'un quart de la consommation", () => {
    const small = materialsControl({ consumed: nov.consumed, purchases: nov.purchases }, CA, 452000, money)!;
    expect(small.status).toBe("ok");
    expect(small.detail).toContain("variation de stock déduite +20 500 HKD (achats − consommation)");
    const big = materialsControl({ consumed: nov.consumed, purchases: { value: 600000, file: "grand livre" } }, CA, 452000, money)!;
    expect(big.status).toBe("ecart");
    expect(big.detail).toContain("Le stock monte de 148 000 HKD en un mois, soit 33 % des matières consommées");
  });

  it("comptabilité : suit les achats ou la consommation, sinon écart", () => {
    expect(materialsControl({ ...nov, accounting: { value: 470000, file: "Xero" } }, CA, 452000, money)!.status).toBe("ok");
    expect(materialsControl({ ...nov, accounting: { value: 455000, file: "Xero" } }, CA, 452000, money)!.status).toBe("ok");
    const c = materialsControl({ ...nov, accounting: { value: 380000, file: "Xero" } }, CA, 452000, money)!;
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("La comptabilité porte 380 000 HKD de matières pour 472 500 HKD d'achats (−92 500 HKD)");
    expect(c.action).toContain("pas encore saisies en comptabilité");
  });

  it("arrive dans les contrôles du mois d'un restaurant, et pas ailleurs sans mesures", () => {
    const v = { ca: CA, food_cost: 452000 };
    const withM = runControls(v, null, [], "HKD", { activity: "restaurant", materials: nov });
    expect(withM.find((c) => c.id === "materials_cross")?.status).toBe("ok");
    expect(runControls(v, null, [], "HKD", { activity: "restaurant" }).some((c) => c.id === "materials_cross")).toBe(false);
    expect(runControls(v, null, [], "EUR", { activity: "ecommerce", materials: null }).some((c) => c.id === "materials_cross")).toBe(false);
  });
});
