// lead-intake — fait entrer les RENDEZ-VOUS cal.com dans le suivi commercial (table leads, phase 48).
// Appelée par le scénario Make « Cal.com Bookings » (un module HTTP de plus), pas par un navigateur.
// Publique côté réseau (verify_jwt = false) mais protégée par un jeton : en-tête `x-lead-token`, comparé
// à son SHA-256 stocké dans integration_tokens (name = 'lead-intake'). Le jeton n'existe en clair que
// dans le module Make.
//
// Corps (JSON ou formulaire) :
//   event            BOOKING_CREATED | BOOKING_RESCHEDULED | BOOKING_CANCELLED
//   uid              identifiant cal.com de la réservation (le NOUVEAU en cas de report)
//   reschedule_uid   ancien identifiant (report)
//   title, start     intitulé et début du rendez-vous (ISO)
//   name, email, phone, video_url, cancel_reason
//   origin, variant, utm_*   transmis par la landing via cal.com (metadata), facultatifs
//
// Règles : un lead par prospect, reconnu par son e-mail, une adresse déjà rattachée à sa fiche, ou son
// téléphone (fonction SQL lead_find, phase 52) : un prospect qui réserve avec une adresse et envoie ses
// documents avec une autre garde une seule fiche. Un rendez-vous pris fait passer « nouveau », « contacte » (ou « perdu »)
// à « rdv_pris » ; une étape plus avancée n'est jamais reculée. Une annulation remet « rdv_pris » à « contacte » :
// le prospect est connu, il est à relancer (ce n'est plus un premier contact).
// Les rendez-vous « clientèle » (clients existants) sont ignorés.
// Rendez-vous pris depuis le bouton d'un mail de séquence (utm_campaign = seq-<séquence>, utm_content = mail-<n>,
// phase 74) : l'historique du lead le dit et le mail concerné est daté (mail_sends.booked_at), pour que
// Commercial → Séquences sache quel mail amène des rendez-vous. La fiche garde sa première origine.
// Volontairement autonome (pas d'import _shared) : une fonction, un fichier.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");

/** Noms des séquences de mails, pour l'historique du lead (mêmes noms que _shared/mailSequenceContent.ts). */
const SEQUENCE_NAMES: Record<string, string> = {
  "ebook-10-chiffres": "E-book « Les 10 chiffres »",
  "ebook-tresorerie": "E-book « Trésorerie à 3 mois »",
  "apres-rdv": "Après un rendez-vous resté sans suite",
};
/** Mail de séquence dont le bouton a amené la réservation, lu dans les utm_* ; null si elle vient d'ailleurs. */
function mailOriginOf(utm: Record<string, string>): { key: string; step: number; label: string } | null {
  const key = /^seq-([a-z0-9-]{1,40})$/.exec(utm.utm_campaign ?? "")?.[1];
  const step = Number(/^mail-(\d{1,2})$/.exec(utm.utm_content ?? "")?.[1]);
  if (!key || !Number.isInteger(step) || step < 1) return null;
  return { key, step, label: `depuis le mail ${step} de la séquence « ${SEQUENCE_NAMES[key] ?? key} »` };
}

/** Offre / landing d'origine, déduite de l'intitulé quand la landing ne l'a pas transmise. */
const originFromTitle = (title: string) =>
  /hong\s*kong/i.test(title) ? "hong-kong" : /portugal/i.test(title) ? "portugal" : /advisory|d[ée]couverte/i.test(title) ? "advisory" : null;

