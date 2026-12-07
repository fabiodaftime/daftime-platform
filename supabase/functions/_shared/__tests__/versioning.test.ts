// @vitest-environment node
// Éditions d'un dashboard : un statut déjà validé ne survit jamais à une modification (repasse en revue).
import { describe, expect, it } from "vitest";
import { insertVersion, revalidationNotice, StaleVersionError, statusAfterEdit, versionInsert } from "../versioning.ts";

describe("statut après édition", () => {
  it("un rapport publié, validé ou en supervision repasse en revue", () => {
    for (const s of ["publie", "valide", "supervision"]) expect(statusAfterEdit(s)).toEqual({ status: "revue", revalidate: true });
  });
  it("avant validation, le statut est conservé", () => {
    for (const s of ["a_traiter", "draft_ia", "revue"]) expect(statusAfterEdit(s)).toEqual({ status: s, revalidate: false });
  });
  it("statut absent : brouillon IA", () => {
    expect(statusAfterEdit(null)).toEqual({ status: "draft_ia", revalidate: false });
    expect(statusAfterEdit("")).toEqual({ status: "draft_ia", revalidate: false });
  });
  it("le conseiller est prévenu que le client ne voit plus le rapport", () => {
    expect(revalidationNotice("publie", true)).toMatch(/le client garde la version publiée/);
    expect(revalidationNotice("valide", true)).toMatch(/à revalider/);
    expect(revalidationNotice("draft_ia", false)).toBe("");
  });
});

// Client factice : la fonction SQL version_insert et la lecture de la version courante (garde-fou « plus pauvre »).
type Call = { fn: string; args: Record<string, unknown> };
function fakeDb(opts: { current?: Record<string, unknown>[]; errors?: ({ message: string; code?: string; details?: string } | null)[] } = {}) {
  const calls: Call[] = []; let reads = 0;
  const query = { select: () => query, eq: () => query, is: () => query, order: () => query, limit: () => query,
    maybeSingle: async () => ({ data: opts.current?.[Math.min(reads++, (opts.current?.length ?? 1) - 1)] ?? null, error: null }) };
  return {
    calls,
    from: () => query,
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      const err = opts.errors?.[calls.length - 1] ?? null;
      return err ? { data: null, error: err } : { data: { id: `v${calls.length}`, ...(args._row as object) }, error: null };
    },
  };
}

describe("versions atomiques (fonction SQL version_insert)", () => {
  it("une version simple passe par la fonction en base, courante, sans contrôle de la version vue", async () => {
    const db = fakeDb();
    const saved = await insertVersion(db as never, "contexts", { client_id: "c1" }, { data: { a: 1 } });
    expect(db.calls).toEqual([{ fn: "version_insert", args: { _table: "contexts", _key: { client_id: "c1" }, _row: { data: { a: 1 } },
      _make_current: true, _expected_current: null, _check_current: false } }]);
    expect(saved._demoted).toBe(false);
  });
  it("garde-fou « plus pauvre » : gardée pour la trace sans devenir courante", async () => {
    const db = fakeDb({ current: [{ id: "cur", data: { breakdowns: { a: 1, b: 2 } } }] });
    const saved = await insertVersion(db as never, "standardized_data", { client_id: "c1", period: "2026-11-01" }, { data: { breakdowns: { a: 1 } } },
      { demoteIfPoorer: () => true });
    expect(db.calls[0].args).toMatchObject({ _make_current: false, _check_current: false });
    expect(saved._demoted).toBe(true);
  });
  it("garde-fou : la version comparée doit être encore la courante au moment d'écrire", async () => {
    const db = fakeDb({ current: [{ id: "cur" }] });
    await insertVersion(db as never, "standardized_data", { client_id: "c1", period: "2026-11-01" }, { data: {} }, { demoteIfPoorer: () => false });
    expect(db.calls[0].args).toMatchObject({ _make_current: true, _expected_current: "cur", _check_current: true });
  });
  it("si une autre lecture est devenue courante entre-temps, la comparaison est refaite avec elle", async () => {
    const stale = { message: "La version courante a changé", code: "PT409", details: "autre" };
    const db = fakeDb({ current: [{ id: "cur" }, { id: "autre" }], errors: [stale, null] });
    const seen: unknown[] = [];
    await insertVersion(db as never, "standardized_data", { client_id: "c1", period: "2026-11-01" }, { data: {} },
      { demoteIfPoorer: (_c, cur) => { seen.push(cur.id); return false; } });
    expect(seen).toEqual(["cur", "autre"]);
    expect(db.calls.map((c) => c.args._expected_current)).toEqual(["cur", "autre"]);
  });
  it("une version vue périmée est refusée avec une erreur reconnaissable", async () => {
    const db = fakeDb({ errors: [{ message: "La version courante a changé", code: "PT409", details: "v9" }] });
    const err = await versionInsert(db as never, "standardized_data", { client_id: "c1", period: "2026-11-01" }, {}, { expectCurrent: "v8" }).catch((e) => e);
    expect(err).toBeInstanceOf(StaleVersionError);
    expect((err as StaleVersionError).currentId).toBe("v9");
  });
  it("toute autre erreur de la base remonte avec le nom de la table", async () => {
    const db = fakeDb({ errors: [{ message: "boom" }] });
    await expect(insertVersion(db as never, "contexts", { client_id: "c1" }, {})).rejects.toThrow("version_insert (contexts) : boom");
  });
});
