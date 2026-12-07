// Appel HTTP qui respecte la limite d'appels du fournisseur — une seule façon de faire pour tous les connecteurs
// (auparavant recopiée dans Foodics, Eats365, Loyverse et les comptabilités, absente ailleurs).
// Réponse 429 (« trop de requêtes ») : attente du délai « Retry-After » (en secondes ; `wait` à défaut, `max` au
// plus), puis nouvel essai, `tries` fois au plus. Toute autre réponse est rendue telle quelle à l'appelant.

export type RetryOptions = { tries?: number; wait?: number; max?: number };

export function retryDelay(header: string | null, wait = 5, max = 20): number {
  const s = Number(header);
  return Math.min(max, isFinite(s) && s > 0 ? s : wait) * 1000;
}

export async function fetchRetry(input: string | URL, init?: RequestInit, o: RetryOptions = {}): Promise<Response> {
  const tries = o.tries ?? 2;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(input, init);
    if (r.status !== 429 || attempt >= tries) return r;
    await r.body?.cancel();
    await new Promise((ok) => setTimeout(ok, retryDelay(r.headers.get("retry-after"), o.wait ?? 5, o.max ?? 20)));
  }
}
