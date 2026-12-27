// ebook-sheet-sync — le Google Sheet « Leads e-books restaurateurs » et le suivi commercial disent la même chose.
//
// Un passage : lire l'onglet Leads du Sheet, le rapprocher des fiches (règles et cas testés dans
// _shared/ebookSheetSync.ts), écrire d'un côté ce qui a changé de l'autre. Statut ↔ étape, prochaine étape ↔
// prochaine action, notes ↔ notes, dernier contact ↔ dernier contact, prochain contact ↔ relance à 72 h ou date choisie.
//
// Le Sheet est lu et écrit par un scénario Make qui ne fait que cela (connexion Google de Make). Son adresse est
// dans Vault (secret « ebook_sheet_webhook », ou variable EBOOK_SHEET_WEBHOOK) :
//   POST { action: 'read' }             → { values: [[…]] }   (onglet Leads, valeurs affichées)
//   POST { action: 'write', payload }   → { ok: true }        (payload = corps JSON de values:batchUpdate)
//
// Deux portes (phase 76) :
//   - la tâche planifiée (pg_cron, fonction ebook_sheet_sync_tick) : en-tête `x-sync-token`, comparé à son SHA-256
//     (integration_tokens, name = 'ebook-sheet-sync') ;
//   - l'équipe connectée, depuis l'écran « Suivi des leads » : { reason: 'ecran' } à l'ouverture (au plus un passage
//     toutes les 10 minutes), { reason: 'bouton' } sur demande.
// Un seul passage à la fois (verrou en base). Chaque lecture du Sheet coûte des opérations Make : pas de relève
// permanente, et un passage en erreur n'est pas rejoué avant 30 minutes par la tâche planifiée.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json } from "../_shared/cors.ts";
import { requireStaff } from "../_shared/guard.ts";
import { serviceClient } from "../_shared/supabaseClients.ts";
import {
  parseSheet, reconcile, seedBase, sheetUpdateBody,
  type Base, type Download, type LeadState, type NoteEvent, type Plan,
} from "../_shared/ebookSheetSync.ts";

const SHEET_NAME = "Leads";
const PAGE = 1000;

type Row = Record<string, unknown>;
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const chunks = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Toutes les lignes d'une lecture, page par page (PostgREST plafonne une réponse à 1 000 lignes). */
async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data as T[] | null) ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

async function webhookUrl(db: SupabaseClient): Promise<string> {
  const env = Deno.env.get("EBOOK_SHEET_WEBHOOK") ?? "";
  if (env) return env;
  const { data } = await db.rpc("ebook_sheet_webhook");
  return typeof data === "string" ? data : "";
}

/** Appel du scénario Make. Sans réponse JSON (scénario coupé, branche non reconnue : Make répond « Accepted »), c'est un échec. */
async function make(hook: string, body: Row): Promise<Row> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30_000);
  try {
    const res = await fetch(hook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`le scénario Make a répondu ${res.status}`);
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") return parsed as Row;
    } catch { /* réponse non JSON : traitée ci-dessous */ }
    throw new Error(`réponse inattendue du scénario Make (${text.slice(0, 60)})`);
  } finally {
    clearTimeout(t);
  }
}

