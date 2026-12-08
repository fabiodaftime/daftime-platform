// @vitest-environment node
// Règle (b) côté serveur (audit de production C31) : chaque contrôle rangé dit ce qu'il prouve, les pièces qu'il lit, les
// chiffres qu'il met en jeu et le geste attendu.
import { describe, expect, it } from "vitest";
import { describeControls, gestureOf, monthDocuments, originsOf } from "../controlOrigin.ts";
import { materialsControl } from "../materialsCross.ts";
import { monthControls } from "../verdict.ts";
import type { Control } from "../controls.ts";

const C = (id: string, status: Control["status"], o: Partial<Control> = {}): Control => ({ id, label: id, status, detail: "…", ...o });
const R = (id: string, value: number | null, file: string, o: Record<string, unknown> = {}) => ({ id, label: id, value, unit: "HKD", confidence: "parsed", refs: [{ file }], ...o });
const rows = [R("ca", 1_000_000, "01_Z-report.pdf"), R("food_cost", 300_000, "08_Purchases.xlsx"), R("payroll", 280_000, "09_Payroll.xlsx"),
  R("other_opex", 40_000, "08_Purchases.xlsx"), R("cash_start", 90_000, "releve.csv"), R("cash_end", 120_000, "releve.csv")];
const documents = [{ file: "01_Z-report.pdf", kind: "pos" }, { file: "08_Purchases.xlsx", kind: "purchases" }, { file: "09_Payroll.xlsx", kind: "payroll" },
  { file: "Xero · P&L", kind: "accounting" }, { file: "releve.csv · Compte courant", kind: "bank" }];

describe("ce que le contrôle prouve", () => {
  const originOf = originsOf({ rows, documents });
  it("les charges face à la comptabilité croisent deux sources, et citent la comptabilité", () => {
    const o = originOf("acc_costs");
    expect(o.nature).toBe("croise");
    expect(o.sources?.map((s) => s.file)).toEqual(expect.arrayContaining(["Xero", "08_Purchases.xlsx", "09_Payroll.xlsx"]));
  });
  it("les immobilisations sont un test de classement, le coût par famille une vraisemblance", () => {
    expect(originOf("capex").nature).toBe("interne");
    expect(originOf("cost_family").nature).toBe("plausibilite");
  });
  it("un relevé nommé avec son compte est cité sous le nom de la pièce", () => {
    expect(originOf("bank_roll").sources?.map((s) => s.file)).toEqual(["releve.csv"]);
  });
  it("un contrôle inconnu n'a pas d'origine inventée", () => {
    expect(originOf("inconnu")).toEqual({});
  });
});

describe("le geste attendu", () => {
  it("rien s'il est juste ; la pièce s'il n'a pas tourné ; expliquer une variation ; trancher deux sources", () => {
    expect(gestureOf(C("a", "ok"))).toBeUndefined();
    expect(gestureOf(C("a", "non_controlable"))).toBe("piece");
    expect(gestureOf(C("history", "non_controlable", { nature: "historique" }))).toBeUndefined(); // attend un mois déjà lu
    expect(gestureOf(C("a", "ecart", { soft: true, rows: [{ id: "ca", label: "CA" }] }))).toBe("expliquer");
    expect(gestureOf(C("history", "ecart"))).toBe("expliquer");
    expect(gestureOf(C("a", "ecart", { rows: [{ id: "ca", label: "CA" }] }))).toBe("trancher");
    expect(gestureOf(C("a", "ecart", { row: "ca" }))).toBe("trancher");
    expect(gestureOf(C("bank_unusual", "ecart"))).toBe("expliquer"); // aucun chiffre du mois à ouvrir
  });
});

describe("rangé avec le mois", () => {
  it("chaque contrôle reçoit sa nature, ses pièces et son geste ; ce qu'un cycle a posé reste", () => {
    const out = describeControls([C("cash_in", "ecart", { gap: -5_000 }), C("pay_register", "non_controlable"), C("cost_family", "ok", { nature: "interne" })], { rows, documents });
    expect(out[0]).toMatchObject({ nature: "croise", gesture: "trancher" });
    expect(out[0].sources?.map((s) => s.kind)).toEqual(["pos", "bank"]);
    expect(out[1]).toMatchObject({ nature: "interne", gesture: "piece" });
    expect(out[2].nature).toBe("interne"); // posé par son cycle : pas remplacé
  });
  it("un mois lu avant le 8 déc. le reçoit à l'ouverture, avec la même fonction", () => {
    const old = { sections: [{ rows }], controls: [C("cash_in", "ecart", { gap: -5_000 })], meta: { currency: "HKD", documents, row_checks: true } };
    expect(monthControls(old, { currency: "HKD" })[0]).toMatchObject({ nature: "croise", gesture: "trancher" });
  });
  it("les pièces du mois côté moteur : celles lues, plus les relevés et la comptabilité lus à part", () => {
    expect(monthDocuments([{ file: "01_Z-report.pdf", kind: "pos" }], [{ file: "releve.csv · Compte courant", source_type: "bank_statement" }, { file: "Xero · P&L", source_type: "pnl", aux: { accounting: true } }, { file: "autre.csv", source_type: "other" }]))
      .toEqual([{ file: "01_Z-report.pdf", kind: "pos" }, { file: "releve.csv", kind: "bank" }, { file: "Xero", kind: "accounting" }]);
  });
});

describe("repères lus par l'IA", () => {
  it("le croisement des matières nomme les pièces dont un repère vient de l'IA", () => {
    const money = (x: number) => `${Math.round(x)} HKD`;
    const c = materialsControl({ consumed: { value: 452000, file: "inventaire.xlsx" }, theoretical: { value: 431000, file: "item-sales.pdf", ai: true },
      stockOpen: { value: 182000, file: "inventaire.xlsx" } }, 1_500_000, 452000, money)!;
    expect(c.ai_read).toEqual(["item-sales.pdf"]);
    expect(materialsControl({ consumed: { value: 452000, file: "inventaire.xlsx" }, theoretical: { value: 431000, file: "item-sales.csv" } }, 1_500_000, 452000, money)!.ai_read).toBeUndefined();
  });
});
