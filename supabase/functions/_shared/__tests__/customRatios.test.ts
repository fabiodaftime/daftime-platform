import { describe, expect, it } from "vitest";
import { buildFormula, CUSTOM_SECTION, evalRatio, inspectFormula, ratioId, sanitizeRatios, withCustomRatios } from "../customRatios";
import { buildStandardized, type Catalog } from "../templates";

const cat: Catalog = { slug: "restaurant", sections: [{ key: "pnl", label: "Résultat" }],
  lines: [{ id: "ca", label: "CA", section: "pnl", unit: "CUR" }, { id: "food_cost", label: "Coût matière", section: "pnl", unit: "CUR" },
    { id: "covers", label: "Couverts", section: "pnl" }], checks: [] };

describe("ratios du dossier", () => {
  it("donne un identifiant stable, sans accent, jamais en conflit", () => {
    expect(ratioId("CA par m² (salle)")).toBe("x_ca_par_m_salle");
    expect(ratioId("Marge", ["x_marge"])).toBe("x_marge_2");
  });

  it("lit une formule : postes utilisés, ou une erreur claire", () => {
    expect(inspectFormula("food_cost / ca * 100")).toMatchObject({ ok: true, ids: ["food_cost", "ca"] });
    expect(inspectFormula("")).toMatchObject({ ok: false });
    expect(inspectFormula("food_cost / (ca")).toMatchObject({ ok: false });
    expect(inspectFormula("exp(ca)")).toMatchObject({ ok: false, error: expect.stringContaining("Fonction inconnue") });
    expect(inspectFormula("12 * 3")).toMatchObject({ ok: false, error: expect.stringContaining("aucun poste") });
  });

  it("calcule sur les chiffres du mois ; null si un poste manque ou division par zéro", () => {
    expect(evalRatio("food_cost / ca * 100", { ca: 1000, food_cost: 285 })).toBe(28.5);
    expect(evalRatio("food_cost / ca", { food_cost: 285 })).toBeNull();
    expect(evalRatio("food_cost / ca", { ca: 0, food_cost: 1 })).toBeNull();
  });

  it("formule guidée", () => {
    expect(buildFormula("food_cost", "/", "ca", true)).toBe("food_cost / ca * 100");
    expect(buildFormula("ca", "-", "food_cost")).toBe("ca - food_cost");
  });

  it("écarte les ratios invalides et garde les autres", () => {
    const { ratios, errors } = sanitizeRatios([
      { label: "Coût matière %", formula: "food_cost / ca * 100", unit: "%" },
      { label: "", formula: "ca" },
      { label: "Cassé", formula: "ca /" },
      { id: "x_boucle", label: "Boucle", formula: "x_boucle + 1" },
      { label: "Ticket moyen", formula: "ca / covers", unit: "zz" },
    ]);
    expect(ratios.map((r) => r.id)).toEqual(["x_cout_matiere", "x_ticket_moyen"]);
    expect(ratios[1].unit).toBeUndefined();
    expect(errors).toHaveLength(3);
  });

  it("s'ajoute au catalogue comme dérivé et se calcule avec le reste du mois", () => {
    const aug = withCustomRatios(cat, [{ label: "Coût matière %", formula: "food_cost / ca * 100", unit: "%" }, { label: "Double", formula: "x_cout_matiere * 2" }])!;
    expect(aug.sections.map((s) => s.key)).toEqual(["pnl", CUSTOM_SECTION.key]);
    const { data } = buildStandardized(aug, { ca: 1000, food_cost: 285 }, {}, "HKD");
    const rows = (data.sections as { key: string; rows: { id: string; value: number; unit: string }[] }[]).find((s) => s.key === "custom")!.rows;
    expect(rows).toEqual([
      expect.objectContaining({ id: "x_cout_matiere", value: 28.5, unit: "%" }),
      expect.objectContaining({ id: "x_double", value: 57 }), // un ratio peut en utiliser un autre
    ]);
    expect(withCustomRatios(cat, undefined)).toBe(cat);
    expect(withCustomRatios(null, [{ label: "a", formula: "ca" }])).toBeNull();
  });
});

describe("ratios du dossier dans le rapport", () => {
  it("apparaissent dans les chiffres du mois, avec l'écart au mois précédent, même sur un mois déjà lu", async () => {
    const { prepareReport } = await import("../reportData");
    const sd = (ca: number, fc: number) => ({ sections: [{ label: "Résultat", rows: [{ id: "ca", label: "CA", value: ca }, { id: "food_cost", label: "Coût matière", value: fc }] }] });
    const rep = prepareReport({ period: "2026-09-01", currency: "HKD", activityConfig: cat, activity: "ecommerce",
      sdData: sd(1000, 300), history: [{ period: "2026-08-01", data: sd(1000, 250) }],
      customRatios: [{ id: "x_cm", label: "Coût matière %", formula: "food_cost / ca * 100", unit: "%" }] });
    const sec = rep.sections.find((s) => s.label === "Ratios du dossier")!;
    expect(sec.rows[0]).toMatchObject({ id: "x_cm", value: 30, unit: "%", change_pct: 20 });
    expect(rep.metrics.x_cm.value).toBe(30);
    expect(rep.history.series.x_cm?.slice(-2)).toEqual([25, 30]);
  });
});
