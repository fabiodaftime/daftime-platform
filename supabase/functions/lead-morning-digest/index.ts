// lead-morning-digest — le mail du matin de la personne qui suit les leads (demande de Fabio, 27 déc. 2026).
//
// Ce qui est en retard, ce qui est à contacter aujourd'hui, avec les messages prêts à partir. Contenu et règles testés :
// _shared/leadDigest.ts. Destinataire et interrupteur : table lead_digest_settings. Envoi par Brevo, avec l'expéditeur
// déjà validé pour les séquences (mail_settings), sans dépendre de leur interrupteur.
//
// Une seule porte : la tâche planifiée (en-tête `x-digest-token`, comparé à son SHA-256 dans integration_tokens, name =
// 'lead-morning-digest'). Elle passe trois fois (8 h, 8 h 20, 8 h 40 à Dubaï) : un seul mail part par jour, les deux
// autres passages ne servent qu'à rattraper un échec.
//   POST { dry: true } → rend le mail du jour sans rien envoyer ni noter.

import { corsHeaders, json } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/supabaseClients.ts";
import { buildDigest, renderDigest, type DigestLead } from "../_shared/leadDigest.ts";
import { dubaiDay } from "../_shared/leadFollowUp.ts";

const LEAD_COLS = "id, name, company, city, phone, email, origin, stage, created_at, last_contact_at, contact_count, awaiting_reply, next_action, next_action_at, booking_start, booking_status";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

type Db = ReturnType<typeof serviceClient>;

async function compose(db: Db, to: string, firstName: string, now: Date) {
  const [leads, outs, enr] = await Promise.all([
    db.from("leads").select(LEAD_COLS).not("stage", "in", "(gagne,perdu)").limit(5000),
    db.from("mail_optouts").select("email, reason").limit(10000),
    db.from("mail_enrollments").select("lead_id, next_send_at").eq("status", "active").not("next_send_at", "is", null).limit(10000),
  ]);
  const failed = leads.error ?? outs.error ?? enr.error;
  if (failed) throw new Error(failed.message);
  const day = dubaiDay(now);
  const optouts = new Map((outs.data ?? []).map((o) => [String(o.email), String(o.reason)]));
  const auto = new Set((enr.data ?? []).filter((e) => dubaiDay(String(e.next_send_at)) <= day).map((e) => String(e.lead_id)));
  const rows = (leads.data ?? []).map((l) => ({ ...l, optout: optouts.get(String(l.email ?? "").toLowerCase()) ?? null, auto_today: auto.has(String(l.id)) })) as DigestLead[];
  const digest = buildDigest(rows, to, now);
  return { digest, mail: renderDigest(digest, firstName) };
}

async function run(db: Db, dry: boolean) {
  const now = new Date();
  const { data: s, error: se } = await db.from("lead_digest_settings").select("enabled, to_email, first_name").eq("id", 1).maybeSingle();
  if (se || !s?.to_email) return { ok: false, error: se?.message ?? "destinataire absent" };
  if (dry) {
    const { digest, mail } = await compose(db, s.to_email, s.first_name, now);
    return { ok: true, dry: true, en_retard: digest.late.length, du_jour: digest.today.length, ...mail };
  }
  if (!s.enabled) return { ok: true, skipped: "coupe" };

  // Un mail par jour : la ligne du jour se réserve avant l'envoi. Un échec se rejoue au passage suivant.
  const day = dubaiDay(now);
  const { data: first } = await db.from("lead_digest_sends").insert({ day, status: "en_cours" }).select("day").maybeSingle();
  if (!first) {
    const { data: again } = await db.from("lead_digest_sends").update({ status: "en_cours" }).eq("day", day).eq("status", "echec").select("day");
    if (!again?.length) return { ok: true, skipped: "deja_envoye" };
  }
  try {
    const key = Deno.env.get("BREVO_API_KEY") ?? "";
    const { data: sender } = await db.from("mail_settings").select("sender_email, reply_to").eq("id", true).maybeSingle();
    if (!key || !sender?.sender_email) throw new Error("Brevo ou l’adresse d’expédition n’est pas réglé");
    const { digest, mail } = await compose(db, s.to_email, s.first_name, now);
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST", headers: { "api-key": key, "content-type": "application/json", accept: "application/json" }, signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        sender: { name: "Daftime · suivi des leads", email: sender.sender_email }, to: [{ email: s.to_email, name: s.first_name }],
        ...(sender.reply_to ? { replyTo: { email: sender.reply_to } } : {}),
        subject: mail.subject, htmlContent: mail.html, textContent: mail.text, tags: ["leads-matin"],
      }),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`Brevo ${res.status} ${body.slice(0, 200)}`);
    await db.from("lead_digest_sends").update({ status: "envoye", subject: mail.subject, late: digest.late.length, today: digest.today.length, error: null, sent_at: new Date().toISOString() }).eq("day", day);
    return { ok: true, sent: true };
  } catch (e) {
    console.error("lead-morning-digest :", message(e));
    await db.from("lead_digest_sends").update({ status: "echec", error: message(e) }).eq("day", day);
    return { ok: false, error: message(e) };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  try {
    const token = req.headers.get("x-digest-token") ?? "";
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json({ error: "Non autorisé." }, 401);
    const db = serviceClient();
    const { data: known } = await db.from("integration_tokens").select("token_sha256").eq("name", "lead-morning-digest").maybeSingle();
    if (!known?.token_sha256 || known.token_sha256 !== (await sha256(token))) return json({ error: "Non autorisé." }, 401);
    const body = await req.json().catch(() => ({}));
    return json(await run(db, body?.dry === true));
  } catch (e) {
    console.error("lead-morning-digest :", e);
    return json({ error: "Le mail du matin n’a pas pu être préparé." }, 500);
  }
});
