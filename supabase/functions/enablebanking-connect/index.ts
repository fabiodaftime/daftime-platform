// enablebanking-connect — banques du PORTUGAL reliées en direct par ENABLE BANKING (open banking européen).
// Équipe ou client du dossier. Plusieurs banques par dossier : une connexion par banque reliée.
//
//  { action: "banks", client_id }        → { banks: [{ name, days, beta }] } : banques qui ouvrent les comptes pro
//  { action: "start", client_id, bank }  → { url } : page de la banque (« state » lié au dossier et à l'utilisateur)
//  { action: "callback", code, state }   → { ok, client_id, bank, connection_id }
//  { action: "remove", client_id, connection_id } → { ok } : banque déliée, mouvements et soldes retirés
// Secrets : voir _shared/enableBankingApi.ts.

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { serviceClient, userClient } from "../_shared/supabaseClients.ts";
import { authUrl, EnableBankingError, enableBankingConfigured, finishAuth, listBanks, NOT_CONFIGURED, removeBank, STATE_TTL_MS, StateError, type EbConn } from "../_shared/enableBankingApi.ts";

const randomState = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));

    if (body.action === "callback") {
      const code = String(body.code ?? ""), state = String(body.state ?? "");
      if (!code || !state) return json({ error: "Retour de la banque incomplet (code ou state manquant)." }, 400);
      const authHeader = req.headers.get("Authorization") ?? "";
      const { data: u } = authHeader ? await userClient(authHeader).auth.getUser() : { data: { user: null } };
      if (!u?.user) return json({ error: "Connecte-toi à la plateforme, puis relance la connexion de ta banque." }, 401);
      if (!enableBankingConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      try { return json({ ok: true, ...await finishAuth(serviceClient(), code, state, u.user.id) }); }
      catch (e) {
        if (e instanceof StateError) return json({ error: e.message }, e.status);
        if (e instanceof EnableBankingError) return json({ error: e.message }, e.status === 409 ? 409 : 502);
        throw e;
      }
    }

    const guard = await requireDossierAccess(req, body.client_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin } = guard;

    if (body.action === "remove") {
      const { data: conn } = await admin.from("src_connections").select("id, client_id, external_account_id, meta").eq("client_id", body.client_id)
        .eq("provider", "enablebanking").eq("id", String(body.connection_id ?? "")).maybeSingle();
      if (!conn) return json({ error: "Banque introuvable sur ce dossier." }, 404);
      await removeBank(admin, conn as EbConn);
      return json({ ok: true });
    }

    if (body.action === "banks" || body.action === "start") {
      if (!enableBankingConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      let list;
      try { list = await listBanks(); }
      catch (e) { if (e instanceof EnableBankingError) return json({ error: e.message }, e.status === 409 ? 409 : 502); throw e; }
      if (body.action === "banks") return json({ banks: list });
      const bank = list.find((b) => b.name === body.bank);
      if (!bank) return json({ error: "Choisis ta banque dans la liste." }, 400);
      const state = randomState();
      await admin.from("src_oauth_states").delete().lt("created_at", new Date(Date.now() - STATE_TTL_MS).toISOString());
      const { error } = await admin.from("src_oauth_states").insert({ state, provider: "enablebanking", client_id: body.client_id, user_id: guard.user.id });
      if (error) throw error;
      try { return json({ url: await authUrl(bank, state) }); }
      catch (e) {
        await admin.from("src_oauth_states").delete().eq("state", state);
        if (e instanceof EnableBankingError) return json({ error: e.message }, 502);
        throw e;
      }
    }
    return json({ error: "action inconnue (banks | start | callback | remove)" }, 400);
  } catch (e) {
    console.error("enablebanking-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
