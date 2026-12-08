// foodics-sync — ventes mensuelles de la caisse Foodics d'un dossier → registre de faits (std_facts).
// Un rapport Foodics « ventes par type de commande » groupé par jour : CA net, remises, annulations, livraison,
// couverts (sur place), jours d'ouverture, TTC et taxes. Lecture seule ; jeton lu dans Supabase Vault.
//
// Body : { client_id, from?: "YYYY-MM-DD" } (défaut : 13 mois à la première synchro, puis depuis la dernière synchro
// réussie, 3 mois au moins).
// Équipe ou client du dossier (has_client_access).

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { monthFactors } from "../_shared/fx.ts";
import { clientCurrency } from "../_shared/clientProfile.ts";
import { clientTimeZone } from "../_shared/clientZone.ts";
import { fetchRetry } from "../_shared/httpRetry.ts";
import { replaceFacts } from "../_shared/connectorWrites.ts";
import { aggregateByMonth, FOODICS_SOURCE, foodicsFacts, foodicsHosts, foodicsWindow, type FoodicsEnv, type ReportRow } from "../_shared/foodics.ts";

const ENV: FoodicsEnv = Deno.env.get("FOODICS_ENV") === "sandbox" ? "sandbox" : "production";
const PER_PAGE = 500, MAX_PAGES = 20;

class FoodicsError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// Appel Foodics avec respect de la limite (429 → attente Retry-After, 20 s au plus, deux fois).
type FoodicsJson = { data?: unknown; meta?: { last_page?: number }; business_currency?: string };
async function foodics(url: string, token: string, init: { method?: string; body?: unknown } = {}): Promise<FoodicsJson> {
  const r = await fetchRetry(url, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
    ...(init.body ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await r.text();
  if (!r.ok) {
    let msg = text.slice(0, 300); try { msg = JSON.parse(text)?.message ?? msg; } catch { /* texte brut */ }
    throw new FoodicsError(r.status, `Foodics ${r.status} : ${msg}`);
  }
  return text ? JSON.parse(text) : {};
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  let connId: string | null = null;
  const body = await req.json().catch(() => ({}));
  const guard = (await nightlyGuard(req)) ?? await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  const { admin } = guard;
  const client_id: string = body.client_id;
  try {
    const { data: conn } = await admin.from("src_connections").select("id, external_account_id, last_synced_at, meta")
      .eq("client_id", client_id).eq("provider", "foodics").eq("status", "active").order("updated_at", { ascending: false }).limit(1).maybeSingle();
    if (!conn) return json({ error: "Aucune caisse Foodics connectée pour ce dossier." }, 404);
    connId = conn.id;
    const { data: token, error: te } = await admin.rpc("connector_token_get", { _connection_id: conn.id });
    if (te || !token) return json({ error: "Jeton Foodics introuvable : reconnecte la caisse." }, 409);

    const hosts = foodicsHosts(ENV);
    const { data: client } = await admin.from("clients").select("currency, location, timezone").eq("id", client_id).maybeSingle();
    // Devise du dossier, jamais supposée : sans elle, monthFactors refuse et rien n'est enregistré.
    const reporting: string = clientCurrency(client as { currency?: string | null } | null) ?? "";
    const timeZone = clientTimeZone(client as { currency?: string; location?: string; timezone?: string } | null);
    // Devise de l'établissement (réglages Foodics) ; à défaut, celle du dossier.
    let currency = reporting;
    try { const s = await foodics(`${hosts.api}/v5/settings`, token as string); currency = String((s.data as { business_currency?: string } | undefined)?.business_currency ?? s.business_currency ?? reporting).toUpperCase(); }
    catch (e) { console.warn("foodics settings :", e instanceof Error ? e.message : String(e)); }

    // Branches du compte (affichées sur la connexion) : le rapport de ventes Foodics les additionne toutes, faute de
    // filtre par branche ; un groupe de plusieurs branches est dit tel quel à l'équipe (constat C9).
    let branches: { id: string; name: string }[] | null = null;
    try {
      const b = await foodics(`${hosts.api}/v5/branches`, token as string);
      branches = (Array.isArray(b.data) ? b.data as Record<string, unknown>[] : [])
        .map((x) => ({ id: String(x.id ?? ""), name: String(x.name ?? x.reference ?? "").trim() || "branche" })).filter((x) => x.id);
    } catch (e) { console.warn("foodics branches :", e instanceof Error ? e.message : String(e)); }

    const win = foodicsWindow(new Date(), conn.last_synced_at, body.from, timeZone);
    const rows: ReportRow[] = [];
    // Plafond de pages atteint : lecture incomplète, rien n'est remplacé (un mois tronqué effacerait de vrais chiffres).
    let complete = false;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const res = await foodics(`${hosts.reports}/v2/sales-by-order-type`, token as string, {
        method: "POST", body: { date: `${win.from} - ${win.to}`, group_by: "day_date", page, per_page: PER_PAGE },
      });
      const data: ReportRow[] = Array.isArray(res.data) ? (res.data as ReportRow[]) : [];
      rows.push(...data);
      const last = Number(res.meta?.last_page);
      if (data.length < PER_PAGE || (last && page >= last)) { complete = true; break; }
    }
    if (!complete) throw new Error(`Foodics : plus de ${(MAX_PAGES * PER_PAGE).toLocaleString("fr-FR")} lignes de ventes du ${win.from} au ${win.to}, lecture incomplète : rien n'a été remplacé. Relance avec une date de départ plus récente.`);
    const byMonth = aggregateByMonth(rows);

    // Taux de CHAQUE mois (jamais celui du dernier mois pour toute la période) ; sans taux fiable, rien n'est écrit.
    const fx = await monthFactors(Object.keys(byMonth), currency, reporting);
    if (fx.problem) throw new Error(fx.problem);
    const facts = foodicsFacts(byMonth, { client_id, business: conn.external_account_id ?? "foodics", factor: fx.factorOf });
    // Remplacement « tout ou rien » des mois lus : une valeur revenue à zéro (livraison, couverts…) ou un mois sans
    // activité perd ses anciens chiffres.
    await replaceFacts(admin, { client_id, source: FOODICS_SOURCE, from: win.from, rows: facts });
    const meta = (conn.meta as Record<string, unknown> | null) ?? {};
    await admin.from("src_connections").update({ last_synced_at: new Date().toISOString(), last_error: null, ...(branches ? { meta: { ...meta, branches } } : {}) }).eq("id", conn.id);
    const months = [...new Set(facts.map((f) => f.period))].sort();
    return json({ ok: true, months, facts: facts.length, rows: rows.length, branches, currency, factors: fx.factors, time_zone: timeZone, from: win.from, to: win.to });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("foodics-sync:", msg);
    if (connId) {
      // 401 : l'établissement a retiré l'accès depuis Foodics → connexion révoquée, à rebrancher.
      const revoked = e instanceof FoodicsError && e.status === 401;
      await admin.from("src_connections").update({ last_error: (revoked ? "Accès retiré depuis Foodics : reconnecte la caisse. " : "") + msg.slice(0, 400), ...(revoked ? { status: "revoked" } : {}) }).eq("id", connId);
    }
    return json({ error: msg }, e instanceof FoodicsError && e.status === 429 ? 429 : 500);
  }
});
