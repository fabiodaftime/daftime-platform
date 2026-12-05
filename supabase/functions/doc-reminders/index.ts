// doc-reminders — relances automatiques des documents manquants (phase 59), appelée par un scénario Make qui envoie
// les e-mails depuis la boîte de Daftime. Publique côté réseau (verify_jwt = false) mais protégée par un jeton :
// en-tête `x-reminder-token`, comparé à son SHA-256 stocké dans integration_tokens (name = 'doc-reminders').
//
// Body { action: 'due' }
//   → { ok, due: [{ client_id, n, to, subject, html, text }] }   relances à envoyer maintenant (rien n'est marqué)
// Body { action: 'sent', client_id, n }
//   → { ok }    relance n envoyée : on la note et on planifie la suivante (idempotent)
//
// Une relance part seulement si : relances activées sur le dossier, lien actif, e-mail du contact connu, échéance
// passée, et au moins une donnée OBLIGATOIRE encore attendue. Trois au plus (J+2, J+5, J+10).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { MAX_REMINDERS, missingRequired, nextReminderAt, reminderEmail, type DocRequest } from "../_shared/docRequests.ts";

const SITE = Deno.env.get("PUBLIC_SITE_URL") ?? "https://www.daftime-advisory-platform.com";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
type Row = Record<string, unknown>;

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    const token = req.headers.get("x-reminder-token") ?? "";
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json({ error: "Non autorisé." }, 401);
    const { data: known } = await admin.from("integration_tokens").select("token_sha256").eq("name", "doc-reminders").maybeSingle();
    if (!known || known.token_sha256 !== (await sha256(token))) return json({ error: "Non autorisé." }, 401);
    const body = await req.json().catch(() => ({})) as Row;

    if (body.action === "due") {
      const { data: links } = await admin.from("client_upload_links")
        .select("client_id, token, contact_name, contact_email, reminders_sent, clients(name)")
        .eq("auto_remind", true).is("revoked_at", null).not("contact_email", "is", null)
        .lte("next_remind_at", new Date().toISOString()).lt("reminders_sent", MAX_REMINDERS).limit(50);
      const due = [];
      for (const l of (links ?? []) as Row[]) {
        const client_id = String(l.client_id);
        const { data: items } = await admin.from("client_doc_requests").select("id, grp, label, note, required, status")
          .eq("client_id", client_id).order("position");
        const all = (items ?? []) as DocRequest[];
        if (!missingRequired(all).length) {
          // Tout l'obligatoire est arrivé : plus de relance.
          await admin.from("client_upload_links").update({ next_remind_at: null }).eq("client_id", client_id);
          continue;
        }
        const n = Number(l.reminders_sent ?? 0) + 1;
        const mail = reminderEmail({
          firstName: l.contact_name as string | null, establishment: String((l.clients as Row | null)?.name ?? ""),
          link: `${SITE}/depot/${l.token}`, n, missing: all.filter((r) => r.status === "attendu").map((r) => ({ label: r.label, required: r.required })),
        });
        due.push({ client_id, n, to: String(l.contact_email), ...mail });
      }
      return json({ ok: true, due });
    }

    if (body.action === "sent") {
      const client_id = String(body.client_id ?? "");
      const n = Number(body.n);
      if (!/^[0-9a-f-]{36}$/i.test(client_id) || !Number.isInteger(n) || n < 1) return json({ error: "client_id et n requis" }, 400);
      const now = new Date();
      const { data: upd } = await admin.from("client_upload_links").update({
        reminders_sent: n, last_reminded_at: now.toISOString(), next_remind_at: nextReminderAt(n, now),
      }).eq("client_id", client_id).eq("reminders_sent", n - 1).select("contact_email");
      if (upd?.length) {
        const { data: leads } = await admin.from("leads").select("id").eq("client_id", client_id);
        for (const l of (leads ?? []) as Row[]) {
          await admin.from("lead_events").insert({ lead_id: l.id, kind: "relance", detail: `Relance automatique n° ${n} envoyée (documents manquants) à ${upd[0].contact_email}` });
        }
      }
      return json({ ok: true });
    }

    return json({ error: "action inconnue" }, 400);
  } catch (e) {
    console.error("doc-reminders:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
