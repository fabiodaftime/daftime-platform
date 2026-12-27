// lead-calendar-sync — date les rendez-vous de NOS LEADS d'après l'agenda de Clément.
//
// Clément pose ses rendez-vous dans Google Agenda : sans cette lecture, la plateforme ne connaît que ceux pris sur
// cal.com. Règles et cas testés : _shared/leadCalendar.ts. L'agenda n'est jamais recopié : ce qui ne correspond pas à
// un lead déjà connu est ignoré, et aucune fiche n'est créée.
//
// L'agenda est lu par un scénario Make en lecture seule (Vault « lead_calendar_webhook », ou variable
// LEAD_CALENDAR_WEBHOOK), qui ne rend que l'horaire, les adresses des invités et le lien de visio.
//   POST { action: 'read', time_min, time_max } → { items: [...] }
//
// Deux portes, comme ebook-sheet-sync : la tâche planifiée (en-tête `x-sync-token`, comparé à son SHA-256 dans
// integration_tokens, name = 'lead-calendar-sync'), ou l'équipe connectée (bouton « Synchroniser »).

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireStaff } from "../_shared/guard.ts";
import { serviceClient } from "../_shared/supabaseClients.ts";
import { parseEvents, planCalendar, type CalendarLead } from "../_shared/leadCalendar.ts";

const DAYS_AHEAD = 120;
const MIN_GAP_MS = 20_000;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

type Db = ReturnType<typeof serviceClient>;

async function readCalendar(db: Db, now: Date): Promise<unknown> {
  let hook = Deno.env.get("LEAD_CALENDAR_WEBHOOK") ?? "";
  if (!hook) { const { data } = await db.rpc("lead_calendar_webhook"); hook = typeof data === "string" ? data : ""; }
  if (!hook) throw new Error("adresse du scénario Make absente (secret lead_calendar_webhook)");
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30_000);
  try {
    const res = await fetch(hook, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: ctl.signal,
      body: JSON.stringify({ action: "read", time_min: now.toISOString(), time_max: new Date(now.getTime() + DAYS_AHEAD * 86_400_000).toISOString() }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`le scénario Make a répondu ${res.status}`);
    try { return JSON.parse(text); } catch { throw new Error("réponse inattendue du scénario Make"); }   // scénario coupé : « Accepted »
  } finally {
    clearTimeout(t);
  }
}

async function pass(db: Db, reason: string) {
  const now = new Date();
  const { data: state } = await db.from("lead_calendar_sync_state").select("last_started_at, last_ok_at").eq("id", 1).maybeSingle();
  if (state?.last_started_at && now.getTime() - new Date(state.last_started_at).getTime() < MIN_GAP_MS) return { ok: true, skipped: "recent", changed: 0 };
  await db.from("lead_calendar_sync_state").update({ last_started_at: now.toISOString() }).eq("id", 1);

  let error: string | null = null;
  let report: Record<string, unknown> = { raison: reason };
  let changed = 0;
  try {
    const read = parseEvents(await readCalendar(db, now));
    if (!read.ok) throw new Error(read.error);
    const { data: leads, error: le } = await db.from("leads").select("id, email, alt_emails, stage, booking_uid, booking_start, booking_status").neq("stage", "gagne").limit(5000);
    if (le) throw new Error(le.message);

    const plan = planCalendar((leads ?? []) as CalendarLead[], read.events, now);
    for (const p of plan.patches) {
      // La fiche a bougé depuis la lecture (équipe, cal.com, Sheet) : on la laisse, le prochain passage la relira.
      let q = db.from("leads").update({ ...p.set, last_event_at: now.toISOString() }).eq("id", p.id).eq("stage", p.seen.stage);
      q = p.seen.booking_uid === null ? q.is("booking_uid", null) : q.eq("booking_uid", p.seen.booking_uid);
      const { data: done, error: ue } = await q.select("id");
      if (ue) throw new Error(ue.message);
      if (!done?.length) continue;
      changed++;
      const { error: ee } = await db.from("lead_events").insert({ lead_id: p.id, kind: p.kind, detail: p.detail });
      if (ee) console.error("lead-calendar-sync historique :", ee.message);
    }
    report = { ...report, ...plan.report, fiches_modifiees: changed };
  } catch (e) {
    error = message(e);
    console.error("lead-calendar-sync :", error);
  }
  await db.from("lead_calendar_sync_state").update({ last_report: report, last_error: error, ...(error ? {} : { last_ok_at: new Date().toISOString() }) }).eq("id", 1);
  return { ok: !error, error, changed };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  try {
    const cronToken = req.headers.get("x-sync-token");
    if (cronToken !== null) {
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(cronToken)) return json({ error: "Non autorisé." }, 401);
      const db = serviceClient();
      const { data: known } = await db.from("integration_tokens").select("token_sha256").eq("name", "lead-calendar-sync").maybeSingle();
      if (!known?.token_sha256 || known.token_sha256 !== (await sha256(cronToken))) return json({ error: "Non autorisé." }, 401);
      return json(await pass(db, "planifie"));
    }
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    return json(await pass(guard.admin, "bouton"));
  } catch (e) {
    console.error("lead-calendar-sync :", e);
    return json({ error: "L’agenda de Clément n’a pas pu être lu." }, 500);
  }
});
