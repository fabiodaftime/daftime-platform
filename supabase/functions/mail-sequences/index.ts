// mail-sequences — séquences de mails Advisory (phase 73) : passage horaire et actions de l'équipe.
//
// Deux appelants :
//   - la tâche planifiée (pg_cron, chaque heure) : en-tête `x-mail-token`, comparé à son SHA-256
//     (integration_tokens, name = 'mail-sequences') → action 'tick' seulement ;
//   - l'équipe connectée (écran Commercial → Séquences) : toutes les actions ; approuver, mettre en pause et
//     régler l'expéditeur demandent le rôle admin ou super_admin.
//
// Body { action }
//   'tick'      → passage : suivi Brevo (remis, ouvert, cliqué, rejeté), arrêts, entrées, envois dus.
//   'state'     → tout ce que l'écran affiche (réglages, séquences, qui entrerait, inscriptions, envois).
//   'approve'   { key }                         → la séquence part avec le texte d'aujourd'hui (empreinte gardée).
//   'pause'     { key }                         → plus aucun envoi pour cette séquence (les inscrits attendent).
//   'settings'  { enabled?, sender_name?, sender_email?, reply_to? }
//   'test'      { key, step, country?, sector? } → envoie le mail à l'adresse de la personne connectée.
//   'stop'      { enrollment_id }               → arrête la séquence d'un lead.
//   'segment'   { enrollment_id, country, sector } → corrige le pays ou le secteur d'un lead inscrit.
//
// RIEN NE PART si : le secret BREVO_API_KEY manque, l'interrupteur général est coupé, l'expéditeur n'est pas
// renseigné, la séquence n'est pas approuvée, ou son texte a changé depuis l'approbation.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json } from "../_shared/cors.ts";
import { requireStaff } from "../_shared/guard.ts";
import { serviceClient } from "../_shared/supabaseClients.ts";
import { SEQUENCES } from "../_shared/mailSequenceContent.ts";
import { EVENTS_TAG, EXPECTED_MAX_AGE_MS, EXPECTED_MIN_AGE_MS, TRACKED_MAX_AGE_MS, collectEvents, eventsPath, oldestFirst, ownTrace, type BrevoEvent } from "../_shared/mailEvents.ts";
import {
  BOOKED_STAGES, SAMPLE_COMPANY, SEQUENCE_KEYS, SITE, bookedSince, bookingUrl, contentHash, countryOf, ebookOf, entryOf, firstNameOf, isCountry, isSector,
  renderMail, sectorOf, sendAtFor, stopReasonOf, STOP_LABEL,
  type Country, type DownloadLite, type LeadEventLite, type LeadLite, type Sector, type SequenceKey,
} from "../_shared/mailSequences.ts";

const KEY = Deno.env.get("BREVO_API_KEY") ?? "";
const API = "https://api.brevo.com/v3";
const MAX_SENDS_PER_TICK = 40;
const MAX_ATTEMPTS = 3;
const LEAD_COLS = "id, email, name, company, kind, city, source, origin, variant, stage, booking_start, booking_status, client_id, next_action_at, last_event_at";
type Row = Record<string, unknown>;
type Settings = { enabled: boolean; sender_name: string; sender_email: string | null; reply_to: string | null };
type Lead = LeadLite & { company: string | null };

const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const isKey = (v: unknown): v is SequenceKey => typeof v === "string" && (SEQUENCE_KEYS as string[]).includes(v);
const isMail = (v: unknown): v is string => typeof v === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 160;
const randomToken = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
const unsubscribeUrl = (token: string) => `${SITE}/desinscription?t=${token}`;

async function brevo(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: Row }> {
  const res = await fetch(`${API}${path}`, { ...init, headers: { "api-key": KEY, "content-type": "application/json", accept: "application/json", ...(init.headers ?? {}) } });
  const text = await res.text();
  let data: Row = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 300) }; }
  return { ok: res.ok, status: res.status, data };
}

async function loadSettings(db: SupabaseClient): Promise<Settings> {
  const { data } = await db.from("mail_settings").select("enabled, sender_name, sender_email, reply_to").eq("id", true).maybeSingle();
  return { enabled: data?.enabled === true, sender_name: data?.sender_name || "Fabio de Daftime", sender_email: data?.sender_email ?? null, reply_to: data?.reply_to ?? null };
}

