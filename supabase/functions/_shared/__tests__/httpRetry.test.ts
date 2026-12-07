import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchRetry, retryDelay } from "../httpRetry";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("reprise après « trop de requêtes » (429)", () => {
  it("délai : Retry-After en secondes, valeur par défaut sinon, plafonné", () => {
    expect(retryDelay("3")).toBe(3000);
    expect(retryDelay(null)).toBe(5000);
    expect(retryDelay("abc", 10)).toBe(10000);
    expect(retryDelay("120")).toBe(20000);
  });

  it("réessaie après un 429 puis rend la réponse suivante ; s'arrête après `tries` essais", async () => {
    vi.useFakeTimers();
    const calls: number[] = [];
    const answers = [429, 429, 200];
    vi.stubGlobal("fetch", vi.fn(async () => { const status = answers[calls.length] ?? 429; calls.push(status); return new Response("x", { status, headers: { "retry-after": "1" } }); }));
    const p = fetchRetry("https://exemple.test/");
    await vi.runAllTimersAsync();
    expect((await p).status).toBe(200);
    expect(calls).toEqual([429, 429, 200]);

    calls.length = 0; answers.splice(0, 3, 429, 429, 429, 429);
    const q = fetchRetry("https://exemple.test/", undefined, { tries: 1 });
    await vi.runAllTimersAsync();
    expect((await q).status).toBe(429);
    expect(calls).toHaveLength(2);
  });

  it("une autre erreur (500, 401) est rendue telle quelle, sans attente", async () => {
    const f = vi.fn(async () => new Response("x", { status: 500 }));
    vi.stubGlobal("fetch", f);
    expect((await fetchRetry("https://exemple.test/")).status).toBe(500);
    expect(f).toHaveBeenCalledTimes(1);
  });
});
