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
import { accountUrl, normalizeAccountId, validRange } from "../_shared/metaAds.ts";
import { API_VERSION, graph, loadAccount, loadToken, reachAll, sync, type Hub } from "../_shared/metaAdsSync.ts";

const DEFAULT_FILTER: Record<Hub, string> = { advisory: "dashboard", "hong-kong": "hong kong" };

// Autre hub, même compte publicitaire : son jeton sert aussi (un super admin n'a pas à le recoller).
async function sharedToken(db: SupabaseClient, adAccount: string): Promise<string | null> {
  const { data } = await db.from("meta_ad_account").select("id").eq("ad_account_id", adAccount).limit(1).maybeSingle();
  return data ? loadToken(db, data.id as string) : null;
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
