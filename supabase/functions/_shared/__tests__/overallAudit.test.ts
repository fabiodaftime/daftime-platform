import { describe, expect, it } from "vitest";
import { auditConclusion, overallAudit, type OverallAuditInput } from "../overallAudit.ts";
import { thresholdsOf, type AuditCarry, type NotCovered } from "../auditPlan.ts";
import type { BankFlows } from "../cashAudit.ts";
import type { Control } from "../controls.ts";
import type { BankMove } from "../parsers.ts";
import type { PieceFacts } from "../pieceFacts.ts";

// Un mois fabriqué où tout se tient : le résultat, corrigé des décalages et des flux hors exploitation, redonne la
// variation de trésorerie au dollar près. Chaque test abîme UNE chose.
const PERIOD = "2026-03-01";
const money = (x: number) => `${Math.round(x)} HKD`;

type World = { v: Record<string, number | undefined>; carry: AuditCarry | null; now: Partial<AuditCarry>; flows: BankFlows | null; pieces: { file: string; facts: PieceFacts }[]; moves: BankMove[] };
function world(tweak?: (w: World) => void): World {
  const w: World = {
    // 100 000 de résultat ; +10 000 cartes arrivées, −2 000 plateformes en attente, +15 000 de dettes fournisseurs,
    // −10 000 de stock, +1 000 de cotisations, +2 000 d'énergie, −30 000 de four payé, −42 000 d'emprunt = +44 000.
    v: { ca: 1_000_000, ebitda: 100_000, cash_start: 600_000, cash_end: 644_000 },
    carry: { period: "2026-02-01", pspTransit: 50_000, deliveryTransit: { foodpanda: 8_000 }, cashOnHand: 5_000, payables: { "harbour prime meats": 60_000 }, stockClose: 150_000,
      netPayDue: 0, contribDue: 20_000, energyDue: 18_000, rentBalance: 0 },
    now: { period: PERIOD, pspTransit: 40_000, deliveryTransit: { foodpanda: 10_000 }, cashOnHand: 5_000, payables: { "harbour prime meats": 75_000 }, stockClose: 160_000,
      netPayDue: 0, contribDue: 21_000, energyDue: 20_000, rentBalance: 0 },
    flows: { funding: 0, interest: 0, loans: 42_000, owners: 0, tax: 0, internal: 0 },
    pieces: [{ file: "09_Assets.xlsx", facts: { assets: [{ date: "2026-03-08", supplier: "Rational Kitchen Equipment Ltd", label: "Combi oven", amount: 30_000, paidOn: "2026-03-10" }] } as PieceFacts }],
    moves: [["2026-03-10", -30_000, "FPS TO RATIONAL KITCHEN EQUIPMENT LTD", "001"], ["2026-03-25", -42_000, "LOAN REPAYMENT TL-0098231", "001"]],
  };
  tweak?.(w);
  return w;
}
function run(tweak?: (w: World) => void, over?: Partial<OverallAuditInput>) {
  const w = world(tweak);
  const r = overallAudit({ v: w.v, period: PERIOD, pieces: w.pieces, moves: w.moves, hasBank: w.moves.length > 0, flows: w.flows, carry: w.carry, now: w.now, money, t: thresholdsOf(w.v.ca), ...over });
  return { ...r, bridge: r.controls.find((c) => c.id === "cash_bridge") };
}

