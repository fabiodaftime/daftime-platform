// Appels à l'API Vendus avec la clé du restaurant (rangée dans Supabase Vault). La clé a les droits de l'utilisateur
// qui l'a créée : sans accès aux documents fiscaux, Vendus répond 403 sur le SAF-T.
import { base64Bytes, VENDUS_API, vendusAccount, type VendusAccount } from "./vendus.ts";
import { decodeXml } from "./saftPt.ts";
import type { MonthFile } from "./saftSync.ts";
import { fetchRetry } from "./httpRetry.ts";

export class VendusError extends Error { constructor(public status: number, msg: string) { super(msg); } }

const MESSAGES: Record<number, string> = {
  401: "Vendus refuse la clé (supprimée ou mal copiée) : recopie-la depuis Apps → API.",
  403: "Cette clé Vendus n'a pas accès au fichier SAF-T : elle doit venir d'un utilisateur administrateur du compte.",
};

async function vendusGet(key: string, path: string, query: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const url = new URL(`${VENDUS_API}${path}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const r = await fetchRetry(url, { headers: { Authorization: `Bearer ${key}`, Accept: "application/json" } }, { wait: 10 });
  const text = await r.text();
  if (!r.ok) {
    let detail = text.slice(0, 200);
    try { const e = JSON.parse(text)?.errors?.[0]; if (e) detail = String(e.message ?? e.code ?? detail); } catch { /* texte brut */ }
    throw new VendusError(r.status, MESSAGES[r.status] ?? `Vendus ${r.status} : ${detail}`);
  }
  return text ? JSON.parse(text) : {};
}

export const vendusWho = async (key: string): Promise<VendusAccount> => vendusAccount(await vendusGet(key, "/account/"));

/** SAF-T d'un mois. Un mois refusé (404, 422 : avant l'ouverture du compte…) est signalé sans bloquer les autres. */
export async function vendusMonth(key: string, period: string): Promise<MonthFile> {
  const [y, m] = period.split("-").map(Number);
  let o: Record<string, unknown>;
  try { o = await vendusGet(key, "/taxauthority/saft/", { year: String(y), month: String(m) }); }
  catch (e) { if (e instanceof VendusError && (e.status === 404 || e.status === 422)) return { refus: e.message }; throw e; }
  const xml = typeof o.xml === "string" ? o.xml : "";
  return xml.trim() ? { xml: decodeXml(base64Bytes(xml)) } : "vide";
}