/** État de chaque séquence : approuvée ET texte inchangé depuis l'approbation → `live`. */
async function sequenceStates(db: SupabaseClient) {
  const { data } = await db.from("mail_sequences").select("key, status, approved_hash, approved_at");
  const rows = new Map((data ?? []).map((r: Row) => [String(r.key), r]));
  const out = [];
  for (const key of SEQUENCE_KEYS) {
    const r = rows.get(key) ?? {};
    const hash = await contentHash(SEQUENCES[key]);
    const status = String(r.status ?? "brouillon");
    out.push({ key, status, hash, approved_at: (r.approved_at as string | null) ?? null, changed: status !== "brouillon" && !!r.approved_hash && r.approved_hash !== hash, live: status === "approuvee" && r.approved_hash === hash });
  }
  return out;
}

/** Pourquoi rien ne peut partir, en clair ; null si l'envoi est possible. */
function blockedWhy(s: Settings): string | null {
  if (!KEY) return "Brevo n’est pas encore branché.";
  if (!s.sender_email) return "L’adresse d’expédition n’est pas renseignée.";
  if (!s.enabled) return "L’envoi est coupé (interrupteur général).";
  return null;
}

async function loadWorld(db: SupabaseClient) {
  const [{ data: leads }, { data: dl }, { data: enr }, { data: opt }] = await Promise.all([
    db.from("leads").select(LEAD_COLS).limit(5000),
    db.from("ebook_downloads").select("lead_id, ebook, country, created_at").not("lead_id", "is", null).limit(10000),
    db.from("mail_enrollments").select("id, lead_id, sequence_key, status, stop_reason, country, sector, consent_source, token, step, next_send_at, enrolled_at, ended_at").limit(10000),
    db.from("mail_optouts").select("email").limit(10000),
  ]);
  const downloads = new Map<string, DownloadLite[]>();
  for (const d of (dl ?? []) as Row[]) {
    const k = String(d.lead_id);
    downloads.set(k, [...(downloads.get(k) ?? []), { ebook: String(d.ebook), country: (d.country as string | null) ?? null, created_at: String(d.created_at) }]);
  }
  return {
    leads: (leads ?? []) as unknown as Lead[],
    downloads,
    enrollments: (enr ?? []) as Row[],
    optouts: new Set(((opt ?? []) as Row[]).map((o) => String(o.email))),
  };
}
type World = Awaited<ReturnType<typeof loadWorld>>;
const optedOut = (w: World, lead: { email: string | null }) => !!lead.email && w.optouts.has(lead.email.toLowerCase());

/** Leads qui entreraient dans la séquence maintenant, avec leur segment. */
function candidates(w: World, key: SequenceKey, now: Date) {
  const out: { lead: Lead; consent: string; startAfter: Date; country: Country | null; sector: Sector | null }[] = [];
  for (const lead of w.leads) {
    const mine = w.enrollments.filter((e) => e.lead_id === lead.id);
    const dls = w.downloads.get(lead.id) ?? [];
    const entry = entryOf(key, lead, dls, { now, optedOut: optedOut(w, lead), enrolledKeys: mine.map((e) => String(e.sequence_key)), hasActive: mine.some((e) => e.status === "active") });
    if (entry.ok) out.push({ lead, consent: entry.consent, startAfter: entry.startAfter, country: countryOf(lead, dls), sector: sectorOf(lead) });
  }
  return out;
}

async function note(db: SupabaseClient, leadId: string, detail: string) {
  await db.from("lead_events").insert({ lead_id: leadId, kind: "sequence", detail });
}

async function endEnrollment(db: SupabaseClient, e: Row, status: "terminee" | "arretee", reason: string | null) {
  const { data } = await db.from("mail_enrollments").update({ status, stop_reason: reason, next_send_at: null, ended_at: new Date().toISOString() })
    .eq("id", e.id).eq("status", "active").select("id");
  if (!data?.length) return;
  const name = SEQUENCES[e.sequence_key as SequenceKey]?.name ?? String(e.sequence_key);
  await note(db, String(e.lead_id), status === "terminee" ? `Séquence de mails « ${name} » terminée` : `Séquence de mails « ${name} » arrêtée : ${STOP_LABEL[reason ?? ""] ?? reason ?? "sans raison"}`);
}

