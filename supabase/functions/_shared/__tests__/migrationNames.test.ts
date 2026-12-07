// @vitest-environment node
// Les migrations se rejouent dans l'ordre de leur horodatage (CLI Supabase : `<AAAAMMJJHHMMSS>_<nom>.sql`).
// Un fichier sans horodatage est ignoré par l'outil, et toute reconstruction de la base échoue plus loin
// (constat C50 de l'audit du 7 déc. 2026 : phase35 à phase44, horodatées depuis).
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = readdirSync(new URL("../../../migrations/", import.meta.url)).filter((f) => f.endsWith(".sql"));

describe("migrations", () => {
  it("chaque fichier porte un horodatage que l'outil Supabase sait rejouer", () => {
    expect(files.filter((f) => !/^\d{14}_[^\s/]+\.sql$/.test(f))).toEqual([]);
  });
  it("deux migrations n'ont jamais le même horodatage", () => {
    const seen = new Map<string, string>();
    const twice = files.filter((f) => { const v = f.slice(0, 14); if (seen.has(v)) return true; seen.set(v, f); return false; });
    expect(twice).toEqual([]);
  });
  it("les phases de la plateforme se suivent dans l'ordre de leur numéro", () => {
    const phases = files.map((f) => ({ f, n: Number(/_phase(\d+)/.exec(f)?.[1]) })).filter((x) => Number.isFinite(x.n));
    const sorted = [...phases].sort((a, b) => (a.f < b.f ? -1 : 1)).map((x) => x.n);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i], `phase ${sorted[i]} rangée après la phase ${sorted[i - 1]}`).toBeGreaterThanOrEqual(sorted[i - 1]);
  });
});
