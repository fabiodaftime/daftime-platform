import { describe, expect, it } from "vitest";
import { analyseProspect, OTHER_DETAIL_KEYS } from "./prospectAnalysis.ts";
import {
  BENCH_DATE, benchmarkCharges, benchNote, CARD_FEE_BENCH, OTHER_CHARGE_BENCH, OWNER_PAY_BENCH,
} from "./prospectBenchmarks.ts";

describe("repères de charges du pré-diagnostic", () => {
  it("cite chaque repère avec son éditeur, sa source, son adresse et sa date", () => {
    const all = [...Object.values(OTHER_CHARGE_BENCH), ...Object.values(CARD_FEE_BENCH), ...Object.values(OWNER_PAY_BENCH).filter((b) => b !== null)];
    expect(all.length).toBe(9);
    for (const b of all) {
      expect(b!.publisher).toMatch(/\d{4}$/);
      expect(b!.source.length).toBeGreaterThan(10);
      expect(b!.url).toMatch(/^https:\/\//);
      expect(b!.date.length).toBeGreaterThan(3);
      expect(b!.scope.length).toBeGreaterThan(20);
    }
    expect(BENCH_DATE).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  });

  it("ne donne pas de rémunération par défaut à Dubaï, faute de source solide", () => {
    expect(OWNER_PAY_BENCH.ae).toBeNull();
    const b = benchmarkCharges({ market: "ae", staff: 90000, rent: 40000, foodCostPct: 30, roundTo: 500 });
    expect(b?.hypotheses.ownerPay).toBeUndefined();
    expect(b?.sources.ownerPay).toBeUndefined();
  });

  it("chiffre les lignes sur les ventes qui couvrent tout juste les charges", () => {
    const b = benchmarkCharges({ market: "pt", staff: 34000, rent: 8000, foodCostPct: 30, roundTo: 100 });
    expect(b).not.toBeNull();
    if (!b) return;
    // 1 − 30 % − 1,5 % − 12,1 % = 56,4 % du ticket reste pour les salaires et le loyer.
    expect(b.breakEvenRevenue).toBeCloseTo(42000 / 0.564, 3);
    expect(b.hypotheses).toMatchObject({ energy: 2500, admin: 2200, upkeep: 3100, marketing: 1100, otherFixed: 8900, paymentPct: 1.5, ownerPay: 2500 });
    expect(b.sources.energy).toEqual({ kind: "repere", note: "3,4 % des ventes, UKHospitality 2023" });
    expect(b.sources.otherFixed).toEqual({ kind: "repere", note: "détail page 2" });
    expect(b.sources.paymentPct).toEqual({ kind: "repere", note: "UNICRE 2026" });
    expect(b.sources.ownerPay?.note).toBe("salaire d'un directeur de restaurant, Michael Page 2020");
  });

  it("le total des lignes est la somme du détail, et le calcul retombe sur ses pieds", () => {
    const b = benchmarkCharges({ market: "hk", staff: 132000, rent: 39000, foodCostPct: 30, roundTo: 1000 })!;
    const sum = OTHER_DETAIL_KEYS.reduce((s, k) => s + (b.hypotheses[k] ?? 0), 0);
    expect(b.hypotheses.otherFixed).toBe(sum);
    const a = analyseProspect({ currency: "HKD", ticket: 400, openDays: 26, foodCostPct: 30, staff: 132000, rent: 39000, ...b.hypotheses });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    // Aux arrondis près, les ventes au point mort sont celles qui ont servi à chiffrer les lignes.
    expect(Math.abs(a.breakEvenRevenue - b.breakEvenRevenue) / b.breakEvenRevenue).toBeLessThan(0.01);
    expect(a.ownerPay?.pay).toBe(27500);
  });

  it("refuse un calcul où les parts mangent tout le ticket, ou sans charges de départ", () => {
    expect(benchmarkCharges({ market: "pt", staff: 34000, rent: 8000, foodCostPct: 90 })).toBeNull();
    expect(benchmarkCharges({ market: "pt", staff: 0, rent: 0, foodCostPct: 30 })).toBeNull();
  });

  it("écrit la note d'une ligne avec une décimale au plus", () => {
    expect(benchNote(OTHER_CHARGE_BENCH.admin)).toBe("3 % des ventes, Citrin Cooperman 2025");
    expect(benchNote(OTHER_CHARGE_BENCH.upkeep)).toBe("4,2 % des ventes, Citrin Cooperman 2025");
  });
});
