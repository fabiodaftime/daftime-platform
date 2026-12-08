// @vitest-environment node
// Programme d'audit par cycle : rangement des contrôles, tests non couverts, écarts mesurés au seuil du mois.
import { describe, expect, it } from "vitest";
import { agrees, auditCoverage, cumulGaps, detailText, distinctGaps, gapFields, tagControls, thresholdsOf } from "../auditPlan.ts";
import { runAudit, suggestOpinion, type Row } from "../audit.ts";
import { runControls, type Control } from "../controls.ts";

const row = (id: string, value: number, unit = "HKD"): Row => ({ id, label: id, value, unit, confidence: "parsed", source: "piece.csv" } as Row);
const ROWS = [row("ca", 1_000_000), row("food_cost", 300_000), row("payroll", 320_000), row("rent", 100_000)];

describe("contrôles rangés par cycle", () => {
  it("rattache les contrôles du moteur à leur cycle, sans toucher ceux qui en portent un", () => {
    const cs = tagControls([
      { id: "cash", label: "Trésorerie", status: "ok", detail: "" }, { id: "materials_cross", label: "Matières", status: "ok", detail: "" },
      { id: "inconnu", label: "Autre", status: "ok", detail: "" }, { id: "cash_in", label: "x", status: "ok", detail: "", cycle: "tresorerie" },
    ]);
    expect(cs.map((c) => c.cycle)).toEqual(["tresorerie", "achats", undefined, "tresorerie"]);
    expect(cs[0].assertions).toEqual(["exactitude", "exhaustivite"]);
  });

  it("tous les contrôles d'un mois de restaurant ont un cycle", () => {
    const cs = tagControls(runControls({ ca: 1_000_000, food_cost: 300_000 }, null, [], "HKD", { activity: "restaurant" }));
    expect(cs.length).toBeGreaterThanOrEqual(2);
    expect(cs.filter((c) => !c.cycle)).toEqual([]);
  });

  it("compte par cycle, et liste à part les tests non réalisés faute de pièce", () => {
    const cs: Control[] = [
      { id: "a", label: "A", status: "ok", detail: "", cycle: "ventes" }, { id: "b", label: "B", status: "ecart", detail: "", cycle: "ventes" },
      { id: "c", label: "C", status: "non_controlable", detail: "", cycle: "tresorerie" },
    ];
    const cov = auditCoverage(cs, [{ cycle: "personnel", test: "Net à payer vs virements", missing: "journal de paie" }]);
    expect(cov.cycles).toEqual([
      { cycle: "ventes", label: "Ventes et encaissements", ok: 1, ecart: 1, non_controlable: 0, not_covered: 0 },
      { cycle: "personnel", label: "Personnel", ok: 0, ecart: 0, non_controlable: 0, not_covered: 1 },
      { cycle: "tresorerie", label: "Trésorerie et banque", ok: 0, ecart: 0, non_controlable: 1, not_covered: 0 },
    ]);
    expect(cov.not_covered).toHaveLength(1);
  });
});

describe("seuils du mois", () => {
  it("1 % du CA, écart négligeable à 5 % du seuil, rien sans CA", () => {
    expect(thresholdsOf(1_000_000)).toEqual({ overall: 10_000, trivial: 500 });
    expect(thresholdsOf(null)).toBeNull();
    expect(thresholdsOf(0)).toBeNull();
  });
  it("deux montants concordent sous la tolérance du test ou sous l'écart négligeable", () => {
    const t = thresholdsOf(1_000_000);
    expect(agrees(1020, 1000, 0.02)).toBe(true);
    expect(agrees(1030, 1000, 0.02)).toBe(false);
    expect(agrees(1030, 1000, 0.02, t)).toBe(true); // 30 d'écart : négligeable pour 1 000 000 de CA
    expect(agrees(2000, 1000, 0.02, t)).toBe(false);
  });
});

