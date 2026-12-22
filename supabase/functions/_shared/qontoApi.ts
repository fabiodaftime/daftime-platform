// Appels à l'API QONTO pour un compte client, et écriture du registre. Aucun secret Daftime : chaque client donne la
// clé de son propre compte (identifiant + clé secrète, rangés dans Supabase Vault).
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { counterparty } from "./parsers.ts";
import { uniqueKeys } from "./accountingBank.ts";
import { mergeBankAnchors, replaceBankTransactions, type BankRow } from "./connectorWrites.ts";
import { clientTimeZone, dayBefore, localDate, monthStartLocal, type ZoneClient } from "./clientZone.ts";
import { fetchRetry } from "./httpRetry.ts";
import { parseQontoKey, QONTO_API, QONTO_MAX_PAGES, QONTO_PAGE, QONTO_SOURCE, qontoAccounts, qontoBalances, qontoTxRows, type QontoKey } from "./qonto.ts";

type Obj = Record<string, unknown>;
export class QontoError extends Error { constructor(public status: number, msg: string) { super(msg); } }
export const QONTO_REFUSED = "Clé Qonto refusée (régénérée, supprimée ou mal copiée) : colle l'identifiant et la clé secrète actuels.";
type Meta = { org_name?: string; accounts?: { id: string; label: string }[] };
export type QontoConn = { id: string; client_id: string; external_account_id: string; meta: Meta | null };

