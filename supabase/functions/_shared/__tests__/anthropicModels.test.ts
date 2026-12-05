import { beforeAll, describe, expect, it, vi } from "vitest";

// anthropic.ts lit la clé au chargement (Deno.env) : on simule l'environnement Deno.
let mod: typeof import("../anthropic");
beforeAll(async () => { vi.stubGlobal("Deno", { env: { get: () => undefined } }); mod = await import("../anthropic"); });

describe("réglages par modèle", () => {
  it("le palier rapide est Sonnet 5.5", () => { expect(mod.MODELS.fast).toBe("claude-sonnet-5-5"); });

  it("Sonnet 5.5 : réflexion coupée par « between_tools » (jamais « disabled », aucun autre champ)", () => {
    expect(mod.modelParams("claude-sonnet-5-5", 1500)).toEqual({ max_tokens: 1500, thinking: { type: "between_tools" } });
    expect(mod.modelParams("claude-sonnet-5-5", 1500, "low")).toEqual({ max_tokens: 1500, thinking: { type: "between_tools" }, output_config: { effort: "low" } });
  });

  it("Sonnet 5.5 au-delà de « high » : réflexion adaptative avec marge", () => {
    const p = mod.modelParams("claude-sonnet-5-5", 1500, "xhigh");
    expect(p.thinking).toEqual({ type: "adaptive" });
    expect(p.max_tokens).toBeGreaterThan(1500);
  });

  it("Sonnet 5 et Opus 5.5 gardent leurs réglages", () => {
    expect(mod.modelParams("claude-sonnet-5", 900)).toEqual({ max_tokens: 900, thinking: { type: "disabled" } });
    expect(mod.modelParams("claude-opus-5-5", 900)).toMatchObject({ output_config: { effort: "medium" } });
  });

  it("appel d'outil forcé : refusé par Sonnet 5.5 et Opus 5.5, accepté par Sonnet 5", () => {
    expect(mod.refusesForcedTool("claude-sonnet-5-5")).toBe(true);
    expect(mod.refusesForcedTool("claude-opus-5-5")).toBe(true);
    expect(mod.refusesForcedTool("claude-sonnet-5")).toBe(false);
  });
});
