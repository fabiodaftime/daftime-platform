// @vitest-environment node
// Taux BCE mois par mois : historique complet pour les mois anciens, taux de chaque mois, repli signalé, et
// connecteurs qui n'enregistrent rien sur un taux de secours.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearEcbCache, monthFactors, parseEcbDays, rateDate, ratesForMonths } from "../fx.ts";
import { salesToFacts } from "../shopifyql.ts";
import { posFacts, emptyMonth } from "../posFacts.ts";

const day = (d: string, usd: number) => `<Cube time="${d}"><Cube currency="USD" rate="${usd}"/><Cube currency="HKD" rate="${usd * 7.8}"/></Cube>`;
const RECENT = `<Cube>${day("2026-12-04", 1.08)}${day("2026-11-27", 1.07)}${day("2026-10-28", 1.06)}</Cube>`;
const ALL = `<Cube>${day("2026-12-04", 1.08)}${day("2026-11-27", 1.07)}${day("2026-10-28", 1.06)}${day("2026-08-28", 1.10)}${day("2025-12-24", 1.05)}</Cube>`;

let calls: string[] = [];
const stub = (ok = true) => vi.stubGlobal("fetch", vi.fn(async (url: string) => {
  calls.push(url);
  if (!ok) return new Response("", { status: 503 });
  return new Response(url.includes("90d") ? RECENT : ALL, { status: 200 });
}));
beforeEach(() => { calls = []; vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-07T12:00:00Z")); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); clearEcbCache(); });

describe("taux BCE mois par mois", () => {
  it("chaque mois a son taux, les mois anciens lus dans l'historique complet", async () => {
    stub();
    const r = await ratesForMonths(["2025-12-01", "2026-08-01", "2026-11-01"], "EUR");
    expect(r["2025-12-01"].factor.USD).toBeCloseTo(1 / 1.05, 8); // 24 déc. (dernier cours avant le 28)
    expect(r["2026-08-01"].factor.USD).toBeCloseTo(1 / 1.10, 8);
    expect(r["2026-11-01"].factor.USD).toBeCloseTo(1 / 1.07, 8);
    expect(Object.values(r).every((x) => x.source === "BCE")).toBe(true);
    expect(calls.some((u) => u.endsWith("eurofxref-hist.xml"))).toBe(true);
  });
  it("mois récents : le fichier des 90 jours suffit, une seule lecture pour plusieurs mois", async () => {
    stub();
    const r = await ratesForMonths(["2026-11-01", "2026-12-01"], "EUR");
    expect(r["2026-12-01"].factor.USD).toBeCloseTo(1 / 1.08, 8); // mois en cours : dernier cours publié
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("90d");
  });
  it("date du cours : le 28, le jour même pour le mois en cours", () => {
    expect(rateDate("2026-02-01", "2026-12-07")).toBe("2026-02-28");
    expect(rateDate("2026-12-01", "2026-12-07")).toBe("2026-12-07");
  });
  it("lecture partielle de l'historique : seuls les jours utiles sont détaillés", () => {
    expect(parseEcbDays(ALL, "2026-08-01", "2026-11-30").map((d) => d.d)).toEqual(["2026-11-27", "2026-10-28", "2026-08-28"]);
  });
  it("BCE injoignable : taux de secours signalé « repli »", async () => {
    stub(false);
    const r = await ratesForMonths(["2026-11-01"], "EUR");
    expect(r["2026-11-01"].source).toBe("repli");
  });
});

describe("conversion des connecteurs", () => {
  it("même devise : facteur 1, sans appel à la BCE", async () => {
    stub();
    const fx = await monthFactors(["2026-11-01"], "HKD", "HKD");
    expect(fx.problem).toBeNull();
    expect(fx.factorOf("2026-11-01")).toBe(1);
    expect(calls).toHaveLength(0);
  });
  it("BCE injoignable : rien n'est enregistré, sauf entre devises à parité fixe (USD, AED, SAR)", async () => {
    stub(false);
    expect((await monthFactors(["2026-11-01"], "USD", "EUR")).problem).toMatch(/BCE injoignable/);
    const peg = await monthFactors(["2026-11-01"], "USD", "AED");
    expect(peg.problem).toBeNull();
    expect(peg.factorOf("2026-11-01")).toBeCloseTo(3.6725, 6);
  });
  it("devise sans taux : refus explicite, jamais un facteur 1", async () => {
    stub();
    const fx = await monthFactors(["2026-11-01"], "THB", "EUR");
    expect(fx.problem).toMatch(/Pas de taux de change THB → EUR/);
    expect(() => fx.factorOf("2026-11-01")).toThrow();
  });
  it("Shopify et caisses : chaque mois converti à son propre taux", async () => {
    stub();
    const fx = await monthFactors(["2026-08-01", "2026-11-01"], "USD", "EUR");
    const facts = salesToFacts({ "2026-08-01": { net_sales: 110 }, "2026-11-01": { net_sales: 107 } }, { client_id: "c", shop: "s", factor: fx.factorOf });
    expect(facts.find((f) => f.period === "2026-08-01" && f.concept === "ca")!.amount).toBe(100);
    expect(facts.find((f) => f.period === "2026-11-01" && f.concept === "ca")!.amount).toBe(100);
    const m = { ...emptyMonth(), net_sales: 110, orders: 1 };
    expect(posFacts({ "2026-08-01": m }, { client_id: "c", source: "x", doc: "d", factor: fx.factorOf }).find((f) => f.concept === "ca")!.amount).toBe(100);
  });
});
