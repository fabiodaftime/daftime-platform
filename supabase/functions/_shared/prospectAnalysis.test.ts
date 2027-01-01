import { describe, expect, it } from "vitest";
import { analyseProspect, breakEvenPhrase, ticketStepFor, type ProspectHypotheses } from "./prospectAnalysis.ts";

/** Le Comptoir, exemple fictif du brouillon de campagne : 87 couverts par jour, fourchette 75 à 100. */
const comptoir: ProspectHypotheses = {
  currency: "EUR",
  ticket: 32,
  openDays: 26,
  foodCostPct: 30,
  staff: 34000,
  rent: 8000,
  otherFixed: 8700,
};

describe("analyseProspect", () => {
  it("donne le point mort du Comptoir et sa fourchette", () => {
    const a = analyseProspect(comptoir);
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.marginPerCover).toBeCloseTo(22.4, 5);
    expect(a.fixedCosts).toBe(50700);
    expect(Math.round(a.breakEvenCovers)).toBe(87);
    expect(a.breakEvenRevenue).toBeCloseTo(50700 / 0.7, 5);
    expect(a.range).toEqual({ low: 75, high: 100, exact: false });
    expect(breakEvenPhrase(a)).toBe("entre 75 et 100 couverts par jour");
  });

  it("traduit chaque charge en couverts, et la somme fait le point mort", () => {
    const a = analyseProspect(comptoir);
    if (!a.ok) throw new Error(a.reason);
    expect(Math.round(a.coversFor.staff)).toBe(58);
    expect(Math.round(a.coversFor.rent)).toBe(14);
    expect(Math.round(a.coversFor.other)).toBe(15);
    expect(a.coversFor.staff + a.coversFor.rent + a.coversFor.other).toBeCloseTo(a.breakEvenCovers, 8);
  });

  it("donne trois niveaux de fréquentation, avec un résultat nul au point mort", () => {
    const a = analyseProspect(comptoir);
    if (!a.ok) throw new Error(a.reason);
    expect(a.scenarios.map((s) => s.covers)).toEqual([70, 87, 110]);
    expect(Math.round(a.scenarios[0].result)).toBe(-9932);
    expect(Math.abs(a.scenarios[1].result)).toBeLessThan(50);
    expect(Math.round(a.scenarios[2].result)).toBe(13364);
    expect(a.scenarios[1].reference).toBe(true);
    expect(a.safetyMargin).toBeNull();
  });

  it("chiffre les trois leviers aux couverts de référence", () => {
    const a = analyseProspect(comptoir);
    if (!a.ok) throw new Error(a.reason);
    expect(a.levers.ticketStep).toBe(1);
    expect(a.levers.ticket).toBe(2262);
    expect(Math.round(a.levers.materialsPoint)).toBe(724);
    expect(Math.round(a.levers.fiveCovers)).toBe(2912);
  });

  it("suit la cascade de la doctrine : après matières, après personnel, avant loyer, résultat", () => {
    const a = analyseProspect({ ...comptoir, covers: 110 });
    if (!a.ok) throw new Error(a.reason);
    const s = a.scenarios[1];
    expect(s.covers).toBe(110);
    expect(s.revenue).toBe(110 * 26 * 32);
    expect(s.afterMaterials).toBeCloseTo(s.revenue * 0.7, 6);
    expect(s.afterStaff).toBeCloseTo(s.afterMaterials - 34000, 6);
    expect(s.beforeRent).toBeCloseTo(s.afterStaff - 8700, 6);
    expect(s.result).toBeCloseTo(s.beforeRent - 8000, 6);
    expect(a.coversDeclared).toBe(true);
    expect(a.safetyMargin).toBeCloseTo((s.revenue - a.breakEvenRevenue) / s.revenue, 8);
    // Ce que paie un couvert : la somme des postes et du reste fait le ticket.
    const p = a.perCover;
    expect(p.materials + p.staff + p.other + p.rent + p.rest).toBeCloseTo(p.ticket, 8);
    expect(a.ratios.primeCost).toBeCloseTo(a.ratios.materials + a.ratios.staff, 8);
  });

  it("referme la fourchette quand le loyer et le personnel viennent du patron", () => {
    const a = analyseProspect(comptoir, { staff: "declare", rent: "declare" });
    if (!a.ok) throw new Error(a.reason);
    expect(a.range).toEqual({ low: 87, high: 87, exact: true });
    expect(breakEvenPhrase(a)).toBe("87 couverts par jour");
    // Un seul des deux saisi : la fourchette reste ouverte.
    const b = analyseProspect(comptoir, { staff: "declare", rent: "suppose" });
    if (!b.ok) throw new Error(b.reason);
    expect(b.range.exact).toBe(false);
  });

  it("refuse de calculer plutôt que de rendre un chiffre faux", () => {
    expect(analyseProspect({ ...comptoir, ticket: 0 }).ok).toBe(false);
    expect(analyseProspect({ ...comptoir, foodCostPct: 100 }).ok).toBe(false);
    expect(analyseProspect({ ...comptoir, openDays: 0 }).ok).toBe(false);
    expect(analyseProspect({ ...comptoir, rent: Number.NaN }).ok).toBe(false);
    expect(analyseProspect({ ...comptoir, staff: 0, rent: 0, otherFixed: 0 }).ok).toBe(false);
  });

  it("adapte le pas du levier ticket à la devise", () => {
    expect(ticketStepFor("EUR")).toBe(1);
    expect(ticketStepFor("aed")).toBe(5);
    expect(ticketStepFor("HKD")).toBe(10);
    const a = analyseProspect({ ...comptoir, currency: "HKD", ticket: 320, staff: 340000, rent: 80000, otherFixed: 87000 });
    if (!a.ok) throw new Error(a.reason);
    expect(a.levers.ticket).toBe(a.referenceCovers * 26 * 10);
  });
});