describe("audit approfondi : écarts chiffrés des contrôles du moteur", () => {
  const audit = (controls: Control[]) => runAudit({ rows: ROWS, period: "2026-11-01", prev: [], activity: "restaurant", currency: "HKD", controls });
  const ctl = (id: string, gap?: number): Control => ({ id, label: id, status: "ecart", detail: "écart", ...(gap != null ? { gap } : {}) });

  it("mesure l'écart au seuil : négligeable, mineur ou significatif", () => {
    // Verdict unique (C28) : un écart est significatif au-delà du seuil de signification du dossier, partout pareil.
    const f = audit([ctl("t1", 200), ctl("t2", -5_000), ctl("t3", 9_000), ctl("t6", 12_000), ctl("t4")]);
    const st = (id: string) => f.checks.find((c) => c.id === id)!;
    expect(f.materiality.overall).toBe(10_000);
    expect(st("t1").status).toBe("ok");        // 200 ≤ 500 : négligeable
    expect(st("t1").grade).toBe("negligible");
    expect(st("t2").status).toBe("minor");     // 5 000 ≤ 10 000
    expect(st("t2").kind).toBe("amount");
    expect(st("t2").gap).toBe(-5_000);
    expect(st("t3").status).toBe("minor");     // 9 000 ≤ 10 000 (le seuil de travail ne note plus les écarts)
    expect(st("t6").status).toBe("material");  // 12 000 > 10 000
    expect(st("t4").status).toBe("material");  // non chiffré : à trancher
    expect(st("t4").grade).toBe("open");
    expect(st("t4").kind).toBe("engine");
  });

  it("des écarts sous le seuil un par un peuvent le dépasser ensemble", () => {
    const one = suggestOpinion(audit([ctl("t2", -5_000)]), null);
    expect(one.opinion).not.toBe("defavorable");
    const two = suggestOpinion(audit([ctl("t2", -5_000), ctl("t5", 6_000)]), null);
    expect(two.opinion).toBe("defavorable");
    expect(two.reasons[0].replace(/[\u202f\u00a0]/g, " ")).toContain("Écarts non expliqués de 11 000 au total, au-dessus du seuil de signification (10 000)");
  });
});

describe("écarts : une erreur, un montant", () => {
  it("les montants égaux au signe près ne sont gardés qu'une fois", () => {
    expect(distinctGaps([-12000, -12000.4, 12000, 300, 0])).toEqual([-12000, 300]);
  });
  it("le montant d'un test : somme des montants distincts, détail gardé quand il y en a plusieurs", () => {
    expect(gapFields(["x"], [-12000, -12000])).toEqual({ gap: -12000 });
    expect(gapFields(["x"], [5000, -12000])).toEqual({ gap: -7000, gap_parts: [-12000, 5000] });
    expect(gapFields(["x"], [-20000, -20000], false)).toEqual({ gap: -40000, gap_parts: [-20000, -20000] });
    expect(gapFields([], [5000])).toEqual({}); expect(gapFields(["x"], 0)).toEqual({}); expect(gapFields(["x"], undefined)).toEqual({}); expect(gapFields(["x"], 9999.99999999997)).toEqual({ gap: 10000 });
  });
  it("le texte d'un test ne double pas le point après une abréviation", () => {
    expect(detailText(["2 comptes", "tout suit"], ["Écart le 5 nov.", "Autre écart"], ["Note"])).toBe("2 comptes · tout suit. Écart le 5 nov. Autre écart. Note.");
    expect(detailText(["Rien à dire"])).toBe("Rien à dire.");
  });
  it("le cumul ne compte qu'une fois un montant vu par deux tests du même cycle", () => {
    expect(cumulGaps([{ id: "a", cycle: "ventes", gap: 500 }, { id: "b", cycle: "ventes", gap: -500 }, { id: "c", cycle: "achats", gap: 500 }, { id: "d", gap: 500 }])).toEqual({ total: 1500, twice: 1 });
  });
});

describe("audit approfondi : cumul des écarts sans doublon", () => {
  it("la même erreur vue par deux contrôles du même cycle ne fait pas basculer l'avis", () => {
    const audit = (controls: Control[]) => runAudit({ rows: ROWS, period: "2026-11-01", prev: [], activity: "restaurant", currency: "HKD", controls });
    const ctl2 = (id: string, gap: number, cycle: string): Control => ({ id, label: id, status: "ecart", detail: "", gap, cycle: cycle as Control["cycle"] });
    const same = suggestOpinion(audit([ctl2("bank_roll", -6_000, "tresorerie"), ctl2("cash", 6_000, "tresorerie")]), null);
    expect(same.opinion).not.toBe("defavorable");
    const two = suggestOpinion(audit([ctl2("bank_roll", -6_000, "tresorerie"), ctl2("stock_count", 6_000, "achats")]), null);
    expect(two.opinion).toBe("defavorable");
  });
});
