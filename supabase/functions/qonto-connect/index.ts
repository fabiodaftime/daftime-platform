// qonto-connect — compte QONTO du client relié avec la clé de son compte (Intégrations et partenariats → Clé API).
// Équipe ou client du dossier. La clé est vérifiée auprès de Qonto, rangée dans Supabase Vault et jamais renvoyée.
//
//  { action: "save", client_id, login, secret } → { ok, account }
//  { action: "remove", client_id }              → { ok } : compte délié, mouvements et soldes retirés du dossier

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { cleanQontoKey } from "../_shared/qonto.ts";
import { attachQonto, QontoError, qontoOrganization, removeQonto } from "../_shared/qontoApi.ts";
import { takenElsewhere } from "../_shared/posKeyConnection.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const guard = await requireDossierAccess(req, body.client_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin } = guard; const client_id: string = body.client_id;

    if (body.action === "remove") { await removeQonto(admin, client_id); return json({ ok: true }); }

    if (body.action === "save") {
      const key = cleanQontoKey(body.login, body.secret);
      if (!key) return json({ error: "Colle l'identifiant ET la clé secrète affichés dans Qonto, en entier." }, 400);
      let org;
      try { org = await qontoOrganization(key); }
      catch (e) { if (e instanceof QontoError) return json({ error: e.message }, e.status === 401 ? 400 : 502); throw e; }
      if (!org.slug) return json({ error: "Qonto n'a pas renvoyé le compte." }, 502);
      if (await takenElsewhere(admin, { client_id, provider: "qonto", account: org.slug })) return json({ error: "Ce compte Qonto est déjà relié à un autre dossier." }, 409);
      await attachQonto(admin, client_id, key, org);
      return json({ ok: true, account: `Qonto ${org.name}` });
    }
    return json({ error: "action inconnue (save | remove)" }, 400);
  } catch (e) {
    console.error("qonto-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
