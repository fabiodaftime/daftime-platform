// hk-lead-intake — fait entrer les RENDEZ-VOUS cal.com « Hong Kong » dans le hub Hong Kong (table hk_leads, phase 72).
// Même principe que lead-intake (Advisory), mais table, jeton et règles à part : un rendez-vous Hong Kong n'entre jamais
// dans le suivi Advisory, et un rendez-vous d'une autre offre est refusé ici.
// Appelée par Make (pas de session, verify_jwt = false) : en-tête `x-lead-token`, comparé à son SHA-256 rangé dans
// integration_tokens (name = 'hk-lead-intake').
//
// Corps (JSON ou formulaire) : event (BOOKING_CREATED | BOOKING_RESCHEDULED | BOOKING_CANCELLED), uid, reschedule_uid,
// title, start (ISO), name, email, phone, video_url, cancel_reason, message, origin, variant, utm_*.
//
// Règles : un lead par prospect (hk_lead_find : e-mail, adresse rattachée ou téléphone). Un nouveau rendez-vous ramène à
// « RDV à venir » un lead absent, à relancer ou perdu ; une étape d'après-call n'est jamais reculée. Une annulation
// passe « RDV à venir » à « À relancer ».
// Volontairement autonome (pas d'import _shared) : une fonction, un fichier.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");
const REOPEN = ["rdv_a_venir", "no_show", "a_relancer", "perdu"];

const originFromTitle = (t: string) =>
  /[ée]mirats/i.test(t) ? "hong-kong-emirats" : /portugal/i.test(t) ? "hong-kong-portugal" : "hong-kong";
