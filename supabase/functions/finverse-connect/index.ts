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
import { describeLogin, exchangeCode, FinverseError, finverseConfigured, linkUrl, NOT_CONFIGURED, removeLogin, saveTokens, type Conn } from "../_shared/finverseApi.ts";

const STATE_TTL_MS = 15 * 60_000;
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
      const admin = serviceClient();

      const { data: st } = await admin.from("src_oauth_states").select("*").eq("state", state).maybeSingle();
      if (!st || st.provider !== "finverse") return json({ error: "Lien de connexion expiré ou déjà utilisé. Relance la connexion depuis la plateforme." }, 400);
      await admin.from("src_oauth_states").delete().eq("state", state); // usage unique
      if (st.user_id !== u.user.id) return json({ error: "Cette connexion a été lancée depuis un autre compte." }, 403);
      if (Date.now() - new Date(st.created_at).getTime() > STATE_TTL_MS) return json({ error: "Lien de connexion expiré. Relance la connexion depuis la plateforme." }, 400);
      const { data: allowed } = await admin.rpc("has_client_access", { _user_id: u.user.id, _client_id: st.client_id });
      if (allowed !== true) return json({ error: "Accès refusé à ce dossier" }, 403);

      let tokens;
      try { tokens = await exchangeCode(code); }
      catch (e) {
        console.error("finverse token :", e instanceof FinverseError ? `${e.status} ${JSON.stringify(e.body).slice(0, 300)}` : e);
        return json({ error: `Finverse a refusé la connexion${e instanceof FinverseError ? ` (${e.status})` : ""}. Relance-la depuis la plateforme.` }, 502);
      }
      let bank = "Banque", institution_id = "";
      try { ({ bank, institution_id } = await describeLogin(tokens.access_token)); }
      catch (e) { console.warn("finverse login_identity :", e instanceof Error ? e.message : e); } // nom relu à la première lecture

      const { data: old } = await admin.from("src_connections").select("id, meta").eq("client_id", st.client_id).eq("provider", "finverse")
        .eq("external_account_id", tokens.login_identity_id).maybeSingle();
      const row = { client_id: st.client_id, provider: "finverse", nango_connection_id: null, external_account_id: tokens.login_identity_id, scopes: [], status: "active",
        last_error: null, meta: { ...((old?.meta as Record<string, unknown> | null) ?? {}), bank_name: bank, institution_id } };
      const { data: saved, error: se } = old
        ? await admin.from("src_connections").update(row).eq("id", old.id).select("id").single()
        : await admin.from("src_connections").insert(row).select("id").single();
      if (se || !saved) throw se ?? new Error("connexion non enregistrée");
      try { await saveTokens(admin, saved.id, tokens); }
      catch (e) { if (!old) await admin.from("src_connections").delete().eq("id", saved.id); throw e; }
      return json({ ok: true, client_id: st.client_id, bank, login_identity_id: tokens.login_identity_id });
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
