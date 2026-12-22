// Appels à l'API AIRWALLEX pour un compte client, et écriture du registre. Deux façons de relier un compte :
//  - OAuth du programme partenaire (appli Daftime chez Airwallex) : jeton de renouvellement gardé ;
//  - CLÉ API « scoped » créée dans le compte du client (lecture seule sur Balances) : identifiant + clé gardés,
//    échangés contre un jeton de 30 minutes (POST /api/v1/authentication/login). Ne demande pas l'appli partenaire.
// Secrets : AIRWALLEX_CLIENT_ID, AIRWALLEX_CLIENT_SECRET (appli partenaire Daftime), AIRWALLEX_ENV (sandbox |
// production, défaut production) ; AIRWALLEX_REDIRECT_URI (défaut : page /connect/airwallex/callback, à faire
// déclarer chez Airwallex) ; AIRWALLEX_API_URL, AIRWALLEX_AUTHORIZE_URL, AIRWALLEX_API_VERSION seulement si
// Airwallex indique d'autres valeurs.
//
// Jetons : seul le jeton de renouvellement est gardé (Supabase Vault, connector_token_set), avec sa date de fin.
// Il est à usage unique : chaque lecture en obtient un nouveau, rangé AVANT toute autre chose. Une seule lecture à
// la fois par connexion (verrou dans sync_cursor) : deux renouvellements en même temps révoqueraient l'accès.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { counterparty } from "./parsers.ts";
import { uniqueKeys } from "./accountingBank.ts";
import { mergeBankAnchors, replaceBankTransactions } from "./connectorWrites.ts";
import { clientTimeZone, dayBefore, localDate, type ZoneClient } from "./clientZone.ts";
import { fetchRetry } from "./httpRetry.ts";
import {
  AIRWALLEX_API_VERSION, parseSecret, AIRWALLEX_SOURCE, airwallexBalances, airwallexFrom, airwallexHosts, airwallexTxRows, airwallexWindows,
  checkWithBalances, isRevokedGrant, type AirwallexEnv,
} from "./airwallex.ts";

