// @vitest-environment node
// Programme d'audit par cycle : rangement des contrôles, tests non couverts, écarts mesurés au seuil du mois.
import { describe, expect, it } from "vitest";
import { agrees, auditCoverage, tagControls, thresholdsOf } from "../auditPlan.ts";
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
    expect(cs.length).toBeGreaterThan(5);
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
    const f = audit([ctl("t1", 200), ctl("t2", -5_000), ctl("t3", 9_000), ctl("t4")]);
    const st = (id: string) => f.checks.find((c) => c.id === `ctl_${id}`)!;
    expect(f.materiality.overall).toBe(10_000);
    expect(st("t1").status).toBe("ok");        // 200 ≤ 500
    expect(st("t2").status).toBe("minor");     // 5 000 ≤ 7 500
    expect(st("t2").kind).toBe("amount");
    expect(st("t2").gap).toBe(-5_000);
    expect(st("t3").status).toBe("material");  // 9 000 > 7 500
    expect(st("t4").status).toBe("material");  // non chiffré : inchangé
    expect(st("t4").kind).toBe("engine");
  });

  it("des écarts sous le seuil un par un peuvent le dépasser ensemble", () => {
    const one = suggestOpinion(audit([ctl("t2", -5_000)]), null);
    expect(one.opinion).not.toBe("defavorable");
    const two = suggestOpinion(audit([ctl("t2", -5_000), ctl("t5", 6_000)]), null);
    expect(two.opinion).toBe("defavorable");
    expect(two.reasons[0].replace(/[\u202f\u00a0]/g, " ")).toContain("Écarts cumulés de 11 000 sur 2 recoupements");
  });
});
