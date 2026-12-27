// @vitest-environment node
// Synchro de nuit (pg_cron → connectors_nightly_run) : la liste des sources vit dans la base, donc dans la dernière
// migration qui définit la fonction. Une source oubliée là n'est jamais relue la nuit, sans aucune erreur visible.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../../../", import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), "utf8");
const migrations = readdirSync(new URL("supabase/migrations/", root)).filter((f) => f.endsWith(".sql")).sort();
const last = (fn: string) => migrations.map((f) => read(`supabase/migrations/${f}`)).filter((s) => s.includes(`FUNCTION public.${fn}(`) && s.includes("CREATE OR REPLACE FUNCTION")).pop() ?? "";

// Hors synchro de nuit des dossiers : pubs et Sheet des leads (leurs propres passages), comptabilités (un nom par logiciel).
const NOT_NIGHTLY = ["meta-ads-sync", "ebook-sheet-sync", "lead-calendar-sync", "accounting-bank-sync"];   // lead-calendar-sync : agenda de Clément, suivi commercial

describe("synchro de nuit", () => {
  const run = last("connectors_nightly_run");
  const listed = [...(/provider IN \(([^)]+)\)\s*ORDER BY/.exec(run)?.[1] ?? "").matchAll(/'([^']+)'/g)].map((m) => m[1]);

  it("relit toutes les sources qui ont une fonction de synchro", () => {
    const syncs = [...new Set([...read("scripts/deploy-edge-functions.mjs").matchAll(/["']([a-z0-9-]+-sync)["']/g)].map((m) => m[1]))].filter((f) => !NOT_NIGHTLY.includes(f));
    expect(syncs.length).toBeGreaterThan(8);
    expect(syncs.map((f) => f.replace(/-sync$/, "")).filter((p) => !listed.includes(p))).toEqual([]);
    expect(listed).toEqual(expect.arrayContaining(["xero", "zoho-books"]));
  });
  it("garde le numéro de chaque appel, sans quoi un échec ne peut pas être retenté", () => {
    expect(run).toMatch(/'req', v_req, 'essais', 1/);
    expect(last("connectors_nightly_retry")).toMatch(/cron\.schedule\('connecteurs-synchro-nuit-essais'/);
  });
});
