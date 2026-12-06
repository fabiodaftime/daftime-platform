// Appels à l'API FINVERSE (banques de Hong Kong) et écriture du registre.
// Secrets : FINVERSE_CLIENT_ID, FINVERSE_CLIENT_SECRET (appli Daftime du tableau de bord Finverse) ;
// FINVERSE_REDIRECT_URI (défaut : la fonction finverse-callback du projet, à déclarer dans l'appli Finverse) ;
// FINVERSE_API_URL seulement si Finverse indique une autre adresse.
//
// Jetons : un jeton « client » (appli Daftime, 60 minutes) pour créer les liens et échanger les codes ; un jeton
// par banque reliée (login identity), avec son jeton de renouvellement, gardés dans Supabase Vault.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { counterparty } from "./parsers.ts";
import { uniqueKeys, type AccBalance } from "./accountingBank.ts";
import {
  accountBalance, accountLabel, checkWithRunningBalance, FINVERSE_API, FINVERSE_PAGE, FINVERSE_SOURCE, finverseSince, finverseTxRows,
  institutionName, loginState, readableAccounts,
} from "./finverse.ts";

const CLIENT_ID = Deno.env.get("FINVERSE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("FINVERSE_CLIENT_SECRET") ?? "";
const API = (Deno.env.get("FINVERSE_API_URL") || FINVERSE_API).replace(/\/$/, "");
export const FINVERSE_REDIRECT_URI = Deno.env.get("FINVERSE_REDIRECT_URI") || `${(Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "")}/functions/v1/finverse-callback`;
export const finverseConfigured = () => !!(CLIENT_ID && CLIENT_SECRET);
// Identifiants absents : 409 (pas 5xx, réservé aux pannes de démarrage par le script de déploiement), après l'auth.
export const NOT_CONFIGURED = "Finverse n'est pas encore configuré (identifiants de l'appli manquants).";
export const RECONNECT = "Accès à la banque expiré ou retiré : le client doit la reconnecter.";

type Obj = Record<string, unknown>;
export class FinverseError extends Error { constructor(public status: number, msg: string, public body: Obj = {}) { super(msg); } }

async function call(path: string, init: { method?: string; token: string; json?: unknown; form?: Record<string, string>; query?: Record<string, string> }): Promise<Obj> {
  const qs = init.query ? new URLSearchParams(init.query).toString() : "";
  const headers: Record<string, string> = { Authorization: `Bearer ${init.token}`, Accept: "application/json" };
  let body: string | undefined;
  if (init.json !== undefined) { headers["Content-Type"] = "application/json"; body = JSON.stringify(init.json); }
  if (init.form) { headers["Content-Type"] = "application/x-www-form-urlencoded"; body = new URLSearchParams(init.form).toString(); }
  const r = await fetch(`${API}${path}${qs ? `?${qs}` : ""}`, { method: init.method ?? (body ? "POST" : "GET"), headers, body });
  const t = await r.text();
  let j: unknown = {}; try { j = t ? JSON.parse(t) : {}; } catch { j = { message: t.slice(0, 300) }; }
  const o = (j && typeof j === "object" && !Array.isArray(j) ? j : { items: j }) as Obj;
  if (!r.ok) {
    const err = (o.error && typeof o.error === "object" ? o.error : o) as Obj;
    throw new FinverseError(r.status, `Finverse ${r.status} : ${String(err.message ?? err.details ?? err.error ?? t.slice(0, 200)).slice(0, 200)}`, o);
  }
  return o;
}

// Jeton de l'appli Daftime (60 minutes), gardé le temps de l'appel de la fonction.
let customer: { token: string; until: number } | null = null;
export async function customerToken(): Promise<string> {
  if (customer && customer.until > Date.now() + 60_000) return customer.token;
  const r = await fetch(`${API}/auth/customer/token`, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, grant_type: "client_credentials" }),
  });
  const t = await r.text();
  let j: Obj = {}; try { j = t ? JSON.parse(t) : {}; } catch { j = { message: t.slice(0, 300) }; }
  if (!r.ok || !j.access_token) throw new FinverseError(r.status || 502, `Finverse (jeton de l'appli) ${r.status} : ${String(j.message ?? t.slice(0, 200))}`, j);
  customer = { token: String(j.access_token), until: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return customer.token;
}

