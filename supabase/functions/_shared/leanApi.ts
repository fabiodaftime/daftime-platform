// Appels à l'API LEAN (banques des Émirats) avec les identifiants de l'appli Daftime, et écriture du registre.
// Secrets : LEAN_APP_ID (Application ID, sert aussi d'app_token au Link SDK), LEAN_CLIENT_SECRET, LEAN_ENV
// (sandbox | production, défaut production), LEAN_WEBHOOK_SECRET (fonction lean-webhook) ; LEAN_API_URL et
// LEAN_AUTH_URL seulement si Lean indique d'autres adresses.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { counterparty } from "./parsers.ts";
import { uniqueKeys, type AccBalance, type AccTx } from "./accountingBank.ts";
import { accountLabel, bankName, entityState, LEAN_SOURCE, leanHosts, leanSince, leanTxRows, pickBalance, readableAccount, type LeanEnv } from "./lean.ts";

export const LEAN_ENV: LeanEnv = Deno.env.get("LEAN_ENV") === "sandbox" ? "sandbox" : "production";
export const LEAN_APP_ID = Deno.env.get("LEAN_APP_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("LEAN_CLIENT_SECRET") ?? "";
const HOSTS = leanHosts(LEAN_ENV, { api: Deno.env.get("LEAN_API_URL") ?? "", auth: Deno.env.get("LEAN_AUTH_URL") ?? "" });
export const leanConfigured = () => !!(LEAN_APP_ID && CLIENT_SECRET);
export const NOT_CONFIGURED = "Lean n'est pas encore configuré (identifiants de l'appli manquants).";

type Obj = Record<string, unknown>;
export class LeanError extends Error { constructor(public status: number, msg: string, public body: Obj = {}) { super(msg); } }

let cached: { token: string; until: number } | null = null;

async function mint(scope: string): Promise<{ access_token: string; expires_in: number }> {
  const r = await fetch(`${HOSTS.auth}/oauth2/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ client_id: LEAN_APP_ID, client_secret: CLIENT_SECRET, grant_type: "client_credentials", scope }),
  });
  const t = await r.text();
  if (!r.ok) throw new LeanError(r.status, `Lean (jeton) ${r.status} : ${t.slice(0, 200)}`);
  const j = JSON.parse(t);
  if (!j.access_token) throw new LeanError(502, "Lean n'a pas renvoyé de jeton d'accès.");
  return { access_token: String(j.access_token), expires_in: Number(j.expires_in) || 3600 };
}

async function apiToken(): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const j = await mint("api");
  cached = { token: j.access_token, until: Date.now() + j.expires_in * 1000 };
  return cached.token;
}

// Jeton du Link SDK, limité à un customer (le SDK le refuse s'il lui reste moins de 10 minutes : il est frais).
export const customerToken = async (customerId: string) => (await mint(`customer.${customerId}`)).access_token;

// Appel authentifié. Les erreurs de Lean gardent leur corps (status CONSENT_EXPIRED, RECONNECT_REQUIRED…).
export async function lean(path: string, init: { method?: string; body?: unknown } = {}): Promise<Obj> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${HOSTS.api}${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${await apiToken()}`, Accept: "application/json", ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (r.status === 401 && attempt === 0) { cached = null; await r.body?.cancel(); continue; }
    const t = await r.text();
    let j: unknown = {}; try { j = t ? JSON.parse(t) : {}; } catch { j = { message: t.slice(0, 300) }; }
    if (!r.ok) {
      const o = (j && typeof j === "object" && !Array.isArray(j) ? j : {}) as Obj;
      throw new LeanError(r.status, `Lean ${r.status} : ${String(o.message ?? o.status ?? t.slice(0, 200))}`, o);
    }
    return (Array.isArray(j) ? { items: j } : j) as Obj;
  }
}

// Customer Lean du dossier, créé au premier besoin (app_user_id = « daftime_<dossier> », unique chez Lean).
export async function ensureCustomer(admin: SupabaseClient, clientId: string): Promise<string> {
  const { data } = await admin.from("src_lean_customers").select("customer_id").eq("client_id", clientId).maybeSingle();
  if (data?.customer_id) return String(data.customer_id);
  const appUserId = `daftime_${clientId}`;
  let customerId = "";
  try { customerId = String((await lean("/customers/v1/", { method: "POST", body: { app_user_id: appUserId } })).customer_id ?? ""); }
  catch (e) {
    // Déjà créé chez Lean (essai précédent interrompu) : on le retrouve par app_user_id.
    if (!(e instanceof LeanError) || e.status < 400 || e.status >= 500 || e.status === 401 || e.status === 403) throw e;
    customerId = String((await lean(`/customers/v1/app-user-id/${encodeURIComponent(appUserId)}`)).customer_id ?? "");
  }
  if (!customerId) throw new Error("Lean n'a pas créé de customer pour ce dossier.");
  const { error } = await admin.from("src_lean_customers").insert({ client_id: clientId, customer_id: customerId });
  if (error) throw error;
  return customerId;
}

type Meta = { bank_name?: string; bank_identifier?: string; bank_type?: string; accounts?: { id: string; label: string }[]; reconnect_id?: string | null; consent_expires?: string | null };

// Banques reliées chez Lean → connexions du dossier (une par entity). Renvoie les connexions à jour.
export async function syncEntities(admin: SupabaseClient, clientId: string, customerId: string) {
  const res = await lean(`/customers/v1/${customerId}/entities`);
  const entities = (Array.isArray(res.items) ? res.items : Array.isArray(res.entities) ? res.entities : []) as Obj[];
  const { data: rows } = await admin.from("src_connections").select("id, external_account_id, meta").eq("client_id", clientId).eq("provider", "lean");
  const byEntity = new Map((rows ?? []).map((r: { id: string; external_account_id: string; meta: Meta | null }) => [r.external_account_id, r]));
  const out: { entity_id: string; bank: string; status: string; expires: string | null }[] = [];
  for (const e of entities) {
    const id = String(e.id ?? ""); if (!id) continue;
    const st = entityState(e);
    const prev = byEntity.get(id);
    const meta: Meta = { ...(prev?.meta ?? {}), bank_identifier: String(e.bank_identifier ?? prev?.meta?.bank_identifier ?? ""), bank_type: String(e.bank_type ?? prev?.meta?.bank_type ?? ""), consent_expires: st.expires };
    meta.bank_name = bankName(prev?.meta?.bank_name, meta.bank_identifier);
    if (st.status === "active") meta.reconnect_id = null;
    const row = { client_id: clientId, provider: "lean", nango_connection_id: null, external_account_id: id, status: st.status, meta,
      scopes: Object.entries((e.permissions ?? {}) as Record<string, boolean>).filter(([, v]) => v).map(([k]) => k),
      ...(st.status === "revoked" ? { last_error: "Accord expiré ou retiré : le client doit reconnecter sa banque." } : {}) };
    const { error } = prev ? await admin.from("src_connections").update(row).eq("id", prev.id) : await admin.from("src_connections").insert(row);
    if (error) throw error;
    out.push({ entity_id: id, bank: meta.bank_name, status: st.status, expires: st.expires });
  }
  return out;
}

// Pages d'un résultat Lean (page / size, 100 au plus). Un statut autre qu'OK est remonté tel quel.
async function pages(path: string, key: string, query: Record<string, string>): Promise<{ items: Obj[]; status: string; detail: Obj }> {
  const items: Obj[] = [];
  for (let page = 0; page < 200; page++) {
    const q = new URLSearchParams({ ...query, page: String(page), size: "100" });
    const r = await lean(`${path}?${q}`);
    const status = String(r.status ?? "OK").toUpperCase();
    if (status !== "OK") return { items, status, detail: r };
    const data = (r.data ?? {}) as Obj;
    items.push(...((Array.isArray(data[key]) ? data[key] : []) as Obj[]));
    const pg = (data.page ?? {}) as Obj;
    if (Number(pg.total_pages ?? 1) <= page + 1) break;
  }
  return { items, status: "OK", detail: {} };
}

export type ReadResult = { ok: boolean; pending?: boolean; reconnect?: boolean; revoked?: boolean; transactions: number; accounts: string[]; months: string[]; warnings: string[] };

// Lecture d'une banque reliée (entity) depuis les données déjà rassemblées par Lean → registre du dossier.
// Remplace la période lue (13 mois) pour les comptes de cette banque ; met à jour leurs soldes de référence.
export async function readEntity(admin: SupabaseClient, conn: { id: string; client_id: string; external_account_id: string; meta: Meta | null }): Promise<ReadResult> {
  const entityId = conn.external_account_id, clientId = conn.client_id;
  const meta: Meta = { ...(conn.meta ?? {}) };
  const bank = bankName(meta.bank_name, meta.bank_identifier);
  const now = new Date(); const from = leanSince(now), to = now.toISOString().slice(0, 10);
  const stop = async (r: Partial<ReadResult>, patch: Obj) => {
    await admin.from("src_connections").update(patch).eq("id", conn.id);
    return { ok: false, transactions: 0, accounts: [], months: [], warnings: [], ...r } as ReadResult;
  };
  const verdict = async (status: string, detail: Obj): Promise<ReadResult | null> => {
    if (status === "PENDING" || status === "PROCESSING_STARTED") return stop({ pending: true }, { last_error: "Lean rassemble encore les données de la banque : la lecture se fera dès qu'elles sont prêtes." });
    if (status === "CONSENT_EXPIRED") return stop({ revoked: true }, { status: "revoked", last_error: "Accord expiré ou retiré : le client doit reconnecter sa banque." });
    if (status === "RECONNECT_REQUIRED") return stop({ reconnect: true }, { meta: { ...meta, reconnect_id: String(detail.reconnect_id ?? (detail.data as Obj | undefined)?.reconnect_id ?? "") || null }, last_error: "La banque demande au client de se reconnecter." });
    if (status !== "OK") return stop({}, { last_error: `Lean : ${status} ${String(detail.message ?? "")}`.slice(0, 400) });
    return null;
  };

  const acc = await pages("/data/v2/accounts", "accounts", { entity_id: entityId });
  const bad = await verdict(acc.status, acc.detail); if (bad) return bad;
  const txs: AccTx[] = [], balances: (AccBalance & { date: string | null })[] = [], warnings: string[] = [];
  const accounts: { id: string; label: string }[] = [];
  for (const a of acc.items.filter(readableAccount)) {
    const id = String(a.account_id ?? ""); if (!id) continue;
    const label = accountLabel(a, bank);
    accounts.push({ id, label });
    try {
      const b = await pages(`/data/v2/accounts/${id}/balances`, "balances", { entity_id: entityId });
      const pick = b.status === "OK" ? pickBalance(b.items, label) : null;
      if (pick) balances.push(pick); else if (b.status !== "OK") warnings.push(`solde ${label} : ${b.status}`);
    } catch (e) { warnings.push(`solde ${label} non lu (${e instanceof Error ? e.message.slice(0, 100) : e})`); }
    const t = await pages(`/data/v2/accounts/${id}/transactions`, "transactions", { entity_id: entityId, start_date: from, end_date: to });
    const tb = await verdict(t.status, t.detail); if (tb) return tb;
    txs.push(...leanTxRows(t.items, label, id));
  }

  // Remplacement de la période, compte par compte (clé = identifiant Lean du compte, même si son libellé change).
  for (const a of accounts) {
    const { error } = await admin.from("src_bank_transactions").delete().eq("client_id", clientId).eq("source", LEAN_SOURCE)
      .like("dedup_key", `${clientId}|${LEAN_SOURCE}|${a.id}|%`).gte("tx_date", from);
    if (error) throw error;
  }
  const rows = uniqueKeys(txs).map((t) => ({ client_id: clientId, source: LEAN_SOURCE, account: t.account, tx_date: t.date, amount: t.amount, currency: t.currency,
    label: t.label, counterparty: counterparty(t.label), dedup_key: `${clientId}|${t.key}` }));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await admin.from("src_bank_transactions").upsert(rows.slice(i, i + 500), { onConflict: "dedup_key" });
    if (error) throw error;
  }
  // Soldes de référence : ceux de cette banque remplacés (anciens libellés compris), les autres gardés.
  if (balances.length) {
    const { data: cl } = await admin.from("clients").select("cost_params").eq("id", clientId).maybeSingle();
    const cp = { ...(((cl as { cost_params?: Obj } | null)?.cost_params) ?? {}) } as { bank_anchors?: { account: string; date: string; balance: number; source?: string }[] };
    const mine = new Set([...(meta.accounts ?? []).map((a) => a.label), ...accounts.map((a) => a.label)]);
    cp.bank_anchors = [...(cp.bank_anchors ?? []).filter((x) => !mine.has(x.account)), ...balances.map((b) => ({ account: b.account, date: b.date ?? to, balance: b.balance, source: LEAN_SOURCE }))];
    await admin.from("clients").update({ cost_params: cp }).eq("id", clientId);
  }
  await admin.from("src_connections").update({ status: "active", last_synced_at: new Date().toISOString(), last_error: warnings.length ? warnings.join(" ; ").slice(0, 500) : null,
    meta: { ...meta, accounts, reconnect_id: null } }).eq("id", conn.id);
  return { ok: true, transactions: rows.length, accounts: accounts.map((a) => a.label), warnings,
    months: [...new Set(rows.map((r) => r.tx_date.slice(0, 7)))].sort().map((m) => `${m}-01`) };
}

