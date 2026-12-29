// Relevé des publicités Meta, partagé par meta-ads-sync (écran Publicités) et ads-weekly-report (point du vendredi) :
// lecture de l'API Marketing, écriture de ad_insight_daily et de ad_reach_snapshot, état du compte suivi.
// Lecture seule chez Meta. Le jeton part en en-tête, jamais dans une URL.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { apiVersion, insightsUrl, LEVELS, matchesCampaign, metaError, normalizeAccountId, parseInsight, parseReach, reachSnapshots, reachUrl, reachWindowRange, REACH_WINDOWS, syncWindow, type InsightRow, type Level, type ReachSnapshot } from "./metaAds.ts";

const BUDGET_MS = 40_000;
const MAX_PAGES = 40;
export type Hub = "advisory" | "hong-kong";

export type Account = {
  id: string; ad_account_id: string; name: string | null; currency: string | null; timezone: string | null;
  campaign_filter: string | null; last_day: string | null; status: string; last_sync_at: string | null;
};
type GraphResult = { ok: true; body: Record<string, unknown> } | { ok: false; reason: string; message: string };

// Jour civil du compte publicitaire (Meta découpe ses journées dans ce fuseau) ; Dubaï à défaut.
const todayIn = (tz: string | null): string => {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Dubai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
  catch { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
};

export async function graph(url: string, token: string): Promise<GraphResult> {
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    const body = await res.json().catch(() => null) as Record<string, unknown> | null;
    if (!res.ok || !body || body.error) { const e = metaError(res.status, body); return { ok: false, reason: e.reason, message: e.message }; }
    return { ok: true, body };
  } catch (e) {
    return { ok: false, reason: "meta_unreachable", message: (e as Error).message.slice(0, 200) };
  }
}

export async function loadAccount(db: SupabaseClient, hub: Hub): Promise<Account | null> {
  const { data } = await db.from("meta_ad_account").select("id, ad_account_id, name, currency, timezone, campaign_filter, last_day, status, last_sync_at").eq("hub", hub).maybeSingle();
  return (data as Account | null) ?? null;
}
export async function loadToken(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data } = await db.from("meta_ad_token").select("access_token").eq("account_id", accountId).maybeSingle();
  return (data?.access_token as string | undefined) ?? null;
}
// Version de l'API Graph : celle du module (v25.0), ou le secret META_API_VERSION s'il est posé et bien formé.
export const API_VERSION = apiVersion(Deno.env.get("META_API_VERSION"));

export async function sync(db: SupabaseClient, acc: Account) {
  const token = await loadToken(db, acc.id); const adAccount = normalizeAccountId(acc.ad_account_id);
  if (!token || !adAccount) return { ok: false, reason: "not_connected" };
  const started = Date.now();
  const v = API_VERSION;
  const today = todayIn(acc.timezone);
  const win = syncWindow(today, acc.last_day ?? null);
  const rows: InsightRow[] = []; let pages = 0; let seen = 0; let after: string | null = null; let truncated = false;
  let failure: { reason: string; message: string } | null = null;

  for (;;) {
    if (pages >= MAX_PAGES || Date.now() - started > BUDGET_MS) { truncated = true; break; }
    const r = await graph(insightsUrl(v, adAccount, win, after), token);
    if (!r.ok) { failure = r; break; }
    pages += 1;
    for (const raw of Array.isArray(r.body.data) ? r.body.data : []) {
      seen += 1;
      const row = parseInsight(raw);
      if (row && matchesCampaign(row.campaign_name, acc.campaign_filter)) rows.push(row);
    }
    const paging = (r.body.paging ?? {}) as { cursors?: { after?: string }; next?: string };
    after = paging.next && paging.cursors?.after ? paging.cursors.after : null;
    if (!after) break;
  }

  let written = 0; let writeError: string | null = null;
  const fetchedAt = new Date().toISOString();
  for (let i = 0; i < rows.length && !writeError; i += 400) {
    const chunk = rows.slice(i, i + 400).map((r) => ({ ...r, account_id: acc.id, fetched_at: fetchedAt }));
    const { error } = await db.from("ad_insight_daily").upsert(chunk, { onConflict: "account_id,ad_id,day" });
    if (error) writeError = error.message; else written += chunk.length;
  }

  const error = failure ? `${failure.reason}: ${failure.message}` : writeError;
  const complete = !failure && !writeError && !truncated;
  await db.from("meta_ad_account").update({
    status: failure?.reason === "token_invalid" ? "reauth_required" : error ? "error" : "connected",
    last_error: error, ...(written || complete ? { last_sync_at: fetchedAt } : {}),
    ...(complete ? { last_day: today } : {}),
  }).eq("id", acc.id);
  if (error) console.error("meta_ads_sync", error);
  // La répétition vient en plus : si Meta la refuse, le relevé des dépenses reste bon.
  const reach = failure ? undefined : await keepReach(db, acc, token, adAccount, today);
  return { ok: !error, reason: failure?.reason ?? (writeError ? "write_failed" : undefined), message: failure?.message, since: win.since, until: win.until, pages, seen, rows: written, truncated, reach };
}

