// lean-webhook — avis envoyés par LEAN (adresse à déclarer dans le tableau de bord Lean, onglet Integration).
// Appel de Lean, pas d'un utilisateur : pas de JWT (verify_jwt false), mais signature obligatoire
// (en-tête lean-signature, HMAC-SHA512 du corps avec LEAN_WEBHOOK_SECRET). Chaque avis n'est traité qu'une fois.
//  - entity.created / entity.updated : une banque vient d'être reliée (ou reconnectée) → connexion du dossier ;
//  - entity.data.refresh.updated, statut FINISHED : Lean a fini de rassembler les données → lecture de la banque
//    (en arrière-plan : Lean attend une réponse en moins de 10 secondes).
// Les autres avis sont acceptés et ignorés.

import { json } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/supabaseClients.ts";
import { bankName, verifyLeanSignature } from "../_shared/lean.ts";
import { readEntity, syncEntities } from "../_shared/leanApi.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;
const SECRET = Deno.env.get("LEAN_WEBHOOK_SECRET") ?? "";
type Obj = Record<string, unknown>;

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  const raw = await req.text();
  // Sans secret configuré : refus (409, pas 5xx, réservé aux pannes de démarrage) ; Lean renverra l'avis plus tard.
  if (!SECRET) return json({ error: "LEAN_WEBHOOK_SECRET manquant." }, 409);
  if (!(await verifyLeanSignature(raw, req.headers.get("lean-signature"), SECRET))) return json({ error: "signature invalide" }, 401);
  let ev: Obj; try { ev = JSON.parse(raw); } catch { return json({ error: "JSON invalide" }, 400); }
  const type = String(ev.type ?? ""), payload = (ev.payload ?? {}) as Obj;
  const admin = serviceClient();

  const eventId = String(ev.event_id ?? "");
  if (eventId) {
    const { error } = await admin.from("src_webhook_events").insert({ provider: "lean", event_id: eventId, type });
    if (error?.code === "23505") return json({ ok: true, duplicate: true });
  }

  try {
    if (type === "entity.created" || type === "entity.updated") {
      const { data: c } = await admin.from("src_lean_customers").select("client_id, customer_id").eq("customer_id", String(payload.customer_id ?? "")).maybeSingle();
      if (!c) return json({ ok: true, ignored: "customer inconnu" });
      const bd = (payload.bank_details ?? {}) as Obj;
      // Nom de la banque gardé avant la mise à jour des connexions (l'API entities ne le donne pas).
      const entityId = String(payload.id ?? "");
      const { data: prev } = await admin.from("src_connections").select("id, meta").eq("client_id", c.client_id).eq("provider", "lean").eq("external_account_id", entityId).maybeSingle();
      const meta = { ...((prev?.meta as Obj | null) ?? {}), bank_name: bankName(bd.name, bd.identifier), bank_identifier: String(bd.identifier ?? ""), bank_type: String(bd.bank_type ?? bd.account_type ?? "") };
      if (prev) await admin.from("src_connections").update({ meta }).eq("id", prev.id);
      else await admin.from("src_connections").insert({ client_id: c.client_id, provider: "lean", nango_connection_id: null, external_account_id: entityId, status: "active", meta });
      await syncEntities(admin, c.client_id, c.customer_id);
      return json({ ok: true });
    }

    if (type === "entity.data.refresh.updated" && String(payload.status ?? "").toUpperCase() === "FINISHED") {
      const { data: conn } = await admin.from("src_connections").select("id, client_id, external_account_id, meta").eq("provider", "lean").eq("external_account_id", String(payload.entity_id ?? "")).maybeSingle();
      if (!conn) return json({ ok: true, ignored: "banque inconnue" });
      const job = readEntity(admin, conn).catch(async (e) => {
        console.error("lean-webhook lecture :", e);
        await admin.from("src_connections").update({ last_error: (e instanceof Error ? e.message : String(e)).slice(0, 400) }).eq("id", conn.id);
      });
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(job); else await job;
      return json({ ok: true, reading: true });
    }

    return json({ ok: true, ignored: type });
  } catch (e) {
    console.error("lean-webhook:", e);
    // Avis non traité : on l'oublie pour que la nouvelle tentative de Lean soit traitée.
    if (eventId) await admin.from("src_webhook_events").delete().eq("provider", "lean").eq("event_id", eventId);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
