import { beforeAll, describe, expect, it, vi } from "vitest";
import { norm } from "../calls";

// matchCall de bout en bout, sur une base simulée : le rattachement par l'horaire regarde qui l'intitulé nomme, celui
// par l'e-mail d'un invité ne change pas. callAnalysis.ts charge anthropic.ts, qui lit Deno.env : on le simule.
let matchCall: typeof import("../callAnalysis").matchCall;
beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: () => "cle-de-test" } });
  ({ matchCall } = await import("../callAnalysis"));
});

type Row = Record<string, unknown>;
type Admin = Parameters<typeof matchCall>[0];

/** Base simulée : les quelques filtres dont matchCall se sert, appliqués sur des lignes en mémoire. */
function fakeAdmin(tables: Record<string, Row[]>): Admin {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const keep = (f: (r: Row) => boolean) => { rows = rows.filter(f); return q; };
    const time = (v: unknown) => new Date(String(v)).getTime();
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => keep((r) => r[c] === v),
      in: (c: string, vs: unknown[]) => keep((r) => vs.includes(r[c])),
      not: (c: string) => keep((r) => r[c] != null),
      overlaps: (c: string, vs: unknown[]) => keep((r) => Array.isArray(r[c]) && (r[c] as unknown[]).some((x) => vs.includes(x))),
      gte: (c: string, v: string) => keep((r) => r[c] != null && time(r[c]) >= time(v)),
      lte: (c: string, v: string) => keep((r) => r[c] != null && time(r[c]) <= time(v)),
      ilike: (c: string, pattern: string) => keep((r) => norm(String(r[c] ?? "")).includes(norm(pattern))),
      limit: (n: number) => { rows = rows.slice(0, n); return q; },
      maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
      then: (ok: (v: { data: Row[]; error: null }) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok, ko),
    };
    return q;
  };
  return { from } as unknown as Admin;
}

const FABIO = "00000000-0000-0000-0000-00000000000f";
const AT = "2026-12-11T17:27:00.000Z"; // début du call
const lead = (id: string, name: string, booking_start: string | null, more: Row = {}): Row =>
  ({ id, name, email: `${id}@exemple.fr`, alt_emails: [], client_id: null, booking_start, ...more });
const base = (leads: Row[]) => fakeAdmin({
  profiles: [{ id: FABIO, full_name: "Fabio Vieira", email: "fabio@daftime.test" }],
  user_roles: [], client_invitations: [], clients: [], leads,
});
const call = (title: string, emails: string[] = []) => ({ title, started_at: AT, recorded_by: FABIO, emails });

describe("matchCall : rendez-vous à la même heure", () => {
  it("laisse « à classer » le call d'une autre personne (cas du 14 déc. 2026)", async () => {
    const leads = [lead("andre", "André Martin", "2026-12-11T17:30:00.000Z")];
    expect(await matchCall(base(leads), call("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Loïs")))
      .toEqual({ client_id: null, lead_id: null, match_by: null, candidates: [] });
    expect(await matchCall(base(leads), call("Intro Call - Daftime Group (Sabrina FILALI)")))
      .toEqual({ client_id: null, lead_id: null, match_by: null, candidates: [] });
  });

  it("rattache le call au prospect que l'intitulé nomme", async () => {
    const leads = [lead("ayme", "Ayme", "2026-12-11T17:30:00.000Z")];
    expect(await matchCall(base(leads), call("Intro Call - Daftime Advisory between Fabio VIEIRA and Ayme")))
      .toMatchObject({ lead_id: "ayme", match_by: "rdv" });
    // Deux rendez-vous dans le créneau : celui de la personne nommée.
    const two = [lead("andre", "André Martin", "2026-12-11T17:00:00.000Z"), ...leads];
    expect(await matchCall(base(two), call("Intro Call - Daftime Advisory between Fabio VIEIRA and Ayme")))
      .toMatchObject({ lead_id: "ayme", match_by: "rdv" });
  });

  it("ne prend pas le membre de l'équipe pour le prospect", async () => {
    const leads = [lead("test", "Fabio", "2026-12-11T17:30:00.000Z")];
    expect(await matchCall(base(leads), call("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Loïs")))
      .toMatchObject({ lead_id: null, match_by: null });
  });

  it("sans personne nommée dans l'intitulé, garde le seul rendez-vous du créneau", async () => {
    const leads = [lead("andre", "André Martin", "2026-12-11T17:30:00.000Z"), lead("loin", "Zoé Petit", "2026-12-11T19:00:00.000Z")];
    expect(await matchCall(base(leads), call("Intro Call - Daftime Portugal (20min)"))).toMatchObject({ lead_id: "andre", match_by: "rdv" });
    expect(await matchCall(base([leads[1]]), call("Intro Call - Daftime Portugal (20min)"))).toMatchObject({ lead_id: null, match_by: null });
  });

  it("ne rattache pas au prospect qui a annulé son rendez-vous", async () => {
    const annule = lead("andre", "André Martin", "2026-12-11T17:30:00.000Z", { booking_status: "cancelled" });
    expect(await matchCall(base([annule]), call("Intro Call - Daftime Portugal (20min)"))).toMatchObject({ lead_id: null, match_by: null });
    // Un autre rendez-vous, maintenu, dans le même créneau : c'est lui.
    const maintenu = lead("lois", "Loïs Durand", "2026-12-11T17:00:00.000Z", { booking_status: "active" });
    expect(await matchCall(base([annule, maintenu]), call("Intro Call - Daftime Portugal (20min)"))).toMatchObject({ lead_id: "lois", match_by: "rdv" });
    // Nommé en toutes lettres dans l'intitulé, le prospect reste reconnu par son nom (et non plus par l'horaire).
    expect(await matchCall(base([annule]), call("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and André Martin")))
      .toMatchObject({ lead_id: "andre", match_by: "lead" });
  });

  it("suit le dossier du prospect reconnu", async () => {
    const leads = [lead("ayme", "Ayme Durand", "2026-12-11T17:30:00.000Z", { client_id: "dossier-ayme" })];
    expect(await matchCall(base(leads), call("Intro Call - Daftime Advisory between Fabio VIEIRA and Ayme")))
      .toEqual({ client_id: "dossier-ayme", lead_id: "ayme", match_by: "rdv", candidates: [] });
  });
});

describe("matchCall : e-mail d'un invité (inchangé)", () => {
  it("rattache par l'e-mail, quel que soit le nom de l'intitulé", async () => {
    const leads = [lead("andre", "André Martin", null), lead("autre", "Karim Benali", "2026-12-11T17:30:00.000Z")];
    expect(await matchCall(base(leads), call("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Loïs", ["andre@exemple.fr"])))
      .toMatchObject({ lead_id: "andre", match_by: "email" });
  });
  it("reconnaît la deuxième adresse d'un prospect", async () => {
    const leads = [lead("andre", "André Martin", null, { alt_emails: ["andre.pro@exemple.fr"] })];
    expect(await matchCall(base(leads), call("Point", ["andre.pro@exemple.fr"]))).toMatchObject({ lead_id: "andre", match_by: "email" });
  });
});