/**
 * Ce que Brevo dit des mails partis : remis, ouvert, cliqué ; adresse invalide, signalement ou désinscription → plus
 * jamais écrit. Le journal est lu filtré sur l'étiquette des séquences (compte Brevo partageable avec un autre
 * produit), avec repli sur une lecture complète si le filtre ne rend pas tous les mails partis.
 */
async function pullEvents(db: SupabaseClient, now: Date): Promise<Row> {
  // Nos mails encore suivis (partis dans la fenêtre que Brevo rend) : eux seuls sont mis à jour, et le journal lu
  // doit tous les montrer, sinon le filtre n'est pas fiable (mailEvents.ts).
  const TRACK_COLS = "id, lead_id, to_email, provider_id, sent_at, delivered_at, opened_at, clicked_at, bounced_at";
  const readMine = (cols: string) => db.from("mail_sends").select(cols)
    .eq("status", "envoye").not("provider_id", "is", null)
    .gte("sent_at", new Date(now.getTime() - TRACKED_MAX_AGE_MS).toISOString())
    .order("sent_at", { ascending: false }).limit(10000);
  // proxy_opened_at date de la phase 82 : sans elle (base pas encore migrée), le suivi garde tout le reste.
  const withProxy = await readMine(`${TRACK_COLS}, proxy_opened_at`);
  const hasProxyCol = !withProxy.error;
  const mine = hasProxyCol ? withProxy.data : (await readMine(TRACK_COLS)).data;
  const sends = new Map<string, Row>();
  for (const s of (mine ?? []) as Row[]) sends.set(String(s.provider_id), s);
  // Aucun mail à suivre : rien à demander à Brevo.
  if (!sends.size) return { evenements: 0, lecture: "rien" };
  const age = (s: Row) => now.getTime() - Date.parse(String(s.sent_at));
  const expected = [...sends.values()].filter((s) => age(s) >= EXPECTED_MIN_AGE_MS && age(s) <= EXPECTED_MAX_AGE_MS).map((s) => String(s.provider_id));
  const got = await collectEvents(async (offset, tagged) => {
    const r = await brevo(eventsPath(offset, tagged));
    return { ok: r.ok, status: r.status, events: Array.isArray(r.data.events) ? (r.data.events as BrevoEvent[]) : [] };
  }, expected);
  const events = got.events;
  const own = ownTrace(events, (id) => sends.has(id));
  // Ce que le passage garde en trace (mail_runs.detail.suivi) : comment le journal a été lu, ce qui cloche, et ce
  // qu'il dit de nos mails (types d'événements, étiquette telle que Brevo la rend).
  const how: Row = {
    lecture: got.mode, pages: got.pages, suivis: sends.size,
    ...(got.filtre ? { filtre: got.filtre } : {}),
    ...(got.tronque ? { tronque: true } : {}),
    ...(got.introuvables ? { introuvables: got.introuvables } : {}),
    ...(got.erreur ? { erreur: got.erreur } : {}),
    ...(Object.keys(own.types).length ? { types: own.types } : {}),
    ...(own.etiquette !== undefined ? { etiquette: own.etiquette } : {}),
  };
  if (!events.length) return { evenements: 0, ...how };
  let applied = 0;
  // loadedByProxy : ouverture par un relais (Apple Mail surtout), datée à part de l'ouverture classique.
  const COL: Record<string, string> = {
    delivered: "delivered_at", opened: "opened_at", clicks: "clicked_at", hardBounces: "bounced_at", invalid: "bounced_at", blocked: "bounced_at",
    ...(hasProxyCol ? { loadedByProxy: "proxy_opened_at" } : {}),
  };
  const OUT: Record<string, string> = { hardBounces: "adresse_invalide", invalid: "adresse_invalide", blocked: "adresse_invalide", spam: "signalement", unsubscribed: "desinscrit" };
  // Du plus ancien au plus récent : la première date de chaque étape est gardée.
  for (const ev of oldestFirst(events)) {
    const s = sends.get(String(ev.messageId ?? ""));
    if (!s) continue;
    const kind = String(ev.event ?? ""), col = COL[kind];
    if (col && !s[col]) {
      const patch: Row = { [col]: String(ev.date) };
      // Un clic prouve l'ouverture (les images sont souvent bloquées).
      if (kind === "clicks" && !s.opened_at) patch.opened_at = String(ev.date);
      await db.from("mail_sends").update(patch).eq("id", s.id);
      Object.assign(s, patch);
      applied++;
    }
    if (OUT[kind]) {
      await db.from("mail_optouts").upsert({ email: String(s.to_email).toLowerCase(), lead_id: s.lead_id, reason: OUT[kind] }, { onConflict: "email", ignoreDuplicates: true });
    }
  }
  return { evenements: events.length, appliques: applied, ...how };
}

