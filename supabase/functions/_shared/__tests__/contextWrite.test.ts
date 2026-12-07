// @vitest-environment node
// Fiche de contexte : chaque écriture ne réécrit que sa clé, calculée sur la fiche relue juste avant ; si une autre
// écriture passe entre-temps, la base refuse (PT409) et l'écrivain relit puis recalcule.
import { describe, expect, it } from "vitest";
import { setKeys, writeContext, type Ctx } from "../contextWrite.ts";
import { StaleVersionError } from "../versioning.ts";

/** Base simulée : une fiche courante, et context_write qui applique les opérations comme la fonction SQL. */
function fakeDb(initial: Ctx, opts: { interleave?: (n: number) => Ctx | null } = {}) {
  let cur = { id: "v1", version: 1, data: initial };
  let rpcCalls = 0;
  const reads: string[] = [];
  const db = {
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => { reads.push(cur.id); return { data: { id: cur.id, data: cur.data }, error: null }; } }) }) }) }),
    rpc: async (_fn: string, a: Record<string, unknown>) => {
      rpcCalls++;
      // Une autre écriture passe entre la relecture et l'écriture (rpcCalls-ième fois).
      const other = opts.interleave?.(rpcCalls);
      if (other) cur = { id: `v${cur.version + 1}`, version: cur.version + 1, data: { ...cur.data, ...other } };
      if (a._check_current && a._expected_current !== cur.id) return { data: null, error: { message: "La fiche de contexte a changé", code: "PT409", details: cur.id } };
      const data = JSON.parse(JSON.stringify(cur.data)) as Ctx;
      for (const op of a._ops as { path: string[]; value?: unknown; append?: unknown; delete?: boolean; drop?: Ctx; keep?: number }[]) {
        let o = data as Record<string, unknown>;
        for (const k of op.path.slice(0, -1)) o = (o[k] = (o[k] && typeof o[k] === "object" ? o[k] : {})) as Record<string, unknown>;
        const last = op.path[op.path.length - 1];
        if (op.delete) delete o[last];
        else if ("append" in op) {
          let arr = (Array.isArray(o[last]) ? o[last] : []) as Ctx[];
          if (op.drop) arr = arr.filter((e) => !Object.entries(op.drop!).every(([k, v]) => e[k] === v));
          arr = [...arr, op.append as Ctx];
          o[last] = op.keep ? arr.slice(-op.keep) : arr;
        } else o[last] = op.value;
      }
      cur = { id: `v${cur.version + 1}`, version: cur.version + 1, data };
      return { data: { ...cur }, error: null };
    },
  };
  return { db, state: () => cur, reads, rpcCount: () => rpcCalls };
}

describe("écriture d'une clé de la fiche de contexte", () => {
  it("n'écrit que sa clé : le reste de la fiche reste tel quel", async () => {
    const f = fakeDb({ summary: "Bistrot", bank_rules: [{ match: "metro", category: "stock" }], custom_ratios: [] });
    const saved = await writeContext(f.db, "c1", () => [{ path: ["custom_ratios"], value: [{ id: "r1" }] }], { createdBy: "u1" });
    expect(saved?.version).toBe(2);
    expect(f.state().data).toEqual({ summary: "Bistrot", bank_rules: [{ match: "metro", category: "stock" }], custom_ratios: [{ id: "r1" }] });
  });

  it("deux écritures proches ne s'effacent plus : la seconde relit la fiche et recalcule sa valeur", async () => {
    // Pendant la qualification IA des débits, l'équipe valide une règle : la fiche passe en v2 avant l'écriture du moteur.
    const f = fakeDb({ bank_rules: [{ match: "metro", category: "stock" }] }, {
      interleave: (n) => (n === 1 ? { bank_rules: [{ match: "metro", category: "stock" }, { match: "loyer sci", category: "other", source: "staff" }] } : null),
    });
    let builds = 0;
    await writeContext(f.db, "c1", (fresh) => {
      builds++;
      const rules = (fresh.bank_rules as Ctx[]) ?? [];
      return setKeys({ bank_rules: [...rules, { match: "uber eats", category: "other", source: "ia" }] });
    });
    expect(builds).toBe(2);
    expect((f.state().data.bank_rules as Ctx[]).map((r) => r.match)).toEqual(["metro", "loyer sci", "uber eats"]);
    expect(f.reads).toEqual(["v1", "v2"]);
  });

  it("ajoute une source à la liste, retire l'ancienne du même type et garde les dernières", async () => {
    const f = fakeDb({ context_sources: [{ type: "site", label: "a" }, { type: "document", label: "b" }] });
    await writeContext(f.db, "c1", () => [{ path: ["site"], value: { url: "x" } }, { path: ["context_sources"], append: { type: "site", label: "c" }, drop: { type: "site" } }]);
    expect(f.state().data.context_sources).toEqual([{ type: "document", label: "b" }, { type: "site", label: "c" }]);
    await writeContext(f.db, "c1", () => [{ path: ["context_sources"], append: { type: "call", label: "d" }, keep: 2 }]);
    expect(f.state().data.context_sources).toEqual([{ type: "site", label: "c" }, { type: "call", label: "d" }]);
  });

  it("écrit une note par mois sans toucher aux autres mois", async () => {
    const f = fakeDb({ dashboard_tailoring: { "2026-09-01": { source: "consigne" } } });
    await writeContext(f.db, "c1", () => [{ path: ["dashboard_tailoring", "2026-10-01"], value: { source: "appel" } }]);
    expect(f.state().data.dashboard_tailoring).toEqual({ "2026-09-01": { source: "consigne" }, "2026-10-01": { source: "appel" } });
  });

  it("sans opération, rien n'est écrit", async () => {
    const f = fakeDb({ a: 1 });
    expect(await writeContext(f.db, "c1", () => [])).toBeNull();
    expect(await writeContext(f.db, "c1", () => null)).toBeNull();
    expect(f.rpcCount()).toBe(0);
  });

  it("abandonne après cinq refus de suite, en le disant", async () => {
    const f = fakeDb({ a: 1 }, { interleave: () => ({ b: Math.random() }) });
    await expect(writeContext(f.db, "c1", () => setKeys({ a: 2 }))).rejects.toBeInstanceOf(StaleVersionError);
    expect(f.rpcCount()).toBe(5);
  });

  it("une autre erreur de la base remonte telle quelle", async () => {
    const db = { from: fakeDb({}).db.from, rpc: async () => ({ data: null, error: { message: "permission denied", code: "42501" } }) };
    await expect(writeContext(db, "c1", () => setKeys({ a: 1 }))).rejects.toThrow(/fiche de contexte : permission denied/);
  });
});
