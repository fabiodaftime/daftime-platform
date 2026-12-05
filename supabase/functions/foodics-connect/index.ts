// foodics-connect — branchement DIRECT de la caisse Foodics (Foodics n'est pas dans Nango).
// OAuth « code » : jeton sans expiration ni renouvellement, rangé dans Supabase Vault (connector_token_set),
// jamais renvoyé au navigateur.
//
//  { action: "start", client_id }   → { url } : page d'autorisation Foodics ; le « state » lie le parcours au
//                                      dossier et à l'utilisateur (src_oauth_states, 15 minutes).
//  { action: "callback", code, state } → { ok, client_id, business } : code échangé, connexion enregistrée
//                                      (src_connections, provider « foodics », compte = référence Foodics).
// Équipe ou client du dossier (has_client_access), comme les logiciels comptables.
// Secrets : FOODICS_CLIENT_ID, FOODICS_CLIENT_SECRET, FOODICS_ENV (sandbox | production, défaut production),
// FOODICS_REDIRECT_URI (défaut : page /connect/foodics/callback de la plateforme).

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { serviceClient, userClient } from "../_shared/supabaseClients.ts";
import { foodicsAuthorizeUrl, foodicsHosts, FOODICS_SOURCE, type FoodicsEnv } from "../_shared/foodics.ts";

const CLIENT_ID = Deno.env.get("FOODICS_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("FOODICS_CLIENT_SECRET") ?? "";
const ENV: FoodicsEnv = Deno.env.get("FOODICS_ENV") === "sandbox" ? "sandbox" : "production";
const REDIRECT_URI = Deno.env.get("FOODICS_REDIRECT_URI") ?? "https://www.daftime-advisory-platform.com/connect/foodics/callback";
const STATE_TTL_MS = 15 * 60_000;
// Identifiants absents : 409 (pas 5xx, réservé aux pannes de démarrage par le script de déploiement), après l'auth.
const NOT_CONFIGURED = "Foodics n'est pas encore configuré (identifiants de l'appli manquants).";

const randomState = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));

    if (body.action === "start") {
      const guard = await requireDossierAccess(req, body.client_id);
      if (!guard.ok) return json({ error: guard.error }, guard.status);
      if (!CLIENT_ID || !CLIENT_SECRET) return json({ error: NOT_CONFIGURED }, 409);
      const state = randomState();
      // Ménage : parcours abandonnés de plus de 15 minutes.
      await guard.admin.from("src_oauth_states").delete().lt("created_at", new Date(Date.now() - STATE_TTL_MS).toISOString());
      const { error } = await guard.admin.from("src_oauth_states").insert({ state, provider: "foodics", client_id: body.client_id, user_id: guard.user.id });
      if (error) throw error;
      return json({ url: foodicsAuthorizeUrl(ENV, CLIENT_ID, state) });
    }

    if (body.action === "callback") {
      const code = String(body.code ?? ""), state = String(body.state ?? "");
      if (!code || !state) return json({ error: "Retour Foodics incomplet (code ou state manquant)." }, 400);
      const authHeader = req.headers.get("Authorization") ?? "";
      const { data: u } = authHeader ? await userClient(authHeader).auth.getUser() : { data: { user: null } };
      if (!u?.user) return json({ error: "Connecte-toi à la plateforme, puis relance la connexion Foodics." }, 401);
      if (!CLIENT_ID || !CLIENT_SECRET) return json({ error: NOT_CONFIGURED }, 409);
      const admin = serviceClient();

      const { data: st } = await admin.from("src_oauth_states").select("*").eq("state", state).maybeSingle();
      if (!st || st.provider !== "foodics") return json({ error: "Lien de connexion expiré ou déjà utilisé. Relance la connexion depuis la plateforme." }, 400);
      await admin.from("src_oauth_states").delete().eq("state", state); // usage unique
      if (st.user_id !== u.user.id) return json({ error: "Cette connexion a été lancée depuis un autre compte." }, 403);
      if (Date.now() - new Date(st.created_at).getTime() > STATE_TTL_MS) return json({ error: "Lien de connexion expiré. Relance la connexion depuis la plateforme." }, 400);
      const { data: allowed } = await admin.rpc("has_client_access", { _user_id: u.user.id, _client_id: st.client_id });
      if (allowed !== true) return json({ error: "Accès refusé à ce dossier" }, 403);

      const hosts = foodicsHosts(ENV);
      const tr = await fetch(`${hosts.api}/oauth/token`, {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ grant_type: "authorization_code", code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT_URI }),
      });
      const tj = await tr.json().catch(() => ({}));
      const token: string | undefined = tj?.access_token;
      if (!tr.ok || !token) {
        console.error("foodics token :", tr.status, JSON.stringify(tj).slice(0, 300));
        return json({ error: `Foodics a refusé la connexion (${tr.status}). Relance-la depuis la plateforme.` }, 502);
      }

      // Établissement autorisé : sa référence identifie la connexion (un jeton = un compte Foodics).
      const wr = await fetch(`${hosts.api}/v5/whoami`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
      const wj = await wr.json().catch(() => ({}));
      const biz = wj?.data?.business ?? wj?.business ?? {};
      const reference = String(biz.reference ?? biz.id ?? "").trim() || "foodics";
      const name = String(biz.name ?? "").trim() || null;

      // Un compte Foodics par dossier : un autre établissement remplace l'ancien (et ses chiffres).
      const { data: olds } = await admin.from("src_connections").select("id, external_account_id").eq("client_id", st.client_id).eq("provider", "foodics");
      const stale = (olds ?? []).filter((o: { external_account_id: string | null }) => o.external_account_id !== reference);
      if (stale.length) {
        await admin.from("src_connections").delete().in("id", stale.map((o: { id: string }) => o.id)); // jeton supprimé du coffre en cascade
        await admin.from("std_facts").delete().eq("client_id", st.client_id).eq("source", FOODICS_SOURCE);
      }
      const keep = (olds ?? []).find((o: { external_account_id: string | null }) => o.external_account_id === reference) as { id: string } | undefined;
      const row = { client_id: st.client_id, provider: "foodics", nango_connection_id: null, external_account_id: reference, scopes: [] as string[], status: "active", last_error: null };
      const { data: saved, error: se } = keep
        ? await admin.from("src_connections").update(row).eq("id", keep.id).select("id").single()
        : await admin.from("src_connections").insert(row).select("id").single();
      if (se || !saved) throw se ?? new Error("connexion non enregistrée");
      const { error: te } = await admin.rpc("connector_token_set", { _connection_id: saved.id, _token: token });
      if (te) { await admin.from("src_connections").delete().eq("id", saved.id); throw te; }

      return json({ ok: true, client_id: st.client_id, business: name ?? reference, env: ENV });
    }

    return json({ error: "action inconnue (start | callback)" }, 400);
  } catch (e) {
    console.error("foodics-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
