// finverse-connect — banques de HONG KONG reliées en direct par FINVERSE (open banking : HSBC, Hang Seng, Bank of
// China HK…). Équipe ou client du dossier (has_client_access). Plusieurs banques par dossier : une connexion
// (src_connections, provider « finverse », compte = login_identity_id) par banque reliée.
//
//  { action: "start", client_id }        → { url } : page Finverse Link (le client choisit sa banque et s'y
//                                           connecte) ; le « state » lie le parcours au dossier et à l'utilisateur
//                                           (src_oauth_states, 15 minutes, usage unique).
//  { action: "callback", code, state }   → { ok, client_id, bank, login_identity_id } : code échangé (retour par finverse-callback puis
//                                           la page /connect/finverse/callback), jetons rangés dans Supabase Vault
//                                           (jamais renvoyés au navigateur), banque enregistrée sur le dossier.
//  { action: "remove", client_id, login_identity_id } → { ok } : banque déliée (supprimée chez Finverse), ses
//                                           mouvements et soldes retirés du dossier.
// Secrets : voir _shared/finverseApi.ts.

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { serviceClient, userClient } from "../_shared/supabaseClients.ts";
import { FinverseError, finishLink, finverseConfigured, linkUrl, NOT_CONFIGURED, removeLogin, STATE_TTL_MS, StateError, type Conn } from "../_shared/finverseApi.ts";

const randomState = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));

    if (body.action === "start") {
      const guard = await requireDossierAccess(req, body.client_id);
      if (!guard.ok) return json({ error: guard.error }, guard.status);
      if (!finverseConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      const state = randomState();
      await guard.admin.from("src_oauth_states").delete().lt("created_at", new Date(Date.now() - STATE_TTL_MS).toISOString());
      const { error } = await guard.admin.from("src_oauth_states").insert({ state, provider: "finverse", client_id: body.client_id, user_id: guard.user.id });
      if (error) throw error;
      try { return json({ url: await linkUrl(body.client_id, state) }); }
      catch (e) {
        await guard.admin.from("src_oauth_states").delete().eq("state", state);
        console.error("finverse link :", e instanceof FinverseError ? `${e.status} ${JSON.stringify(e.body).slice(0, 300)}` : e);
        return json({ error: `Finverse n'a pas ouvert la page de connexion${e instanceof FinverseError ? ` (${e.status})` : ""}. Réessaie dans un instant.` }, 502);
      }
    }

    if (body.action === "callback") {
      const code = String(body.code ?? ""), state = String(body.state ?? "");
      if (!code || !state) return json({ error: "Retour Finverse incomplet (code ou state manquant)." }, 400);
      const authHeader = req.headers.get("Authorization") ?? "";
      const { data: u } = authHeader ? await userClient(authHeader).auth.getUser() : { data: { user: null } };
      if (!u?.user) return json({ error: "Connecte-toi à la plateforme, puis relance la connexion de ta banque." }, 401);
      if (!finverseConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      try {
        const a = await finishLink(serviceClient(), code, state, u.user.id);
        return json({ ok: true, client_id: a.client_id, bank: a.bank, login_identity_id: a.login_identity_id });
      } catch (e) {
        if (e instanceof StateError) return json({ error: e.message }, e.message.includes("autre compte") || e.message.includes("refusé") ? 403 : 400);
        console.error("finverse token :", e instanceof FinverseError ? `${e.status} ${JSON.stringify(e.body).slice(0, 300)}` : e);
        return json({ error: `Finverse a refusé la connexion${e instanceof FinverseError ? ` (${e.status})` : ""}. Relance-la depuis la plateforme.` }, 502);
      }
    }

    if (body.action === "remove") {
      const guard = await requireDossierAccess(req, body.client_id);
      if (!guard.ok) return json({ error: guard.error }, guard.status);
      const { data: conn } = await guard.admin.from("src_connections").select("id, client_id, external_account_id, meta").eq("client_id", body.client_id)
        .eq("provider", "finverse").eq("external_account_id", String(body.login_identity_id ?? "")).maybeSingle();
      if (!conn) return json({ error: "Banque introuvable sur ce dossier." }, 404);
      await removeLogin(guard.admin, conn as Conn);
      return json({ ok: true });
    }

    return json({ error: "action inconnue (start | callback | remove)" }, 400);
  } catch (e) {
    console.error("finverse-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
