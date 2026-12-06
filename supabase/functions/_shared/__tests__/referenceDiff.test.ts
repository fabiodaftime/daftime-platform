// @vitest-environment node
// Cas de test réel : la relecture d'un mois figé comparée à sa version de référence.
import { describe, expect, it } from "vitest";
import { diffSummary, referenceDiff, sameValue } from "../referenceDiff.ts";

const R = (id: string, value: number | string | null, o: Record<string, unknown> = {}) => ({ id, label: id.toUpperCase(), value, unit: "EUR", ...o });
const piece = { confidence: "parsed", trace: [{ src: "ventes.csv — total" }] };
const ref = {
  sections: [
    { rows: [R("ca", 347_320.82, piece), R("cogs", 116_752.7, { confidence: "estimated" }), R("orders", 4_282, { unit: "", ...piece })] },
    { rows: [R("cm1", 230_568.12, { derived: true }), R("cash_end", 139_675, { confidence: "manual" }), R("vide", null), R("note", "ok")] },
  ],
  controls: [{ id: "cash", label: "Trésorerie", status: "ecart" }, { id: "vat", label: "TVA", status: "ok" }],
  reliability: { score: 85 },
};
const clone = () => JSON.parse(JSON.stringify(ref)) as typeof ref;

describe("comparaison à la version de référence", () => {
  it("une relecture qui ne change rien sort identique", () => {
    const d = referenceDiff(ref, clone());
    expect(d).toMatchObject({ figures: 6, same: 6, identical: true, changed: [], removed: [], added: [], proof: [], controls: [] });
    expect(diffSummary(d)).toBe("identique : 6 chiffres sur 6, contrôles et indice de fiabilité inchangés");
  });
  it("tolère le centime, pas plus", () => {
    expect(sameValue(100, 100.004)).toBe(true);
    expect(sameValue(100, 100.02)).toBe(false);
    expect(sameValue("ok", "ok")).toBe(true);
    expect(sameValue(1, "1")).toBe(false);
  });
  it("liste les chiffres modifiés, disparus et nouveaux", () => {
    const now = clone();
    now.sections[0].rows[1].value = 120_000;                        // cogs modifié
    now.sections[1].rows = now.sections[1].rows.filter((r) => r.id !== "cash_end");   // disparu
    now.sections[1].rows.push(R("shipping_cost", 25_802.91, piece) as never);          // nouveau
    (now.sections[1].rows.find((r) => r.id === "vide") as { value: unknown }).value = 12; // vide dans la référence, rempli ici
    const d = referenceDiff(ref, now);
    expect(d.changed).toEqual([{ id: "cogs", label: "COGS", before: 116_752.7, after: 120_000 }]);
    expect(d.removed).toEqual([{ id: "cash_end", label: "CASH_END", before: 139_675, after: null }]);
    expect(d.added.map((a) => a.id).sort()).toEqual(["shipping_cost", "vide"]);
    expect(d.same).toBe(4);
    expect(d.identical).toBe(false);
  });
  it("voit un niveau de preuve qui change à valeur égale, un contrôle qui bascule et l'indice de fiabilité", () => {
    const now = clone();
    (now.sections[0].rows[1] as Record<string, unknown>).confidence = "parsed";
    (now.sections[0].rows[1] as Record<string, unknown>).trace = [{ src: "cogs.csv — total" }];
    now.controls = [{ id: "cash", label: "Trésorerie", status: "ok" }, { id: "psp", label: "Versements", status: "ecart" }];
    now.reliability.score = 90;
    const d = referenceDiff(ref, now);
    expect(d.changed).toEqual([]);
    expect(d.proof).toEqual([{ id: "cogs", label: "COGS", before: "estimé", after: "une pièce" }]);
    expect(d.controls).toEqual([
      { id: "cash", label: "Trésorerie", before: "ecart", after: "ok" },
      { id: "vat", label: "TVA", before: "ok", after: "absent" },
      { id: "psp", label: "Versements", before: "absent", after: "ecart" },
    ]);
    expect(diffSummary(d)).toBe("écarts : 6 chiffres identiques sur 6, 1 niveau(x) de preuve changé(s), 3 contrôle(s) changé(s), indice de fiabilité 85 → 90");
  });
  it("écarte les écarts connus de la comparaison, et le dit", () => {
    const now = clone();
    now.sections[0].rows = now.sections[0].rows.filter((r) => r.id !== "orders");
    expect(referenceDiff(ref, now).removed.map((x) => x.id)).toEqual(["orders"]);
    const d = referenceDiff(ref, now, ["orders"]);
    expect(d).toMatchObject({ figures: 5, same: 5, identical: true, ignored: ["orders"] });
    expect(diffSummary(d)).toBe("identique : 5 chiffres sur 5, contrôles et indice de fiabilité inchangés (1 écart(s) connu(s) non comparé(s))");
  });
  it("ne plante pas sur une version vide", () => {
    expect(referenceDiff(null, null)).toMatchObject({ figures: 0, same: 0, identical: true });
  });
});
