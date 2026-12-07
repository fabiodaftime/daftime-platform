// airwallex-sync — lecture du compte AIRWALLEX relié à un dossier → registre (src_bank_transactions
// « airwallex_api », soldes de référence par devise). Équipe ou client du dossier.
//
// Body : { client_id }
// Réponse : { ok, transactions, accounts, months, warnings } ; { ok: false, revoked } si l'accès a été retiré ou a
// expiré (le client reconnecte) ; 409 si une lecture est déjà en cours sur ce compte.
// Chaque lecture renouvelle l'accès pour 90 jours : un compte lu au moins une fois tous les deux mois reste relié.

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { AirwallexError, KEY_REFUSED, readAirwallex, REVOKED } from "../_shared/airwallexApi.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const body = await req.json().catch(() => ({}));
  const guard = (await nightlyGuard(req)) ?? await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  const { admin } = guard; const clientId: string = body.client_id;
  const { data: conn, error } = await admin.from("src_connections").select("id, client_id, external_account_id, meta, status, sync_cursor")
    .eq("client_id", clientId).eq("provider", "airwallex").maybeSingle();
  if (error) return json({ error: error.message }, 500);
  if (!conn) return json({ error: "Aucun compte Airwallex relié à ce dossier." }, 404);
  const revoked = conn.meta?.mode === "api_key" ? KEY_REFUSED : REVOKED;
  if (conn.status === "revoked") return json({ ok: false, revoked: true, error: revoked });
  try {
    const r = await readAirwallex(admin, conn);
    if (r.busy) return json({ error: "Une lecture de ce compte Airwallex est déjà en cours. Réessaie dans une minute." }, 409);
    if (r.revoked) return json({ ok: false, revoked: true, error: revoked });
    return json(r);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("airwallex-sync:", e);
    await admin.from("src_connections").update({ last_error: msg.slice(0, 400) }).eq("id", conn.id);
    return json({ error: msg }, e instanceof AirwallexError && (e.status === 429 || e.status === 409) ? e.status : 500);
  }
});