// Portée et répétition d'une période, pour un niveau. Les campagnes hors filtre sont écartées comme au relevé.
async function reachLevel(v: string, adAccount: string, token: string, range: { since: string; until: string }, level: Level, filter: string | null) {
  const out: { id: string; reach: number; frequency: number | null }[] = []; let after: string | null = null;
  for (let page = 0; page < 6; page += 1) {
    const r = await graph(reachUrl(v, adAccount, range, level, after), token);
    if (!r.ok) return r;
    for (const raw of Array.isArray(r.body.data) ? r.body.data : []) {
      const row = parseReach(raw, level);
      if (row && matchesCampaign(row.campaign_name, filter)) out.push({ id: row.id, reach: row.reach, frequency: row.frequency });
    }
    const paging = (r.body.paging ?? {}) as { cursors?: { after?: string }; next?: string };
    after = paging.next && paging.cursors?.after ? paging.cursors.after : null;
    if (!after) break;
  }
  return { ok: true as const, rows: out };
}

// Les trois niveaux d'une période, ou le premier refus de Meta.
export async function reachAll(adAccount: string, token: string, range: { since: string; until: string }, filter: string | null) {
  const got = await Promise.all(LEVELS.map((l) => reachLevel(API_VERSION, adAccount, token, range, l, filter)));
  const levels: Partial<Record<Level, { id: string; reach: number; frequency: number | null }[]>> = {};
  for (const [i, g] of got.entries()) { if (!g.ok) return g; levels[LEVELS[i]] = g.rows; }
  return { ok: true as const, levels };
}

// Portée et répétition des 7 et 30 derniers jours complets, gardées en base (phase 86).
async function keepReach(db: SupabaseClient, acc: Account, token: string, adAccount: string, today: string): Promise<{ rows: number; error: string | null }> {
  const rows: ReachSnapshot[] = []; let error: string | null = null;
  for (const days of REACH_WINDOWS) {
    const range = reachWindowRange(days, today);
    const r = await reachAll(adAccount, token, range, acc.campaign_filter);
    if (!r.ok) { error = `${r.reason}: ${r.message}`; break; }
    rows.push(...reachSnapshots(days, range, r.levels));
  }
  if (rows.length) {
    const fetchedAt = new Date().toISOString();
    const { error: e } = await db.from("ad_reach_snapshot").upsert(rows.map((r) => ({ ...r, account_id: acc.id, fetched_at: fetchedAt })), { onConflict: "account_id,level,entity_id,window_days,until" });
    if (e) { console.error("meta_ads_reach", e.message); return { rows: 0, error: e.message }; }
  }
  if (error) console.error("meta_ads_reach", error);
  return { rows: rows.length, error };
}
