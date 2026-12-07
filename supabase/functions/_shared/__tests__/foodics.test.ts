import { describe, expect, it } from "vitest";
import { aggregateByMonth, foodicsAuthorizeUrl, foodicsFacts, foodicsWindow, rowDay } from "../foodics";

// Lignes au format du rapport Foodics « sales-by-order-type » groupé par jour (type de commande × jour).
const rows = [
  { order_type: 1, day_date: "2026-10-01", net_sales: 1000, net_sales_with_tax: 1050, taxes: 50, discount_amount: 80, void_amount: 20, guest_count: 40, order_count: 25 },
  { order_type: 3, day_date: "2026-10-01", net_sales: 300, net_sales_with_tax: 315, taxes: 15, discount_amount: 0, void_amount: 0, guest_count: 0, order_count: 10 },
  { order_type: 1, day_date: "2026-10-02", net_sales: 500.5, net_sales_with_tax: 525.58, taxes: 25.03, discount_amount: 10, void_amount: 0, guest_count: 20, order_count: 12 },
  { order_type: 2, day_date: "2026-10-03", net_sales: 0, net_sales_with_tax: 0, taxes: 0, discount_amount: 0, void_amount: 0, guest_count: 0, order_count: 0 },
  { order_type: 1, day_date: "2026-11-05 00:00:00", net_sales: 200, net_sales_with_tax: 210, taxes: 10, discount_amount: 0, void_amount: 0, guest_count: 0, order_count: 4 },
];

describe("Foodics : lecture du rapport des ventes", () => {
  it("date du groupe jour, quel que soit le nom du champ", () => {
    expect(rowDay({ day_date: "2026-10-01" })).toBe("2026-10-01");
    expect(rowDay({ date: "2026-10-01 00:00:00" })).toBe("2026-10-01");
    expect(rowDay({ business_date: "2026-10-01" })).toBe("2026-10-01");
    expect(rowDay({ order_type: 1 })).toBeNull();
  });

  it("agrège par mois : CA net, livraison, couverts sur place, jours d'ouverture", () => {
    const m = aggregateByMonth(rows);
    expect(Object.keys(m).sort()).toEqual(["2026-10-01", "2026-11-01"]);
    expect(m["2026-10-01"]).toMatchObject({ net_sales: 1800.5, net_sales_with_tax: 1890.58, taxes: 90.03, discounts: 90, voids: 20,
      delivery_sales: 300, dine_in_guests: 60, orders: 47, open_days: 2 }); // le 3 octobre (0 commande) ne compte pas
    expect(m["2026-11-01"]).toMatchObject({ net_sales: 200, dine_in_guests: 0, open_days: 1 });
  });

  it("faits du registre : ventes brutes HT = CA net + remises, pas de couverts à 0, conversion de devise", () => {
    const facts = foodicsFacts(aggregateByMonth(rows), { client_id: "c1", business: "B01", factor: 2 });
    const oct = Object.fromEntries(facts.filter((f) => f.period === "2026-10-01").map((f) => [f.concept, f.amount]));
    expect(oct).toEqual({ ca: 3601, discounts: 180, gross_sales: 3781, comps: 40, delivery_sales: 600, covers: 60, open_days: 2,
      _sales_ttc: 3781.16, _taxes_collected: 180.06 });
    const nov = facts.filter((f) => f.period === "2026-11-01").map((f) => f.concept);
    expect(nov).not.toContain("covers"); // couverts non saisis en caisse
    expect(nov).not.toContain("delivery_sales");
    const f = facts[0];
    expect(f).toMatchObject({ source: "foodics_api", source_doc: "foodics:B01", exclusive: true, priority: 110, file_id: null, role: "revenue" });
    expect(f.dedup_key).toBe(`c1|foodics_api|foodics:B01|${f.concept}|${f.period}`);
  });

  it("mois sans activité : aucun fait", () => {
    const facts = foodicsFacts(aggregateByMonth([{ order_type: 1, day_date: "2026-09-10", net_sales: 0, order_count: 0 }]), { client_id: "c1", business: "B01" });
    expect(facts).toEqual([]);
  });
});

describe("Foodics : fenêtre de lecture et autorisation", () => {
  const now = new Date("2026-12-06T10:00:00Z");
  it("première synchro : 13 mois d'historique ; ensuite les 3 derniers mois au moins", () => {
    expect(foodicsWindow(now, null)).toEqual({ from: "2025-11-01", to: "2026-12-06" });
    expect(foodicsWindow(now, "2026-12-01T08:00:00Z")).toEqual({ from: "2026-10-01", to: "2026-12-06" });
    expect(foodicsWindow(now, "2026-12-01T08:00:00Z", "2026-01-01")).toEqual({ from: "2026-01-01", to: "2026-12-06" });
    expect(foodicsWindow(now, "2026-12-01T08:00:00Z", "2026-01-15")).toEqual({ from: "2026-01-01", to: "2026-12-06" }); // mois entier
    expect(foodicsWindow(now, "2026-12-01T08:00:00Z", "n'importe quoi")).toEqual({ from: "2026-10-01", to: "2026-12-06" });
  });
  it("dernière synchro ancienne : les mois du milieu sont relus, jamais plus de 13 mois", () => {
    expect(foodicsWindow(now, "2026-06-15T10:00:00Z")).toEqual({ from: "2026-06-01", to: "2026-12-06" });
    expect(foodicsWindow(now, "2024-03-01T10:00:00Z")).toEqual({ from: "2025-11-01", to: "2026-12-06" });
    expect(foodicsWindow(now, "pas une date")).toEqual({ from: "2025-11-01", to: "2026-12-06" });
  });
  it("adresse d'autorisation selon l'environnement", () => {
    expect(foodicsAuthorizeUrl("production", "abc", "s 1")).toBe("https://console.foodics.com/authorize?client_id=abc&state=s%201");
    expect(foodicsAuthorizeUrl("sandbox", "abc", "s")).toBe("https://console-sandbox.foodics.com/authorize?client_id=abc&state=s");
  });
});
