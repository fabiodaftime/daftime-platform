// eats365-connect — rattachement d'un restaurant Eats365 à un dossier (pas d'OAuth : le restaurant donne accès
// à l'appli Daftime dans son portail Eats365 en saisissant notre « Production Token »).
//
//  { action: "info", client_id }            → { configured, production_token, restaurant } (équipe ou client du dossier)
//  { action: "list" }                       → { restaurants: [{ code, name, attached_to }] } (équipe)
//  { action: "attach", client_id, restaurant_code } → { ok, restaurant } (équipe ; un restaurant = un dossier)
// Secrets : EATS365_CLIENT_ID, EATS365_CLIENT_SECRET, EATS365_ENV, EATS365_PRODUCTION_TOKEN (code remis au restaurant).

import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireDossierAccess, requireStaff } from "../_shared/guard.ts";
import { EATS365_SOURCE, restaurantName } from "../_shared/eats365.ts";
import { eats365Configured, eats365Restaurant, eats365Restaurants } from "../_shared/eats365Api.ts";

const PRODUCTION_TOKEN = Deno.env.get("EATS365_PRODUCTION_TOKEN") ?? "";
const NOT_CONFIGURED = "Eats365 n'est pas encore configuré (identifiants de l'appli manquants).";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));

    if (body.action === "info") {
      const guard = await requireDossierAccess(req, body.client_id);
      if (!guard.ok) return json({ error: guard.error }, guard.status);
      const { data: conn } = await guard.admin.from("src_connections").select("external_account_id").eq("client_id", body.client_id).eq("provider", "eats365").maybeSingle();
      return json({ configured: eats365Configured(), production_token: PRODUCTION_TOKEN || null, restaurant: conn?.external_account_id ?? null });
    }

    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    if (!eats365Configured()) return json({ error: NOT_CONFIGURED }, 409);
    const { admin } = guard;

    if (body.action === "list") {
      const codes = await eats365Restaurants();
      const { data: conns } = await admin.from("src_connections").select("external_account_id, clients(name)").eq("provider", "eats365").in("external_account_id", codes.length ? codes : ["-"]);
      const owner = new Map((conns ?? []).map((c: { external_account_id: string; clients: { name?: string } | null }) => [c.external_account_id, c.clients?.name ?? "un autre dossier"]));
      const restaurants = await Promise.all(codes.map(async (code) => {
        let name = code; try { name = restaurantName((await eats365Restaurant(code)).name, code); } catch { /* nom indisponible : le code suffit */ }
        return { code, name, attached_to: owner.get(code) ?? null };
      }));
      return json({ restaurants });
    }

    if (body.action === "attach") {
      const client_id: string | undefined = body.client_id, code = String(body.restaurant_code ?? "").trim();
      if (!client_id || !code) return json({ error: "client_id et restaurant_code requis" }, 400);
      const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden;
      if (!(await eats365Restaurants()).includes(code)) return json({ error: "Ce restaurant n'a pas (ou plus) donné accès à Daftime dans son portail Eats365." }, 404);
      const { data: taken } = await admin.from("src_connections").select("client_id").eq("provider", "eats365").eq("external_account_id", code).neq("client_id", client_id).maybeSingle();
      if (taken) return json({ error: "Ce restaurant est déjà rattaché à un autre dossier." }, 409);
      // Un restaurant Eats365 par dossier : un autre restaurant remplace l'ancien, avec ses ventes et ses chiffres.
      const { data: olds } = await admin.from("src_connections").select("id, external_account_id").eq("client_id", client_id).eq("provider", "eats365");
      if ((olds ?? []).some((o: { external_account_id: string | null }) => o.external_account_id !== code)) {
        await admin.from("src_connections").delete().eq("client_id", client_id).eq("provider", "eats365").neq("external_account_id", code);
        await admin.from("src_pos_sales").delete().eq("client_id", client_id).eq("source", EATS365_SOURCE);
        await admin.from("std_facts").delete().eq("client_id", client_id).eq("source", EATS365_SOURCE);
      }
      const row = { client_id, provider: "eats365", nango_connection_id: null, external_account_id: code, scopes: ["OBTAIN_SALES"], status: "active", last_error: null };
      const keep = (olds ?? []).find((o: { external_account_id: string | null }) => o.external_account_id === code) as { id: string } | undefined;
      const { error } = keep ? await admin.from("src_connections").update(row).eq("id", keep.id) : await admin.from("src_connections").insert({ ...row, sync_cursor: null });
      if (error) throw error;
      let name = code; try { name = restaurantName((await eats365Restaurant(code)).name, code); } catch { /* le code suffit */ }
      return json({ ok: true, restaurant: name });
    }

    return json({ error: "action inconnue (info | list | attach)" }, 400);
  } catch (e) {
    console.error("eats365-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
