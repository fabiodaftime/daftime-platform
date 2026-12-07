// @vitest-environment node
// CAS DE TEST RESTAURATION, SANS IA NI BASE : le cœur du moteur rejoué sur deux dossiers réels de test, à partir de
// lectures figées (restaurantCases/*.base.json, *.texts.json ; voir restaurantCases/replay.ts et
// docs/filet-non-regression.md). Fusion des faits, compléments, arbitrage, contrôles, cycles d'audit, fiabilité,
// couverture, données du rapport, plan restauration et 3 points.
//  - Le Pavillon Démo (Hong Kong, HKD, août → novembre 2026) : comparé aux résultats attendus de la simulation, et figé.
//  - Dar Zefira (Dubaï, AED, octobre 2026) : dossier volontairement imparfait ; seule la sortie ACTUELLE du moteur est
//    figée (référence de non-régression, pas un corrigé).
// Un écart à l'instantané n'est pas forcément une erreur : si le changement du moteur est voulu, relance avec
//   npx vitest run supabase/functions/_shared/__tests__/restaurantCases.test.ts -u
// et relis le diff des fichiers __snapshots__/*.json avant de commiter.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { flatValues } from "../marginBridge.ts";
import { proofOf, type Row as AuditRow } from "../audit.ts";
import { reportReliability } from "../reliability.ts";
import { replayCase, type CaseBase, type CaseTexts, type MonthReplay, type ReportReplay } from "./restaurantCases/replay.ts";

const load = <T>(f: string): T => JSON.parse(readFileSync(new URL(`./restaurantCases/${f}`, import.meta.url), "utf8")) as T;
const r2 = (x: unknown) => (typeof x === "number" ? Math.round(x * 100) / 100 : x);

// Taux de change : jamais de réseau dans un test (table de repli du moteur).
beforeAll(() => { vi.stubGlobal("fetch", () => Promise.reject(new Error("pas de réseau dans les cas de test"))); });
afterAll(() => { vi.unstubAllGlobals(); });

type Row = { id?: string; value?: unknown; source?: unknown; candidates?: { file?: string; value?: number; retained?: boolean }[] };
/** Ce qui est figé : chiffres, origine retenue, absences, alertes, contrôles, audit, rapport, 3 points. */
function summary(months: MonthReplay[], reports: ReportReplay[]) {
  return months.map((m) => {
    const d = m.data as { sections?: { rows: Row[] }[]; flags?: { id: string; severity: string }[] };
    const rows = d.sections?.flatMap((s) => s.rows) ?? [];
    const rep = reports.find((r) => r.period === m.period)!;
    const cov = m.audited.coverage;
    return {
      period: m.period,
      lues_sans_ia: m.parsedFiles,
      valeurs: Object.fromEntries(Object.entries(flatValues(m.data as never)).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, r2(v)])),
      origine: Object.fromEntries(rows.filter((r) => r.id && r.value != null && r.source).map((r) => [r.id, String(r.source)])),
      // Niveau de preuve de chaque chiffre lu, et qui l'a lu (audit C33), puis les chiffres marqués fragiles dans le rapport.
      preuve: Object.fromEntries(rows.filter((r) => r.id && !(r as { derived?: boolean }).derived && r.value != null)
        .map((r) => [r.id, `${proofOf(r as AuditRow)} · ${(r as { origin?: string }).origin ?? "-"}${(r as { estimate_confirmed?: unknown }).estimate_confirmed ? " · confirmé" : ""}`])),
      fragiles: (reportReliability(m.data, String((m.data as { meta?: { currency?: string } }).meta?.currency ?? ""))?.figures ?? [])
        .map((f) => `${f.id} ${f.proof}${f.range ? ` [${f.range.low} → ${f.range.high}]` : ""}`),
      arbitrage: Object.fromEntries(rows.filter((r) => r.id && r.candidates?.length).map((r) => [r.id,
        r.candidates!.map((c) => `${c.retained ? "✓" : "·"} ${c.file} ${r2(c.value)}`)])),
      absents: m.finalized.out.missing, bloquants: m.finalized.out.blocking,
      alertes: (d.flags ?? []).map((f) => `${f.severity} ${f.id}`),
      controles: m.audited.controlsOut.map((c) => `${c.status} ${c.cycle ?? "-"} ${c.id}${typeof c.gap === "number" ? ` (écart ${r2(c.gap)})` : ""}`),
      // Règle (b) rangée par le moteur (C31) : ce que chaque contrôle prouve, son geste, les repères lus par l'IA et ses pièces.
      preuve_des_controles: m.audited.controlsOut.map((c) => `${c.id} · ${c.nature ?? "?"}${c.gesture ? ` · ${c.gesture}` : ""}${c.ai_read?.length ? ` · repère IA : ${c.ai_read.join(", ")}` : ""} ← ${(c.sources ?? []).map((x) => x.file).join(", ") || "aucune pièce"}`),
      non_couverts: m.audited.notCovered.map((n) => `${n.cycle} ${n.test} : ${n.missing}`),
      fiabilite: { ...m.audited.reliability, score: r2(m.audited.reliability.score) },
      couverture: cov ? { cycles: cov.cycles.map((c) => `${c.cycle} ok ${c.ok} · écart ${c.ecart} · non contrôlable ${c.non_controlable} · non couvert ${c.not_covered}`),
        conclusion: cov.conclusion ? `${cov.conclusion.level} — ${cov.conclusion.title}` : null } : null,
      rapport: {
        trois_points: rep.rep.pointFacts.map((p) => `[${p.key} · ${p.tone}] ${p.text}`),
        tresorerie: rep.rep.cashForecast ? { point_bas: rep.rep.cashForecast.low, source: (rep.rep.cashForecast as { source?: string }).source ?? null } : null,
        plan: rep.plan.pages.map((p) => `${p.title} : ${p.widgets.map((w) => `${w.type}${(w as { title?: string }).title ? ` « ${(w as { title?: string }).title} »` : ""}`).join(", ")}`),
      },
    };
  });
}