export const AIRWALLEX_ENV: AirwallexEnv = Deno.env.get("AIRWALLEX_ENV") === "sandbox" ? "sandbox" : "production";
export const AIRWALLEX_CLIENT_ID = Deno.env.get("AIRWALLEX_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("AIRWALLEX_CLIENT_SECRET") ?? "";
export const AIRWALLEX_HOSTS = airwallexHosts(AIRWALLEX_ENV, { api: Deno.env.get("AIRWALLEX_API_URL") ?? "", authorize: Deno.env.get("AIRWALLEX_AUTHORIZE_URL") ?? "" });
export const AIRWALLEX_REDIRECT_URI = Deno.env.get("AIRWALLEX_REDIRECT_URI") ?? "https://www.daftime-advisory-platform.com/connect/airwallex/callback";
const API_VERSION = Deno.env.get("AIRWALLEX_API_VERSION") ?? AIRWALLEX_API_VERSION;
export const airwallexConfigured = () => !!(AIRWALLEX_CLIENT_ID && CLIENT_SECRET);
// Identifiants absents : 409 (pas 5xx, réservé aux pannes de démarrage par le script de déploiement), après l'auth.
export const NOT_CONFIGURED = "Airwallex n'est pas encore configuré (identifiants de l'appli partenaire manquants).";
export const REVOKED = "Accès Airwallex retiré ou expiré : le client doit reconnecter son compte.";
export const KEY_REFUSED = "Clé API Airwallex refusée (supprimée, désactivée ou mal copiée) : colle une nouvelle clé.";

type Obj = Record<string, unknown>;
export class AirwallexError extends Error { constructor(public status: number, msg: string, public body: Obj = {}, public revoked = false) { super(msg); } }

export type Grant = { access_token: string; refresh_token: string; refresh_expires_at: string | null; account_id: string; org_id: string; scope: string };
export type Meta = { mode?: "oauth" | "api_key"; account_id?: string; org_id?: string; scope?: string; refresh_expires_at?: string | null; accounts?: { id: string; label: string }[]; invert?: boolean; fee_on_top?: boolean };
export type Conn = { id: string; client_id: string; external_account_id: string; meta: Meta | null; sync_cursor: { through?: string; tz?: string; lock_until?: string | null } | null };

// Échange au point d'entrée OAuth (code reçu au retour, ou renouvellement).
async function tokenRequest(params: Record<string, string>): Promise<Grant> {
  const r = await fetch(`${AIRWALLEX_HOSTS.api}/oauth/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: AIRWALLEX_CLIENT_ID, client_secret: CLIENT_SECRET, ...params }),
  });
  const t = await r.text();
  let j: Obj = {}; try { j = t ? JSON.parse(t) : {}; } catch { j = { message: t.slice(0, 300) }; }
  if (!r.ok) throw new AirwallexError(r.status, `Airwallex (jeton) ${r.status} : ${String(j.error_description ?? j.error ?? j.message ?? "").slice(0, 200)}`, j);
  if (!j.access_token || !j.refresh_token) throw new AirwallexError(502, "Airwallex n'a pas renvoyé de jeton.");
  const life = Number(j.refresh_token_expires_in);
  return {
    access_token: String(j.access_token), refresh_token: String(j.refresh_token),
    refresh_expires_at: isFinite(life) && life > 0 ? new Date(Date.now() + life * 1000).toISOString() : null,
    account_id: String(j.account_id ?? ""), org_id: String(j.org_id ?? ""), scope: String(j.scope ?? ""),
  };
}

export const exchangeCode = (code: string) => tokenRequest({ grant_type: "authorization_code", code, redirect_uri: AIRWALLEX_REDIRECT_URI });

export async function saveSecret(admin: SupabaseClient, connectionId: string, secret: Record<string, unknown>) {
  const payload = JSON.stringify(secret);
  let { error } = await admin.rpc("connector_token_set", { _connection_id: connectionId, _token: payload });
  if (error) ({ error } = await admin.rpc("connector_token_set", { _connection_id: connectionId, _token: payload })); // une seconde chance : l'ancien jeton ne vit que 60 s
  if (error) throw error;
}

// Connexion par CLÉ API : jeton de 30 minutes. Les deux en-têtes ne servent qu'ici.
export async function apiKeyLogin(clientId: string, apiKey: string): Promise<string> {
  const r = await fetch(`${AIRWALLEX_HOSTS.api}/api/v1/authentication/login`, {
    method: "POST", headers: { "x-client-id": clientId, "x-api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
  });
  const t = await r.text();
  let j: Obj = {}; try { j = t ? JSON.parse(t) : {}; } catch { j = { message: t.slice(0, 300) }; }
  if (!r.ok) throw new AirwallexError(r.status, `Airwallex (connexion par clé) ${r.status} : ${String(j.message ?? j.code ?? "").slice(0, 200)}`, j, r.status === 401 || r.status === 403);
  if (!j.token) throw new AirwallexError(502, "Airwallex n'a pas renvoyé de jeton.");
  return String(j.token);
}

// Nouveau jeton d'accès. OAuth : 5 minutes, le jeton de renouvellement suivant est rangé aussitôt. Clé API : 30 minutes.
async function freshAccessToken(admin: SupabaseClient, conn: Conn): Promise<string> {
  const { data: raw, error } = await admin.rpc("connector_token_get", { _connection_id: conn.id });
  if (error || !raw) throw new AirwallexError(409, "Jeton Airwallex introuvable : reconnecte le compte.");
  const secret = parseSecret(raw);
  if (secret.mode === "api_key") {
    try { return await apiKeyLogin(secret.client_id, secret.api_key); }
    catch (e) {
      if (e instanceof AirwallexError && e.revoked) {
        await admin.from("src_connections").update({ status: "revoked", last_error: KEY_REFUSED }).eq("id", conn.id);
        throw new AirwallexError(401, KEY_REFUSED, e.body, true);
      }
      throw e;
    }
  }
  if (!airwallexConfigured()) throw new AirwallexError(409, NOT_CONFIGURED);
  let g: Grant;
  try { g = await tokenRequest({ grant_type: "refresh_token", refresh_token: secret.refresh_token }); }
  catch (e) {
    if (e instanceof AirwallexError && isRevokedGrant(e.status, e.body)) {
      await admin.from("src_connections").update({ status: "revoked", last_error: REVOKED }).eq("id", conn.id);
      throw new AirwallexError(401, REVOKED, e.body, true);
    }
    throw e;
  }
  await saveSecret(admin, conn.id, { mode: "oauth", refresh_token: g.refresh_token, refresh_expires_at: g.refresh_expires_at });
  conn.meta = { ...(conn.meta ?? {}), refresh_expires_at: g.refresh_expires_at };
  return g.access_token;
}

export async function get(token: string, path: string, query: Record<string, string> = {}): Promise<Obj> {
  const q = new URLSearchParams(query);
  const qs = q.toString();
  const r = await fetchRetry(`${AIRWALLEX_HOSTS.api}${path}${qs ? `?${qs}` : ""}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(API_VERSION ? { "x-api-version": API_VERSION } : {}) },
  });
  const t = await r.text();
  let j: unknown = {}; try { j = t ? JSON.parse(t) : {}; } catch { j = { message: t.slice(0, 300) }; }
  if (!r.ok) {
    const o = (j && typeof j === "object" && !Array.isArray(j) ? j : {}) as Obj;
    throw new AirwallexError(r.status, `Airwallex ${r.status} : ${String(o.message ?? o.code ?? t.slice(0, 200))}`, o);
  }
  return (Array.isArray(j) ? { items: j } : j) as Obj;
}

