// meta-ads-sync — suivi des publicités Meta (phase 56, repris du hub Daftime Portugal). POST {action, hub} :
//   hub : « advisory » (défaut) ou « hong-kong » (phase 72) ; chaque hub a son compte suivi et son filtre de campagnes.
//   sync            relève les statistiques par publicité et par jour (équipe qui suit les leads ; l'écran le
//                   déclenche tout seul quand le dernier relevé a plus de 3 heures), et garde la portée et la
//                   répétition des 7 et 30 derniers jours (ad_reach_snapshot, phase 86)
//   reach {since, until}  portée et répétition de la période, par campagne, ensemble et publicité : lues chez Meta à
//                   la demande, pour n'importe quelle période (rien n'est rangé ici)
//   save_account    enregistre le compte publicitaire, le filtre de campagnes et le jeton (super admin), les essaie
//                   auprès de Meta avant de les ranger, puis relève
//   delete_account  retire le compte et ses statistiques (super admin)
// Lecture seule : aucune écriture chez Meta. Le jeton vit dans meta_ad_token (clé de service seule), il part vers
// Meta en en-tête, jamais dans une URL, et ne revient jamais au navigateur.
// Seules les campagnes dont le nom contient le filtre (« dashboard » par défaut) sont relevées : le compte
// publicitaire est partagé avec les autres bureaux.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json } from "../_shared/cors.ts";
import { requireStaff } from "../_shared/guard.ts";
import { accountUrl, apiVersion, insightsUrl, LEVELS, matchesCampaign, metaError, normalizeAccountId, parseInsight, parseReach, reachSnapshots, reachUrl, reachWindowRange, REACH_WINDOWS, syncWindow, validRange, type InsightRow, type Level, type ReachSnapshot } from "../_shared/metaAds.ts";

const BUDGET_MS = 40_000;
const MAX_PAGES = 40;
const DEFAULT_FILTER = { advisory: "dashboard", "hong-kong": "hong kong" } as const;
type Hub = keyof typeof DEFAULT_FILTER;

type Account = {
  id: string; ad_account_id: string; name: string | null; currency: string | null; timezone: string | null;
  campaign_filter: string | null; last_day: string | null; status: string; last_sync_at: string | null;
};
type GraphResult = { ok: true; body: Record<string, unknown> } | { ok: false; reason: string; message: string };

// Jour civil du compte publicitaire (Meta découpe ses journées dans ce fuseau) ; Dubaï à défaut.
const todayIn = (tz: string | null): string => {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "Asia/Dubai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
  catch { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
};

async function graph(url: string, token: string): Promise<GraphResult> {
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    const body = await res.json().catch(() => null) as Record<string, unknown> | null;
    if (!res.ok || !body || body.error) { const e = metaError(res.status, body); return { ok: false, reason: e.reason, message: e.message }; }
    return { ok: true, body };
  } catch (e) {
    return { ok: false, reason: "meta_unreachable", message: (e as Error).message.slice(0, 200) };
  }
}

async function loadAccount(db: SupabaseClient, hub: Hub): Promise<Account | null> {
  const { data } = await db.from("meta_ad_account").select("id, ad_account_id, name, currency, timezone, campaign_filter, last_day, status, last_sync_at").eq("hub", hub).maybeSingle();
  return (data as Account | null) ?? null;
}
async function loadToken(db: SupabaseClient, accountId: string): Promise<string | null> {
  const { data } = await db.from("meta_ad_token").select("access_token").eq("account_id", accountId).maybeSingle();
  return (data?.access_token as string | undefined) ?? null;
}
// Autre hub, même compte publicitaire : son jeton sert aussi (un super admin n'a pas à le recoller).
async function sharedToken(db: SupabaseClient, adAccount: string): Promise<string | null> {
  const { data } = await db.from("meta_ad_account").select("id").eq("ad_account_id", adAccount).limit(1).maybeSingle();
  return data ? loadToken(db, data.id as string) : null;
}
// Version de l'API Graph : celle du module (v25.0), ou le secret META_API_VERSION s'il est posé et bien formé.
const API_VERSION = apiVersion(Deno.env.get("META_API_VERSION"));