// Page Finverse Link pour relier une banque à ce dossier. Retour sur FINVERSE_REDIRECT_URI avec code et state.
export async function linkUrl(clientId: string, state: string): Promise<string> {
  const body = {
    client_id: CLIENT_ID, user_id: `daftime_${clientId}`, redirect_uri: FINVERSE_REDIRECT_URI, state,
    response_mode: "form_post", response_type: "code", grant_type: "client_credentials",
    // Page Finverse ouverte en pleine page (pas dans un cadre) : à la fin, elle renvoie seule le navigateur vers
    // l'adresse de retour. Sans cela (mode « iframe » par défaut), le bouton « Continue » ne fait rien.
    ui_mode: "auto_redirect",
  };
  let r: Obj;
  try { r = await call("/link/token", { token: await customerToken(), json: body }); }
  catch (e) {
    // Mode refusé par Finverse : lien sans mode (la connexion se termine quand même par finverse-callback).
    if (!(e instanceof FinverseError) || (e.status !== 400 && e.status !== 422)) throw e;
    console.warn("finverse link sans ui_mode :", e.message);
    const { ui_mode: _omit, ...plain } = body;
    r = await call("/link/token", { token: await customerToken(), json: plain });
  }
  const url = String(r.link_url ?? "");
  if (!url) throw new FinverseError(502, "Finverse n'a pas renvoyé de page de connexion.");
  return url;
}

export type Tokens = { access_token: string; refresh_token: string | null; expires_at: string | null; login_identity_id: string };
const expiry = (s: unknown) => { const n = Number(s); return isFinite(n) && n > 0 ? new Date(Date.now() + n * 1000).toISOString() : null; };

export async function exchangeCode(code: string): Promise<Tokens> {
  const r = await call("/auth/token", { token: await customerToken(), form: { grant_type: "authorization_code", code, client_id: CLIENT_ID, redirect_uri: FINVERSE_REDIRECT_URI } });
  if (!r.access_token || !r.login_identity_id) throw new FinverseError(502, "Finverse n'a pas renvoyé de jeton pour cette banque.", r);
  return { access_token: String(r.access_token), refresh_token: r.refresh_token ? String(r.refresh_token) : null, expires_at: expiry(r.expires_in), login_identity_id: String(r.login_identity_id) };
}

export async function saveTokens(admin: SupabaseClient, connectionId: string, t: Tokens) {
  const { error } = await admin.rpc("connector_token_set", { _connection_id: connectionId, _token: JSON.stringify(t) });
  if (error) throw error;
}

type Meta = { bank_name?: string; institution_id?: string; accounts?: { id: string; label: string }[]; invert?: boolean };
export type Conn = { id: string; client_id: string; external_account_id: string; meta: Meta | null; status?: string };

// Jeton de la banque reliée : celui gardé tant qu'il vit, sinon renouvelé (le jeton de renouvellement est gardé
// si Finverse n'en donne pas de nouveau). Renouvellement refusé → banque à reconnecter.
async function loginToken(admin: SupabaseClient, conn: Conn, force = false): Promise<string> {
  const { data: raw, error } = await admin.rpc("connector_token_get", { _connection_id: conn.id });
  if (error || !raw) throw new FinverseError(409, "Jeton Finverse introuvable : reconnecte la banque.");
  const t = JSON.parse(String(raw)) as Tokens;
  if (!force && t.access_token && (!t.expires_at || Date.parse(t.expires_at) > Date.now() + 120_000)) return t.access_token;
  if (!t.refresh_token) throw await reconnect(admin, conn);
  let r: Obj;
  // La doc ne dit pas quel jeton accompagne le renouvellement : celui de l'appli, sinon l'ancien de la banque.
  try { r = await call("/auth/token/refresh", { token: await customerToken(), json: { refresh_token: t.refresh_token } }); }
  catch (e) {
    if (!(e instanceof FinverseError) || (e.status !== 401 && e.status !== 403)) throw e;
    try { r = await call("/auth/token/refresh", { token: t.access_token, json: { refresh_token: t.refresh_token } }); }
    catch (e2) { if (e2 instanceof FinverseError && e2.status >= 400 && e2.status < 500) throw await reconnect(admin, conn); throw e2; }
  }
  if (!r.access_token) throw await reconnect(admin, conn);
  const next: Tokens = { ...t, access_token: String(r.access_token), refresh_token: r.refresh_token ? String(r.refresh_token) : t.refresh_token, expires_at: expiry(r.expires_in) };
  await saveTokens(admin, conn.id, next);
  return next.access_token;
}
async function reconnect(admin: SupabaseClient, conn: Conn) {
  await admin.from("src_connections").update({ status: "revoked", last_error: RECONNECT }).eq("id", conn.id);
  return new FinverseError(401, RECONNECT);
}

