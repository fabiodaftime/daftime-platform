// Appels à CLOUDBEDS (logiciel hôtelier) et branchement d'un hôtel sur un dossier.
// Secrets : CLOUDBEDS_CLIENT_ID, CLOUDBEDS_CLIENT_SECRET (appli Daftime du compte partenaire Cloudbeds, « App Details ») ;
// CLOUDBEDS_REDIRECT_URI (défaut : la fonction cloudbeds-callback du projet, à déclarer dans l'appli Cloudbeds) ;
// CLOUDBEDS_SCOPES (défaut : read:hotel read:payment read:room, passés dans l'adresse d'autorisation) ;
// CLOUDBEDS_GRANT (« api_key » par défaut ; « authorization_code » pour une appli restée en OAuth 2.0).
//
// Après l'accord de l'hôtel, Cloudbeds renvoie le navigateur vers cloudbeds-callback avec un code (10 minutes, usage
// unique), échangé ici. Deux réglages possibles de l'appli (App Details → API key delivery) :
//  - clés API à livraison « Automatic » (appli Daftime au 9 déc. 2026) : clé « cbat_… » qui n'expire pas tant qu'elle
//    sert une fois tous les 30 jours (la synchro de nuit l'utilise chaque jour) ;
//  - OAuth 2.0 (anciennes applis) : jeton d'accès d'une heure + jeton de renouvellement, renouvelé ici avant chaque lecture.
// Si Cloudbeds refuse le type d'échange demandé, l'autre est tenté.
// Le mode se lit sur la réponse (une clé commence par « cbat_ »). Accès gardé dans Supabase Vault, jamais renvoyé au navigateur.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { fetchRetry } from "./httpRetry.ts";
import {
  bearerOf, CLOUDBEDS_API, CLOUDBEDS_HOTELS, CLOUDBEDS_PROVIDER, CLOUDBEDS_SCOPES, CLOUDBEDS_SOURCE, grantedProperties, KEY_GRANT, needsRefresh, parseStoredToken,
  physicalRoomCount, serializeToken, serviceDateFilter, tokenFromResponse, TX_PAGE, type CbToken, type CbTransaction,
} from "./cloudbeds.ts";

