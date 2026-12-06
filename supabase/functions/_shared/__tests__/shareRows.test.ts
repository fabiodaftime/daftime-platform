// @vitest-environment node
import { describe, expect, it } from "vitest";
import { shareRows } from "../dashboardRender.ts";

// Répartition « où part chaque 100 de CA » de septembre (Le Pavillon Démo) : 8 charges + le résultat = 9 segments.
const sept = [
  { label: "Matières", value: 441_000 }, { label: "Personnel", value: 472_000 }, { label: "Loyer & charges d'occupation", value: 232_000 },
  { label: "Commissions de livraison", value: 25_900 }, { label: "Frais de paiement", value: 21_800 }, { label: "Énergie", value: 36_000 },
  { label: "Marketing", value: 15_000 }, { label: "Autres charges", value: 60_000 }, { label: "Ce qu'il te reste (résultat d'exploitation)", value: 148_300 },
];

describe("parts d'un tout limitées à 8 segments", () => {
  it("garde le total : les plus petits postes sont regroupés, rien n'est coupé", () => {
    const rows = shareRows(sept);
    expect(rows).toHaveLength(8);
    const total = rows.reduce((s, r) => s + r.value, 0);
    expect(total).toBe(1_452_000);
    const food = rows.find((r) => r.label === "Matières")!;
    expect(Math.round((food.value / total) * 1000) / 10).toBe(30.4); // et non 33,8 % (part des charges)
    expect(rows.some((r) => r.label.startsWith("Ce qu'il te reste"))).toBe(true);
    expect(rows[7].label).toBe("Autres petits postes (frais de paiement, marketing)");
    expect(rows[7].value).toBe(36_800);
  });
  it("8 segments ou moins : inchangé", () => {
    expect(shareRows(sept.slice(0, 8))).toEqual(sept.slice(0, 8));
  });
});
