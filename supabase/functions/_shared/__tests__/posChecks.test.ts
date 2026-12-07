import { describe, expect, it } from "vitest";
import { chosenSites, mergeMonthChecks, monthChecks } from "../posFacts";
import { saleToRow } from "../eats365";
import { receiptToRow } from "../loyverse";

const row = (sale_id: string, business_date: string, read_check: string | null, status = "COMPLETED") => ({ sale_id, business_date, status, read_check });

describe("contrôle des tickets mois par mois (C10)", () => {
  it("compte les tickets contrôlés, les écarts et garde 5 exemples au plus", () => {
    const rows = [
      row("a1", "2026-10-02", "ok"), row("a2", "2026-10-03", "tips"), row("a3", "2026-10-04", "ecart"),
      ...Array.from({ length: 6 }, (_, i) => row(`e${i}`, "2026-11-0" + (i + 1), "ecart")),
      row("s1", "2026-11-09", "sans_lignes"),
      row("v1", "2026-10-05", "ecart", "VOIDED"),       // annulé : hors CA, hors contrôle
      row("r1", "2026-10-06", "ok", "REFUND"),           // remboursement : contrôlé
      row("old", "2026-10-07", null),                    // lu avant le contrôle : ignoré
    ];
    const c = monthChecks(rows);
    expect(c["2026-10-01"]).toEqual({ lus: 4, ecarts: 1, sans_lignes: 0, exemples: ["a3"] });
    expect(c["2026-11-01"].lus).toBe(7);
    expect(c["2026-11-01"].ecarts).toBe(6);
    expect(c["2026-11-01"].sans_lignes).toBe(1);
    expect(c["2026-11-01"].exemples).toHaveLength(5);
  });

  it("garde les mois non recalculés, remplace les recalculés, oublie les mois sortis de la fenêtre", () => {
    const prev = {
      "2025-09-01": { lus: 3, ecarts: 0, sans_lignes: 0, exemples: [] },
      "2026-10-01": { lus: 10, ecarts: 2, sans_lignes: 0, exemples: ["x"] },
      "2026-11-01": { lus: 5, ecarts: 1, sans_lignes: 0, exemples: ["y"] },
    };
    const fresh = { "2026-11-01": { lus: 8, ecarts: 0, sans_lignes: 0, exemples: [] } };
    const out = mergeMonthChecks(prev, ["2026-11-01", "2026-12-01"], fresh, "2025-11-01");
    expect(Object.keys(out)).toEqual(["2026-10-01", "2026-11-01"]);
    expect(out["2026-11-01"].ecarts).toBe(0);
    expect(mergeMonthChecks(null, [], {}, "2025-11-01")).toEqual({});
  });

  it("chaque ticket rangé porte son contrôle de lecture", () => {
    const ctx = { client_id: "c", account: "R1", timeZone: "Asia/Hong_Kong", dayStart: 240 };
    const sale = { id: "s1", created_at: Date.parse("2026-10-05T06:00:00Z"), status: "COMPLETED", sub_total: 100, total_discount: 0,
      total_service_charge: 10, total_tax: 0, rounding_difference: 0, total_tips: 0, total_price: 115 };
    expect(saleToRow(sale, ctx)!.read_check).toBe("ecart");
    expect(saleToRow({ ...sale, total_price: 110 }, ctx)!.read_check).toBe("ok");
    const receipt = { receipt_number: "1-1001", receipt_date: "2026-10-05T06:00:00Z", receipt_type: "SALE", total_money: 50, total_tax: 0, tip: 0, line_items: [] };
    expect(receiptToRow(receipt, { client_id: "c", account: "L" })!.read_check).toBe("sans_lignes");
  });
});

describe("sites d'une caisse (C9)", () => {
  const stores = [{ id: "st1", name: "Marina" }, { id: "st2", name: "JBR" }, { id: "st3", name: "Mall" }];
  it("tous par défaut ; seuls les magasins encore connus comptent ; tout coché = tous", () => {
    expect(chosenSites(undefined, stores)).toBeNull();
    expect(chosenSites(null, stores)).toBeNull();
    expect(chosenSites([], stores)).toBeNull();
    expect(chosenSites(["st2", "st1", "st2"], stores)).toEqual(["st1", "st2"]);
    expect(chosenSites(["st1", "st2", "st3"], stores)).toBeNull();
    expect(chosenSites(["disparu"], stores)).toBeNull();
    expect(chosenSites(["st3", "disparu"], stores)).toEqual(["st3"]);
  });
  it("chaque reçu Loyverse porte son magasin", () => {
    const receipt = { receipt_number: "1-1002", receipt_date: "2026-10-05T06:00:00Z", receipt_type: "SALE", store_id: "st2", total_money: 50, total_tax: 0, tip: 0, line_items: [] };
    expect(receiptToRow(receipt, { client_id: "c", account: "L" })!.site).toBe("st2");
    expect(receiptToRow({ ...receipt, store_id: undefined }, { client_id: "c", account: "L" })!.site).toBeNull();
  });
});
