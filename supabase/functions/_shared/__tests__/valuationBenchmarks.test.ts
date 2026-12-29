import { describe, expect, it } from "vitest";
import { BENCHMARKS, BENCH_DATE, benchFor, type Bench } from "../valuationBenchmarks.ts";

// Doctrine valorisation § 4 : un repère sans source, sans adresse, sans date ou sans périmètre n'a pas sa place ici.
const KEYS = ["resultMultiple", "revenueMultiple", "perRoom", "discountRate", "sizePremium", "terminalGrowth", "margin"] as const;
const all = Object.values(BENCHMARKS).flatMap((s) => KEYS.filter((k) => s[k]).map((k) => ({ where: `${s.sector}.${k}`, b: s[k] as Bench })));

describe("repères sectoriels de valorisation", () => {
  it("chaque repère cite sa source, son adresse, sa date et son périmètre", () => {
    for (const { where, b } of all) {
      expect(b.source.trim().length, `${where} : source`).toBeGreaterThan(3);
      expect(b.url, `${where} : adresse`).toMatch(/^https:\/\/[^\s]+\.[^\s]+/);
      expect(b.date, `${where} : date`).toMatch(/(19|20)\d{2}/);
      expect(b.scope.trim().length, `${where} : périmètre`).toBeGreaterThan(10);
    }
  });
  it("chaque fourchette est ordonnée : bas ≤ médian ≤ haut", () => {
    for (const { where, b } of all) {
      expect(b.low, `${where} : bas`).toBeLessThanOrEqual(b.mid);
      expect(b.mid, `${where} : haut`).toBeLessThanOrEqual(b.high);
      expect(Number.isFinite(b.low) && Number.isFinite(b.high), where).toBe(true);
    }
  });
  it("le relevé est daté, et un secteur reprend du repli ce qu'il n'a pas", () => {
    expect(BENCH_DATE).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    for (const s of Object.keys(BENCHMARKS) as (keyof typeof BENCHMARKS)[]) {
      const b = benchFor(s);
      expect(b.sector).toBe(s);
      for (const k of KEYS) if (BENCHMARKS.generic[k] && !BENCHMARKS[s][k]) expect(b[k]).toBe(BENCHMARKS.generic[k]);
    }
  });
});