describe("cas de test restauration (rejeu sans IA)", () => {
  it("Le Pavillon Démo : 4 mois, chiffres attendus de la simulation et sortie figée", async () => {
    const base = load<CaseBase & { expected: Record<string, Record<string, number>> }>("pavillon-demo.base.json");
    const { months, reports } = await replayCase(base, load<CaseTexts>("pavillon-demo.texts.json"));
    expect(months.map((m) => m.period)).toEqual(["2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"]);
    for (const m of months) expect(m.audited.failed, `${m.period} : cycle d'audit interrompu`).toEqual([]);
    // Règle (b) tenue côté serveur : chaque contrôle rangé dit ce qu'il prouve, et chaque écart a un geste.
    for (const m of months) for (const c of m.audited.controlsOut) {
      expect(c.nature, `${m.period} ${c.id} : nature`).toBeTruthy();
      if (c.status === "ecart") expect(c.gesture, `${m.period} ${c.id} : geste`).toBeTruthy();
    }

    // Chiffres attendus (simulation) : tout écart doit être connu, et un écart connu qui disparaît doit être retiré.
    const gaps: Record<string, string> = {};
    for (const m of months) {
      const v = flatValues(m.data as never);
      for (const [id, want] of Object.entries(base.expected[m.period])) {
        const got = v[id];
        if (typeof got !== "number" || Math.abs(got - want) > 0.5) gaps[`${m.period.slice(0, 7)} ${id}`] = `attendu ${want}, obtenu ${got == null ? "rien" : r2(got)}`;
      }
    }
    expect(gaps).toEqual(ECARTS_CONNUS_DEMO);

    await expect(JSON.stringify(summary(months, reports), null, 1) + "\n").toMatchFileSnapshot("./__snapshots__/restaurantCases.pavillon-demo.json");
  });

  it("Dar Zefira : octobre, sortie actuelle du moteur figée", async () => {
    const base = load<CaseBase>("dar-zefira.base.json");
    const { months, reports } = await replayCase(base, load<CaseTexts>("dar-zefira.texts.json"));
    expect(months.map((m) => m.period)).toEqual(["2026-10-01"]);
    expect(months[0].audited.failed, "cycle d'audit interrompu").toEqual([]);
    for (const c of months[0].audited.controlsOut) {
      expect(c.nature, `${c.id} : nature`).toBeTruthy();
      if (c.status === "ecart") expect(c.gesture, `${c.id} : geste`).toBeTruthy();
    }
    // La relecture locale des pièces lues sans IA donne ce que la prod a lu (même lecteur, mêmes valeurs).
    for (const f of base.months["2026-10-01"].filter((x) => x.parsed_values)) {
      const kept = months[0].merged.kept.find((e) => e.file === f.name);
      expect(kept?.parser, f.name).toBe(f.parsed_values!.parser);
      for (const [id, want] of Object.entries(f.parsed_values!.values)) expect(kept?.values[id], `${f.name} ${id}`).toBeCloseTo(want, 2);
    }
    await expect(JSON.stringify(summary(months, reports), null, 1) + "\n").toMatchFileSnapshot("./__snapshots__/restaurantCases.dar-zefira.json");
  });
});

// Écarts connus entre le rejeu et les résultats attendus de la simulation, avec leur raison.
const ECARTS_CONNUS_DEMO: Record<string, string> = {};
