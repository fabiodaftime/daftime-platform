// loyverse-connect — branchement de la caisse Loyverse d'un dossier avec le jeton d'accès personnel du restaurant
// (créé dans son back-office : Paramètres → Intégrations → Jetons d'accès). Pas d'appli Daftime à faire valider.
// Le jeton est vérifié auprès de Loyverse, rangé dans Supabase Vault (connector_token_set) et jamais renvoyé.
//
//  { action: "save", client_id, token } → { ok, merchant, stores, currency } (équipe ou client du dossier)
//  { action: "remove", client_id }      → { ok } : connexion, jeton, reçus et chiffres Loyverse retirés du dossier

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { cleanToken, LOYVERSE_SOURCE } from "../_shared/loyverse.ts";
import { LoyverseError, loyverseMerchant } from "../_shared/loyverseApi.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const guard = await requireDossierAccess(req, body.client_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin } = guard;
    const client_id: string = body.client_id;

    // Retrait : jeton supprimé du coffre en cascade avec la connexion, reçus et chiffres retirés.
    const purge = async (ids: string[]) => {
      if (ids.length) await admin.from("src_connections").delete().in("id", ids);
      await admin.from("src_pos_sales").delete().eq("client_id", client_id).eq("source", LOYVERSE_SOURCE);
      await admin.from("std_facts").delete().eq("client_id", client_id).eq("source", LOYVERSE_SOURCE);
    };

    if (body.action === "remove") {
      const { data: olds } = await admin.from("src_connections").select("id").eq("client_id", client_id).eq("provider", "loyverse");
      await purge((olds ?? []).map((o: { id: string }) => o.id));
      return json({ ok: true });
    }

    if (body.action === "save") {
      const token = cleanToken(body.token);
      if (!token) return json({ error: "Ce n'est pas un jeton Loyverse : copie-le en entier depuis Paramètres → Intégrations → Jetons d'accès." }, 400);
      let m;
      try { m = await loyverseMerchant(token); }
      catch (e) { return json({ error: e instanceof LoyverseError ? e.message : `Loyverse injoignable : ${e instanceof Error ? e.message : e}` }, e instanceof LoyverseError && e.status < 500 ? 400 : 502); }
      if (!m.id) return json({ error: "Loyverse n'a pas renvoyé le compte du restaurant." }, 502);

      // Un compte Loyverse = un dossier.
      const { data: taken } = await admin.from("src_connections").select("client_id").eq("provider", "loyverse").eq("external_account_id", m.id).neq("client_id", client_id).maybeSingle();
      if (taken) return json({ error: "Ce compte Loyverse est déjà relié à un autre dossier." }, 409);
      // Un compte Loyverse par dossier : un autre compte remplace l'ancien, avec ses reçus et ses chiffres.
      const { data: olds } = await admin.from("src_connections").select("id, external_account_id").eq("client_id", client_id).eq("provider", "loyverse");
      const stale = (olds ?? []).filter((o: { external_account_id: string | null }) => o.external_account_id !== m.id);
      if (stale.length) await purge(stale.map((o: { id: string }) => o.id));
      const keep = (olds ?? []).find((o: { external_account_id: string | null }) => o.external_account_id === m.id) as { id: string } | undefined;
      const row = { client_id, provider: "loyverse", nango_connection_id: null, external_account_id: m.id, scopes: ["personal_access_token"], status: "active", last_error: null,
        meta: { business_name: m.name, country: m.country, currency: m.currency, stores: m.stores } };
      const { data: saved, error: se } = keep
        ? await admin.from("src_connections").update(row).eq("id", keep.id).select("id").single()
        : await admin.from("src_connections").insert({ ...row, sync_cursor: null }).select("id").single();
      if (se || !saved) throw se ?? new Error("connexion non enregistrée");
      const { error: te } = await admin.rpc("connector_token_set", { _connection_id: saved.id, _token: token });
      if (te) { await admin.from("src_connections").delete().eq("id", saved.id); throw te; }
      return json({ ok: true, merchant: m.name, stores: m.stores.map((s) => s.name), currency: m.currency });
    }

    return json({ error: "action inconnue (save | remove)" }, 400);
  } catch (e) {
    console.error("loyverse-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