async function sync(db: SupabaseClient, acc: Account) {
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
async function reachAll(adAccount: string, token: string, range: { since: string; until: string }, filter: string | null) {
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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, reason: "method_not_allowed" }, 405);
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ ok: false, reason: guard.error }, guard.status);
    const db = guard.admin; const userId = guard.user.id;
    const { data: roles } = await db.from("user_roles").select("role").eq("user_id", userId);
    const superAdmin = (roles ?? []).some((r: { role: string }) => r.role === "super_admin");

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action ?? "sync");
    const hub = String(body.hub ?? "advisory") as Hub;
    if (!Object.hasOwn(DEFAULT_FILTER, hub)) return json({ ok: false, reason: "unknown_hub" }, 400);
    const account = await loadAccount(db, hub);

    if (action === "sync") {
      if (!account) return json({ ok: true, skipped: "no_account" });
      return json(await sync(db, account));
    }

    if (action === "reach") {
      const range = validRange(body.since, body.until);
      if (!range) return json({ ok: false, reason: "bad_range" }, 400);
      const token = account ? await loadToken(db, account.id) : null; const adAccount = normalizeAccountId(account?.ad_account_id);
      if (!account || !token || !adAccount) return json({ ok: true, skipped: "no_account", levels: {} });
      const got = await reachAll(adAccount, token, range, account.campaign_filter);
      if (!got.ok) return json({ ok: false, reason: got.reason, message: got.message });
      return json({ ok: true, ...range, levels: got.levels });
    }

    if (action === "save_account") {
      if (!superAdmin) return json({ ok: false, reason: "super_admin_required" }, 403);
      const adAccount = normalizeAccountId(body.ad_account_id);
      if (!adAccount) return json({ ok: false, reason: "bad_account_id" }, 400);
      const given = String(body.access_token ?? "").trim();
      const token = given || (account ? await loadToken(db, account.id) : null) || (await sharedToken(db, adAccount)) || "";
      if (!token) return json({ ok: false, reason: "token_required" }, 400);
      const filter = String(body.campaign_filter ?? DEFAULT_FILTER[hub]).trim().slice(0, 200) || null;

      // Le compte et le jeton sont essayés auprès de Meta avant d'être rangés ; la phrase exacte du refus revient.
      const check = await graph(accountUrl(API_VERSION, adAccount), token);
      if (!check.ok) return json({ ok: false, reason: check.reason, message: check.message });
      const info = check.body as { name?: string; currency?: string; timezone_name?: string };
      const changed = !account || normalizeAccountId(account.ad_account_id) !== adAccount || (account.campaign_filter ?? null) !== filter;
      const row = {
        ad_account_id: adAccount, name: info.name ?? null, currency: info.currency ?? null, timezone: info.timezone_name ?? null,
        campaign_filter: filter, status: "connected", last_error: null, last_day: changed ? null : account?.last_day ?? null,
      };
      let id = account?.id ?? null;
      if (id) {
        const { error } = await db.from("meta_ad_account").update(row).eq("id", id);
        if (error) return json({ ok: false, reason: error.message }, 500);
        // autre compte ou autre filtre : les anciennes lignes ne correspondent plus, on repart d'un relevé complet
        if (changed) await Promise.all(["ad_insight_daily", "ad_reach_snapshot"].map((t) => db.from(t).delete().eq("account_id", id!)));
      } else {
        const { data, error } = await db.from("meta_ad_account").insert({ ...row, hub, created_by: userId }).select("id").single();
        if (error) return json({ ok: false, reason: error.message }, 500);
        id = data.id as string;
      }
      const { error: tokErr } = await db.from("meta_ad_token").upsert({ account_id: id, access_token: token, updated_at: new Date().toISOString() }, { onConflict: "account_id" });
      if (tokErr) return json({ ok: false, reason: tokErr.message }, 500);
      const fresh = await loadAccount(db, hub);
      const first = fresh ? await sync(db, fresh) : { ok: false, reason: "not_connected" };
      return json({ ok: true, name: info.name ?? null, currency: info.currency ?? null, sync: first });
    }

    if (action === "delete_account") {
      if (!superAdmin) return json({ ok: false, reason: "super_admin_required" }, 403);
      if (account) await db.from("meta_ad_account").delete().eq("id", account.id);
      return json({ ok: true });
    }

    return json({ ok: false, reason: "unknown_action" }, 400);
  } catch (e) {
    console.error("meta_ads_sync_failed", (e as Error).message);
    return json({ ok: false, reason: "internal_error" }, 500);
  }
});