const when = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("fr-FR", { timeZone: "Asia/Dubai", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d) + " (heure de Dubaï)";
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // ───────────────────────────────────────────────────────────── jeton ──
    const token = req.headers.get("x-lead-token") ?? "";
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json({ error: "Non autorisé." }, 401);
    const { data: known } = await admin.from("integration_tokens").select("token_sha256").eq("name", "lead-intake").maybeSingle();
    if (!known || known.token_sha256 !== (await sha256(token))) return json({ error: "Non autorisé." }, 401);

    // ────────────────────────────────────────────────────────────── corps ──
    const type = req.headers.get("content-type") ?? "";
    let raw: Record<string, unknown> = {};
    if (type.includes("application/json")) raw = ((await req.json().catch(() => null)) as Record<string, unknown>) ?? {};
    else raw = Object.fromEntries(new URLSearchParams(await req.text()));

    const event = clean(raw.event, 40).toUpperCase();
    const uid = clean(raw.uid, 120), oldUid = clean(raw.reschedule_uid, 120);
    const title = clean(raw.title, 200);
    const start = clean(raw.start, 40);
    const email = clean(raw.email, 160).toLowerCase();
    const name = clean(raw.name, 120), phone = clean(raw.phone, 40), videoUrl = clean(raw.video_url, 500);
    if (!["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED"].includes(event) || !uid) return json({ error: "Événement ou identifiant manquant." }, 400);
    if (/client[èe]le/i.test(title)) return json({ ok: true, skipped: "rendez-vous clientèle" });

    const startIso = start && !Number.isNaN(new Date(start).getTime()) ? new Date(start).toISOString() : null;
    const utm: Record<string, string> = {};
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_content", "utm_term"]) {
      const v = clean(raw[k], 200);
      if (v) utm[k] = v;
    }
    const origin = clean(raw.origin, 40) || originFromTitle(title);
    const variant = clean(raw.variant, 8) || null;

    // ─────────────────────────────────────────────────────────── annulation ──
    if (event === "BOOKING_CANCELLED") {
      const { data: lead } = await admin.from("leads").select("id, stage, booking_status").eq("booking_uid", uid).maybeSingle();
      if (!lead) return json({ ok: true, skipped: "réservation inconnue" });
      if (lead.booking_status === "cancelled") return json({ ok: true, skipped: "déjà annulée" });
      await admin.from("leads").update({
        booking_status: "cancelled",
        stage: lead.stage === "rdv_pris" ? "contacte" : lead.stage,
        last_event_at: new Date().toISOString(),
      }).eq("id", lead.id);
      const reason = clean(raw.cancel_reason, 300);
      await admin.from("lead_events").insert({ lead_id: lead.id, kind: "rdv_annule", detail: `Rendez-vous annulé par le prospect${reason ? ` : ${reason}` : ""}` });
      return json({ ok: true, lead_id: lead.id });
    }

    // ───────────────────────────────────────────────── réservation / report ──
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: "E-mail du prospect manquant." }, 400);
    const booking = { booking_uid: uid, booking_title: title || null, booking_start: startIso, booking_status: "active", booking_url: videoUrl || null };
    const moved = event === "BOOKING_RESCHEDULED";
    const fromMail = mailOriginOf(utm);
    const detail = `${moved ? "Rendez-vous déplacé" : "Rendez-vous pris"}${title ? ` : ${title}` : ""}${startIso ? `, le ${when(startIso)}` : ""}${fromMail ? `, ${fromMail.label}` : ""}`;
    // Date le mail dont le bouton a amené ce rendez-vous. Ne doit jamais empêcher d'enregistrer la réservation.
    const markMail = async (leadId: string) => {
      if (!fromMail) return;
      try {
        const { data: sends } = await admin.from("mail_sends").select("id, booked_at")
          .eq("lead_id", leadId).eq("sequence_key", fromMail.key).eq("step", fromMail.step).order("created_at", { ascending: false }).limit(1);
        const send = sends?.[0];
        if (send && !send.booked_at) await admin.from("mail_sends").update({ booked_at: new Date().toISOString() }).eq("id", send.id);
      } catch (e) {
        console.error("lead-intake mail d'origine:", e);
      }
    };

    const find = async () => {
      if (moved && oldUid) {
        const { data } = await admin.from("leads").select("*").eq("booking_uid", oldUid).maybeSingle();
        if (data) return data;
      }
      // Même prospect : même e-mail, adresse déjà rattachée, ou même téléphone.
      const { data: id, error: findError } = await admin.rpc("lead_find", { p_email: email, p_phone: phone });
      if (!findError) {
        if (!id) return null;
        const { data } = await admin.from("leads").select("*").eq("id", id).maybeSingle();
        return data;
      }
      console.error("lead-intake lead_find:", findError); // repli : reconnaissance par e-mail seul
      const { data } = await admin.from("leads").select("*").ilike("email", email.replace(/[\\%_]/g, "\\$&")).maybeSingle();
      return data;
    };
    let lead = await find();
    if (!lead) {
      const { data: created, error } = await admin.from("leads").insert({
        email, name: name || null, phone: phone || null, source: "rdv", origin, variant, utm, stage: "rdv_pris", ...booking,
      }).select("*").single();
      if (created) {
        await admin.from("lead_events").insert({ lead_id: created.id, kind: moved ? "rdv_deplace" : "rdv_pris", detail });
        await markMail(created.id);
        return json({ ok: true, lead_id: created.id, created: true });
      }
      if (error?.code !== "23505") { console.error("lead-intake insert:", error); return json({ error: "Enregistrement impossible." }, 500); }
      lead = await find(); // créé entre-temps par un autre appel : on le met à jour
      if (!lead) return json({ error: "Enregistrement impossible." }, 500);
    }

    // Même réservation déjà connue et active : rien à refaire (Make peut rejouer un événement).
    if (!moved && lead.booking_uid === uid && lead.booking_status === "active") return json({ ok: true, lead_id: lead.id, skipped: "déjà enregistrée" });
    // Réservation faite avec une autre adresse que celle de la fiche : on la rattache et on le note.
    const altEmails: string[] = Array.isArray(lead.alt_emails) ? lead.alt_emails : [];
    const otherEmail = String(lead.email ?? "").toLowerCase() !== email && !altEmails.includes(email);
    await admin.from("leads").update({
      ...booking,
      ...(otherEmail ? { alt_emails: [...altEmails, email] } : {}),
      name: lead.name ?? (name || null),
      phone: lead.phone ?? (phone || null),
      origin: lead.origin ?? origin,
      variant: lead.variant ?? variant,
      utm: Object.keys(lead.utm ?? {}).length ? lead.utm : utm,
      stage: ["nouveau", "contacte", "perdu"].includes(lead.stage) ? "rdv_pris" : lead.stage,
      last_event_at: new Date().toISOString(),
    }).eq("id", lead.id);
    await admin.from("lead_events").insert({
      lead_id: lead.id, kind: moved ? "rdv_deplace" : "rdv_pris",
      detail: otherEmail ? `${detail} (réservation faite avec une autre adresse : ${email})` : detail,
    });
    await markMail(lead.id);
    return json({ ok: true, lead_id: lead.id });
  } catch (e) {
    console.error("lead-intake:", e);
    return json({ error: "Erreur interne." }, 500);
  }
});
