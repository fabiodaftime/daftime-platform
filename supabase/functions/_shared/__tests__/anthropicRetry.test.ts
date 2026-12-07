import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// anthropic.ts lit la clé au chargement (Deno.env) : on simule l'environnement Deno, avec une clé.
let mod: typeof import("../anthropic");
beforeAll(async () => { vi.stubGlobal("Deno", { env: { get: () => "cle-de-test" } }); mod = await import("../anthropic"); });
afterEach(() => { vi.unstubAllGlobals(); vi.stubGlobal("Deno", { env: { get: () => "cle-de-test" } }); vi.useRealTimers(); });

const ok = () => new Response(JSON.stringify({ content: [{ type: "text", text: "bonjour" }], usage: {} }), { status: 200 });

describe("reprise après surcharge (audit C16)", () => {
  it("délai : Retry-After s'il est donné, sinon 2 s puis 6 s, 20 s au plus", () => {
    expect(mod.overloadDelay("3", 0)).toBe(3000);
    expect(mod.overloadDelay(null, 0)).toBe(2000);
    expect(mod.overloadDelay(null, 1)).toBe(6000);
    expect(mod.overloadDelay("90", 0)).toBe(20000);
  });

  it("529 puis 429 puis réponse : deux nouveaux essais, la réponse est rendue", async () => {
    vi.useFakeTimers();
    const seen: number[] = [];
    const answers = [529, 429];
    vi.stubGlobal("fetch", vi.fn(async () => {
      const st = answers[seen.length]; seen.push(st ?? 200);
      return st ? new Response("surcharge", { status: st }) : ok();
    }));
    const p = mod.callAnthropic({ model: "claude-sonnet-5-5", system: "s", messages: [{ role: "user", content: "x" }] });
    await vi.runAllTimersAsync();
    expect((await p).text).toBe("bonjour");
    expect(seen).toEqual([529, 429, 200]);
  });

  it("surcharge persistante : abandon après deux reprises, erreur nommée « surchargé »", async () => {
    vi.useFakeTimers();
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { n++; return new Response("overloaded_error", { status: 529 }); }));
    const p = mod.callAnthropic({ model: "claude-sonnet-5-5", system: "s", messages: [{ role: "user", content: "x" }] }).catch((e) => e);
    await vi.runAllTimersAsync();
    const e = await p;
    expect(n).toBe(3);
    expect(e.message).toMatch(/^Anthropic 529/);
    expect(mod.aiFailureReason(e)).toBe("service de l'IA surchargé");
  });

  it("une erreur qui ne se corrige pas en réessayant (400) remonte tout de suite", async () => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { n++; return new Response("Your credit balance is too low", { status: 400 }); }));
    const e = await mod.callAnthropic({ model: "claude-sonnet-5-5", system: "s", messages: [{ role: "user", content: "x" }] }).catch((x) => x);
    expect(n).toBe(1);
    expect(e.message).toMatch(/^Anthropic 400: Your credit balance/);
    expect(mod.aiFailureReason(e)).toBe("erreur du service de l'IA (400)");
  });

  it("le délai maximal de l'appel coupe aussi l'attente avant un nouvel essai", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("surcharge", { status: 529, headers: { "retry-after": "10" } })));
    const ctl = new AbortController();
    const p = mod.callAnthropic({ model: "claude-sonnet-5-5", system: "s", messages: [{ role: "user", content: "x" }], signal: ctl.signal }).catch((e) => e);
    setTimeout(() => ctl.abort(new DOMException("délai dépassé", "TimeoutError")), 20);
    const e = await p;
    expect(mod.aiFailureReason(e)).toBe("délai dépassé");
  });
});
