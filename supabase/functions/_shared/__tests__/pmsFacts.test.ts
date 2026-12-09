import { describe, expect, it } from "vitest";
import { aggregatePmsDays, pmsFacts, pmsNetSales, PMS_PRIORITY } from "../pmsFacts";

const day = (d: string, o: Partial<{ room: number; items: number; fees: number; taxes: number; pay: number; avail: number | null; sold: number | null }> = {}) => ({
  day: d, room_revenue: o.room ?? 0, item_revenue: o.items ?? 0, fee_revenue: o.fees ?? 0, taxes: o.taxes ?? 0, payments: o.pay ?? 0,
  rooms_available: o.avail === undefined ? 10 : o.avail, rooms_sold: o.sold === undefined ? 0 : o.sold,
});

describe("journées d'hôtel → mois", () => {
  it("additionne les journées du mois et garde la vraie capacité de chaque nuit", () => {
    const m = aggregatePmsDays([
      day("2026-11-01", { room: 800, items: 50, fees: 20, taxes: 87, pay: 500, avail: 10, sold: 8 }),
      day("2026-11-02", { room: 600, taxes: 60, pay: 1000, avail: 9, sold: 6 }), // une chambre hors service
      day("2026-12-01", { room: 100, avail: 10, sold: 1 }),
    ]);
    expect(Object.keys(m).sort()).toEqual(["2026-11-01", "2026-12-01"]);
    expect(m["2026-11-01"]).toMatchObject({ room_revenue: 1400, item_revenue: 50, fee_revenue: 20, taxes: 147, payments: 1500, room_nights: 14, rooms_available_nights: 19, rooms: 10, days: 2, nights_known: 2 });
    expect(pmsNetSales(m["2026-11-01"])).toBe(1450); // frais exclus du CA (souvent reversés)
  });

  it("écrit CA, hébergement, nuitées, occupation, ADR et RevPAR, convertis dans la devise du dossier", () => {
    const facts = pmsFacts(aggregatePmsDays([
      day("2026-11-01", { room: 800, items: 50, fees: 20, taxes: 87, pay: 500, avail: 10, sold: 8 }),
      day("2026-11-02", { room: 600, taxes: 60, pay: 1000, avail: 9, sold: 6 }),
    ]), { client_id: "c1", source: "cloudbeds_api", doc: "cloudbeds:321637", factor: 0.5 });
    const v = Object.fromEntries(facts.map((f) => [f.concept, f.amount]));
    expect(v).toMatchObject({ ca: 725, room_revenue: 700, room_nights: 14, rooms: 10, _sales_ttc: 808.5, _taxes_collected: 73.5, _pms_fees: 10, _pms_payments: 750 });
    expect(v.pms_payments).toBe(750);                           // encaissements : poste de trésorerie du catalogue hôtellerie
    expect(v.available_room_nights).toBe(19);                   // capacité qui a servi à l'occupation et au RevPAR (non convertie)
    expect(v.occupancy).toBeCloseTo((14 / 19) * 100, 2);       // nuits disponibles réelles (19), pas 10 × 2
    expect(v.adr).toBe(50);                                     // 1 400 / 14 nuitées × 0,5
    expect(v.revpar).toBeCloseTo((1400 / 19) * 0.5, 2);
    expect(v.open_days).toBeUndefined();                        // jours d'ouverture : ceux du restaurant, pas de l'hôtel
    for (const f of facts) expect(f).toMatchObject({ source: "cloudbeds_api", role: "revenue", exclusive: true, priority: PMS_PRIORITY, file_id: null, basis: "engagement" });
    expect(facts.find((f) => f.concept === "ca")!.dedup_key).toBe("c1|cloudbeds_api|cloudbeds:321637|ca|2026-11-01");
  });

  it("ne calcule pas l'occupation si la capacité d'une nuit manque, et n'écrit rien pour un mois vide", () => {
    const facts = pmsFacts(aggregatePmsDays([
      day("2026-11-01", { room: 500, avail: 10, sold: 5 }),
      day("2026-11-02", { room: 500, avail: null, sold: 5 }),
      day("2026-10-15", { avail: 10, sold: 0 }),
    ]), { client_id: "c1", source: "cloudbeds_api", doc: "cloudbeds:1" });
    const nov = facts.filter((f) => f.period === "2026-11-01").map((f) => f.concept);
    expect(nov).toContain("adr");
    expect(nov).not.toContain("occupancy");
    expect(nov).not.toContain("revpar");
    expect(nov).not.toContain("available_room_nights");
    expect(facts.some((f) => f.period === "2026-10-01")).toBe(false);
  });
});
