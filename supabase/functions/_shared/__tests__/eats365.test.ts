import { describe, expect, it } from "vitest";
import { aggregatePosSales, businessDate, checkSale, dayStartMinutes, restaurantName, saleNet, saleToRow, toMs } from "../eats365";
import { pendingMonths, posFacts } from "../posFacts";

const HK = "Asia/Hong_Kong"; // UTC+8
const ctx = { client_id: "c1", account: "R1", timeZone: HK, dayStart: 6 * 60 };
const at = (iso: string) => Math.floor(new Date(iso).getTime() / 1000); // horodatage unix en secondes

// Ticket : 100 HT, remise 10, service charge 9 (10 % de 90), pas de taxe (Hong Kong), total 99.
const sale = (over: Record<string, unknown> = {}) => ({ id: "s1", version: 10, created_at: at("2026-10-05T12:00:00Z"), type: "dine_in", status: "COMPLETED",
  sub_total: 100, total_discount: 10, total_service_charge: 9, total_surcharge: 0, total_delivery_fee: 0, total_tax: 0, total_tips: 0,
  rounding_difference: 0, total_price: 99, party_size: 3, ...over });

describe("Eats365 : journée d'exploitation", () => {
  it("début de journée : premier service du matin, sinon 4 h", () => {
    expect(dayStartMinutes([{ start_time: "11:00:00" }, { start_time: "06:30:00" }, { start_time: "18:00:00" }])).toBe(390);
    expect(dayStartMinutes([{ start_time: "17:00:00" }])).toBe(240);
    expect(dayStartMinutes([])).toBe(240);
  });
  it("un ticket de 1 h du matin à Hong Kong appartient à la veille", () => {
    // 2026-10-05 17:30 UTC = 2026-10-06 01:30 à Hong Kong → journée du 5.
    expect(businessDate(new Date("2026-10-05T17:30:00Z").getTime(), HK, 6 * 60)).toBe("2026-10-05");
    // 2026-10-05 23:00 UTC = 2026-10-06 07:00 à Hong Kong → journée du 6.
    expect(businessDate(new Date("2026-10-05T23:00:00Z").getTime(), HK, 6 * 60)).toBe("2026-10-06");
    // Passage de mois : 1er novembre 02:00 à Hong Kong → 31 octobre.
    expect(businessDate(new Date("2026-10-31T18:00:00Z").getTime(), HK, 6 * 60)).toBe("2026-10-31");
  });
  it("horodatages en secondes ou en millisecondes", () => {
    expect(toMs(1_790_000_000)).toBe(1_790_000_000_000);
    expect(toMs(1_790_000_000_000)).toBe(1_790_000_000_000);
    expect(toMs(null)).toBeNull();
  });
});

describe("Eats365 : montants d'une vente", () => {
  it("CA net HT = sous-total − remise + service charge + surcharge + livraison", () => {
    expect(saleNet(sale())).toBe(99);
    expect(saleNet(sale({ total_delivery_fee: 15, total_surcharge: 2 }))).toBe(116);
  });
  it("contrôle du total : sans pourboire, avec pourboire, écart", () => {
    expect(checkSale(sale())).toBe("ok");
    expect(checkSale(sale({ total_tips: 5, total_price: 104 }))).toBe("tips");
    expect(checkSale(sale({ total_price: 120 }))).toBe("ecart");
  });
  it("ligne rangée : journée, type, couverts ; le TTC exclut les pourboires inclus", () => {
    const r = saleToRow(sale({ total_tips: 5, total_price: 104 }), ctx)!;
    expect(r).toMatchObject({ sale_id: "s1", business_date: "2026-10-05", order_type: "dine_in", status: "COMPLETED", net_sales: 99, discount: 10,
      service_charge: 9, tips: 5, total: 99, party_size: 3, version: 10, source: "eats365_api", account: "R1" });
    expect(saleToRow(sale({ id: "" }), ctx)).toBeNull();
  });
});

describe("Eats365 : mois recalculés", () => {
  const rows = [
    saleToRow(sale(), ctx)!,
    saleToRow(sale({ id: "s2", type: "delivery", party_size: null, total_service_charge: 0, total_delivery_fee: 20, total_price: 110 }), ctx)!,
    saleToRow(sale({ id: "s3", created_at: at("2026-10-06T04:00:00Z") }), ctx)!,                 // 2e jour
    saleToRow(sale({ id: "s4", status: "VOIDED" }), ctx)!,                                          // annulé
    saleToRow(sale({ id: "s5", status: "PROCESSING" }), ctx)!,                                      // ticket ouvert : ignoré
    saleToRow(sale({ id: "s6", status: "REFUND", total_price: 99 }), ctx)!,                          // remboursement
    saleToRow(sale({ id: "s7", status: "RETURNED" }), ctx)!,                                        // retournée : ignorée
  ];
  it("ventes, livraison, couverts sur place, annulations, remboursements, jours d'ouverture", () => {
    const m = aggregatePosSales(rows)["2026-10-01"];
    // vendues : s1 99 + s2 110 + s3 99 = 308 ; remboursement s6 −99 → 209
    expect(m).toMatchObject({ net_sales: 209, net_sales_with_tax: 209, discounts: 30, voids: 99, service_charge: 9, delivery_sales: 110,
      dine_in_guests: 6, orders: 3, open_days: 2 });
  });
  it("faits du registre Eats365 (service charge compris)", () => {
    const facts = posFacts(aggregatePosSales(rows), { client_id: "c1", source: "eats365_api", doc: "eats365:R1" });
    const oct = Object.fromEntries(facts.map((f) => [f.concept, f.amount]));
    expect(oct).toMatchObject({ ca: 209, discounts: 30, gross_sales: 239, comps: 99, service_charge: 9, delivery_sales: 110, covers: 6, open_days: 2 });
    expect(facts[0].dedup_key).toBe(`c1|eats365_api|eats365:R1|${facts[0].concept}|2026-10-01`);
  });
});

describe("Eats365 : nom du restaurant", () => {
  it("champ multilingue → anglais, sinon la première langue, sinon le code", () => {
    expect(restaurantName({ en: "Le Colvert", zh_HK: "綠頭鴨" }, "R1")).toBe("Le Colvert");
    expect(restaurantName({ zh_HK: "綠頭鴨" }, "R1")).toBe("綠頭鴨");
    expect(restaurantName(null, "R1")).toBe("R1");
  });
});

describe("Caisses lues ticket par ticket : mois en attente de recalcul", () => {
  it("mois touchés + mois restés en attente, sans doublon, triés, dans la fenêtre gardée", () => {
    expect(pendingMonths(["2026-10-01", "2026-11-01"], new Set(["2026-11-01", "2026-12-01"]), "2025-11-01")).toEqual(["2026-10-01", "2026-11-01", "2026-12-01"]);
    expect(pendingMonths(undefined, ["2026-12-01"], "2025-11-01")).toEqual(["2026-12-01"]);
    expect(pendingMonths(["2024-01-01", "n'importe quoi", 3], [], "2025-11-01")).toEqual([]); // hors fenêtre ou illisible : abandonné
    expect(pendingMonths(null, [], "2025-11-01")).toEqual([]);
  });
});