const dubai = (iso: string, opts: Intl.DateTimeFormatOptions, locale = "fr-FR") =>
  new Intl.DateTimeFormat(locale, { timeZone: "Asia/Dubai", ...opts }).format(new Date(iso));

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const token = req.headers.get("x-lead-token") ?? "";
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json({ error: "Non autorisé." }, 401);
    const { data: known } = await admin.from("integration_tokens").select("token_sha256").eq("name", "hk-lead-intake").maybeSingle();
    if (!known || known.token_sha256 !== (await sha256(token))) return json({ error: "Non autorisé." }, 401);

    const raw: Record<string, unknown> = (req.headers.get("content-type") ?? "").includes("application/json")
      ? ((await req.json().catch(() => null)) as Record<string, unknown>) ?? {}
      : Object.fromEntries(new URLSearchParams(await req.text()));
    const event = clean(raw.event, 40).toUpperCase();
    const uid = clean(raw.uid, 120), oldUid = clean(raw.reschedule_uid, 120), title = clean(raw.title, 200);
    if (!["BOOKING_CREATED", "BOOKING_RESCHEDULED", "BOOKING_CANCELLED"].includes(event) || !uid) return json({ error: "Événement ou identifiant manquant." }, 400);
    const now = new Date().toISOString();

    if (event === "BOOKING_CANCELLED") {
      const { data: lead, error } = await admin.from("hk_leads").select("id, stage, booking_status").eq("booking_uid", uid).limit(1).maybeSingle();
      if (error) throw error;
      if (!lead) return json({ ok: true, skipped: "réservation inconnue" });
      if (lead.booking_status === "cancelled") return json({ ok: true, skipped: "déjà annulée" });
      const { error: e } = await admin.from("hk_leads").update({
        booking_status: "cancelled", stage: lead.stage === "rdv_a_venir" ? "a_relancer" : lead.stage, last_event_at: now,
      }).eq("id", lead.id);
      if (e) throw e;
      const reason = clean(raw.cancel_reason, 300);
      await admin.from("hk_lead_events").insert({ lead_id: lead.id, kind: "rdv_annule", detail: `Rendez-vous annulé${reason ? ` : ${reason}` : ""}` });
      return json({ ok: true, lead_id: lead.id });
    }

    if (!/hong\s*kong/i.test(title)) return json({ ok: true, skipped: "pas un rendez-vous Hong Kong" });
    const email = clean(raw.email, 160).toLowerCase(), name = clean(raw.name, 120), phone = clean(raw.phone, 40);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: "E-mail du prospect manquant." }, 400);
    const start = clean(raw.start, 40), message = clean(raw.message, 1000), variant = clean(raw.variant, 8) || null;
    const startIso = start && !Number.isNaN(Date.parse(start)) ? new Date(start).toISOString() : null;
    const origin = clean(raw.origin, 40) || originFromTitle(title);
    const utm: Record<string, string> = {};
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_id", "utm_content", "utm_term"]) { const v = clean(raw[k], 200); if (v) utm[k] = v; }

    const moved = event === "BOOKING_RESCHEDULED";
    const booking = {
      booking_uid: uid, booking_title: title, booking_start: startIso, booking_status: "active", booking_url: clean(raw.video_url, 500) || null,
      call_on: startIso ? dubai(startIso, { year: "numeric", month: "2-digit", day: "2-digit" }, "en-CA") : null,
    };
    const when = startIso ? `, le ${dubai(startIso, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })} (heure de Dubaï)` : "";
    const detail = `${moved ? "Rendez-vous déplacé" : "Rendez-vous pris"} : ${title}${when}${message ? `. Message : ${message}` : ""}`;

    const find = async () => {
      if (moved && oldUid) {
        const { data } = await admin.from("hk_leads").select("*").eq("booking_uid", oldUid).limit(1).maybeSingle();
        if (data) return data;
      }
      const { data: id, error } = await admin.rpc("hk_lead_find", { p_email: email, p_phone: phone });
      if (error) throw error;
      if (!id) return null;
      return (await admin.from("hk_leads").select("*").eq("id", id).maybeSingle()).data;
    };
    let lead = await find();
    if (!lead) {
      const { data: created, error } = await admin.from("hk_leads").insert({
        email, name: name || null, phone: phone || null, source: "cal.com", origin, variant, utm, stage: "rdv_a_venir", situation: message || null, ...booking,
      }).select("id").single();
      if (created) {
        await admin.from("hk_lead_events").insert({ lead_id: created.id, kind: moved ? "rdv_deplace" : "rdv_pris", detail });
        return json({ ok: true, lead_id: created.id, created: true });
      }
      if (error?.code !== "23505") throw error;
      lead = await find(); // créé entre-temps par un autre appel
      if (!lead) throw error;
    }
    // Make peut rejouer un événement : même réservation, rien à refaire.
    if (!moved && lead.booking_uid === uid && lead.booking_status === "active") return json({ ok: true, lead_id: lead.id, skipped: "déjà enregistrée" });

    const alt: string[] = lead.alt_emails ?? [];
    const known2 = [lead.email, ...alt].some((e: string | null) => e?.toLowerCase() === email);
    const reopen = REOPEN.includes(lead.stage);
    const { error: upErr } = await admin.from("hk_leads").update({
      ...booking,
      ...(lead.email ? (known2 ? {} : { alt_emails: [...alt, email] }) : { email }),
      ...(reopen ? { stage: "rdv_a_venir", call_outcome: null, lost_reason: null } : {}),
      name: lead.name ?? (name || null), phone: lead.phone ?? (phone || null), origin: lead.origin ?? origin, variant: lead.variant ?? variant,
      situation: lead.situation ?? (message || null), utm: Object.keys(lead.utm ?? {}).length ? lead.utm : utm, last_event_at: now,
    }).eq("id", lead.id);
    if (upErr) throw upErr;
    await admin.from("hk_lead_events").insert({ lead_id: lead.id, kind: moved ? "rdv_deplace" : "rdv_pris", detail: known2 || !lead.email ? detail : `${detail} (réservé avec une autre adresse : ${email})` });
    return json({ ok: true, lead_id: lead.id });
  } catch (e) {
    console.error("hk-lead-intake:", e);
    return json({ error: "Erreur interne." }, 500);
  }
});
