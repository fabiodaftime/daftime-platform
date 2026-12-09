// cloudbeds-connect — branchement de l'HÔTEL d'un dossier sur CLOUDBEDS (logiciel de gestion hôtelière), en lecture
// seule. Équipe ou client du dossier (has_client_access). Un hôtel Cloudbeds par dossier (src_connections, provider
// « cloudbeds », compte = identifiant de l'établissement Cloudbeds).
//
//  { action: "start", client_id }        → { url } : page d'accord Cloudbeds (l'hôtel se connecte à Cloudbeds et
//                                           accepte les droits de lecture) ; le « state » lie le parcours au dossier et à
//                                           l'utilisateur (src_oauth_states, 15 minutes, usage unique). Retour par
//                                           cloudbeds-callback, qui échange le code et renvoie vers /connect/cloudbeds/callback.
//  { action: "finish", client_id, code } → { ok, property, others } : branchement lancé depuis la Marketplace Cloudbeds
//                                           ou le lien direct (pas de state de la plateforme) : la page de la plateforme
//                                           renvoie le code avec le dossier choisi ; code échangé ICI (10 minutes, usage unique).
//  { action: "remove", client_id }       → { ok } : appli coupée côté Cloudbeds (postAppState disabled, si possible),
//                                           connexion et clé, journées et chiffres Cloudbeds retirés du dossier.
// Secrets : voir _shared/cloudbedsApi.ts.

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { CLOUDBEDS_PROVIDER } from "../_shared/cloudbeds.ts";
import {
  authorizeUrl, cloudbedsConfigured, cloudbedsKey, CloudbedsError, disableApp, finishConnect, NOT_CONFIGURED, purgeCloudbeds, STATE_TTL_MS, StateError,
} from "../_shared/cloudbedsApi.ts";

const randomState = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const guard = await requireDossierAccess(req, body.client_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin } = guard;
    const client_id: string = body.client_id;

    if (body.action === "start") {
      if (!cloudbedsConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      const state = randomState();
      await admin.from("src_oauth_states").delete().lt("created_at", new Date(Date.now() - STATE_TTL_MS).toISOString());
      const { error } = await admin.from("src_oauth_states").insert({ state, provider: CLOUDBEDS_PROVIDER, client_id, user_id: guard.user.id });
      if (error) throw error;
      return json({ url: authorizeUrl(state) });
    }

    if (body.action === "finish") {
      const code = String(body.code ?? "").trim();
      if (!code) return json({ error: "Retour Cloudbeds incomplet (code manquant)." }, 400);
      if (!cloudbedsConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      try {
        const a = await finishConnect(admin, code, { clientId: client_id, userId: guard.user.id });
        return json({ ok: true, client_id: a.client_id, property: a.property_name, others: a.others });
      } catch (e) {
        if (e instanceof StateError) return json({ error: e.message }, e.message.includes("autre dossier") ? 409 : 400);
        console.error("cloudbeds finish :", e instanceof CloudbedsError ? `${e.status} ${JSON.stringify(e.body).slice(0, 300)}` : e);
        // Code expiré (10 minutes) ou déjà utilisé : l'accord est à refaire.
        return json({ error: `Cloudbeds a refusé la connexion${e instanceof CloudbedsError ? ` (${e.message})` : ""}. Relance-la depuis la plateforme.` }, 502);
      }
    }

    if (body.action === "remove") {
      const { data: conns } = await admin.from("src_connections").select("id, external_account_id").eq("client_id", client_id).eq("provider", CLOUDBEDS_PROVIDER);
      for (const c of (conns ?? []) as { id: string; external_account_id: string | null }[]) {
        // Appli coupée chez Cloudbeds (consigne Cloudbeds quand on délie depuis son propre écran) ; échec (clé déjà
        // retirée par l'hôtel) : on retire quand même chez nous.
        try { if (c.external_account_id) await disableApp(await cloudbedsKey(admin, c.id), c.external_account_id); }
        catch (e) { console.warn("cloudbeds postAppState :", e instanceof Error ? e.message : e); }
      }
      await purgeCloudbeds(admin, client_id, (conns ?? []).map((c: { id: string }) => c.id));
      return json({ ok: true });
    }

    return json({ error: "action inconnue (start | finish | remove)" }, 400);
  } catch (e) {
    console.error("cloudbeds-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
