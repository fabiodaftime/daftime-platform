// vendus-connect — caisse VENDUS (Portugal) reliée à un dossier avec la clé API du restaurant (Apps → API de son
// back-office). Équipe ou client du dossier. La clé est vérifiée auprès de Vendus (compte + accès au SAF-T), rangée
// dans Supabase Vault et jamais renvoyée.
//
//  { action: "save", client_id, token } → { ok, merchant }
//  { action: "remove", client_id }      → { ok } : connexion, clé, ventes et chiffres Vendus retirés du dossier

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { cleanApiKey, isPortugal, VENDUS_SOURCE } from "../_shared/vendus.ts";
import { VendusError, vendusMonth, vendusWho } from "../_shared/vendusApi.ts";
import { attachPosKey, removePosKey, takenElsewhere } from "../_shared/posKeyConnection.ts";
import { monthStartLocal } from "../_shared/clientZone.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const guard = await requireDossierAccess(req, body.client_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin } = guard; const client_id: string = body.client_id;
    const of = { client_id, provider: "vendus", source: VENDUS_SOURCE };

    if (body.action === "remove") { await removePosKey(admin, of); return json({ ok: true }); }

    if (body.action === "save") {
      const key = cleanApiKey(body.token);
      if (!key) return json({ error: "Ce n'est pas une clé Vendus : copie-la en entier depuis Apps → API." }, 400);
      let who;
      try {
        who = await vendusWho(key);
        // Le mois dernier est demandé tout de suite : une clé sans accès au SAF-T se voit ici, pas à la première synchro.
        await vendusMonth(key, monthStartLocal(new Date(), "Europe/Lisbon", 1));
      } catch (e) {
        if (e instanceof VendusError) return json({ error: e.message }, e.status < 500 && e.status !== 429 ? 400 : 502);
        throw e;
      }
      if (!who.id) return json({ error: "Vendus n'a pas renvoyé le compte du restaurant." }, 502);
      if (!isPortugal(who.country)) return json({ error: "Ce compte Vendus n'est pas portugais : seul le fichier SAF-T du Portugal est lu pour l'instant." }, 400);
      if (await takenElsewhere(admin, { client_id, provider: "vendus", account: who.id })) return json({ error: "Ce compte Vendus est déjà relié à un autre dossier." }, 409);
      await attachPosKey(admin, { ...of, account: who.id, key, meta: { business_name: who.name, nif: who.nif, country: who.country || "PT", currency: "EUR" } });
      return json({ ok: true, merchant: who.name });
    }
    return json({ error: "action inconnue (save | remove)" }, 400);
  } catch (e) {
    console.error("vendus-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
