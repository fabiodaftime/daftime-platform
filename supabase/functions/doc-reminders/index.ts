// doc-reminders — e-mails automatiques envoyés par un scénario Make depuis la boîte de Daftime : relances des documents
// manquants (phase 59), e-mails de bienvenue après paiement Stripe (phase 60) et « ton rapport est prêt » à la première
// publication du mois (phase 67). Publique côté réseau (verify_jwt = false) mais protégée par un jeton :
// en-tête `x-reminder-token`, comparé à son SHA-256 stocké dans integration_tokens (name = 'doc-reminders').
//
// Body { action: 'due' }
//   → { ok, due: [{ kind, ref, client_id, n, to, subject, html, text }] }   e-mails à envoyer maintenant (rien n'est marqué)
//      kind 'bienvenue' : accès client après paiement (ref = id de client_welcome_mails, n = 0) ;
//      kind 'rapport'   : rapport du mois publié (ref = id de client_report_notices, n = 0), un e-mail par compte client ;
//      kind 'relance'   : relance n des documents manquants (ref = client_id).
// Body { action: 'sent', kind, ref, client_id, n }
//   → { ok }    e-mail envoyé : bienvenue notée (lien effacé), rapport noté, ou relance notée et suivante planifiée
//      (idempotent). Sans kind : relance (forme de la phase 59).
//
// Rapport : la file est remplie par un déclencheur en base à la première publication du mois (phase 67), avec 30 min
// de délai. Au moment de l'envoi, le rapport doit être toujours publié (sinon on attend une nouvelle publication) et
// le compte toujours rattaché au dossier (sinon l'envoi est annulé). Les 3 points sont relus dans la version publiée.
//
// Une relance part seulement si : relances activées sur le dossier, lien actif, e-mail du contact connu, échéance
// passée, et au moins une donnée OBLIGATOIRE encore attendue. Trois au plus (J+2, J+5, J+10).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { MAX_REMINDERS, missingItems, missingRequired, nextReminderAt, reminderEmail, type DocRequest } from "../_shared/docRequests.ts";
import { INVITE_DAYS } from "../_shared/clientInvite.ts";
import { welcomeEmail } from "../_shared/payments.ts";
import { reportPoints, reportReadyEmail } from "../_shared/reportNotice.ts";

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
      const due = [];
      // Bienvenue d'abord : le client vient de payer et attend son accès.
      const { data: welcomes } = await admin.from("client_welcome_mails").select("id, client_id, email, first_name, link, clients(name)")
        .eq("status", "a_envoyer").not("link", "is", null).order("created_at").limit(20);
      for (const w of (welcomes ?? []) as Row[]) {
        const mail = welcomeEmail({ firstName: w.first_name as string | null, establishment: String((w.clients as Row | null)?.name ?? ""), link: String(w.link), days: INVITE_DAYS });
        due.push({ kind: "bienvenue", ref: String(w.id), client_id: String(w.client_id), n: 0, to: String(w.email), ...mail });
      }
      // Rapports publiés : le client attend de le lire.
      const now = new Date();
      const { data: notices } = await admin.from("client_report_notices")
        .select("id, client_id, period, user_id, email, first_name, created_at, clients(name)")
        .eq("status", "a_envoyer").lte("due_at", now.toISOString()).order("due_at").limit(50);
      for (const r of (notices ?? []) as Row[]) {
        const client_id = String(r.client_id);
        if (r.user_id) {
          const { data: still } = await admin.from("user_roles").select("id").eq("user_id", r.user_id).eq("client_id", client_id).limit(1);
          if (!still?.length) { await admin.from("client_report_notices").update({ status: "annule" }).eq("id", r.id).eq("status", "a_envoyer"); continue; }
        }
        const { data: dash } = await admin.from("dashboards").select("id, points:data_json->points")
          .eq("client_id", client_id).eq("period", String(r.period)).eq("status", "publie")
          .order("version", { ascending: false }).limit(1).maybeSingle();
        if (!dash) {
          // Publication retirée : on attend qu'elle revienne, au plus 45 jours.
          if (now.getTime() - new Date(String(r.created_at)).getTime() > 45 * 86_400_000) {
            await admin.from("client_report_notices").update({ status: "annule" }).eq("id", r.id).eq("status", "a_envoyer");
          }
          continue;
        }
        const mail = reportReadyEmail({
          firstName: r.first_name as string | null, establishment: String((r.clients as Row | null)?.name ?? ""),
          period: String(r.period), points: reportPoints((dash as Row).points), link: `${SITE}/client/${client_id}?tab=dashboard`,
        });
        due.push({ kind: "rapport", ref: String(r.id), client_id, n: 0, to: String(r.email), ...mail });
      }
      const { data: links } = await admin.from("client_upload_links")
        .select("client_id, token, contact_name, contact_email, reminders_sent, clients(name)")
        .eq("auto_remind", true).is("revoked_at", null).not("contact_email", "is", null)
        .lte("next_remind_at", new Date().toISOString()).lt("reminders_sent", MAX_REMINDERS).limit(50);
      for (const l of (links ?? []) as Row[]) {
        const client_id = String(l.client_id);
        const { data: items } = await admin.from("client_doc_requests").select("id, grp, label, note, required, status, redo_reason")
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
          link: `${SITE}/depot/${l.token}`, n, missing: missingItems(all),
        });
        due.push({ kind: "relance", ref: client_id, client_id, n, to: String(l.contact_email), ...mail });
      }
      return json({ ok: true, due });
    }

    if (body.action === "sent" && body.kind === "bienvenue") {
      const ref = String(body.ref ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(ref)) return json({ error: "ref requis" }, 400);
      const { data: upd } = await admin.from("client_welcome_mails").update({ status: "envoye", sent_at: new Date().toISOString(), link: null })
        .eq("id", ref).eq("status", "a_envoyer").select("client_id, email");
      if (upd?.length) {
        const { data: leads } = await admin.from("leads").select("id").eq("client_id", upd[0].client_id);
        for (const l of (leads ?? []) as Row[]) {
          await admin.from("lead_events").insert({ lead_id: l.id, kind: "acces", detail: `E-mail de bienvenue envoyé à ${upd[0].email} (accès au tableau de bord)` });
        }
      }
      return json({ ok: true });
    }

    if (body.action === "sent" && body.kind === "rapport") {
      const ref = String(body.ref ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(ref)) return json({ error: "ref requis" }, 400);
      await admin.from("client_report_notices").update({ status: "envoye", sent_at: new Date().toISOString() })
        .eq("id", ref).eq("status", "a_envoyer");
      return json({ ok: true });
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