// Verrou d'une lecture (3 minutes au plus) : posé seulement s'il n'y en a pas, ou s'il a expiré (mise à jour
// conditionnelle : la seconde lecture simultanée ne trouve plus de ligne à modifier).
async function lock(admin: SupabaseClient, conn: Conn): Promise<boolean> {
  const now = new Date().toISOString();
  const cursor = { ...(conn.sync_cursor ?? {}), lock_until: new Date(Date.now() + 3 * 60_000).toISOString() };
  const { data, error } = await admin.from("src_connections").update({ sync_cursor: cursor }).eq("id", conn.id)
    .or(`sync_cursor.is.null,sync_cursor->>lock_until.is.null,sync_cursor->>lock_until.lt."${now}"`).select("id");
  if (error) throw error;
  return !!data?.length;
}

export type ReadResult = { ok: boolean; busy?: boolean; revoked?: boolean; transactions: number; accounts: string[]; months: string[]; warnings: string[] };

// Lecture du compte Airwallex relié → registre du dossier. Reprend 14 jours avant la dernière lecture (13 mois la
// première fois), remplace la période lue, met à jour les soldes de référence de chaque devise.
export async function readAirwallex(admin: SupabaseClient, conn: Conn): Promise<ReadResult> {
  const empty = { transactions: 0, accounts: [], months: [], warnings: [] };
  // Jours et mois LOCAUX du dossier. Fuseau changé depuis la dernière lecture (ou jamais noté) : tout est relu, pour
  // que l'historique entier soit daté de la même façon.
  const { data: zc } = await admin.from("clients").select("currency, location, timezone").eq("id", conn.client_id).maybeSingle();
  const tz = clientTimeZone(zc as ZoneClient);
  if (!(await lock(admin, conn))) return { ok: false, busy: true, ...empty };
  const clientId = conn.client_id, accountId = conn.external_account_id;
  const through = conn.sync_cursor?.through ?? null;
  const resume = conn.sync_cursor?.tz === tz ? through : null;
  let done = false;
  try {
    let token = await freshAccessToken(admin, conn);
    const call = async (path: string, q: Record<string, string> = {}) => {
      try { return await get(token, path, q); }
      catch (e) { if (!(e instanceof AirwallexError) || e.status !== 401) throw e; token = await freshAccessToken(admin, conn); return await get(token, path, q); }
    };
    const now = new Date(); const today = localDate(now, tz);
    const from = airwallexFrom(now, resume, tz);
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

    // Airwallex compte en UTC : on demande depuis la veille pour avoir les premières heures du jour local, puis on ne
    // garde que les jours locaux de la période.
    const items: Obj[] = [];
    for (const w of airwallexWindows(dayBefore(from), tomorrow)) {
      let page: string | null = null;
      for (let n = 0; n < 200; n++) {
        const r = await call("/api/v1/balances/history", { ...w, page_size: "2000", ...(page ? { page } : {}) });
        items.push(...((Array.isArray(r.items) ? r.items : []) as Obj[]));
        page = r.has_more && r.page_after ? String(r.page_after) : null;
        if (!page) break;
      }
      // Plafond atteint : lecture incomplète, rien n'est remplacé (des mouvements réels seraient effacés).
      if (page) throw new Error(`Airwallex : plus de 400 000 lignes du ${w.from_post_at.slice(0, 10)} au ${w.to_post_at.slice(0, 10)}, lecture incomplète : rien n'a été remplacé.`);
    }

    // Sens des montants et frais : vérifiés sur les soldes ; à défaut, la dernière lecture nette fait foi.
    const meta: Meta = { ...(conn.meta ?? {}) };
    const check = checkWithBalances(items);
    const warnings: string[] = [];
    if (check.verdict !== "unclear") { meta.invert = check.invert; meta.fee_on_top = check.feeOnTop; }
    else if (check.checked >= 3 && meta.invert === undefined) warnings.push("sens des montants non confirmé par les soldes : à vérifier sur un relevé Airwallex");
    const txs = uniqueKeys(airwallexTxRows(items, accountId, { invert: !!meta.invert, feeOnTop: !!meta.fee_on_top }, tz).filter((t) => t.date >= from));

    let balances: ReturnType<typeof airwallexBalances> = [];
    try {
      const cur = await call("/api/v1/balances/current");
      balances = airwallexBalances((Array.isArray(cur.items) ? cur.items : []) as Obj[], today, new Set(txs.map((t) => t.currency ?? "")));
    } catch (e) { warnings.push(`soldes du jour non lus (${e instanceof Error ? e.message.slice(0, 120) : e})`); }

    // Remplacement « tout ou rien » de la période lue (clé = compte Airwallex, toutes devises).
    const rows = txs.map((t) => ({ client_id: clientId, source: AIRWALLEX_SOURCE, account: t.account, tx_date: t.date, amount: t.amount, currency: t.currency,
      label: t.label, counterparty: counterparty(t.label), dedup_key: `${clientId}|${t.key}` }));
    await replaceBankTransactions(admin, { client_id: clientId, source: AIRWALLEX_SOURCE, from, keyPrefixes: [`${clientId}|${AIRWALLEX_SOURCE}|${accountId}|`], rows });

    // Comptes (une ligne par devise) et soldes de référence : ceux d'Airwallex remplacés, les autres gardés.
    const labels = new Map<string, string>();
    for (const t of txs) labels.set(t.currency ?? "", t.account);
    for (const b of balances) labels.set(b.currency ?? "", b.account);
    for (const a of meta.accounts ?? []) if (!labels.has(a.id)) labels.set(a.id, a.label);
    const accounts = [...labels].filter(([id]) => id).map(([id, label]) => ({ id, label })).sort((a, b) => a.id.localeCompare(b.id));
    if (balances.length) await mergeBankAnchors(admin, { client_id: clientId, dropSource: AIRWALLEX_SOURCE, dropAccounts: accounts.map((a) => a.label),
      anchors: balances.map((b) => ({ account: b.account, date: b.date, balance: b.balance, currency: b.currency, source: AIRWALLEX_SOURCE })) });

    await admin.from("src_connections").update({ status: "active", last_synced_at: new Date().toISOString(),
      last_error: warnings.length ? warnings.join(" ; ").slice(0, 500) : null, meta: { ...meta, refresh_expires_at: conn.meta?.refresh_expires_at ?? meta.refresh_expires_at, accounts }, sync_cursor: { through: today, tz, lock_until: null } }).eq("id", conn.id);
    done = true;
    return { ok: true, transactions: rows.length, accounts: accounts.map((a) => a.label), warnings,
      months: [...new Set(rows.map((r) => r.tx_date.slice(0, 7)))].sort().map((m) => `${m}-01`) };
  } catch (e) {
    if (e instanceof AirwallexError && e.revoked) return { ok: false, revoked: true, ...empty };
    throw e;
  } finally {
    // Verrou levé quoi qu'il arrive (le point de reprise ne bouge pas si la lecture a échoué).
    if (!done) await admin.from("src_connections").update({ sync_cursor: { ...(through ? { through } : {}), ...(conn.sync_cursor?.tz ? { tz: conn.sync_cursor.tz } : {}), lock_until: null }, meta: conn.meta }).eq("id", conn.id);
  }
}

