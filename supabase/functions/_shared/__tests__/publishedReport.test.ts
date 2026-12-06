import { describe, expect, it } from "vitest";
import { latestPerPeriod, otherPublished } from "../publishedReport.ts";

describe("rapport vu par le client", () => {
  it("garde, par mois, la version publiée la plus récente", () => {
    const rows = [
      { period: "2026-08-01", version: 9 }, { period: "2026-08-01", version: 15 }, { period: "2026-08-01", version: 14 },
      { period: "2026-07-01", version: 2 },
    ];
    expect(latestPerPeriod(rows)).toEqual([{ period: "2026-08-01", version: 15 }, { period: "2026-07-01", version: 2 }]);
  });

  it("trie du mois le plus récent au plus ancien, quel que soit l'ordre d'arrivée", () => {
    const rows = [{ period: "2026-06-01", version: 1 }, { period: "2026-08-01", version: 1 }, { period: "2026-07-01", version: 3 }];
    expect(latestPerPeriod(rows).map((r) => r.period)).toEqual(["2026-08-01", "2026-07-01", "2026-06-01"]);
  });

  it("ne renvoie rien sans rapport publié", () => {
    expect(latestPerPeriod([])).toEqual([]);
    expect(latestPerPeriod(null)).toEqual([]);
  });

  it("liste les autres versions publiées du mois, sans la version courante ni les brouillons", () => {
    const rows = [
      { id: "a", status: "publie" }, { id: "b", status: "publie" }, { id: "c", status: "draft_ia" }, { id: "d", status: "valide" },
    ];
    expect(otherPublished(rows, "b").map((r) => r.id)).toEqual(["a"]);
    expect(otherPublished(rows, "c").map((r) => r.id)).toEqual(["a", "b"]);
    expect(otherPublished(rows, null).map((r) => r.id)).toEqual(["a", "b"]);
  });
});
