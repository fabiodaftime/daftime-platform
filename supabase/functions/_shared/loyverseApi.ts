// Appels à l'API Loyverse avec le jeton du restaurant (jeton d'accès personnel, rangé dans Supabase Vault).
// Limite Loyverse : 300 appels par 300 s et par compte → 429 : attente Retry-After (20 s au plus), deux fois.
import { LOYVERSE_API } from "./loyverse.ts";

export class LoyverseError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const MESSAGES: Record<number, string> = {
  401: "Loyverse refuse le jeton (supprimé ou mal copié) : le restaurant doit en créer un nouveau et le recoller.",
  402: "L'abonnement Loyverse du restaurant a expiré : Loyverse bloque l'accès à ses données.",
  403: "Ce jeton Loyverse n'a pas accès à ces données.",
};

export async function loyverseGet(token: string, path: string, query: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const url = new URL(`${LOYVERSE_API}${path}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (r.status === 429 && attempt < 2) { await r.body?.cancel(); await new Promise((ok) => setTimeout(ok, Math.min(20, Number(r.headers.get("retry-after")) || 10) * 1000)); continue; }
    const text = await r.text();
    if (!r.ok) {
      let detail = text.slice(0, 200), code = "";
      try { const e = JSON.parse(text)?.errors?.[0]; if (e) { code = String(e.code ?? ""); detail = String(e.details ?? e.code ?? detail); } } catch { /* texte brut */ }
      throw new LoyverseError(r.status, MESSAGES[r.status] ?? `Loyverse ${r.status}${code ? ` ${code}` : ""} : ${detail}`);
    }
    return text ? JSON.parse(text) : {};
  }
}

export type LoyverseMerchant = { id: string; name: string; country: string | null; currency: string | null; stores: { id: string; name: string }[] };
export async function loyverseMerchant(token: string): Promise<LoyverseMerchant> {
  const m = await loyverseGet(token, "/merchant/");
  const s = await loyverseGet(token, "/stores");
  const cur = (m.currency ?? {}) as { code?: string };
  return {
    id: String(m.id ?? ""), name: String(m.business_name ?? "").trim() || "Loyverse",
    country: typeof m.country === "string" ? m.country.toUpperCase() : null,
    currency: typeof cur.code === "string" ? cur.code.toUpperCase() : null,
    stores: (Array.isArray(s.stores) ? s.stores as { id?: string; name?: string }[] : []).map((x) => ({ id: String(x.id ?? ""), name: String(x.name ?? "").trim() })),
  };
}