describe("revue d'ensemble — du résultat à la trésorerie", () => {
  it("mois sain : la variation de trésorerie s'explique entièrement, chaque décalage est nommé", () => {
    const r = run(), c = r.bridge!;
    expect(c.status).toBe("ok"); expect(c.cycle).toBe("ensemble"); expect(r.notCovered).toEqual([]);
    expect(c.detail).toContain("Résultat du mois 100000 HKD, trésorerie +44000 HKD");
    expect(c.detail).toContain("encaissements carte en attente +10000 HKD, versements des plateformes en attente −2000 HKD, dettes fournisseurs +15000 HKD, stock −10000 HKD, cotisations à verser +1000 HKD, énergie à payer +2000 HKD, investissements payés −30000 HKD, remboursement d'emprunt −42000 HKD");
    expect(c.detail).toContain("la variation de trésorerie s'explique entièrement");
  });
  it("petit reste sous le seuil : dit, sans écart", () => {
    const c = run((w) => { w.v.cash_end = 646_000; }).bridge!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("la variation de trésorerie s'explique à 2000 HKD près (0,2 % du CA)");
  });
  it("reste au-dessus du seuil avec tout chiffré : écart, sans montant ajouté à l'état des écarts", () => {
    const c = run((w) => { w.v.cash_end = 624_000; }).bridge!;
    expect(c.status).toBe("ecart"); expect(c.gap).toBeUndefined();
    expect(c.detail).toContain("Il reste 20000 HKD de trésorerie de moins que ce que le résultat et les décalages expliquent (2 % du CA)");
    expect(c.action).toContain("Cherche l'argent sorti sans charge");
  });
  it("trésorerie en trop : l'action cherche une entrée sans vente", () => {
    const c = run((w) => { w.v.cash_end = 664_000; }).bridge!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("20000 HKD de trésorerie de plus"); expect(c.action).toContain("Cherche l'argent entré sans vente");
  });
  it("emprunt compté dans les charges : le reste a le montant du remboursement, et le contrôle le dit", () => {
    const c = run((w) => { w.v.ebitda = 58_000; }).bridge!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("c'est le montant de « remboursement d'emprunt », sans doute compté aussi dans les charges du mois");
    expect(c.action).toContain("n'est pas une charge d'exploitation");
  });
  it("inventaire absent le mois précédent : le reste n'est qu'une note, la pièce est nommée", () => {
    const r = run((w) => { delete w.carry!.stockClose; w.v.cash_end = 624_000; }), c = r.bridge!;
    expect(c.status).toBe("ok");
    expect(c.detail).toContain("Il reste 30000 HKD de trésorerie de moins que ce qui est expliqué (3 % du CA), sans conclusion possible : il manque ce mois la variation de stock.");
    expect(r.notCovered).toEqual([{ cycle: "ensemble", test: "Passage du résultat à la variation de trésorerie : la variation de stock", missing: "l'inventaire de fin de mois, sur deux mois de suite" }]);
  });
  it("aucune pièce de paie ni de ventes : familles dites non chiffrées, jamais un écart", () => {
    const r = run((w) => { for (const c of [w.carry!, w.now]) { delete c.pspTransit; delete c.deliveryTransit; delete c.cashOnHand; delete c.netPayDue; delete c.contribDue; } w.v.cash_end = 700_000; });
    expect(r.bridge!.status).toBe("ok"); expect(r.bridge!.detail).toContain("il manque ce mois les encaissements en attente, la paie à verser.");
    expect(r.notCovered.map((n) => n.test)).toEqual(["Passage du résultat à la variation de trésorerie : les encaissements en attente", "Passage du résultat à la variation de trésorerie : la paie à verser"]);
  });
  it("un poste connu un seul des deux mois dans une famille chiffrée : nommé", () => {
    const c = run((w) => { delete w.carry!.deliveryTransit; w.v.cash_end = 620_000; }).bridge!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("il manque ce mois le poste « versements des plateformes en attente ».");
  });
  it("banque sans flux classés (aucun mouvement) : les flux hors exploitation sont dits non chiffrés", () => {
    const c = run((w) => { w.flows = null; w.moves = []; w.v.cash_end = 700_000; }).bridge!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("les flux hors exploitation (emprunt, impôt, associés)");
  });
  it("pas de mois précédent : test non réalisé, aucun contrôle", () => {
    const r = run((w) => { w.carry = null; });
    expect(r.controls).toEqual([]); expect(r.notCovered[0].missing).toContain("le mois précédent lu avec ses pièces");
  });
  it("report d'un autre mois que le précédent : non repris", () => {
    expect(run((w) => { w.carry!.period = "2026-01-01"; }).controls).toEqual([]);
  });
  it("pas de résultat ou pas de trésorerie : test non réalisé, pièce nommée", () => {
    expect(run((w) => { delete w.v.ebitda; }).notCovered[0].missing).toBe("le résultat du mois (ventes et charges lues)");
    expect(run((w) => { delete w.v.cash_start; }).notCovered[0].missing).toBe("la trésorerie de début et de fin de mois (relevés bancaires)");
    expect(run((w) => { delete w.v.cash_start; delete w.v.ebitda; }).notCovered).toEqual([]);
  });
  it("variation de trésorerie seule connue : reprise", () => {
    expect(run((w) => { delete w.v.cash_start; delete w.v.cash_end; w.v.cash_variation = 44_000; }).bridge!.status).toBe("ok");
  });
  it("apport, impôt, associés, intérêts, virement vers un compte hors dossier : chacun sur sa ligne", () => {
    const c = run((w) => { w.flows = { funding: 200_000, interest: 300, loans: 42_000, owners: 50_000, tax: 12_000, internal: -30_000 }; w.v.cash_end = 644_000 + 200_000 + 300 - 50_000 - 12_000 - 30_000; }).bridge!;
    expect(c.status).toBe("ok");
    expect(c.detail).toContain("impôts payés −12000 HKD, versements aux associés −50000 HKD, apports et emprunts reçus +200000 HKD, intérêts reçus +300 HKD, virements avec un compte hors dossier −30000 HKD");
  });
  it("investissement sans date de paiement : retrouvé en banque au nom du fournisseur", () => {
    const c = run((w) => { delete w.pieces[0].facts.assets![0].paidOn; }).bridge!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("investissements payés −30000 HKD");
  });
  it("investissement pas encore payé : hors du passage", () => {
    const c = run((w) => { delete w.pieces[0].facts.assets![0].paidOn; w.moves = [w.moves[1]]; w.v.cash_end = 674_000; }).bridge!;
    expect(c.status).toBe("ok"); expect(c.detail).not.toContain("investissements payés");
  });
  it("sans CA : pas de seuil, le reste est dit sans écart", () => {
    const c = run((w) => { delete w.v.ca; w.v.cash_end = 624_000; }).bridge!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("s'explique à 20000 HKD près");
  });
});