async function get(key: QontoKey, path: string, query: Record<string, string> = {}): Promise<Obj> {
  const url = new URL(`${QONTO_API}${path}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const r = await fetchRetry(url, { headers: { Authorization: `${key.login}:${key.secret}`, Accept: "application/json" } }, { wait: 5 });
  const t = await r.text();
  if (r.status === 401 || r.status === 403) throw new QontoError(401, QONTO_REFUSED);
  let j: Obj = {}; try { j = t ? JSON.parse(t) : {}; } catch { /* page d'erreur */ }
  if (!r.ok) {
    const e = Array.isArray(j.errors) ? (j.errors[0] as Obj) : j;
    throw new QontoError(r.status, `Qonto ${r.status} : ${String(e?.detail ?? e?.message ?? t.slice(0, 200)).slice(0, 200)}`);
  }
  return j;
}

export async function qontoOrganization(key: QontoKey): Promise<{ slug: string; name: string; raw: Obj }> {
  const o = ((await get(key, "/v2/organization")).organization ?? {}) as Obj;
  return { slug: String(o.slug ?? o.id ?? ""), name: String(o.legal_name ?? o.name ?? "").trim() || "Qonto", raw: o };
}

// Mouvements réglés d'un compte depuis `from`, du plus ancien au plus récent. Qonto limite une requête à 10 000 lignes :
// au-delà, on repart de la date du dernier mouvement lu (dédoublonnés par identifiant).
async function transactions(key: QontoKey, accountId: string, from: string): Promise<Obj[]> {
  const seen = new Map<string, Obj>();
  for (let since = `${from}T00:00:00.000Z`, round = 0; round < 20; round++) {
    let last = since, next = 1;
    while (next && next <= QONTO_MAX_PAGES) {
      const r = await get(key, "/v2/transactions", { bank_account_id: accountId, "status[]": "completed", settled_at_from: since, sort_by: "settled_at:asc", page: String(next), per_page: String(QONTO_PAGE) });
      const list = (Array.isArray(r.transactions) ? r.transactions : []) as Obj[];
      for (const t of list) { seen.set(String(t.id ?? t.transaction_id ?? JSON.stringify(t)), t); if (typeof t.settled_at === "string" && t.settled_at > last) last = t.settled_at; }
      next = list.length ? Number(((r.meta ?? {}) as Obj).next_page) || 0 : 0;
    }
    if (!next) return [...seen.values()];
    if (last === since) break;
    since = last;
  }
  // Plafond atteint : lecture incomplète, rien n'est remplacé (des mouvements réels seraient effacés).
  throw new QontoError(500, "Qonto : trop de mouvements sur la période, lecture incomplète : rien n'a été remplacé.");
}

export type QontoRead = { ok: true; transactions: number; accounts: string[]; months: string[]; warnings: string[]; org: string };
/** Lecture du compte relié → registre : les 13 derniers mois sont relus et remplacés, les soldes du jour mis à jour. */
export async function readQonto(admin: SupabaseClient, conn: QontoConn): Promise<QontoRead> {
  const { data: raw, error } = await admin.rpc("connector_token_get", { _connection_id: conn.id });
  const key = error ? null : parseQontoKey(raw);
  if (!key) throw new QontoError(409, "Clé Qonto introuvable : recolle-la dans l'onglet Connecteurs.");
  const clientId = conn.client_id, meta: Meta = { ...(conn.meta ?? {}) };
  const { data: zc } = await admin.from("clients").select("currency, location, timezone").eq("id", clientId).maybeSingle();
  const tz = clientTimeZone(zc as ZoneClient, "Europe/Lisbon"), now = new Date(), from = monthStartLocal(now, tz, 13);
  const org = await qontoOrganization(key), accounts = qontoAccounts(org.raw);
  const rows: BankRow[] = [];
  for (const a of accounts) for (const t of uniqueKeys(qontoTxRows(await transactions(key, a.id, dayBefore(from)), a, from, tz)))
    rows.push({ account: t.account, tx_date: t.date, amount: t.amount, currency: t.currency, label: t.label, counterparty: counterparty(t.label), dedup_key: `${clientId}|${t.key}` });
  await replaceBankTransactions(admin, { client_id: clientId, source: QONTO_SOURCE, from, rows });
  const labels = accounts.map((a) => ({ id: a.id, label: a.label }));
  await mergeBankAnchors(admin, { client_id: clientId, dropSource: QONTO_SOURCE, dropAccounts: [...(meta.accounts ?? []), ...labels].map((a) => a.label),
    anchors: qontoBalances(accounts, localDate(now, tz)).map((b) => ({ account: b.account, date: b.date, balance: b.balance, currency: b.currency, source: QONTO_SOURCE })) });
  await admin.from("src_connections").update({ status: "active", last_synced_at: now.toISOString(), last_error: null, meta: { ...meta, org_name: org.name, accounts: labels } }).eq("id", conn.id);
  return { ok: true, transactions: rows.length, accounts: labels.map((a) => a.label), warnings: [], org: org.name,
    months: [...new Set(rows.map((r) => r.tx_date.slice(0, 7)))].sort().map((m) => `${m}-01`) };
}

/** Compte délié : mouvements, soldes et connexion (clé comprise, supprimée en cascade) retirés du dossier. */
export async function removeQonto(admin: SupabaseClient, clientId: string) {
  const { error } = await admin.from("src_bank_transactions").delete().eq("client_id", clientId).eq("source", QONTO_SOURCE);
  if (error) throw error;
  await mergeBankAnchors(admin, { client_id: clientId, dropSource: QONTO_SOURCE, anchors: [] });
  const { error: ce } = await admin.from("src_connections").delete().eq("client_id", clientId).eq("provider", "qonto");
  if (ce) throw ce;
}

/** Relie un compte Qonto au dossier (un par dossier : un autre compte remplace l'ancien et ses chiffres). */
export async function attachQonto(admin: SupabaseClient, clientId: string, key: QontoKey, org: { slug: string; name: string }) {
  const { data: olds } = await admin.from("src_connections").select("id, external_account_id, meta").eq("client_id", clientId).eq("provider", "qonto");
  const keep = (olds ?? []).find((o: { external_account_id: string | null }) => o.external_account_id === org.slug) as { id: string; meta: Meta | null } | undefined;
  if (!keep && olds?.length) await removeQonto(admin, clientId);
  const row = { client_id: clientId, provider: "qonto", nango_connection_id: null, external_account_id: org.slug, scopes: ["api_key"], status: "active", last_error: null, meta: { ...(keep?.meta ?? {}), org_name: org.name } };
  const { data: saved, error } = keep
    ? await admin.from("src_connections").update(row).eq("id", keep.id).select("id").single()
    : await admin.from("src_connections").insert(row).select("id").single();
  if (error || !saved) throw error ?? new Error("connexion non enregistrée");
  const { error: te } = await admin.rpc("connector_token_set", { _connection_id: saved.id, _token: JSON.stringify(key) });
  if (te) { if (!keep) await admin.from("src_connections").delete().eq("id", saved.id); throw te; }
}