// Nouvelle lecture demandée à la banque (2 par jour et par banque chez Lean, 10 minutes d'écart). Le résultat
// arrive par l'avis entity.data.refresh.updated (lean-webhook), qui relit alors la banque.
export async function requestRefresh(admin: SupabaseClient, conn: { id: string; external_account_id: string; meta: Meta | null }): Promise<"started" | "pending" | "limit" | "reconnect" | "revoked"> {
  try {
    const r = await lean("/data/v2/refreshes", { method: "POST", body: { entity_id: conn.external_account_id } });
    if (String(r.status ?? "").toUpperCase() === "RECONNECT_REQUIRED") {
      await admin.from("src_connections").update({ meta: { ...(conn.meta ?? {}), reconnect_id: String(r.reconnect_id ?? "") || null }, last_error: "La banque demande au client de se reconnecter." }).eq("id", conn.id);
      return "reconnect";
    }
    return "started";
  } catch (e) {
    if (!(e instanceof LeanError)) throw e;
    const code = String(e.body.status ?? "").toUpperCase();
    if (e.status === 403 || code === "CONSENT_EXPIRED") {
      await admin.from("src_connections").update({ status: "revoked", last_error: "Accord expiré ou retiré : le client doit reconnecter sa banque." }).eq("id", conn.id);
      return "revoked";
    }
    if (e.status === 429) return code === "DUPLICATED_REQUEST" ? "pending" : "limit";
    throw e;
  }
}