describe("revue d'ensemble — conclusion du mois", () => {
  const ok = (id: string, cycle: Control["cycle"] = "ventes"): Control => ({ id, label: id, status: "ok", detail: "", cycle });
  const gap = (id: string, label: string, g?: number, cycle: Control["cycle"] = "achats"): Control => ({ id, label, status: "ecart", detail: "", cycle, ...(g != null ? { gap: g } : {}) });
  const base = [ok("sales_daily"), ok("sales_cards"), ok("sales_delivery"), ok("purch_ledger", "achats"), ok("pay_register", "personnel"), ok("rent_notice", "charges"), ok("energy_bills", "charges"), ok("overheads", "charges")];
  const v = { ca: 1_000_000, food_cost: 300_000, payroll: 320_000, rent: 150_000, energy: 20_000, other_opex: 50_000, marketing: 10_000, payment_fees: 14_000, delivery_fees: 17_000 };
  const t = thresholdsOf(v.ca);
  const run2 = (controls: Control[], nc: NotCovered[] = [], vv: Record<string, number | undefined> = v, tt = t) => auditConclusion(controls, nc, vv, tt, money);

  it("aucun écart : conclusion nette, charges couvertes", () => {
    const c = run2(base);
    expect(c.level).toBe("sans_ecart"); expect(c.title).toBe("Aucun écart relevé");
    expect(c.text).toBe("8 tests réalisés, aucun écart. 100 % des charges du mois sont appuyées par un test réalisé.");
    expect(c.total).toBe(0); expect(c.gaps).toEqual([]); expect(c.threshold).toBe(10_000);
    expect(c.charges).toEqual({ total: 881_000, tested: 881_000, ecart: 0, untested: 0, untested_labels: [] });
  });
  it("écart négligeable : dit, sans peser", () => {
    const c = run2([...base, gap("purch_bank", "Fournisseurs", -300)]);
    expect(c.level).toBe("sans_ecart"); expect(c.text).toContain("aucun écart au-dessus de 500 HKD (1 écart négligeable)");
  });
  it("écarts sous le seuil ensemble : le mois peut être publié, écarts à suivre", () => {
    const c = run2([...base, gap("stock_count", "Inventaire", -4_000), gap("pay_total", "Coût du personnel", 3_000, "personnel")]);
    expect(c.level).toBe("ecarts_mineurs"); expect(c.total).toBe(7_000);
    expect(c.text).toContain("2 écarts chiffrés pour 7000 HKD au total, sous le seuil de signification du mois (10000 HKD, 1 % du CA) : Inventaire (4000 HKD), Coût du personnel (3000 HKD). Le mois peut être publié, ces écarts restent à suivre.");
    expect(c.gaps.map((g) => g.id)).toEqual(["stock_count", "pay_total"]);
  });
  it("écarts qui tiennent chacun sous le seuil mais le passent ensemble : au-dessus du seuil", () => {
    const c = run2([...base, gap("stock_count", "Inventaire", -6_000), gap("pay_total", "Coût du personnel", 7_000, "personnel")]);
    expect(c.level).toBe("ecarts_significatifs"); expect(c.title).toBe("Écarts au-dessus du seuil");
    expect(c.text).toContain("2 écarts chiffrés pour 13000 HKD au total, au-dessus du seuil de signification du mois (10000 HKD, 1 % du CA) : à corriger ou à expliquer avant de publier le rapport. Les plus lourds : Coût du personnel (7000 HKD), Inventaire (6000 HKD).");
    expect(c.charges).toMatchObject({ tested: 261_000, ecart: 620_000 });
  });
  it("écart sans montant : à trancher, même avec des écarts chiffrés sous le seuil", () => {
    const c = run2([...base, gap("cash_bridge", "Du résultat à la trésorerie", undefined, "ensemble"), gap("stock_count", "Inventaire", -4_000)]);
    expect(c.level).toBe("a_trancher");
    expect(c.text).toContain("1 écart chiffré pour 4000 HKD, sous le seuil"); expect(c.text).toContain("1 écart sans montant à trancher : Du résultat à la trésorerie.");
    expect(c.gaps).toEqual([{ id: "stock_count", label: "Inventaire", cycle: "achats", gap: -4_000 }, { id: "cash_bridge", label: "Du résultat à la trésorerie", cycle: "ensemble", gap: null }]);
  });
  it("variation d'un mois sur l'autre : à expliquer, hors état des écarts", () => {
    const c = run2([...base, gap("ticket", "Couverts et ticket moyen", undefined, "ventes")]);
    expect(c.level).toBe("sans_ecart"); expect(c.variations).toEqual(["Couverts et ticket moyen"]); expect(c.text).toContain("1 variation à expliquer : Couverts et ticket moyen.");
  });
  it("tests non réalisés et charges sans test : dits, sans effet sur la conclusion", () => {
    const c = run2(base.filter((x) => x.id !== "pay_register" && x.id !== "energy_bills"), [{ cycle: "personnel", test: "Registre de paie", missing: "le registre de paie" }]);
    expect(c.level).toBe("sans_ecart"); expect(c.tests).toEqual({ done: 6, not_covered: 1 });
    expect(c.text).toContain("1 test non réalisé faute de pièce, sans effet sur cette conclusion.");
    expect(c.text).toContain("61 % des charges du mois sont appuyées par un test réalisé ; sans test : personnel, énergie.");
  });
  it("peu de charges testées : la conclusion dit sa portée", () => {
    const c = run2([ok("rent_notice", "charges")]);
    expect(c.text).toContain("17 % des charges du mois sont appuyées par un test réalisé"); expect(c.text).toContain("La conclusion ne porte que sur ce qui a pu être testé.");
  });
  it("contrôle non contrôlable : ni test réalisé, ni écart", () => {
    const c = run2([...base, { id: "history", label: "Mois vs mois précédent", status: "non_controlable", detail: "" }]);
    expect(c.tests.done).toBe(8); expect(c.level).toBe("sans_ecart");
  });
  it("sans CA : pas de seuil, les écarts chiffrés restent à trancher", () => {
    const c = run2([...base, gap("stock_count", "Inventaire", -4_000)], [], { ...v, ca: undefined }, null);
    expect(c.level).toBe("a_trancher"); expect(c.threshold).toBeNull(); expect(c.text).toContain("sans seuil pour le mesurer (CA non lu) : Inventaire (4000 HKD).");
  });
});

