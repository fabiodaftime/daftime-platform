// qonto-sync — lecture du compte QONTO relié à un dossier → registre (src_bank_transactions « qonto_api », soldes de
// référence). Équipe ou client du dossier. Relit les 13 derniers mois à chaque appel.
//
// Body : { client_id } → { ok, transactions, accounts, months, warnings, org }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { QontoError, readQonto, type QontoConn } from "../_shared/qontoApi.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const body = await req.json().catch(() => ({}));
  const guard = (await nightlyGuard(req)) ?? await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  const { admin } = guard;
  const { data: conn, error } = await admin.from("src_connections").select("id, client_id, external_account_id, meta").eq("client_id", body.client_id).eq("provider", "qonto").maybeSingle();
  if (error) return json({ error: error.message }, 500);
  if (!conn) return json({ error: "Aucun compte Qonto relié à ce dossier." }, 404);
  try { return json(await readQonto(admin, conn as QontoConn)); }
  catch (e) {
    const msg = e instanceof Error ? e.message : String(e), status = e instanceof QontoError ? e.status : 500;
    console.error("qonto-sync:", msg);
    await admin.from("src_connections").update({ last_error: msg.slice(0, 400), ...(status === 401 ? { status: "revoked" } : {}) }).eq("id", conn.id);
    return json({ error: msg }, status === 429 ? 429 : status < 500 ? 409 : 500);
  }
});