// Appel avec le jeton de la banque ; un 401 → jeton renouvelé une fois.
async function data(admin: SupabaseClient, conn: Conn, path: string, init: { method?: string; json?: unknown; query?: Record<string, string> } = {}) {
  try { return await call(path, { ...init, token: await loginToken(admin, conn) }); }
  catch (e) { if (!(e instanceof FinverseError) || e.status !== 401) throw e; return await call(path, { ...init, token: await loginToken(admin, conn, true) }); }
}

// Banque reliée (après l'échange du code) : nom de la banque, rangée comme connexion du dossier.
export async function describeLogin(token: string): Promise<{ bank: string; institution_id: string; state: ReturnType<typeof loginState> }> {
  const r = await call("/login_identity", { token });
  const li = (r.login_identity ?? {}) as Obj, inst = (r.institution ?? {}) as Obj;
  return { bank: institutionName(inst), institution_id: String(inst.institution_id ?? li.institution_id ?? ""), state: loginState(li) };
}

export type ReadResult = { ok: boolean; pending?: boolean; reconnect?: boolean; transactions: number; accounts: string[]; months: string[]; warnings: string[] };

// Lecture d'une banque reliée → registre du dossier : remplace la période lue (13 mois) pour cette banque, met à
// jour les soldes de référence de ses comptes.
export async function readLogin(admin: SupabaseClient, conn: Conn): Promise<ReadResult> {
  const clientId = conn.client_id, loginId = conn.external_account_id;
  const meta: Meta = { ...(conn.meta ?? {}) };
  const empty = { transactions: 0, accounts: [] as string[], months: [] as string[], warnings: [] as string[] };
  const now = new Date(); const from = finverseSince(now), today = now.toISOString().slice(0, 10);

  const li = await data(admin, conn, "/login_identity");
  const bank = meta.bank_name || institutionName(li.institution);
  const st = loginState(li.login_identity);
  if (st === "pending") {
    await admin.from("src_connections").update({ last_error: "Finverse rassemble encore les données de la banque : relance la lecture dans quelques minutes." }).eq("id", conn.id);
    return { ok: false, pending: true, ...empty };
  }
  if (st === "error") {
    const why = String(((li.login_identity ?? {}) as Obj).status_details ?? ((li.login_identity ?? {}) as Obj).error ?? "").slice(0, 200);
    await admin.from("src_connections").update({ last_error: `La banque n'a pas pu être lue${why ? ` (${why})` : ""} : le client doit peut-être la reconnecter.` }).eq("id", conn.id);
    return { ok: false, reconnect: true, ...empty };
  }

  const ar = await data(admin, conn, "/accounts");
  const accs = readableAccounts((Array.isArray(ar.accounts) ? ar.accounts : []) as Obj[]);
  const labels = new Map<string, string>(); const balances: (AccBalance & { date: string })[] = [];
  for (const a of accs) {
    const id = String(a.account_id ?? ""); if (!id) continue;
    const label = accountLabel(a, bank); labels.set(id, label);
    const b = accountBalance(a, label, today); if (b) balances.push(b);
  }

  const raw: Obj[] = [];
  for (let offset = 0, n = 0; n < 200; n++) {
    const r = await data(admin, conn, "/transactions", { query: { offset: String(offset), limit: String(FINVERSE_PAGE) } });
    const page = (Array.isArray(r.transactions) ? r.transactions : []) as Obj[];
    raw.push(...page); offset += page.length;
    const total = Number(r.total_transactions);
    if (!page.length || (isFinite(total) && offset >= total)) break;
  }
  const check = checkWithRunningBalance(raw);
  const warnings: string[] = [];
  if (check.verdict !== "unclear") meta.invert = check.invert;
  else if (meta.invert === undefined) warnings.push("sens des montants non confirmé par les soldes : à vérifier sur un relevé");
  const txs = uniqueKeys(finverseTxRows(raw, labels, loginId, from, !!meta.invert));

  const { error: de } = await admin.from("src_bank_transactions").delete().eq("client_id", clientId).eq("source", FINVERSE_SOURCE)
    .like("dedup_key", `${clientId}|${FINVERSE_SOURCE}|${loginId}|%`).gte("tx_date", from);
  if (de) throw de;
  const rows = txs.map((t) => ({ client_id: clientId, source: FINVERSE_SOURCE, account: t.account, tx_date: t.date, amount: t.amount, currency: t.currency,
    label: t.label, counterparty: counterparty(t.label), dedup_key: `${clientId}|${t.key}` }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("src_bank_transactions").upsert(rows.slice(i, i + 500), { onConflict: "dedup_key" });
    if (error) throw error;
  }
  const accounts = [...labels].map(([id, label]) => ({ id, label }));
  if (balances.length) {
    const { data: cl } = await admin.from("clients").select("cost_params").eq("id", clientId).maybeSingle();
    const cp = { ...(((cl as { cost_params?: Obj } | null)?.cost_params) ?? {}) } as { bank_anchors?: { account: string; date: string; balance: number; source?: string }[] };
    const mine = new Set([...(meta.accounts ?? []).map((a) => a.label), ...accounts.map((a) => a.label)]);
    cp.bank_anchors = [...(cp.bank_anchors ?? []).filter((x) => !mine.has(x.account)), ...balances.map((b) => ({ account: b.account, date: b.date, balance: b.balance, source: FINVERSE_SOURCE }))];
    await admin.from("clients").update({ cost_params: cp }).eq("id", clientId);
  }
  await admin.from("src_connections").update({ status: "active", last_synced_at: new Date().toISOString(), last_error: warnings.length ? warnings.join(" ; ") : null,
    meta: { ...meta, bank_name: bank, accounts } }).eq("id", conn.id);
  return { ok: true, transactions: rows.length, accounts: accounts.map((a) => a.label), warnings,
    months: [...new Set(rows.map((r) => r.tx_date.slice(0, 7)))].sort().map((m) => `${m}-01`) };
}

// Nouvelle lecture demandée à la banque, sans le client (possible seulement si la banque ne redemande pas de code
// de sécurité). Les données arrivent quelques minutes plus tard : « Synchroniser » les lit.
export async function requestRefresh(admin: SupabaseClient, conn: Conn): Promise<"started" | "reconnect"> {
  try { await data(admin, conn, "/login_identity/refresh", { json: { user_present: false } }); return "started"; }
  catch (e) { if (e instanceof FinverseError && e.status >= 400 && e.status < 500 && e.status !== 429) return "reconnect"; throw e; }
}

// Banque déliée : supprimée chez Finverse (si possible), ses mouvements, soldes et la connexion retirés du dossier.
export async function removeLogin(admin: SupabaseClient, conn: Conn) {
  try { await data(admin, conn, "/login_identity", { method: "DELETE" }); }
  catch (e) { console.warn("finverse delete :", e instanceof Error ? e.message : e); } // déjà supprimée ou jeton expiré : on retire quand même
  const { error } = await admin.from("src_bank_transactions").delete().eq("client_id", conn.client_id).eq("source", FINVERSE_SOURCE)
    .like("dedup_key", `${conn.client_id}|${FINVERSE_SOURCE}|${conn.external_account_id}|%`);
  if (error) throw error;
  const labels = new Set((conn.meta?.accounts ?? []).map((a) => a.label));
  if (labels.size) {
    const { data: cl } = await admin.from("clients").select("cost_params").eq("id", conn.client_id).maybeSingle();
    const cp = { ...(((cl as { cost_params?: Obj } | null)?.cost_params) ?? {}) } as { bank_anchors?: { account: string }[] };
    if (cp.bank_anchors?.some((x) => labels.has(x.account))) {
      cp.bank_anchors = cp.bank_anchors.filter((x) => !labels.has(x.account));
      await admin.from("clients").update({ cost_params: cp }).eq("id", conn.client_id);
    }
  }
  await admin.from("src_connections").delete().eq("id", conn.id);
}

// Retour de Finverse Link : « state » vérifié (créé par un utilisateur ayant accès au dossier, 15 minutes, usage
// unique), code échangé, banque enregistrée sur le dossier avec ses jetons dans Vault. Utilisé par finverse-callback
// (appel de la page Finverse, sans session) et par finverse-connect « callback » (page de la plateforme).
export const STATE_TTL_MS = 15 * 60_000;
export type Attached = { client_id: string; user_id: string; bank: string; login_identity_id: string };
export class StateError extends Error {}
export async function finishLink(admin: SupabaseClient, code: string, state: string, userId?: string): Promise<Attached> {
  const { data: st } = await admin.from("src_oauth_states").select("*").eq("state", state).maybeSingle();
  if (!st || st.provider !== "finverse") throw new StateError("Lien de connexion expiré ou déjà utilisé. Relance la connexion depuis la plateforme.");
  await admin.from("src_oauth_states").delete().eq("state", state); // usage unique
  if (userId && st.user_id !== userId) throw new StateError("Cette connexion a été lancée depuis un autre compte.");
  if (Date.now() - new Date(st.created_at).getTime() > STATE_TTL_MS) throw new StateError("Lien de connexion expiré. Relance la connexion depuis la plateforme.");
  const { data: allowed } = await admin.rpc("has_client_access", { _user_id: st.user_id, _client_id: st.client_id });
  if (allowed !== true) throw new StateError("Accès refusé à ce dossier");

  const tokens = await exchangeCode(code);
  let bank = "Banque", institution_id = "";
  try { ({ bank, institution_id } = await describeLogin(tokens.access_token)); }
  catch (e) { console.warn("finverse login_identity :", e instanceof Error ? e.message : e); } // nom relu à la première lecture

  const { data: old } = await admin.from("src_connections").select("id, meta").eq("client_id", st.client_id).eq("provider", "finverse")
    .eq("external_account_id", tokens.login_identity_id).maybeSingle();
  const row = { client_id: st.client_id, provider: "finverse", nango_connection_id: null, external_account_id: tokens.login_identity_id, scopes: [], status: "active",
    last_error: null, meta: { ...((old?.meta as Record<string, unknown> | null) ?? {}), bank_name: bank, institution_id } };
  const { data: saved, error: se } = old
    ? await admin.from("src_connections").update(row).eq("id", old.id).select("id").single()
    : await admin.from("src_connections").insert(row).select("id").single();
  if (se || !saved) throw se ?? new Error("connexion non enregistrée");
  try { await saveTokens(admin, saved.id, tokens); }
  catch (e) { if (!old) await admin.from("src_connections").delete().eq("id", saved.id); throw e; }
  // Banque RECONNECTÉE (accès expiré, nouvelle connexion) : Finverse crée une nouvelle connexion ; l'ancienne de la
  // même banque sur ce dossier est retirée (ses mouvements seraient sinon comptés deux fois).
  if (institution_id) {
    const { data: olds } = await admin.from("src_connections").select("id, client_id, external_account_id, meta").eq("client_id", st.client_id)
      .eq("provider", "finverse").neq("id", saved.id);
    for (const o of (olds ?? []) as Conn[]) {
      if (((o.meta ?? {}) as Meta).institution_id !== institution_id) continue;
      try { await removeLogin(admin, o); } catch (e) { console.warn("finverse ancienne connexion :", e instanceof Error ? e.message : e); }
    }
  }
  return { client_id: st.client_id, user_id: st.user_id, bank, login_identity_id: tokens.login_identity_id };
}