async function sendOne(db: SupabaseClient, s: Settings, e: Row, lead: Lead, now: Date): Promise<"envoye" | "echec" | "attente"> {
  const key = e.sequence_key as SequenceKey, def = SEQUENCES[key], step = Number(e.step) + 1;
  const country = isCountry(e.country) ? e.country : null, sector = isSector(e.sector) ? e.sector : null;
  const mail = renderMail(def, step, { prenom: firstNameOf(lead.name), country, sector, company: lead.company }, { booking: bookingUrl(key, step, sector), unsubscribe: unsubscribeUrl(String(e.token)) });

  // Une ligne par mail et par inscription : la contrainte d'unicité empêche deux passages d'envoyer le même mail.
  let sendId: string, attempts = 0;
  const ins = await db.from("mail_sends").insert({ enrollment_id: e.id, lead_id: lead.id, sequence_key: key, step, to_email: lead.email, subject: mail.subject }).select("id").maybeSingle();
  if (ins.data?.id) sendId = String(ins.data.id);
  else {
    const { data: cur } = await db.from("mail_sends").select("id, status, attempts, created_at, sent_at").eq("enrollment_id", e.id).eq("step", step).maybeSingle();
    if (!cur) return "attente";
    if (cur.status === "envoye") {
      // Parti lors d'un passage interrompu : on rattrape seulement l'avancement.
      await advance(db, e, def.mails.length, step, new Date(String(cur.sent_at ?? now.toISOString())), country, now);
      return "attente";
    }
    if (cur.status === "en_cours" && now.getTime() - new Date(String(cur.created_at)).getTime() < 15 * 60_000) return "attente";
    if (Number(cur.attempts) >= MAX_ATTEMPTS) { await endEnrollment(db, e, "arretee", "echec_envoi"); return "echec"; }
    sendId = String(cur.id); attempts = Number(cur.attempts);
  }

  const r = await brevo("/smtp/email", { method: "POST", body: JSON.stringify({
    sender: { name: s.sender_name, email: s.sender_email },
    to: [{ email: lead.email, ...(lead.name ? { name: lead.name.slice(0, 70) } : {}) }],
    ...(s.reply_to ? { replyTo: { email: s.reply_to } } : {}),
    subject: mail.subject, htmlContent: mail.html, textContent: mail.text,
    tags: [EVENTS_TAG, key],
  }) });
  if (!r.ok) {
    await db.from("mail_sends").update({ status: "echec", attempts: attempts + 1, error: `Brevo ${r.status} ${String(r.data.message ?? r.data.code ?? "").slice(0, 200)}`.trim() }).eq("id", sendId);
    if (attempts + 1 >= MAX_ATTEMPTS) await endEnrollment(db, e, "arretee", "echec_envoi");
    return "echec";
  }
  await db.from("mail_sends").update({ status: "envoye", attempts: attempts + 1, error: null, provider_id: r.data.messageId ? String(r.data.messageId) : null, sent_at: now.toISOString() }).eq("id", sendId);
  await note(db, lead.id, `Mail ${step}/${def.mails.length} de la séquence « ${def.name} » envoyé : « ${mail.subject} »`);
  await advance(db, e, def.mails.length, step, now, country, now);
  return "envoye";
}

/** Après l'envoi du mail n° `step` : date du suivant, ou fin de la séquence. */
async function advance(db: SupabaseClient, e: Row, total: number, step: number, sentAt: Date, country: Country | null, now: Date) {
  if (step >= total) {
    await db.from("mail_enrollments").update({ step }).eq("id", e.id);
    await endEnrollment(db, { ...e, step }, "terminee", null);
    return;
  }
  const next = sendAtFor(SEQUENCES[e.sequence_key as SequenceKey], step + 1, sentAt, country, now);
  await db.from("mail_enrollments").update({ step, next_send_at: next?.toISOString() ?? null }).eq("id", e.id).eq("status", "active");
}