async function pass(db: SupabaseClient, reason: string, minGapSeconds: number) {
  const { data: begun, error: beginErr } = await db.rpc("ebook_sheet_sync_begin", { p_reason: reason, p_min_gap_seconds: minGapSeconds });
  if (beginErr) throw new Error(beginErr.message);
  const start = begun as { ok: boolean; why?: string; started_at?: string; last_ok_at?: string | null };
  if (!start?.ok) return { ok: true, skipped: start?.why ?? "busy", changed: 0, last_ok_at: start?.last_ok_at ?? null };

  let report: Row = { raison: reason };
  let error: string | null = null;
  let changed = 0;
  try {
    const hook = await webhookUrl(db);
    if (!hook) throw new Error("adresse du scénario Make absente (secret ebook_sheet_webhook)");

    const sheet = parseSheet((await make(hook, { action: "read" })).values);
    if (!sheet.ok) throw new Error(sheet.error);

    const downloads = await all<Download>((from, to) =>
      db.from("ebook_downloads").select("id, lead_id, created_at, grade, recontact, phone").order("created_at").range(from, to));
    const inSheet = new Set(sheet.rows.map((r) => r.id));
    const concerned = downloads.filter((d) => inSheet.has(d.id));
    const leadIds = [...new Set(concerned.map((d) => d.lead_id).filter((v): v is string => Boolean(v)))];

    const bases = (await all<Row>((from, to) => db.from("ebook_sheet_rows").select("download_id, status, stage, next_step, notes, last_call, next_contact, notes_cursor").order("download_id").range(from, to)))
      .map((b): Base => ({ download_id: String(b.download_id), status: String(b.status ?? ""), stage: String(b.stage ?? "nouveau"), next: String(b.next_step ?? ""), notes: String(b.notes ?? ""), last_call: String(b.last_call ?? ""), next_contact: String(b.next_contact ?? ""), notes_cursor: String(b.notes_cursor) }));
    const baseOf = new Map(bases.map((b) => [b.download_id, b]));
    // Notes d'historique : jamais plus anciennes que la plus vieille ligne à rapprocher.
    const oldest = concerned.reduce((min, d) => Math.min(min, new Date((baseOf.get(d.id) ?? seedBase(d)).notes_cursor).getTime()), Date.now());

    const leads: LeadState[] = [];
    const events: Row[] = [];
    for (const ids of chunks(leadIds, 150)) {
      const { data: ld, error: le } = await db.from("leads").select("id, stage, notes, next_action, next_action_at, lost_reason, created_at, last_contact_at, contact_count, awaiting_reply, booking_start, booking_status").in("id", ids);
      if (le) throw new Error(le.message);
      leads.push(...((ld ?? []) as LeadState[]));
      events.push(...(await all<Row>((from, to) =>
        db.from("lead_events").select("lead_id, created_at, detail, author_id").eq("kind", "note").not("author_id", "is", null)
          .in("lead_id", ids).gt("created_at", new Date(oldest).toISOString()).lte("created_at", start.started_at!).order("created_at").range(from, to))));
    }
    const authorIds = [...new Set(events.map((e) => String(e.author_id)))];
    const names = new Map<string, string>();
    if (authorIds.length) {
      const { data: profiles } = await db.from("profiles").select("id, full_name").in("id", authorIds);
      for (const p of (profiles ?? []) as { id: string; full_name: string | null }[]) {
        const first = (p.full_name ?? "").trim().split(/\s+/)[0];
        if (first) names.set(p.id, first);
      }
    }
    const notes: NoteEvent[] = events.map((e) => ({ lead_id: String(e.lead_id), created_at: String(e.created_at), detail: (e.detail as string | null) ?? null, author: names.get(String(e.author_id)) ?? null }));

    const plan: Plan = reconcile({
      rows: sheet.rows, downloads: concerned, leads, bases, notes, now: start.started_at!,
      knownDownloadIds: downloads.map((d) => d.id), duplicates: sheet.duplicates,
      has: { lastCall: sheet.cols.lastCall !== null, nextContact: sheet.cols.nextContact !== null, contacts: sheet.cols.contacts !== null },
    });

    // Le Sheet d'abord : la mémoire de la dernière valeur commune n'avance que pour les cellules réellement écrites.
    let written = true;
    if (plan.writes.length) {
      try {
        const res = await make(hook, { action: "write", payload: JSON.stringify(sheetUpdateBody(SHEET_NAME, sheet.cols, plan.writes)) });
        if (res.ok !== true) throw new Error("écriture non confirmée par le scénario Make");
      } catch (e) {
        written = false;
        error = `écriture du Sheet : ${message(e)}`;
      }
    }
    const { error: applyErr } = await db.rpc("ebook_sheet_sync_apply", {
      p: { leads: plan.patches, events: plan.events, bases: written ? plan.bases : plan.basesIfWriteFails },
    });
    if (applyErr) throw new Error(`écriture des fiches : ${applyErr.message}`);

    changed = new Set([...plan.patches.map((p) => p.id), ...plan.events.map((e) => e.lead_id)]).size;
    report = { ...report, ...plan.report, cellules_sheet: plan.writes.length, sheet_ecrit: written };
  } catch (e) {
    error = message(e);
    console.error("ebook-sheet-sync :", error);
  }
  await db.rpc("ebook_sheet_sync_finish", { p_report: report, p_error: error });
  return { ok: !error, error, changed, report, last_ok_at: error ? null : new Date().toISOString() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  try {
    const body = (await req.json().catch(() => ({}))) as Row;

    // Tâche planifiée : jeton d'intégration.
    const cronToken = req.headers.get("x-sync-token");
    if (cronToken !== null) {
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(cronToken)) return json({ error: "Non autorisé." }, 401);
      const db = serviceClient();
      const { data: known } = await db.from("integration_tokens").select("token_sha256").eq("name", "ebook-sheet-sync").maybeSingle();
      if (!known?.token_sha256 || known.token_sha256 !== (await sha256(cronToken))) return json({ error: "Non autorisé." }, 401);
      return json(await pass(db, body.reason === "changement" ? "changement" : "planifie", 0));
    }

    // Équipe connectée : à l'ouverture de l'écran (espacé), ou sur demande.
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const onDemand = body.reason === "bouton";
    return json(await pass(guard.admin, onDemand ? "bouton" : "ecran", onDemand ? 20 : 600));
  } catch (e) {
    console.error("ebook-sheet-sync :", e);
    return json({ error: "La synchronisation avec le Sheet n’a pas abouti." }, 500);
  }
});