// Retrait d'un compte Airwallex du dossier : ses mouvements, ses soldes de référence, la connexion (jeton compris,
// supprimé en cascade). Airwallex n'a pas d'appel pour couper l'accès : le client le retire dans
// Settings → Connections de son compte ; sans jeton gardé, Daftime ne peut de toute façon plus rien lire.
export async function removeAirwallex(admin: SupabaseClient, clientId: string, connIds: string[]) {
  const { error } = await admin.from("src_bank_transactions").delete().eq("client_id", clientId).eq("source", AIRWALLEX_SOURCE);
  if (error) throw error;
  await mergeBankAnchors(admin, { client_id: clientId, dropSource: AIRWALLEX_SOURCE, anchors: [] });
  if (connIds.length) await admin.from("src_connections").delete().in("id", connIds);
}

// Rattache un compte Airwallex au dossier (un par dossier : un autre compte remplace l'ancien et ses chiffres) et
// range son secret dans Vault. Renvoie l'identifiant de la connexion.
export async function attachAirwallex(admin: SupabaseClient, clientId: string, accountId: string, meta: Meta, scopes: string[], secret: Record<string, unknown>): Promise<string> {
  const { data: olds } = await admin.from("src_connections").select("id, external_account_id").eq("client_id", clientId).eq("provider", "airwallex");
  const stale = (olds ?? []).filter((o: { external_account_id: string | null }) => o.external_account_id !== accountId).map((o: { id: string }) => o.id);
  if (stale.length) await removeAirwallex(admin, clientId, stale);
  const keep = (olds ?? []).find((o: { external_account_id: string | null }) => o.external_account_id === accountId) as { id: string } | undefined;
  const row = { client_id: clientId, provider: "airwallex", nango_connection_id: null, external_account_id: accountId, scopes, status: "active", last_error: null, meta };
  const { data: saved, error: se } = keep
    ? await admin.from("src_connections").update(row).eq("id", keep.id).select("id").single()
    : await admin.from("src_connections").insert(row).select("id").single();
  if (se || !saved) throw se ?? new Error("connexion non enregistrée");
  try { await saveSecret(admin, saved.id, secret); }
  catch (e) { if (!keep) await admin.from("src_connections").delete().eq("id", saved.id); throw e; }
  return saved.id;
}
