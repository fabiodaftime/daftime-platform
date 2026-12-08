// ⑧ shopify-sync — synchronise les chiffres de vente mensuels d'une boutique connectée (Nango) vers le
// registre de faits. Staff uniquement. ShopifyQL via le proxy Nango : aucun jeton Shopify chez nous.
//
// Body: { client_id, from?: "YYYY-MM-01", to?: "YYYY-MM-01" }  (défaut : mois en cours + 13 mois d'historique)
// Scopes requis sur l'app Shopify : read_reports (+ accès « données client protégées » niveau 2 déclaré).

import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { isNightly, nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { parseSalesTable, salesQuery, salesToFacts, type TableData } from "../_shared/shopifyql.ts";
import { monthFactors } from "../_shared/fx.ts";
import { clientCurrency } from "../_shared/clientProfile.ts";
import { clientTimeZone, monthStartLocal, type ZoneClient } from "../_shared/clientZone.ts";
import { fetchRetry } from "../_shared/httpRetry.ts";
import { replaceFacts } from "../_shared/connectorWrites.ts";

const NANGO_API_URL = Deno.env.get("NANGO_API_URL") ?? "https://api.nango.dev";
const NANGO_SECRET_KEY = Deno.env.get("NANGO_SECRET_KEY") ?? "";
const API_VERSIONS = ["2026-07", "2026-04", "2026-01", "2025-10"]; // shopifyqlQuery : 2025-10 minimum


async function nangoGraphql(connectionId: string, query: string, variables: Record<string, unknown>) {
  let last = "";
  for (const v of API_VERSIONS) {
    const r = await fetchRetry(`${NANGO_API_URL}/proxy/admin/api/${v}/graphql.json`, {
      method: "POST",
      headers: { Authorization: `Bearer ${NANGO_SECRET_KEY}`, "Connection-Id": connectionId, "Provider-Config-Key": "shopify", "Content-Type": "application/json" },
      body: JSON.stringify({ query, variables }),
    });
    const text = await r.text();
    if (r.status === 404) { last = `version ${v} indisponible`; continue; }
    if (!r.ok) throw new Error(`Shopify ${r.status} : ${text.slice(0, 300)}`);
    return { version: v, body: JSON.parse(text) };
  }
  throw new Error(`Aucune version d'API Shopify disponible (${last})`);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  let connId: string | null = null; let adminRef: any = null;
  try {
    const guard = (await nightlyGuard(req)) ?? await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin } = guard;
    if (!NANGO_SECRET_KEY) return json({ error: "NANGO_SECRET_KEY non configuré" }, 500);

    const body = await req.json().catch(() => ({}));
    const client_id: string | undefined = body.client_id;
    if (!client_id) return json({ error: "client_id requis" }, 400);
    const forbidden = isNightly(guard) ? null : await forbidClient(guard, client_id); if (forbidden) return forbidden;
    const now = new Date();
    const { data: client } = await admin.from("clients").select("currency, location, timezone").eq("id", client_id).maybeSingle();
    // Mois en cours inclus (le mois qui se construit sert aussi, ex. vue quotidienne) ; 13 mois d'historique. Mois
    // LOCAUX du dossier, pas ceux de l'horloge UTC du serveur.
    const to: string = typeof body.to === "string" && /^\d{4}-\d{2}/.test(body.to) ? `${body.to.slice(0, 7)}-01`
      : monthStartLocal(now, clientTimeZone(client as ZoneClient));
    // Toujours des mois entiers : chaque mois lu est remplacé en entier.
    const from: string = typeof body.from === "string" && /^\d{4}-\d{2}/.test(body.from) ? `${body.from.slice(0, 7)}-01`
      : new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 13, 1)).toISOString().slice(0, 10);

    const { data: conn } = await admin.from("src_connections").select("id, nango_connection_id, external_account_id")
      .eq("client_id", client_id).eq("provider", "shopify").eq("status", "active").maybeSingle();
    if (!conn?.nango_connection_id) return json({ error: "Aucune boutique Shopify connectée pour ce client." }, 404);
    connId = conn.id; adminRef = admin;

    const q = `query($q: String!) { shopifyqlQuery(query: $q) { tableData { columns { name dataType } rows } parseErrors } shop { myshopifyDomain currencyCode } }`;
    const { version, body: res } = await nangoGraphql(conn.nango_connection_id, q, { q: salesQuery(from, to) });
    const errs = res.errors?.map((e: { message: string }) => e.message) ?? [];
    const sq = res.data?.shopifyqlQuery;
    const parseErrors: string[] = (sq?.parseErrors ?? []).map((e: unknown) => (typeof e === "string" ? e : JSON.stringify(e)));
    if (errs.length || parseErrors.length || !sq?.tableData) {
      const msg = [...errs, ...parseErrors].join(" · ") || "réponse ShopifyQL vide";
      await admin.from("src_connections").update({ status: "active", last_error: msg.slice(0, 500) }).eq("id", conn.id);
      return json({ ok: false, error: msg, hint: /access|scope|protected|denied/i.test(msg) ? "Ajoute le scope read_reports et déclare l'accès aux données client protégées (niveau 2) sur l'app, puis reconnecte la boutique." : undefined }, 502);
    }
    const shop: string = res.data?.shop?.myshopifyDomain ?? conn.external_account_id ?? "boutique";
    const byMonth = parseSalesTable(sq.tableData as TableData);

    // Devise de la boutique ≠ devise de reporting du client → conversion au taux BCE de CHAQUE mois. Devise inconnue
    // ou taux indisponible : rien n'est écrit (jamais un taux de 1 ni l'euro supposés), l'erreur reste affichée.
    const shopCur = String(res.data?.shop?.currencyCode ?? "").toUpperCase();
    const reporting = clientCurrency(client as { currency?: string | null } | null) ?? ""; // sans devise du dossier : rien n'est écrit
    const fx = shopCur ? await monthFactors(Object.keys(byMonth), shopCur, reporting) : null;
    const problem = !shopCur ? "Devise de la boutique non renvoyée par Shopify : chiffres non enregistrés." : fx?.problem;
    if (problem || !fx) {
      await admin.from("src_connections").update({ last_error: (problem ?? "").slice(0, 500) }).eq("id", conn.id);
      return json({ ok: false, error: problem }, 409);
    }

    const facts = salesToFacts(byMonth, { client_id, shop, factor: fx.factorOf });
    // Remplacement « tout ou rien » des mois lus : un chiffre revenu à zéro ou retiré chez Shopify disparaît aussi ici.
    await replaceFacts(admin, { client_id, source: "shopify_api", from, rows: facts });
    await admin.from("src_connections").update({ last_synced_at: new Date().toISOString(), last_error: null, external_account_id: shop }).eq("id", conn.id);
    return json({ ok: true, shop, api_version: version, months: Object.keys(byMonth).sort(), facts: facts.length, currency: shopCur, factors: fx.factors });
  } catch (e) {
    console.error("shopify-sync:", e);
    const msg = e instanceof Error ? e.message : String(e);
    // L'erreur reste affichée sur la connexion jusqu'à une synchro réussie.
    if (connId && adminRef) await adminRef.from("src_connections").update({ last_error: msg.slice(0, 500) }).eq("id", connId);
    return json({ error: msg }, 500);
  }
});
