import { describe, expect, it } from "vitest";
import { checkReceipt, cleanToken, nextCursor, orderType, receiptNet, receiptsQuery, receiptToRow, timeZoneFor } from "../loyverse";
import { aggregatePosSales } from "../posFacts";

// Reçu de Dubaï : 2 lignes à prix TTC (TVA 5 % incluse), remise de 10, surcharge 0, pourboire 5.
const receipt = (over: Record<string, unknown> = {}) => ({
  receipt_number: "1-1001", receipt_type: "SALE", created_at: "2026-11-14T15:30:00.000Z", receipt_date: "2026-11-14T15:30:00.000Z",
  cancelled_at: null, dining_option: "Dine in", total_discount: 10, surcharge: 0, tip: 5,
  // Lignes : 63 + 42 = 105 TTC ; après remise 95 TTC dont TVA 95 × 5/105 = 4.52 ; payé 95 + 5 de pourboire.
  total_tax: 4.52, total_money: 100,
  total_taxes: [{ type: "INCLUDED", rate: 5, money_amount: 4.52 }],
  line_items: [{ gross_total_money: 63, total_money: 57 }, { gross_total_money: 42, total_money: 38 }],
  ...over,
});
const ctx = { client_id: "c1", account: "m1", timeZone: "Asia/Dubai" };

describe("Loyverse : jeton collé", () => {
  it("nettoyé (espaces, guillemets, Bearer) ; refusé s'il n'en a pas la forme", () => {
    expect(cleanToken("  Bearer fMYgxHEYtcyT8cvtvgi1Za5DRs4vArSyvydlnd9f ")).toBe("fMYgxHEYtcyT8cvtvgi1Za5DRs4vArSyvydlnd9f");
    expect(cleanToken("\"fMYgxHEYtcyT8cvtvgi1Za5DRs4vArSyvydlnd9f\"")).toBe("fMYgxHEYtcyT8cvtvgi1Za5DRs4vArSyvydlnd9f");
    expect(cleanToken("mon mot de passe")).toBeNull();
    expect(cleanToken("court")).toBeNull();
    expect(cleanToken(null)).toBeNull();
  });
});

describe("Loyverse : fuseau et mode de service", () => {
  it("fuseau tiré du pays du compte", () => {
    expect(timeZoneFor("AE")).toBe("Asia/Dubai");
    expect(timeZoneFor("hk")).toBe("Asia/Hong_Kong");
    expect(timeZoneFor("ZZ", "Europe/Paris")).toBe("Europe/Paris");
  });
  it("libellés libres → livraison, sur place, à emporter", () => {
    expect(orderType("Delivery")).toBe("delivery");
    expect(orderType("Talabat")).toBe("delivery");
    expect(orderType("外賣")).toBe("delivery");
    expect(orderType("Dine in")).toBe("dine_in");
    expect(orderType("Sur place")).toBe("dine_in");
    expect(orderType("Take away")).toBe("take_away");
    expect(orderType("")).toBeNull();
  });
});

describe("Loyverse : montants d'un reçu", () => {
  it("CA net HT = payé − pourboire − taxes ; même résultat par les lignes", () => {
    expect(receiptNet(receipt())).toBe(90.48);
    expect(checkReceipt(receipt())).toBe("ok");
  });
  it("taxe ajoutée (prix HT) : contrôle toujours bon", () => {
    const r = receipt({ total_taxes: [{ type: "ADDED", money_amount: 4.75 }], total_tax: 4.75, total_money: 104.75, tip: 5 }); // 105 − 10 = 95 HT + 4.75
    expect(receiptNet(r)).toBe(95);
    expect(checkReceipt(r)).toBe("ok");
  });
  it("écart signalé ; reçu sans lignes à part", () => {
    expect(checkReceipt(receipt({ total_money: 130 }))).toBe("ecart");
    expect(checkReceipt(receipt({ line_items: [] }))).toBe("sans_lignes");
  });
});

describe("Loyverse : reçus rangés puis mois", () => {
  it("vente, remboursement, annulation ; reçu de 1 h du matin rattaché à la veille", () => {
    const sale = receiptToRow(receipt(), ctx)!;
    expect(sale).toMatchObject({ source: "loyverse_api", sale_id: "1-1001", business_date: "2026-11-14", status: "COMPLETED", order_type: "dine_in",
      net_sales: 90.48, discount: 10, tax: 4.52, tips: 5, total: 95, party_size: null });
    // 21:30 UTC = 1 h 30 à Dubaï le 15 → journée du 14.
    expect(receiptToRow(receipt({ receipt_date: "2026-11-14T21:30:00.000Z" }), ctx)!.business_date).toBe("2026-11-14");
    expect(receiptToRow(receipt({ receipt_type: "REFUND", receipt_number: "1-1002" }), ctx)!.status).toBe("REFUND");
    expect(receiptToRow(receipt({ cancelled_at: "2026-11-14T16:00:00.000Z" }), ctx)!.status).toBe("VOIDED");
    expect(receiptToRow(receipt({ receipt_number: "" }), ctx)).toBeNull();
  });
  it("mois : remboursement déduit, annulation à part, livraison, jours d'ouverture", () => {
    const rows = [
      receiptToRow(receipt(), ctx)!,
      receiptToRow(receipt({ receipt_number: "1-1002", dining_option: "Delivery", receipt_date: "2026-11-20T10:00:00.000Z" }), ctx)!,
      receiptToRow(receipt({ receipt_number: "1-1003", receipt_type: "REFUND", dining_option: "Delivery", receipt_date: "2026-11-21T10:00:00.000Z" }), ctx)!,
      receiptToRow(receipt({ receipt_number: "1-1004", cancelled_at: "2026-11-22T10:00:00.000Z", receipt_date: "2026-11-22T09:00:00.000Z" }), ctx)!,
    ];
    const m = aggregatePosSales(rows)["2026-11-01"];
    expect(m).toMatchObject({ net_sales: 90.48, orders: 2, voids: 90.48, delivery_sales: 0, open_days: 2, discounts: 20 });
  });
});

describe("Loyverse : reprise de lecture", () => {
  it("première passe depuis 13 mois, puis reçus modifiés depuis la passe précédente ; page suivante gardée", () => {
    expect(receiptsQuery({}, "2025-11-01")).toEqual({ limit: "250", created_at_min: "2025-11-01T00:00:00.000Z" });
    expect(receiptsQuery({ since: "2026-12-06T08:00:00.000Z", page: "abc" }, "2025-11-01")).toEqual({ limit: "250", updated_at_min: "2026-12-06T08:00:00.000Z", cursor: "abc" });
    const now = Date.parse("2026-12-06T10:00:00.000Z");
    const mid = nextCursor({}, now, "p2");
    expect(mid).toEqual({ since: null, page: "p2", pass_started: "2026-12-06T09:55:00.000Z" });
    expect(nextCursor(mid, now + 60_000, null)).toEqual({ since: "2026-12-06T09:55:00.000Z", page: null, pass_started: null });
  });
});