const CLIENT_ID = Deno.env.get("CLOUDBEDS_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("CLOUDBEDS_CLIENT_SECRET") ?? "";
export const CLOUDBEDS_REDIRECT_URI = Deno.env.get("CLOUDBEDS_REDIRECT_URI") || `${(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "")}/functions/v1/cloudbeds-callback`;
export const cloudbedsConfigured = () => !!(CLIENT_ID && CLIENT_SECRET);
// Identifiants absents : 409 (pas 5xx, réservé aux pannes de démarrage par le script de déploiement), après l'auth.
export const NOT_CONFIGURED = "Cloudbeds n'est pas encore configuré (identifiants de l'appli manquants).";
export const RECONNECT = "Accès retiré dans Cloudbeds (ou clé restée plus de 30 jours sans servir) : l'hôtel doit reconnecter Daftime depuis la plateforme.";
export const STATE_TTL_MS = 15 * 60_000;

type Obj = Record<string, unknown>;
export class CloudbedsError extends Error { constructor(public status: number, msg: string, public body: Obj = {}) { super(msg); } }
export class StateError extends Error {}

async function parse(r: Response, what: string): Promise<Obj> {
  const t = await r.text();
  let j: unknown = {}; try { j = t ? JSON.parse(t) : {}; } catch { j = { message: t.slice(0, 300) }; }
  const o = (j && typeof j === "object" && !Array.isArray(j) ? j : { data: j }) as Obj;
  // L'API PMS répond parfois 200 avec { success: false, message } : c'est une erreur.
  if (!r.ok || o.success === false) {
    const status = r.ok ? 400 : r.status;
    const msg = String(o.message ?? o.error_description ?? o.error ?? o.detail ?? t.slice(0, 200)).slice(0, 200);
    throw new CloudbedsError(status, `Cloudbeds ${what} ${status} : ${msg}`, o);
  }
  return o;
}

async function call(key: string, path: string, init: { method?: string; json?: unknown; form?: Record<string, string>; query?: Record<string, string>; property?: string } = {}): Promise<Obj> {
  const qs = init.query ? `?${new URLSearchParams(init.query)}` : "";
  const headers: Record<string, string> = { Authorization: `Bearer ${key}`, Accept: "application/json" };
  if (init.property) headers["X-Property-ID"] = init.property;
  let body: string | undefined;
  if (init.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(init.json); }
  if (init.form) { headers["Content-Type"] = "application/x-www-form-urlencoded"; body = new URLSearchParams(init.form).toString(); }
  // Limite Cloudbeds : 10 appels par seconde et par clé ; un 429 attend le délai demandé.
  const r = await fetchRetry(`${CLOUDBEDS_API}${path}${qs}`, { method: init.method ?? (body ? "POST" : "GET"), headers, body }, { tries: 3 });
  return parse(r, path.split("?")[0].split("/").pop() ?? "");
}

/** Page d'accord Cloudbeds pour ce dossier ; retour sur CLOUDBEDS_REDIRECT_URI avec le code et le même state. */
export function authorizeUrl(state: string): string {
  const u = new URL(Deno.env.get("CLOUDBEDS_AUTH_URL") || `${CLOUDBEDS_HOTELS}/oauth`);
  u.searchParams.set("client_id", CLIENT_ID);
  u.searchParams.set("redirect_uri", CLOUDBEDS_REDIRECT_URI);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("state", state);
  const scopes = (Deno.env.get("CLOUDBEDS_SCOPES") ?? "").trim() || CLOUDBEDS_SCOPES;
  if (scopes !== "-") u.searchParams.set("scope", scopes);
  return u.toString();
}

async function tokenCall(form: Record<string, string>): Promise<Obj> {
  const r = await fetchRetry(`${CLOUDBEDS_HOTELS}/access_token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...form }),
  });
  return parse(r, "access_token");
}

const OAUTH_GRANT = "authorization_code";
// Type d'échange refusé pour cette appli (et pas un code expiré ou déjà servi) : on tente l'autre réglage.
const grantRefused = (e: unknown) => e instanceof CloudbedsError && e.status < 500 &&
  /unsupported_grant_type|unauthorized_client|grant[ _-]?type/i.test(`${e.body?.error ?? ""} ${e.message}`);

/** Code d'autorisation → accès de l'hôtel (clé API ou jetons OAuth) et établissements qu'il couvre. */
export async function exchangeCode(code: string): Promise<{ token: CbToken; properties: string[] }> {
  const wanted = (Deno.env.get("CLOUDBEDS_GRANT") ?? "").trim().toLowerCase();
  const grants = wanted === "authorization_code" || wanted === "oauth" ? [OAUTH_GRANT, KEY_GRANT] : [KEY_GRANT, OAUTH_GRANT];
  let j: Obj | null = null;
  for (const [i, grant_type] of grants.entries()) {
    try { j = await tokenCall({ grant_type, redirect_uri: CLOUDBEDS_REDIRECT_URI, code }); break; }
    catch (e) { if (i === 0 && grantRefused(e)) { console.warn(`cloudbeds : échange « ${grant_type} » refusé, essai de l'autre réglage`); continue; } throw e; }
  }
  const token = j ? tokenFromResponse(j) : null;
  if (!j || !token) throw new CloudbedsError(502, "Cloudbeds n'a pas renvoyé d'accès pour cet hôtel.", j ?? {});
  if (token.mode === "oauth" && !token.refresh_token) console.warn("cloudbeds : jeton OAuth reçu sans jeton de renouvellement (reconnexion après 1 h)");
  return { token, properties: grantedProperties(j.resources) };
}

export type Hotel = { id: string; name: string; organization_id: string | null; timezone: string | null; currency: string | null };
/** Établissements accessibles avec la clé (un hôtel, ou tous ceux d'un groupe). */
export async function cloudbedsHotels(key: string): Promise<Hotel[]> {
  const out: Hotel[] = [];
  for (let page = 1; page <= 20; page++) {
    const j = await call(key, "/api/v1.3/getHotels", { query: { pageNumber: String(page), pageSize: "100" } });
    const list = (Array.isArray(j.data) ? j.data : []) as Obj[];
    for (const h of list) {
      const cur = Array.isArray(h.propertyCurrency) ? (h.propertyCurrency[0] as Obj | undefined)?.currencyCode : (h.propertyCurrency as Obj | undefined)?.currencyCode;
      out.push({ id: String(h.propertyID ?? ""), name: String(h.propertyName ?? "Hôtel"), organization_id: h.organizationID ? String(h.organizationID) : null,
        timezone: typeof h.propertyTimezone === "string" && h.propertyTimezone ? h.propertyTimezone : null,
        currency: typeof cur === "string" && cur ? cur.toUpperCase() : null });
    }
    if (list.length < 100) break;
  }
  return out.filter((h) => h.id);
}

/** Chambres physiques de l'hôtel (capacité d'une nuit) ; null si Cloudbeds ne les donne pas (droit read:room absent). */
export async function cloudbedsRoomCount(key: string, propertyId: string): Promise<number | null> {
  const rooms: { isVirtual?: boolean; archivedAt?: string | null }[] = [];
  try {
    for (let page = 1; page <= 50; page++) {
      const j = await call(key, "/api/v1.3/getRooms", { query: { propertyIDs: propertyId, pageNumber: String(page), pageSize: "100" } });
      const blocks = (Array.isArray(j.data) ? j.data : []) as Obj[];
      let n = 0;
      for (const b of blocks) for (const r of (Array.isArray(b.rooms) ? b.rooms : []) as Obj[]) { rooms.push({ isVirtual: r.isVirtual === true, archivedAt: (r.archivedAt as string) ?? null }); n++; }
      if (n < 100) break;
    }
  } catch (e) {
    if (e instanceof CloudbedsError && (e.status === 401)) throw e;
    console.warn("cloudbeds getRooms :", e instanceof Error ? e.message : e);
    return null;
  }
  const n = physicalRoomCount(rooms);
  return n > 0 ? n : null;
}

/** Transactions comptables dont la date de service est dans [from, to[ (API Accounting, pages de 1 100). */
export async function cloudbedsTransactions(key: string, propertyId: string, from: string, to: string): Promise<CbTransaction[]> {
  const out: CbTransaction[] = [];
  let pageToken: string | null = null;
  for (let n = 0; n < 200; n++) {
    const j = await call(key, "/accounting/v1.0/transactions", { property: propertyId,
      json: { filters: serviceDateFilter(from, to), limit: TX_PAGE, sort: [{ field: "service_date", direction: "asc" }], ...(pageToken ? { pageToken } : {}) } });
    out.push(...((Array.isArray(j.transactions) ? j.transactions : []) as CbTransaction[]));
    pageToken = typeof j.nextPageToken === "string" && j.nextPageToken ? j.nextPageToken : null;
    if (!pageToken) return out;
  }
  // Plafond atteint : lecture incomplète, rien n'est remplacé (des journées réelles seraient écrasées).
  throw new CloudbedsError(413, `Cloudbeds : plus de ${200 * TX_PAGE} transactions du ${from} au ${to}, lecture incomplète : rien n'a été remplacé.`);
}

/**
 * Accès utilisable pour la connexion : la clé API telle quelle, ou le jeton OAuth, renouvelé (et rangé à nouveau
 * dans Vault) s'il expire dans les 5 minutes. Renouvellement refusé par Cloudbeds : 401, l'hôtel doit reconnecter.
 */
export async function cloudbedsKey(admin: SupabaseClient, connectionId: string): Promise<string> {
  const { data, error } = await admin.rpc("connector_token_get", { _connection_id: connectionId });
  if (error || !data) throw new CloudbedsError(401, "Clé Cloudbeds introuvable : l'hôtel doit reconnecter Daftime.");
  const stored = parseStoredToken(String(data));
  if (!needsRefresh(stored) || stored.mode !== "oauth") return bearerOf(stored);
  if (!stored.refresh_token) throw new CloudbedsError(401, RECONNECT);
  let j: Obj;
  try { j = await tokenCall({ grant_type: "refresh_token", refresh_token: stored.refresh_token }); }
  catch (e) { if (e instanceof CloudbedsError && e.status < 500) throw new CloudbedsError(401, RECONNECT, e.body); throw e; }
  const fresh = tokenFromResponse(j, Date.now(), stored.refresh_token);
  if (!fresh) throw new CloudbedsError(502, "Cloudbeds n'a pas renouvelé l'accès de l'hôtel.", j);
  const { error: te } = await admin.rpc("connector_token_set", { _connection_id: connectionId, _token: serializeToken(fresh) });
  if (te) throw te;
  return bearerOf(fresh);
}

/** Retrait côté Cloudbeds (déconnexion depuis la plateforme) : l'appli passe « disabled », les sessions sont coupées. */
export async function disableApp(key: string, propertyId: string): Promise<void> {
  await call(key, "/api/v1.3/postAppState", { form: { propertyID: propertyId, app_state: "disabled" } });
}

export type Conn = { id: string; client_id: string; external_account_id: string | null; meta: Obj | null };

/** Retire l'hôtel du dossier : journées, chiffres du registre et connexion (la clé part avec, en cascade). */
export async function purgeCloudbeds(admin: SupabaseClient, clientId: string, connIds: string[]) {
  if (connIds.length) {
    const { error } = await admin.from("src_connections").delete().in("id", connIds);
    if (error) throw error;
  }
  const { error: de } = await admin.from("src_pms_days").delete().eq("client_id", clientId).eq("source", CLOUDBEDS_SOURCE);
  if (de) throw de;
  const { error: fe } = await admin.from("std_facts").delete().eq("client_id", clientId).eq("source", CLOUDBEDS_SOURCE);
  if (fe) throw fe;
}

export type Attached = { client_id: string; property_id: string; property_name: string; others: number };

/**
 * Fin du branchement : dossier retrouvé (state créé depuis la plateforme : 15 minutes, usage unique, même utilisateur,
 * accès au dossier ; ou dossier choisi sur la page de la plateforme par un utilisateur qui y a accès), code échangé,
 * hôtel enregistré sur le dossier avec sa clé dans Vault. Un hôtel = un dossier ; un dossier = un hôtel Cloudbeds.
 */
export async function finishConnect(admin: SupabaseClient, code: string, from: { state: string; userId?: string } | { clientId: string; userId: string }): Promise<Attached> {
  let clientId: string;
  if ("state" in from) {
    const { data: st } = await admin.from("src_oauth_states").select("*").eq("state", from.state).maybeSingle();
    if (!st || st.provider !== CLOUDBEDS_PROVIDER) throw new StateError("Lien de connexion expiré ou déjà utilisé. Relance la connexion depuis la plateforme.");
    await admin.from("src_oauth_states").delete().eq("state", from.state); // usage unique
    if (from.userId && st.user_id !== from.userId) throw new StateError("Cette connexion a été lancée depuis un autre compte.");
    if (Date.now() - new Date(st.created_at).getTime() > STATE_TTL_MS) throw new StateError("Lien de connexion expiré. Relance la connexion depuis la plateforme.");
    const { data: allowed } = await admin.rpc("has_client_access", { _user_id: st.user_id, _client_id: st.client_id });
    if (allowed !== true) throw new StateError("Accès refusé à ce dossier");
    clientId = st.client_id;
  } else clientId = from.clientId; // accès au dossier déjà vérifié par l'appelant (requireDossierAccess)

  const { token, properties } = await exchangeCode(code);
  const hotels = await cloudbedsHotels(bearerOf(token));
  const granted = properties.length ? hotels.filter((h) => properties.includes(h.id)) : hotels;
  const hotel = granted[0] ?? hotels[0] ?? (properties[0] ? { id: properties[0], name: "Hôtel", organization_id: null, timezone: null, currency: null } : null);
  if (!hotel) throw new CloudbedsError(502, "Cloudbeds n'a renvoyé aucun établissement pour cette clé.");

  const { data: taken } = await admin.from("src_connections").select("client_id").eq("provider", CLOUDBEDS_PROVIDER).eq("external_account_id", hotel.id).neq("client_id", clientId).maybeSingle();
  if (taken) throw new StateError("Cet hôtel Cloudbeds est déjà relié à un autre dossier.");
  const { data: olds } = await admin.from("src_connections").select("id, external_account_id, meta").eq("client_id", clientId).eq("provider", CLOUDBEDS_PROVIDER);
  // Un autre hôtel remplace l'ancien sur ce dossier, avec ses journées et ses chiffres.
  const stale = (olds ?? []).filter((o: { external_account_id: string | null }) => o.external_account_id !== hotel.id);
  if (stale.length) await purgeCloudbeds(admin, clientId, stale.map((o: { id: string }) => o.id));
  const keep = (olds ?? []).find((o: { external_account_id: string | null }) => o.external_account_id === hotel.id) as { id: string; meta: Obj | null } | undefined;
  const others = granted.length > 1 ? granted.length - 1 : 0;
  // Lecture reprise au début (13 mois) à chaque branchement : un hôtel reconnecté après une coupure n'a pas de trou.
  const row = { client_id: clientId, provider: CLOUDBEDS_PROVIDER, nango_connection_id: null, external_account_id: hotel.id, scopes: [], status: "active", sync_cursor: null,
    last_error: others ? `La clé donne accès à ${granted.length} établissements : seul « ${hotel.name} » est lu sur ce dossier.` : null,
    meta: { ...(keep?.meta ?? {}), property_name: hotel.name, organization_id: hotel.organization_id, timezone: hotel.timezone, currency: hotel.currency,
      properties: granted.map((h) => ({ id: h.id, name: h.name })) } };
  const { data: saved, error: se } = keep
    ? await admin.from("src_connections").update(row).eq("id", keep.id).select("id").single()
    : await admin.from("src_connections").insert(row).select("id").single();
  if (se || !saved) throw se ?? new Error("connexion non enregistrée");
  const { error: te } = await admin.rpc("connector_token_set", { _connection_id: saved.id, _token: serializeToken(token) });
  if (te) { if (!keep) await admin.from("src_connections").delete().eq("id", saved.id); throw te; }
  return { client_id: clientId, property_id: hotel.id, property_name: hotel.name, others };
}

/** State inconnu (branchement lancé depuis la Marketplace Cloudbeds ou par le lien direct, pas depuis la plateforme). */
export async function knownState(admin: SupabaseClient, state: string | null): Promise<boolean> {
  if (!state) return false;
  const { data } = await admin.from("src_oauth_states").select("provider").eq("state", state).maybeSingle();
  return data?.provider === CLOUDBEDS_PROVIDER;
}
