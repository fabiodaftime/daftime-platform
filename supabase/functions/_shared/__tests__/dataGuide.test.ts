import { describe, expect, it } from "vitest";
import { currentStep, filesSinceRead, monthGuide, monthKinds, sectorCoverage, unclassified, type GuideInput } from "../dataGuide";

const f = (id: string, kind: string | null, o: Record<string, unknown> = {}) =>
  ({ id, original_name: `${id}.pdf`, created_at: "2026-12-01T10:00:00Z", detected: kind ? { kind, recognized: true } : null, ...o });

const base: GuideInput = { activity: "restaurant", files: [], hasKinds: true, requests: [], sd: null, missingCount: 0,
  isTemplate: true, validated: false, blocking: [], gaps: [], pendingEdits: 0 };

describe("sectorCoverage", () => {
  it("dit, par grand poste, si la pièce de référence est là, une pièce de repli, ou rien", () => {
    const cov = sectorCoverage("restaurant", ["pos", "purchases", "bank"])!;
    const by = Object.fromEntries(cov.map((c) => [c.key, c]));
    expect(by.sales.state).toBe("ok");
    expect(by.food).toMatchObject({ state: "partial", from: "Achats et frais généraux", best: "Inventaire" });
    expect(by.staff.state).toBe("partial"); // la banque peut donner la paie, en dernier recours
    expect(by.cash.state).toBe("ok");
    expect(by.energy.state).toBe("partial");
  });
  it("n'existe que pour les secteurs dotés d'une table des sources", () => {
    expect(sectorCoverage("ecommerce", ["bank"])).toBeNull();
  });
});

describe("pièces du mois", () => {
  it("écarte les pièces ignorées et les documents de référence des natures du mois", () => {
    expect(monthKinds([f("a", "pos"), f("b", "reference"), f("c", "bank", { doc_role: "ignore" })])).toEqual(["pos"]);
  });
  it("repère les pièces sans nature, et celles arrivées après la lecture", () => {
    expect(unclassified([f("a", "pos"), f("b", null), f("c", null, { doc_role: "ignore" })], true).map((x) => x.id)).toEqual(["b"]);
    expect(filesSinceRead([f("a", "pos"), f("b", "bank", { updated_at: "2026-12-03T00:00:00Z" })], "2026-12-02T00:00:00Z").map((x) => x.id)).toEqual(["b"]);
    expect(filesSinceRead([f("a", "pos")], null)).toEqual([]);
  });
});

describe("monthGuide", () => {
  it("mois vide : tout est à faire, en commençant par le dépôt", () => {
    const s = monthGuide(base);
    expect(s.map((x) => x.state)).toEqual(["todo", "todo", "todo", "todo"]);
    expect(currentStep(s)?.key).toBe("gather");
  });

  it("signale les pièces essentielles absentes et les demandes au client non reçues", () => {
    const s = monthGuide({ ...base, files: [f("a", "pos")], requests: [{ required: true, status: "attendu", label: "Paie" }, { required: false, status: "attendu" }] });
    expect(s[0].state).toBe("warn");
    expect(s[0].detail).toContain("coût matière");
    expect(s[0].detail).toContain("1 pièce demandée");
  });

  it("à classer avant de lire", () => {
    const s = monthGuide({ ...base, files: [f("a", "pos"), f("b", "inventory"), f("c", "payroll"), f("d", "bank"), f("x", null)] });
    expect(s[0].state).toBe("done");
    expect(s[1].state).toBe("todo");
    expect(currentStep(s)?.key).toBe("classify");
  });

  it("lecture à relancer si une pièce est arrivée depuis ; puis questions ; puis validation", () => {
    const files = [f("a", "pos"), f("b", "inventory"), f("c", "payroll"), f("d", "bank", { created_at: "2026-12-05T00:00:00Z" })];
    expect(monthGuide({ ...base, files, sd: { created_at: "2026-12-04T00:00:00Z" } })[2].state).toBe("warn");
    const read = { ...base, files, sd: { created_at: "2026-12-06T00:00:00Z" } };
    expect(monthGuide({ ...read, missingCount: 2 })[2].detail).toContain("2 questions");
    const ok = monthGuide(read);
    expect(ok[2].state).toBe("done");
    expect(currentStep(ok)?.key).toBe("review");
    expect(monthGuide({ ...read, pendingEdits: 1 })[3].state).toBe("warn");
    expect(monthGuide({ ...read, blocking: ["Champ clé introuvable : CA"] })[3].state).toBe("blocked");
    expect(currentStep(monthGuide({ ...read, validated: true }))).toBeNull();
  });

  it("dossier sans modèle : pas de validation à faire", () => {
    const s = monthGuide({ ...base, activity: "ecommerce", hasKinds: false, isTemplate: false, files: [f("a", null, { detected: { recognized: true } })], sd: { created_at: "2026-12-06T00:00:00Z" } });
    expect(s.map((x) => x.state)).toEqual(["done", "done", "done", "done"]);
  });
});