async function tick(db: SupabaseClient): Promise<Row> {
  const now = new Date();
  const settings = await loadSettings(db);
  const states = await sequenceStates(db);
  const blocked = blockedWhy(settings);
  const report: Row = { bloque: blocked, sequences_actives: states.filter((s) => s.live).map((s) => s.key) };
  if (KEY) report.suivi = await pullEvents(db, now);

  let w = await loadWorld(db);
  const byId = new Map(w.leads.map((l) => [l.id, l]));

  // 1. Arrêts : même quand l'envoi est coupé, un lead perdu, désinscrit, devenu client ou passé au diagnostic sort de
  //    sa séquence. Un rendez-vous pris n'arrête que la séquence « après rendez-vous » (règle : stopReasonOf).
  let stopped = 0;
  for (const e of w.enrollments.filter((x) => x.status === "active")) {
    const lead = byId.get(String(e.lead_id)) ?? null;
    let reason = stopReasonOf(lead, now, !!lead && optedOut(w, lead), String(e.sequence_key));
    if (reason === "desinscrit" && lead?.email) {
      const { data } = await db.from("mail_optouts").select("reason").eq("email", lead.email.toLowerCase()).maybeSingle();
      reason = String(data?.reason ?? "desinscrit");
    }
    if (reason) { await endEnrollment(db, e, "arretee", reason); stopped++; }
  }
  report.arrets = stopped;
  if (blocked) return report;
  if (stopped) w = await loadWorld(db);

  // 2. Entrées : seulement dans les séquences approuvées dont le texte n'a pas changé.
  let entered = 0;
  for (const st of states.filter((s) => s.live)) {
    const def = SEQUENCES[st.key];
    for (const c of candidates(w, st.key, now)) {
      const first = sendAtFor(def, 1, c.startAfter, c.country, now);
      const { error } = await db.from("mail_enrollments").insert({
        lead_id: c.lead.id, sequence_key: st.key, country: c.country, sector: c.sector, consent_source: c.consent,
        token: randomToken(), next_send_at: first?.toISOString() ?? null,
      });
      if (error) continue; // déjà inscrit par un passage concurrent, ou déjà dans une autre séquence
      w.enrollments.push({ lead_id: c.lead.id, sequence_key: st.key, status: "active" });
      await note(db, c.lead.id, `Entré dans la séquence de mails « ${def.name} » (${c.consent})`);
      entered++;
    }
  }
  report.entrees = entered;

  // 3. Envois dus.
  const live = new Set(states.filter((s) => s.live).map((s) => s.key as string));
  const { data: due } = await db.from("mail_enrollments")
    .select("id, lead_id, sequence_key, status, country, sector, token, step, next_send_at")
    .eq("status", "active").lte("next_send_at", now.toISOString()).order("next_send_at").limit(MAX_SENDS_PER_TICK);
  const sent = { envoye: 0, echec: 0, attente: 0 };
  for (const e of (due ?? []) as Row[]) {
    if (!live.has(String(e.sequence_key))) continue;
    const lead = byId.get(String(e.lead_id));
    if (!lead?.email) continue;
    sent[await sendOne(db, settings, e, lead, now)]++;
  }
  report.envois = sent;
  return report;
}

