// Appels à ENABLE BANKING (banques du Portugal) et écriture du registre.
// Secrets (posés par Fabio dans Supabase) : ENABLEBANKING_APP_ID (identifiant de l'appli) et ENABLEBANKING_PRIVATE_KEY
// (clé privée .pem téléchargée à la création de l'appli) ; ENABLEBANKING_REDIRECT_URI (défaut : la page
// /connect/enablebanking/callback, à déclarer dans l'appli).
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { counterparty } from "./parsers.ts";
import { uniqueKeys, type AccBalance } from "./accountingBank.ts";
import { mergeBankAnchors, replaceBankTransactions } from "./connectorWrites.ts";
import { clientTimeZone, localDate, monthStartLocal, type ZoneClient } from "./clientZone.ts";
import { fetchRetry } from "./httpRetry.ts";
import {
  appJwt, bankName, banks, consentUntil, ebAccounts, ebBalance, ebTxRows, ENABLEBANKING_API, ENABLEBANKING_COUNTRY, ENABLEBANKING_SOURCE, ibanHash, needsReconnect,
  otherCurrencies, periodRefused, replaceFrom, twinKey, type EbAccount, type EbBank,
} from "./enableBanking.ts";

const APP_ID = Deno.env.get("ENABLEBANKING_APP_ID") ?? "";
const PRIVATE_KEY = Deno.env.get("ENABLEBANKING_PRIVATE_KEY") ?? "";
const REDIRECT_URI = Deno.env.get("ENABLEBANKING_REDIRECT_URI") || "https://www.daftime-advisory-platform.com/connect/enablebanking/callback";
export const enableBankingConfigured = () => !!(APP_ID && PRIVATE_KEY);
// Identifiants absents : 409 (pas 5xx, réservé aux pannes de démarrage par le script de déploiement), après l'auth.
export const NOT_CONFIGURED = "Enable Banking n'est pas encore configuré (identifiants de l'appli manquants).";
export const EXPIRED = "Accord de la banque expiré ou retiré : le client doit reconnecter sa banque.";
export const STATE_TTL_MS = 15 * 60_000;

type Obj = Record<string, unknown>;
export class EnableBankingError extends Error { constructor(public status: number, msg: string, public code = "") { super(msg); } }

let jwt: { token: string; until: number } | null = null; // gardé le temps de vie de la fonction
async function appToken(): Promise<string> {
  if (jwt && jwt.until > Date.now() + 60_000) return jwt.token;
  let token: string;
  try { token = await appJwt(APP_ID, PRIVATE_KEY, Date.now()); }
  catch { throw new EnableBankingError(409, "Clé privée Enable Banking illisible : recolle le contenu entier du fichier .pem dans les secrets."); }
  jwt = { token, until: Date.now() + 3600_000 };
  return token;
}
async function call(path: string, o: { method?: string; json?: unknown; query?: Record<string, string> } = {}): Promise<Obj> {
  const url = new URL(`${ENABLEBANKING_API}${path}`);
  for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v);
  const r = await fetchRetry(url, { method: o.method ?? (o.json ? "POST" : "GET"), headers: { Authorization: `Bearer ${await appToken()}`, Accept: "application/json", ...(o.json ? { "Content-Type": "application/json" } : {}) },
    body: o.json ? JSON.stringify(o.json) : undefined }, { tries: 1 }); // limite de lectures par jour fixée par la banque : inutile d'insister
  const t = await r.text();
  let j: Obj = {}; try { j = t ? JSON.parse(t) : {}; } catch { /* page d'erreur */ }
  if (!r.ok) {
    const code = String(j.error ?? "");
    throw new EnableBankingError(r.status, code === "ASPSP_RATE_LIMIT_EXCEEDED" ? "La banque limite le nombre de lectures par jour : réessaie demain." : `Enable Banking ${r.status} : ${String(j.message ?? code ?? "").slice(0, 200) || t.slice(0, 200)}`, code);
  }
  return j;
}

export const listBanks = async (): Promise<EbBank[]> => banks((await call("/aspsps", { query: { country: ENABLEBANKING_COUNTRY, psu_type: "business", service: "AIS" } })).aspsps);

