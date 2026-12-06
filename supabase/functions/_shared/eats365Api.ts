// Appels à l'API Eats365 avec les identifiants de l'appli Daftime (client_credentials, jeton d'une heure gardé
// en mémoire du worker). Secrets : EATS365_CLIENT_ID, EATS365_CLIENT_SECRET, EATS365_ENV (sandbox | production).
import { eats365Host, type Eats365Env } from "./eats365.ts";

export const EATS365_ENV: Eats365Env = Deno.env.get("EATS365_ENV") === "sandbox" ? "sandbox" : "production";
const CLIENT_ID = Deno.env.get("EATS365_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("EATS365_CLIENT_SECRET") ?? "";
export const eats365Configured = () => !!(CLIENT_ID && CLIENT_SECRET);

export class Eats365Error extends Error { constructor(public status: number, msg: string) { super(msg); } }

let cached: { token: string; until: number } | null = null;

async function readJson(r: Response): Promise<Record<string, unknown>> {
  const text = await r.text();
  if (!r.ok) {
    let msg = text.slice(0, 300); try { const j = JSON.parse(text); msg = String(j?.message ?? j?.error_description ?? j?.error ?? msg); } catch { /* texte brut */ }
    throw new Eats365Error(r.status, `Eats365 ${r.status} : ${msg}`);
  }
  return text ? JSON.parse(text) : {};
}

async function token(): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const r = await fetch(`${eats365Host(EATS365_ENV)}/o/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: CLIENT_ID, client_secret: CLIENT_SECRET }),
  });
  const j = await readJson(r);
  if (!j.access_token) throw new Eats365Error(502, "Eats365 n'a pas renvoyé de jeton d'accès.");
  cached = { token: String(j.access_token), until: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return cached.token;
}

// POST JSON authentifié ; 429 → attente Retry-After (20 s au plus), deux fois ; 401 → nouveau jeton, une fois.
export async function eats365Post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${eats365Host(EATS365_ENV)}${path}`, {
      method: "POST", headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    if (r.status === 429 && attempt < 2) { await new Promise((ok) => setTimeout(ok, Math.min(20, Number(r.headers.get("retry-after")) || 5) * 1000)); continue; }
    if (r.status === 401 && attempt === 0) { cached = null; await r.body?.cancel(); continue; }
    return readJson(r);
  }
}

// Restaurants qui ont donné accès à l'appli Daftime (codes).
export async function eats365Restaurants(): Promise<string[]> {
  const r = await fetch(`${eats365Host(EATS365_ENV)}/o/restaurants/list`, {
    method: "POST", headers: { Authorization: `Bearer ${await token()}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET }),
  });
  const j = await readJson(r);
  return Array.isArray(j.restaurants) ? (j.restaurants as unknown[]).map(String) : [];
}

export type RestaurantInfo = { code: string; name: unknown; currency: string | null; timezone: string | null; periods: { start_time?: string }[] };
export async function eats365Restaurant(code: string): Promise<RestaurantInfo> {
  const j = await eats365Post("/v2/restaurant/get", { restaurant_code: code, option: { report_period: true } });
  const r = (j.restaurant ?? {}) as Record<string, unknown>;
  return { code, name: r.name, currency: typeof r.payment_currency === "string" ? r.payment_currency.toUpperCase() : null,
    timezone: typeof r.timezone === "string" ? r.timezone : null, periods: Array.isArray(r.report_period_list) ? r.report_period_list as { start_time?: string }[] : [] };
}