async function state(db: SupabaseClient): Promise<Row> {
  const now = new Date();
  const SEND_COLS = "id, enrollment_id, lead_id, sequence_key, step, subject, status, error, sent_at, delivered_at, opened_at, clicked_at, bounced_at";
  const readSends = (cols: string) => db.from("mail_sends").select(cols).order("created_at", { ascending: false }).limit(2000);
  const [settings, states, w, first, { data: runs }] = await Promise.all([
    loadSettings(db), sequenceStates(db), loadWorld(db),
    readSends(`${SEND_COLS}, booked_at, proxy_opened_at`),
    db.from("mail_runs").select("ran_at, detail").order("id", { ascending: false }).limit(1),
  ]);
  // booked_at date de la phase 74, proxy_opened_at de la phase 82 : sans elles (base pas encore migrée), l'écran
  // garde tout le reste.
  const second = first.error ? await readSends(`${SEND_COLS}, booked_at`) : first;
  const sends = second.error ? (await readSends(SEND_COLS)).data : second.data;
  let senderOk: boolean | null = null;
  if (KEY && settings.sender_email) {
    const r = await brevo("/senders");
    if (r.ok) senderOk = ((r.data.senders as { email?: string; active?: boolean }[] | undefined) ?? []).some((x) => String(x.email ?? "").toLowerCase() === settings.sender_email!.toLowerCase() && x.active === true);
  }
  const byId = new Map(w.leads.map((l) => [l.id, l]));
  // Séquences e-book : date à laquelle l'historique du lead prouve son rendez-vous. L'écran ne compte que les
  // rendez-vous pris après un mail de la séquence (sequenceStats.ts).
  const bookedIds = [...new Set(w.enrollments
    .filter((e) => ebookOf(e.sequence_key as SequenceKey) && BOOKED_STAGES.includes(String(byId.get(String(e.lead_id))?.stage ?? "")))
    .map((e) => String(e.lead_id)))];
  const history = new Map<string, LeadEventLite[]>();
  for (let i = 0; i < bookedIds.length; i += 100) {
    const { data } = await db.from("lead_events").select("lead_id, kind, detail, created_at")
      .in("lead_id", bookedIds.slice(i, i + 100)).in("kind", ["etape", "rdv_pris", "rdv_deplace"]).order("created_at").limit(5000);
    for (const ev of (data ?? []) as Row[]) {
      const k = String(ev.lead_id);
      history.set(k, [...(history.get(k) ?? []), { kind: String(ev.kind), detail: (ev.detail as string | null) ?? null, created_at: String(ev.created_at) }]);
    }
  }
  const who = (l: Lead | undefined) => ({ id: l?.id ?? null, name: l?.name ?? null, company: l?.company ?? null, email: l?.email ?? null, stage: l?.stage ?? null });
  return {
    settings, brevo: { configured: !!KEY, sender_ok: senderOk }, blocked: blockedWhy(settings),
    sequences: states.map((st) => ({
      ...st,
      candidates: candidates(w, st.key, now).map((c) => ({ ...who(c.lead), country: c.country, sector: c.sector, consent: c.consent, first_send_at: sendAtFor(SEQUENCES[st.key], 1, c.startAfter, c.country, now)?.toISOString() ?? null })),
    })),
    enrollments: w.enrollments.map((e) => ({
      id: e.id, sequence_key: e.sequence_key, status: e.status, stop_reason: e.stop_reason, country: e.country, sector: e.sector,
      consent_source: e.consent_source, step: e.step, next_send_at: e.next_send_at, enrolled_at: e.enrolled_at, ended_at: e.ended_at, lead: who(byId.get(String(e.lead_id))),
      rdv_at: history.has(String(e.lead_id)) && ebookOf(e.sequence_key as SequenceKey) ? bookedSince(history.get(String(e.lead_id))!) : null,
    })),
    sends: sends ?? [],
    optouts: w.optouts.size,
    last_run: runs?.[0] ?? null,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  try {
    const body = (await req.json().catch(() => ({}))) as Row;
    const action = String(body.action ?? "");

    // Passage planifié : jeton d'intégration, action 'tick' seulement.
    const cronToken = req.headers.get("x-mail-token");
    if (cronToken !== null) {
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(cronToken)) return json({ error: "Non autorisé." }, 401);
      const db = serviceClient();
      const { data: known } = await db.from("integration_tokens").select("token_sha256").eq("name", "mail-sequences").maybeSingle();
      if (!known?.token_sha256 || known.token_sha256 !== (await sha256(cronToken))) return json({ error: "Non autorisé." }, 401);
      if (action !== "tick") return json({ error: "Action refusée." }, 400);
      const report = await tick(db);
      await db.from("mail_runs").insert({ detail: report });
      return json({ ok: true, ...report });
    }

    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const db = guard.admin;
    const { data: roles } = await db.from("user_roles").select("role").eq("user_id", guard.user.id);
    const isAdmin = (roles ?? []).some((r: { role: string }) => r.role === "admin" || r.role === "super_admin");
    const adminOnly = () => (isAdmin ? null : json({ error: "Réservé aux administrateurs." }, 403));

    if (action === "state") return json({ ok: true, can_admin: isAdmin, ...(await state(db)) });

    if (action === "tick") {
      const refused = adminOnly(); if (refused) return refused;
      const report = await tick(db);
      await db.from("mail_runs").insert({ detail: { ...report, lance_par: guard.user.id } });
      return json({ ok: true, ...report });
    }

    if (action === "approve" || action === "pause") {
      const refused = adminOnly(); if (refused) return refused;
      if (!isKey(body.key)) return json({ error: "Séquence inconnue." }, 400);
      const nowIso = new Date().toISOString();
      const patch = action === "approve"
        ? { status: "approuvee", approved_hash: await contentHash(SEQUENCES[body.key]), approved_at: nowIso, approved_by: guard.user.id, updated_at: nowIso }
        : { status: "en_pause", updated_at: nowIso };
      const { error } = await db.from("mail_sequences").upsert({ key: body.key, ...patch }, { onConflict: "key" });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    if (action === "settings") {
      const refused = adminOnly(); if (refused) return refused;
      const patch: Row = { updated_at: new Date().toISOString(), updated_by: guard.user.id };
      if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
      if (typeof body.sender_name === "string" && body.sender_name.trim()) patch.sender_name = body.sender_name.trim().slice(0, 70);
      for (const f of ["sender_email", "reply_to"] as const) {
        if (body[f] === undefined) continue;
        const v = String(body[f] ?? "").trim().toLowerCase();
        if (v && !isMail(v)) return json({ error: "Cette adresse e-mail ne semble pas valide." }, 400);
        patch[f] = v || null;
      }
      const { error } = await db.from("mail_settings").update(patch).eq("id", true);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    if (action === "test") {
      if (!isKey(body.key)) return json({ error: "Séquence inconnue." }, 400);
      const def = SEQUENCES[body.key], step = Number(body.step);
      if (!Number.isInteger(step) || step < 1 || step > def.mails.length) return json({ error: "Mail inconnu." }, 400);
      const settings = await loadSettings(db);
      if (!KEY) return json({ error: "Brevo n’est pas encore branché." }, 400);
      if (!settings.sender_email) return json({ error: "Renseigne d’abord l’adresse d’expédition." }, 400);
      const to = guard.user.email;
      if (!isMail(to)) return json({ error: "Ton compte n’a pas d’adresse e-mail." }, 400);
      const sector = isSector(body.sector) ? body.sector : null;
      const meta = (guard.user.user_metadata ?? {}) as Row;
      const mail = renderMail(def, step, { prenom: firstNameOf(String(meta.first_name ?? meta.full_name ?? meta.name ?? "")), country: isCountry(body.country) ? body.country : null, sector, company: SAMPLE_COMPANY },
        { booking: bookingUrl(body.key, step, sector), unsubscribe: `${SITE}/desinscription?t=essai` });
      const r = await brevo("/smtp/email", { method: "POST", body: JSON.stringify({
        sender: { name: settings.sender_name, email: settings.sender_email }, to: [{ email: to }],
        ...(settings.reply_to ? { replyTo: { email: settings.reply_to } } : {}),
        subject: `[Essai] ${mail.subject}`, htmlContent: mail.html, textContent: mail.text, tags: ["sequence-essai"],
      }) });
      if (!r.ok) return json({ error: `Brevo a refusé l’envoi (${r.status}) : ${String(r.data.message ?? r.data.code ?? "").slice(0, 200)}` }, 502);
      return json({ ok: true, to });
    }

    if (action === "stop" || action === "segment") {
      const id = String(body.enrollment_id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Inscription inconnue." }, 400);
      const { data: e } = await db.from("mail_enrollments").select("id, lead_id, sequence_key, status").eq("id", id).maybeSingle();
      if (!e) return json({ error: "Inscription inconnue." }, 404);
      if (action === "stop") { await endEnrollment(db, e as Row, "arretee", "manuel"); return json({ ok: true }); }
      const { error } = await db.from("mail_enrollments").update({ country: isCountry(body.country) ? body.country : null, sector: isSector(body.sector) ? body.sector : null }).eq("id", id);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    return json({ error: "Action inconnue." }, 400);
  } catch (e) {
    console.error("mail-sequences :", e instanceof Error ? e.message : e);
    return json({ error: "Erreur interne." }, 500);
  }
});
