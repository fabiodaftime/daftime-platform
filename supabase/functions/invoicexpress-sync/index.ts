// invoicexpress-sync — ventes de InvoiceXpress d'un dossier → src_pos_sales → mois du registre (std_facts).
// Lit le SAF-T de chaque mois : 14 mois la première fois, puis le mois en cours et le précédent (_shared/saftSync.ts).
// Trois mois au plus par appel ; répond { more: true } s'il en reste : l'écran relance. Équipe ou client du dossier.
//
// Body : { client_id }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { syncSaft, type SaftConn } from "../_shared/saftSync.ts";
import { INVOICEXPRESS_SOURCE } from "../_shared/invoicexpress.ts";
import { InvoiceXpressError, invoicexpressMonth } from "../_shared/invoicexpressApi.ts";

const BUDGET_MS = 100_000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const until = Date.now() + BUDGET_MS;
  const body = await req.json().catch(() => ({}));
  const guard = (await nightlyGuard(req)) ?? await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  const { admin } = guard; const client_id: string = body.client_id;
  let connId: string | null = null;
  try {
    const { data: conn } = await admin.from("src_connections").select("id, external_account_id, sync_cursor, meta")
      .eq("client_id", client_id).eq("provider", "invoicexpress").eq("status", "active").maybeSingle();
    if (!conn?.external_account_id) return json({ error: "Aucun compte InvoiceXpress relié à ce dossier." }, 404);
    connId = conn.id;
    const { data: key, error: te } = await admin.rpc("connector_token_get", { _connection_id: conn.id });
    if (te || !key) return json({ error: "Clé InvoiceXpress introuvable : recolle-la dans l'onglet Connecteurs." }, 409);
    return json(await syncSaft(admin, conn as SaftConn, { client_id, source: INVOICEXPRESS_SOURCE, label: "InvoiceXpress", until, fetchMonth: (p) => invoicexpressMonth(String(key), p, until) }));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e), status = e instanceof InvoiceXpressError ? e.status : 500;
    console.error("invoicexpress-sync:", msg);
    // 401 : clé supprimée chez InvoiceXpress → connexion à refaire.
    if (connId) await admin.from("src_connections").update({ last_error: msg.slice(0, 400), ...(status === 401 ? { status: "revoked" } : {}) }).eq("id", connId);
    return json({ error: msg }, status === 429 ? 429 : status < 500 ? 409 : 500);
  }
});
