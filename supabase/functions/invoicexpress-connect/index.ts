// invoicexpress-connect — compte INVOICEXPRESS (facturation certifiée, Portugal) relié à un dossier avec sa clé API.
// Équipe ou client du dossier. La clé est vérifiée auprès d'InvoiceXpress, rangée dans Supabase Vault et jamais renvoyée.
//
//  { action: "save", client_id, token } → { ok, merchant }
//  { action: "remove", client_id }      → { ok } : connexion, clé, ventes et chiffres InvoiceXpress retirés du dossier

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { cleanApiKey } from "../_shared/vendus.ts";
import { INVOICEXPRESS_SOURCE, keyAccount } from "../_shared/invoicexpress.ts";
import { checkKey, InvoiceXpressError } from "../_shared/invoicexpressApi.ts";
import { attachPosKey, removePosKey, takenElsewhere } from "../_shared/posKeyConnection.ts";
import { monthStartLocal } from "../_shared/clientZone.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const guard = await requireDossierAccess(req, body.client_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin } = guard; const client_id: string = body.client_id;
    const of = { client_id, provider: "invoicexpress", source: INVOICEXPRESS_SOURCE };

    if (body.action === "remove") { await removePosKey(admin, of); return json({ ok: true }); }

    if (body.action === "save") {
      const key = cleanApiKey(body.token);
      if (!key) return json({ error: "Ce n'est pas une clé InvoiceXpress : copie-la en entier depuis ton compte." }, 400);
      // Lance aussi la préparation du SAF-T du mois dernier : il sera prêt pour la première lecture.
      try { await checkKey(key, monthStartLocal(new Date(), "Europe/Lisbon", 1)); }
      catch (e) {
        if (e instanceof InvoiceXpressError) return json({ error: e.message }, e.status < 500 && e.status !== 429 ? 400 : 502);
        throw e;
      }
      const account = await keyAccount(key);
      if (await takenElsewhere(admin, { client_id, provider: "invoicexpress", account })) return json({ error: "Cette clé InvoiceXpress est déjà reliée à un autre dossier." }, 409);
      await attachPosKey(admin, { ...of, account, key, meta: { currency: "EUR", country: "PT" } });
      return json({ ok: true, merchant: "InvoiceXpress" });
    }
    return json({ error: "action inconnue (save | remove)" }, 400);
  } catch (e) {
    console.error("invoicexpress-connect:", e instanceof Error ? e.message : e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
