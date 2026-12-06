// airwallex-connect — compte AIRWALLEX du client relié en direct (OAuth du programme partenaire, lecture seule).
// Équipe ou client du dossier (has_client_access), comme les autres connecteurs.
//
//  { action: "start", client_id }       → { url } : page d'autorisation Airwallex ; le « state » lie le parcours au
//                                          dossier et à l'utilisateur (src_oauth_states, 15 minutes).
//  { action: "callback", code, state }  → { ok, client_id, account } : code échangé, connexion enregistrée
//                                          (src_connections, provider « airwallex », compte = account_id Airwallex),
//                                          jeton de renouvellement rangé dans Supabase Vault (jamais renvoyé au navigateur).
//  { action: "save", client_id, aw_client_id, api_key } → { ok, account } : compte relié par une CLÉ API « scoped »
//                                          créée dans le compte du client (lecture seule sur Balances). La clé est
//                                          vérifiée chez Airwallex (connexion + lecture des soldes), puis gardée dans
//                                          Vault, jamais renvoyée. Ne demande pas l'appli partenaire.
//  { action: "remove", client_id }      → { ok } : compte délié, ses mouvements et soldes retirés du dossier.
// Un compte Airwallex par dossier : en relier un autre remplace l'ancien (et ses chiffres).
// Secrets : voir _shared/airwallexApi.ts.

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { serviceClient, userClient } from "../_shared/supabaseClients.ts";
import { accountIdFromJwt, airwallexAuthorizeUrl } from "../_shared/airwallex.ts";
import {
  AIRWALLEX_CLIENT_ID, AIRWALLEX_ENV, AIRWALLEX_HOSTS, AIRWALLEX_REDIRECT_URI, AirwallexError, airwallexConfigured, apiKeyLogin, attachAirwallex,
  exchangeCode, get, NOT_CONFIGURED, removeAirwallex,
} from "../_shared/airwallexApi.ts";