describe("revue d'ensemble — une erreur vue par deux tests n'est cumulée qu'une fois", () => {
  const gap = (id: string, label: string, g: number, cycle: Control["cycle"], parts?: number[]): Control => ({ id, label, status: "ecart", detail: "", cycle, gap: g, ...(parts ? { gap_parts: parts } : {}) });
  const v = { ca: 1_000_000 }, t = thresholdsOf(v.ca);
  const run3 = (controls: Control[]) => auditConclusion(controls, [], v, t, money);
  it("même montant, même cycle : compté une fois, et dit", () => {
    const c = run3([gap("bank_roll", "Relevés", -6_000, "tresorerie"), gap("cash", "Trésorerie vs flux", 6_000, "tresorerie")]);
    expect(c.total).toBe(6_000); expect(c.level).toBe("ecarts_mineurs");
    expect(c.text).toContain("2 écarts chiffrés pour 6000 HKD au total (un même montant relevé par plusieurs tests n'est compté qu'une fois), sous le seuil");
  });
  it("même montant, cycles différents : deux erreurs, les deux comptent", () => {
    const c = run3([gap("bank_roll", "Relevés", -6_000, "tresorerie"), gap("stock_count", "Inventaire", 6_000, "achats")]);
    expect(c.total).toBe(12_000); expect(c.level).toBe("ecarts_significatifs"); expect(c.text).not.toContain("compté qu'une fois");
  });
  it("un paiement en double relevé côté fournisseurs et côté sorties de banque : compté une fois", () => {
    const c = run3([gap("bank_unusual", "Sorties de banque", -40_468, "tresorerie", [-25_000, -15_468]), gap("purch_bank", "Fournisseurs", 15_468, "achats")]);
    expect(c.total).toBe(40_468);
  });
  it("les montants d'un même test ne se confondent pas entre eux", () => {
    const c = run3([gap("bank_unusual", "Sorties de banque", -40_000, "tresorerie", [-20_000, -20_000])]);
    expect(c.total).toBe(40_000);
  });
});
