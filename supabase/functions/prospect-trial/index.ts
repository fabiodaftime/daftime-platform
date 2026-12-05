// prospect-trial — « Préparer le dashboard test » depuis la fiche d'un prospect (phase 58). Équipe connectée.
//
// Body { lead_id }
//   → { ok, client_id, name, created, files, calls }
// Crée le dossier essai du prospect s'il n'existe pas encore, y recopie les fichiers qu'il a déposés et y rattache
// les calls déjà reçus avec lui (voir _shared/trial.ts). Sûr à rappeler : rien n'est créé ni copié deux fois.
// Le suivi commercial est ouvert à toute l'équipe (can_follow_leads), le dossier essai aussi (phase 58).

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireStaff } from "../_shared/guard.ts";
import { ensureTrial } from "../_shared/trial.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const body = await req.json().catch(() => ({}));
    const lead_id = String(body.lead_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(lead_id)) return json({ error: "lead_id requis" }, 400);
    const res = await ensureTrial(guard.admin, lead_id, { by: guard.user.id });
    return json({ ok: true, ...res });
  } catch (e) {
    console.error("prospect-trial:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