/** Page de la banque où le client donne son accord. Retour sur REDIRECT_URI avec `code` et `state`. */
export async function authUrl(bank: EbBank, state: string): Promise<string> {
  const r = await call("/auth", { json: { access: { valid_until: consentUntil(new Date(), bank.days) }, aspsp: { name: bank.name, country: ENABLEBANKING_COUNTRY }, state, redirect_url: REDIRECT_URI, psu_type: "business", language: "pt" } });
  const url = String(r.url ?? "");
  if (!/^https:\/\//.test(url)) throw new EnableBankingError(502, "Enable Banking n'a pas renvoyé la page de la banque.");
  return url;
}

type Meta = { bank_name?: string; aspsp?: string; valid_until?: string | null; accounts?: { id: string; label: string }[] };
type Secret = { session_id: string; accounts: EbAccount[] };
export type EbConn = { id: string; client_id: string; external_account_id: string; meta: Meta | null; status?: string };

async function secretOf(admin: SupabaseClient, conn: EbConn): Promise<Secret> {
  const { data, error } = await admin.rpc("connector_token_get", { _connection_id: conn.id });
  if (error || !data) throw new EnableBankingError(409, "Accès à la banque introuvable : reconnecte-la.");
  return JSON.parse(String(data)) as Secret;
}
async function expire(admin: SupabaseClient, conn: EbConn) {
  await admin.from("src_connections").update({ status: "revoked", last_error: EXPIRED }).eq("id", conn.id);
  return new EnableBankingError(401, EXPIRED);
}

// Tous les mouvements d'un compte depuis `from`. Une banque qui refuse une période trop longue est relue sur 90 jours.
async function transactions(uid: string, from: string, today: string): Promise<{ list: Obj[]; short: boolean }> {
  const recent = new Date(Date.parse(`${today}T00:00:00Z`) - 89 * 86400_000).toISOString().slice(0, 10);
  const read = async (since: string, strategy: string) => {
    const out: Obj[] = []; let key = "";
    for (let n = 0; n < 300; n++) {
      const r = await call(`/accounts/${encodeURIComponent(uid)}/transactions`, { query: { date_from: since, strategy, ...(key ? { continuation_key: key } : {}) } });
      out.push(...((Array.isArray(r.transactions) ? r.transactions : []) as Obj[]));
      key = typeof r.continuation_key === "string" ? r.continuation_key : "";
      if (!key) return out;
    }
    throw new Error("Enable Banking : trop de mouvements, lecture incomplète : rien n'a été remplacé.");
  };
  try { return { list: await read(from, "longest"), short: false }; }
  catch (e) { if (!(e instanceof EnableBankingError) || !periodRefused(e.code)) throw e; return { list: await read(recent, "default"), short: true }; }
}

export type EbRead = { ok: true; transactions: number; accounts: string[]; months: string[]; warnings: string[] };
/** Lecture d'une banque reliée → registre du dossier, compte par compte. */
export async function readBank(admin: SupabaseClient, conn: EbConn): Promise<EbRead> {
  const meta: Meta = { ...(conn.meta ?? {}) }, clientId = conn.client_id;
  if (meta.valid_until && Date.parse(meta.valid_until) < Date.now()) throw await expire(admin, conn);
  const { accounts } = await secretOf(admin, conn);
  const { data: zc } = await admin.from("clients").select("currency, location, timezone").eq("id", clientId).maybeSingle();
  const tz = clientTimeZone(zc as ZoneClient, "Europe/Lisbon"), now = new Date(), today = localDate(now, tz), from = monthStartLocal(now, tz, 13);
  const months = new Set<string>(), warnings: string[] = [], balances: (AccBalance & { date: string })[] = [];
  const kept: EbAccount[] = [], read = new Set<string>();
  let count = 0;
  try {
    for (const a of accounts) {
      const { list, short } = await transactions(a.uid, from, today);
      const txs = uniqueKeys(ebTxRows(list, a, from, tz)), start = replaceFrom(txs), notes: string[] = [];
      let balance: (AccBalance & { date: string }) | null = null;
      try {
        const got = (await call(`/accounts/${encodeURIComponent(a.uid)}/balances`)).balances, others = otherCurrencies(got, a);
        balance = ebBalance(got, a, today);
        if (others.length) notes.push(`${a.label} : solde en ${others.join(", ")} non compté`);
      } catch (e) { if (e instanceof EnableBankingError && needsReconnect(e.code)) throw e; notes.push(`${a.label} : solde non lu`); }
      // Le même compte rendu deux fois (même IBAN, même devise, mêmes mouvements) n'est compté qu'une fois.
      const print = `${twinKey(a.hash)} ${txs.length ? JSON.stringify(txs.map((t) => [t.date, t.amount, t.key.slice(ENABLEBANKING_SOURCE.length + a.hash.length + 2)])) : `solde ${balance?.balance ?? ""}`}`;
      if (read.has(print)) continue;
      read.add(print); kept.push(a); warnings.push(...notes);
      if (start) await replaceBankTransactions(admin, { client_id: clientId, source: ENABLEBANKING_SOURCE, from: start, keyPrefixes: [`${clientId}|${ENABLEBANKING_SOURCE}|${a.hash}|`],
        rows: txs.map((t) => ({ account: t.account, tx_date: t.date, amount: t.amount, currency: t.currency, label: t.label, counterparty: counterparty(t.label), dedup_key: `${clientId}|${t.key}` })) });
      count += txs.length; for (const t of txs) months.add(`${t.date.slice(0, 7)}-01`);
      if (short) warnings.push(`${a.label} : la banque n'a rendu que les 90 derniers jours`);
      if (balance) balances.push(balance);
    }
  } catch (e) { if (e instanceof EnableBankingError && needsReconnect(e.code)) throw await expire(admin, conn); throw e; }
  const labels = kept.map((a) => ({ id: a.hash, label: a.label }));
  if (balances.length) await mergeBankAnchors(admin, { client_id: clientId, dropAccounts: balances.map((b) => b.account), anchors: balances.map((b) => ({ account: b.account, date: b.date, balance: b.balance, currency: b.currency, source: ENABLEBANKING_SOURCE })) });
  await admin.from("src_connections").update({ status: "active", last_synced_at: now.toISOString(), last_error: warnings.length ? warnings.join(" ; ").slice(0, 400) : null, meta: { ...meta, accounts: labels } }).eq("id", conn.id);
  return { ok: true, transactions: count, accounts: labels.map((a) => a.label), months: [...months].sort(), warnings };
}

/** Banque déliée : accord supprimé chez Enable Banking (si possible), mouvements, soldes et connexion retirés. */
export async function removeBank(admin: SupabaseClient, conn: EbConn) {
  try { const s = await secretOf(admin, conn); await call(`/sessions/${encodeURIComponent(s.session_id)}`, { method: "DELETE" }); }
  catch (e) { console.warn("enablebanking delete :", e instanceof Error ? e.message : e); } // déjà expiré : on retire quand même
  for (const a of conn.meta?.accounts ?? []) {
    const { error } = await admin.from("src_bank_transactions").delete().eq("client_id", conn.client_id).eq("source", ENABLEBANKING_SOURCE).eq("account", a.label);
    if (error) throw error;
  }
  const labels = (conn.meta?.accounts ?? []).map((a) => a.label);
  if (labels.length) await mergeBankAnchors(admin, { client_id: conn.client_id, dropAccounts: labels, anchors: [] });
  const { error } = await admin.from("src_connections").delete().eq("id", conn.id);
  if (error) throw error;
}

export class StateError extends Error { constructor(msg: string, public status = 400) { super(msg); } }
/** Retour de la banque : « state » vérifié (15 minutes, usage unique, même utilisateur, accès au dossier), code échangé,
 *  banque enregistrée. Même banque et mêmes comptes : l'accord est renouvelé sur la connexion existante. */
export async function finishAuth(admin: SupabaseClient, code: string, state: string, userId: string): Promise<{ client_id: string; bank: string; connection_id: string }> {
  const { data: st } = await admin.from("src_oauth_states").select("*").eq("state", state).maybeSingle();
  if (!st || st.provider !== "enablebanking") throw new StateError("Lien de connexion expiré ou déjà utilisé. Relance la connexion depuis la plateforme.");
  await admin.from("src_oauth_states").delete().eq("state", state); // usage unique
  if (st.user_id !== userId) throw new StateError("Cette connexion a été lancée depuis un autre compte.", 403);
  if (Date.now() - new Date(st.created_at).getTime() > STATE_TTL_MS) throw new StateError("Lien de connexion expiré. Relance la connexion depuis la plateforme.");
  const { data: allowed } = await admin.rpc("has_client_access", { _user_id: userId, _client_id: st.client_id });
  if (allowed !== true) throw new StateError("Accès refusé à ce dossier", 403);

  const s = await call("/sessions", { json: { code } });
  const aspsp = String(((s.aspsp ?? {}) as Obj).name ?? ""), bank = bankName(aspsp), accounts = ebAccounts(s, bank), sessionId = String(s.session_id ?? "");
  if (!sessionId || !accounts.length) throw new EnableBankingError(502, `${bank} n'a partagé aucun compte. Recommence en cochant au moins un compte.`);
  const { data: olds, error: oe } = await admin.from("src_connections").select("id, client_id, external_account_id, meta").eq("client_id", st.client_id).eq("provider", "enablebanking");
  if (oe) throw oe;
  const ibans = new Set(accounts.map((a) => ibanHash(a.hash)));
  const same = ((olds ?? []) as EbConn[]).find((o) => (o.meta?.accounts ?? []).some((a) => ibans.has(ibanHash(a.id))));
  const row = { client_id: st.client_id, provider: "enablebanking", nango_connection_id: null, external_account_id: same?.external_account_id ?? sessionId, scopes: ["AIS"], status: "active", last_error: null,
    meta: { ...(same?.meta ?? {}), bank_name: bank, aspsp, valid_until: String(((s.access ?? {}) as Obj).valid_until ?? "") || null, accounts: accounts.map((a) => ({ id: a.hash, label: a.label })) } };
  const { data: saved, error } = same
    ? await admin.from("src_connections").update(row).eq("id", same.id).select("id").single()
    : await admin.from("src_connections").insert(row).select("id").single();
  if (error || !saved) throw error ?? new Error("connexion non enregistrée");
  const { error: te } = await admin.rpc("connector_token_set", { _connection_id: saved.id, _token: JSON.stringify({ session_id: sessionId, accounts } satisfies Secret) });
  if (te) { if (!same) await admin.from("src_connections").delete().eq("id", saved.id); throw te; }
  return { client_id: st.client_id, bank, connection_id: saved.id };
}