const STATE_TTL_MS = 15 * 60_000;
const SCOPES = Deno.env.get("AIRWALLEX_SCOPES") ?? "";
const randomState = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));

    if (body.action === "start") {
      const guard = await requireDossierAccess(req, body.client_id);
      if (!guard.ok) return json({ error: guard.error }, guard.status);
      if (!airwallexConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      const state = randomState();
      // Ménage : parcours abandonnés de plus de 15 minutes.
      await guard.admin.from("src_oauth_states").delete().lt("created_at", new Date(Date.now() - STATE_TTL_MS).toISOString());
      const { error } = await guard.admin.from("src_oauth_states").insert({ state, provider: "airwallex", client_id: body.client_id, user_id: guard.user.id });
      if (error) throw error;
      return json({ url: airwallexAuthorizeUrl(AIRWALLEX_HOSTS.authorize, { clientId: AIRWALLEX_CLIENT_ID, redirectUri: AIRWALLEX_REDIRECT_URI, state, scope: SCOPES }) });
    }

    if (body.action === "callback") {
      const code = String(body.code ?? ""), state = String(body.state ?? "");
      if (!code || !state) return json({ error: "Retour Airwallex incomplet (code ou state manquant)." }, 400);
      const authHeader = req.headers.get("Authorization") ?? "";
      const { data: u } = authHeader ? await userClient(authHeader).auth.getUser() : { data: { user: null } };
      if (!u?.user) return json({ error: "Connecte-toi à la plateforme, puis relance la connexion Airwallex." }, 401);
      if (!airwallexConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      const admin = serviceClient();

      const { data: st } = await admin.from("src_oauth_states").select("*").eq("state", state).maybeSingle();
      if (!st || st.provider !== "airwallex") return json({ error: "Lien de connexion expiré ou déjà utilisé. Relance la connexion depuis la plateforme." }, 400);
      await admin.from("src_oauth_states").delete().eq("state", state); // usage unique
      if (st.user_id !== u.user.id) return json({ error: "Cette connexion a été lancée depuis un autre compte." }, 403);
      if (Date.now() - new Date(st.created_at).getTime() > STATE_TTL_MS) return json({ error: "Lien de connexion expiré. Relance la connexion depuis la plateforme." }, 400);
      const { data: allowed } = await admin.rpc("has_client_access", { _user_id: u.user.id, _client_id: st.client_id });
      if (allowed !== true) return json({ error: "Accès refusé à ce dossier" }, 403);

      let grant;
      try { grant = await exchangeCode(code); }
      catch (e) {
        console.error("airwallex token :", e instanceof AirwallexError ? `${e.status} ${JSON.stringify(e.body).slice(0, 300)}` : e);
        return json({ error: `Airwallex a refusé la connexion${e instanceof AirwallexError ? ` (${e.status})` : ""}. Relance-la depuis la plateforme.` }, 502);
      }
      const accountId = grant.account_id || grant.org_id;
      if (!accountId) return json({ error: "Airwallex n'a pas indiqué quel compte a été relié. Relance la connexion." }, 502);

      await attachAirwallex(admin, st.client_id, accountId,
        { mode: "oauth", account_id: grant.account_id, org_id: grant.org_id, scope: grant.scope, refresh_expires_at: grant.refresh_expires_at },
        grant.scope ? grant.scope.split(/\s+/).filter(Boolean) : [],
        { mode: "oauth", refresh_token: grant.refresh_token, refresh_expires_at: grant.refresh_expires_at });

      return json({ ok: true, client_id: st.client_id, account: `Airwallex ···${accountId.slice(-6)}`, env: AIRWALLEX_ENV });
    }

    if (body.action === "save") {
      const guard = await requireDossierAccess(req, body.client_id);
      if (!guard.ok) return json({ error: guard.error }, guard.status);
      const awClientId = String(body.aw_client_id ?? "").trim(), apiKey = String(body.api_key ?? "").trim();
      if (!awClientId || apiKey.length < 20) return json({ error: "Colle l'identifiant (Client ID) et la clé API Airwallex." }, 400);
      let token: string;
      try { token = await apiKeyLogin(awClientId, apiKey); }
      catch (e) {
        if (e instanceof AirwallexError && e.status < 500) return json({ error: "Airwallex refuse cet identifiant ou cette clé : vérifie qu'ils viennent du même compte et sont bien copiés en entier." }, 400);
        throw e;
      }
      // La clé doit permettre de lire les soldes (Balances en lecture).
      try { await get(token, "/api/v1/balances/current"); }
      catch (e) {
        if (e instanceof AirwallexError && (e.status === 401 || e.status === 403)) return json({ error: "Cette clé ne donne pas accès aux soldes : dans Airwallex, coche « Read » sur Balances pour la clé." }, 400);
        throw e;
      }
      // Compte couvert par la clé : dans le jeton s'il y figure, sinon l'identifiant de la clé.
      const accountId = accountIdFromJwt(token) ?? `key:${awClientId}`;
      await attachAirwallex(guard.admin, body.client_id, accountId, { mode: "api_key", account_id: accountId.startsWith("key:") ? undefined : accountId }, ["balance:read"],
        { mode: "api_key", client_id: awClientId, api_key: apiKey });
      return json({ ok: true, client_id: body.client_id, account: accountId.startsWith("key:") ? "Airwallex" : `Airwallex ···${accountId.slice(-6)}` });
    }

    if (body.action === "remove") {
      const guard = await requireDossierAccess(req, body.client_id);
      if (!guard.ok) return json({ error: guard.error }, guard.status);
      const { data: conns } = await guard.admin.from("src_connections").select("id").eq("client_id", body.client_id).eq("provider", "airwallex");
      if (!conns?.length) return json({ error: "Aucun compte Airwallex relié à ce dossier." }, 404);
      await removeAirwallex(guard.admin, body.client_id, conns.map((c: { id: string }) => c.id));
      return json({ ok: true });
    }

    return json({ error: "action inconnue (start | callback | save | remove)" }, 400);
  } catch (e) {
    console.error("airwallex-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
