import { describe, expect, it } from "vitest";
import { busyMessage, engineTrace, generationFailure, generationView, GENERATION_TTL_MIN, standardizedMismatch, tokensOf } from "../generation.ts";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

describe("standardizedMismatch (C39 : données d'un autre dossier)", () => {
  it("laisse passer les données du dossier et du mois demandés", () => {
    expect(standardizedMismatch({ client_id: A, period: "2026-11-01" }, A, "2026-11-01")).toBeNull();
    expect(standardizedMismatch({ client_id: A, period: "2026-11-01" }, A, "2026-11")).toBeNull();
  });
  it("refuse (403) les données d'un autre dossier, même pour le même mois", () => {
    const r = standardizedMismatch({ client_id: B, period: "2026-11-01" }, A, "2026-11-01");
    expect(r?.status).toBe(403);
    expect(r?.error).toMatch(/autre dossier/);
  });
  it("refuse (400) les données d'un autre mois du même dossier", () => {
    const r = standardizedMismatch({ client_id: A, period: "2026-10-01" }, A, "2026-11-01");
    expect(r?.status).toBe(400);
    expect(r?.error).toMatch(/2026-10/);
  });
  it("ne tranche pas l'absence de données (404 traité à part)", () => {
    expect(standardizedMismatch(null, A, "2026-11-01")).toBeNull();
  });
});

describe("generationFailure : une cause lisible", () => {
  it("traduit les erreurs de l'IA", () => {
    expect(generationFailure(new Error("Anthropic 529: {\"type\":\"overloaded_error\"}"))).toMatch(/surchargée/);
    expect(generationFailure(new Error("Anthropic 429: rate_limit_error"))).toMatch(/Trop d'appels/);
    expect(generationFailure(new Error("ANTHROPIC_API_KEY manquante"))).toMatch(/clé IA/);
    expect(generationFailure(new Error("Anthropic 400: Your credit balance is too low"))).toMatch(/crédit IA/);
    const abort = new Error("The signal has been aborted"); abort.name = "AbortError";
    expect(generationFailure(abort)).toMatch(/pas répondu à temps/);
  });
  it("garde le message d'origine, raccourci, pour le reste", () => {
    const t = generationFailure(new Error("render: cannot read properties of undefined\n  at line 3"));
    expect(t).toMatch(/^Erreur pendant la génération : render: cannot read/);
    expect(t).not.toMatch(/\n/);
    expect(generationFailure(new Error("x".repeat(2000))).length).toBeLessThan(360);
  });
});

describe("busyMessage", () => {
  it("dit depuis quand la génération tourne et quand le verrou tombe", () => {
    const now = Date.parse("2026-12-07T18:05:00Z");
    const m = busyMessage({ started_at: "2026-12-07T18:02:00Z", expires_at: "2026-12-07T18:12:00Z" }, now);
    expect(m).toMatch(/déjà en cours/);
    expect(m).toMatch(/il y a 3 min/);
    expect(m).toMatch(/dans 7 min/);
  });
});

describe("generationView : ce que montre le cockpit", () => {
  const start = "2026-12-07T18:00:00Z";
  const at = (min: number) => Date.parse(start) + min * 60000;
  const row = { id: "g", status: "en_cours", started_at: start, expires_at: "2026-12-07T18:10:00Z" };
  it("en cours, puis lente, puis interrompue à l'expiration du verrou", () => {
    expect(generationView(row, at(1)).state).toBe("running");
    expect(generationView(row, at(5)).state).toBe("slow");
    const v = generationView(row, at(GENERATION_TTL_MIN));
    expect(v.state).toBe("failed");
    expect(v.text).toMatch(/interrompue/);
  });
  it("affiche la cause de l'échec enregistrée", () => {
    const v = generationView({ ...row, status: "echec", error: "L'IA est surchargée en ce moment." }, at(1));
    expect(v).toEqual({ state: "failed", text: "La génération a échoué. L'IA est surchargée en ce moment." });
  });
  it("terminée : signale les passes IA restées sans réponse", () => {
    const ok = generationView({ ...row, status: "terminee", dashboard_id: "d1", ai_calls: [{ pass: "lectures", model: "m", ok: true, ms: 1 }] }, at(2));
    expect(ok).toEqual({ state: "done", dashboardId: "d1", text: "Génération du dashboard terminée." });
    const partial = generationView({ ...row, status: "terminee", ai_calls: [{ pass: "lectures", model: "m", ok: false, ms: 1 }] }, at(2));
    expect(partial.text).toMatch(/1 passe IA sans réponse/);
  });
});

describe("engineTrace (C40)", () => {
  it("fige la version du moteur lue dans les données du mois et les modèles IA", () => {
    const t = engineTrace({
      sd: { id: "sd1", version: 12, data: { meta: { engine: "2026-12-06.2" } } },
      models: { fast: "claude-sonnet-5-5", quality: "claude-opus-5-5" },
      aiCalls: [{ pass: "3 points", model: "claude-sonnet-5-5", ok: true, ms: 900, ...tokensOf({ input_tokens: 10, output_tokens: 5 }) }],
      generationId: "g1",
      at: new Date("2026-12-07T18:00:00Z"),
    });
    expect(t).toEqual({
      version: "2026-12-06.2",
      models: { fast: "claude-sonnet-5-5", quality: "claude-opus-5-5" },
      ai_calls: [{ pass: "3 points", model: "claude-sonnet-5-5", ok: true, ms: 900, input_tokens: 10, output_tokens: 5 }],
      standardized_data_id: "sd1", standardized_version: 12, generation_id: "g1", generated_at: "2026-12-07T18:00:00.000Z",
    });
  });
  it("sans version du moteur dans les données : null, pas d'invention", () => {
    expect(engineTrace({ sd: { id: "sd1", data: {} }, models: {}, aiCalls: [] }).version).toBeNull();
    expect(tokensOf("n'importe quoi")).toEqual({});
  });
});
