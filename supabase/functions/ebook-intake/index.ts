// ebook-intake — téléchargement d'un e-book depuis une landing publique (/ebook/10-chiffres, /ebook/tresorerie).
// Publique : appelée sans session ni clé (déployer avec verify_jwt = false). La sécurité repose sur :
//   - une validation stricte (listes fermées pour chaque réponse, longueurs, e-mail) ;
//   - un champ piège pour les robots et une limite d'envois par connexion (IP hachée) et par jour ;
//   - aucune donnée renvoyée au navigateur, sauf le lien du PDF (public de toute façon) et l'identifiant de la
//     ligne créée, qui sert seulement à la compléter.
//
// Le formulaire est en deux temps (phase 75) : l'e-book est livré dès le premier.
//   1. Contact    { ebook, first_name, email, phone, country, market?, utm?, website? (piège) }
//                 → { ok, download_url, file_name, id }
//      Le numéro (WhatsApp ou téléphone) est obligatoire. La ligne est créée tout de suite, notée « contact seul ».
//   2. Questions  { complete: id, role, sites, revenue, recontact, company? }   ou   { complete: id, skip: true }
//                 → { ok }
//      Facultatives : elles complètent la ligne, recalculent la note et mettent à jour le suivi commercial.
//   Passage planifié { sweep: true } : envoie à Make les lignes dont les questions sont restées sans réponse
//      depuis plus de 5 minutes (pg_cron, fonction SQL ebook_intake_sweep). Sans effet s'il n'y en a pas.
//   Ancien format (une seule requête avec toutes les réponses) : toujours accepté, traité comme avant.
//
// Pour chaque téléchargement :
//   1. la note du lead (grille dans _shared/ebookScore.ts, recopiée dans le Google Sheet) ;
//   2. le lead du suivi commercial, créé ou rattaché (même prospect = même fiche), avec l'action à faire ;
//   3. la ligne ebook_downloads (phases 71 et 75) ;
//   4. le webhook Make (Vault : ebook_notify_webhook), qui écrit la ligne du Google Sheet, envoie l'e-book par
//      e-mail et alerte l'équipe pour les leads A et B. Il part une seule fois par ligne, quand les questions sont
//      répondues ou passées, sinon au passage planifié (`notify_started_at` réserve l'envoi). Seule exception : des
//      réponses arrivées après ce passage repartent vers Make, signalées comme telles. Un échec n'empêche jamais
//      le téléchargement : il est noté dans ebook_downloads.notify_error.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  COUNTRIES, EBOOKS, RECONTACT, actionOf, intlDigits, isCountry, isEbook, isRecontact, isRevenue, isRole, isSites,
  scoreContactOnly, scoreLead,
  type Country, type Ebook, type Grade,
} from "../_shared/ebookScore.ts";
import {
  DOWNLOAD_COLUMNS, actionOfRow, downloadUrlOf, ebookLabel, ebookPayload, type DownloadRow,
} from "../_shared/ebookPayload.ts";

const MAX_PER_IP_PER_HOUR = 8;
const MAX_PER_DAY = 600;
/** Délai laissé pour répondre aux questions avant que la ligne « contact seul » parte vers Make. */
const SWEEP_AFTER_MS = 5 * 60_000;
/** Au-delà, les réponses ne sont plus acceptées (la page est restée ouverte trop longtemps). */
const COMPLETE_WINDOW_MS = 24 * 3600_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const cors = {
  "Access-Control-Allow-Origin": "*", // aucune session ni cookie en jeu : la fonction est publique par nature
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

/** Travail après la réponse (le runtime attend sa fin) ; ses erreurs sont journalisées, jamais renvoyées. */
function background(job: Promise<unknown>) {
  const p = job.catch((e) => console.error("ebook-intake (tâche de fond) :", e instanceof Error ? e.message : e));
  const ER = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (ER && typeof ER.waitUntil === "function") ER.waitUntil(p);
}

const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");
/** Champ libre recopié dans le Google Sheet : jamais de début en = + - @ (sinon Sheets l'interprète comme une formule). */
const plainText = (v: unknown, max: number) => clean(v, max).replace(/^[=+\-@\s]+/, "");

const GENERIC = "Le téléchargement n’a pas abouti. Réessaie dans une minute.";
const ANSWERS = "Réponds aux questions du formulaire, ça prend 10 secondes.";

const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);

/** Prochaine action du suivi commercial : seulement quand la note demande un appel (A ou B). */
function nextActionOf(act: ReturnType<typeof actionOf>, grade: Grade, score: number, ebook: Ebook, now: Date) {
  if (!act.callWithinDays) return { nextAction: null, nextAt: null };
  return {
    nextAction: `${act.action} · lead ${grade} (${score}/100), e-book ${ebook === "tresorerie" ? "trésorerie" : "10 chiffres"}`,
    nextAt: addDays(now, act.callWithinDays === 1 ? 0 : act.callWithinDays - 1),
  };
}

/** Crée le lead du suivi commercial ou rattache ce téléchargement à la fiche existante. Ne fait jamais échouer l'envoi. */
async function attachLead(admin: SupabaseClient, d: {
  email: string; firstName: string; company: string; phone: string; country: Country; ebook: Ebook;
  score: number; grade: Grade; utm: Record<string, string>; market: string;
  act: ReturnType<typeof actionOf>; eventDetail: string;
}): Promise<string | null> {
  try {
    const now = new Date();
    const { nextAction, nextAt } = nextActionOf(d.act, d.grade, d.score, d.ebook, now);

    const { data: found } = await admin.rpc("lead_find", { p_email: d.email, p_phone: d.phone || null });
    let id = (found as string | null) ?? null;
    if (id) {
      const { data: cur } = await admin.from("leads").select("name, company, phone, city, next_action").eq("id", id).maybeSingle();
      const patch: Record<string, unknown> = { last_event_at: now.toISOString() };
      if (cur && !cur.name && d.firstName) patch.name = d.firstName;
      if (cur && !cur.company && d.company) patch.company = d.company;
      if (cur && !cur.phone && d.phone) patch.phone = d.phone;
      if (cur && !cur.city) patch.city = COUNTRIES[d.country].label;
      if (cur && !cur.next_action && nextAction) { patch.next_action = nextAction; patch.next_action_at = nextAt; }
      await admin.from("leads").update(patch).eq("id", id);
    } else {
      const { data: created, error } = await admin.from("leads").insert({
        email: d.email, name: d.firstName || null, company: d.company || null, phone: d.phone || null,
        kind: "Restaurant", city: COUNTRIES[d.country].label, source: "ebook", origin: `ebook-${d.ebook}`,
        variant: d.market || null, utm: d.utm, stage: "nouveau", next_action: nextAction, next_action_at: nextAt,
      }).select("id").single();
      if (error) throw error;
      id = created?.id ?? null;
    }
    if (id) await admin.from("lead_events").insert({ lead_id: id, kind: "ebook", detail: d.eventDetail });
    return id;
  } catch (e) {
    console.error("ebook-intake (suivi commercial) :", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Questions répondues après coup : la fiche du suivi commercial reçoit la note, l'action et le nom du restaurant. */
async function qualifyLead(admin: SupabaseClient, row: DownloadRow) {
  if (!row.lead_id || !row.recontact) return;
  try {
    const now = new Date();
    const { nextAction, nextAt } = nextActionOf(actionOfRow(row), row.grade, row.score, row.ebook, now);
    const { data: cur } = await admin.from("leads").select("company, next_action").eq("id", row.lead_id).maybeSingle();
    const patch: Record<string, unknown> = { last_event_at: now.toISOString() };
    if (cur && !cur.company && row.company) patch.company = row.company;
    if (cur && !cur.next_action && nextAction) { patch.next_action = nextAction; patch.next_action_at = nextAt; }
    await admin.from("leads").update(patch).eq("id", row.lead_id);
    await admin.from("lead_events").insert({
      lead_id: row.lead_id, kind: "ebook",
      detail: `Questions de l’e-book « ${ebookLabel(row.ebook)} » répondues · note ${row.grade} (${row.score}/100) · rappel : ${RECONTACT[row.recontact].label}`,
    });
  } catch (e) {
    console.error("ebook-intake (suivi commercial, questions) :", e instanceof Error ? e.message : e);
  }
}

/** Ce prospect avait-il déjà téléchargé un e-book avant cette ligne ? (colonne du Google Sheet) */
async function isRepeat(admin: SupabaseClient, row: DownloadRow): Promise<boolean> {
  if (!row.lead_id) return false;
  const { count } = await admin.from("ebook_downloads").select("id", { count: "exact", head: true })
    .eq("lead_id", row.lead_id).neq("id", row.id).lte("created_at", row.created_at);
  return (count ?? 0) > 0;
}

/** Réserve l'envoi vers Make : rend la ligne si elle n'était pas encore partie, sinon null. */
async function claim(admin: SupabaseClient, id: string): Promise<DownloadRow | null> {
  const { data } = await admin.from("ebook_downloads").update({ notify_started_at: new Date().toISOString() })
    .eq("id", id).is("notify_started_at", null).select(DOWNLOAD_COLUMNS).maybeSingle();
  return (data as DownloadRow | null) ?? null;
}

async function notifyMake(admin: SupabaseClient, row: DownloadRow, opts: { late?: boolean } = {}) {
  let hook = Deno.env.get("EBOOK_NOTIFY_WEBHOOK") ?? "";
  if (!hook) {
    const { data } = await admin.rpc("ebook_notify_webhook");
    hook = typeof data === "string" ? data : "";
  }
  if (!hook) {
    await admin.from("ebook_downloads").update({ notify_error: "webhook non configuré" }).eq("id", row.id);
    return;
  }
  let error: string | null = null;
  try {
    const payload = ebookPayload(row, { repeat: await isRepeat(admin, row), late: opts.late });
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 15_000);
    const res = await fetch(hook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: ctl.signal });
    clearTimeout(t);
    if (!res.ok) error = `webhook ${res.status}`;
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 200) : "webhook injoignable";
  }
  await admin.from("ebook_downloads")
    .update(error ? { notify_error: error } : { notified_at: new Date().toISOString(), notify_error: null })
    .eq("id", row.id);
}

/** Passage planifié : les lignes restées « contact seul » depuis plus de 5 minutes partent vers Make. */
async function sweep(admin: SupabaseClient): Promise<Response> {
  const before = new Date(Date.now() - SWEEP_AFTER_MS).toISOString();
  const since = new Date(Date.now() - 3 * 86_400_000).toISOString();
  const { data } = await admin.from("ebook_downloads").select("id")
    .is("notify_started_at", null).lt("created_at", before).gt("created_at", since).order("created_at").limit(20);
  for (const r of data ?? []) {
    const row = await claim(admin, r.id as string);
    if (row) await notifyMake(admin, row);
  }
  return json({ ok: true });
}

/** Deuxième temps : les questions complètent la ligne créée au premier (ou sont passées). */
async function complete(admin: SupabaseClient, body: Record<string, unknown>): Promise<Response> {
  const id = clean(body.complete, 40);
  if (!UUID.test(id)) return json({ ok: true });
  const { data: cur } = await admin.from("ebook_downloads").select(DOWNLOAD_COLUMNS).eq("id", id).maybeSingle();
  const row = cur as DownloadRow | null;
  // Ligne inconnue, déjà complétée ou trop ancienne : même réponse, rien n'est modifié.
  if (!row || row.qualified_at || Date.now() - Date.parse(row.created_at) > COMPLETE_WINDOW_MS) return json({ ok: true });

  if (body.skip === true) {
    const claimed = await claim(admin, id);
    if (claimed) background(notifyMake(admin, claimed));
    return json({ ok: true });
  }

  const { role, sites, revenue, recontact } = body;
  if (!isRole(role) || !isSites(sites) || !isRevenue(revenue) || !isRecontact(recontact)) return json({ error: ANSWERS }, 400);
  const { score, grade } = scoreLead({ country: row.country, role, sites, revenue, recontact });
  const now = new Date().toISOString();
  const answers = {
    role, sites, revenue_band: revenue, recontact, score, grade, qualified_at: now,
    company: row.company || plainText(body.company, 160) || null,
  };

  // Cas normal : la ligne n'est pas encore partie vers Make → on la complète et on réserve l'envoi d'un seul geste.
  const { data: fresh } = await admin.from("ebook_downloads").update({ ...answers, notify_started_at: now })
    .eq("id", id).is("qualified_at", null).is("notify_started_at", null).select(DOWNLOAD_COLUMNS).maybeSingle();
  let done = fresh as DownloadRow | null;
  let late = false;
  if (!done) {
    // Elle est déjà partie (plus de 5 minutes ont passé) : on la complète quand même, et Make est prévenu à nouveau.
    const { data: after } = await admin.from("ebook_downloads").update(answers)
      .eq("id", id).is("qualified_at", null).select(DOWNLOAD_COLUMNS).maybeSingle();
    done = after as DownloadRow | null;
    late = true;
  }
  if (!done) return json({ ok: true }); // double clic : la première requête a tout fait

  await qualifyLead(admin, done);
  background(notifyMake(admin, done, { late }));
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return json({ error: GENERIC }, 400);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    if (body.sweep === true) return await sweep(admin);
    if (body.complete !== undefined) return await complete(admin, body);

    if (!isEbook(body.ebook)) return json({ error: GENERIC }, 400);
    const ebook = body.ebook;
    const file = EBOOKS[ebook].file;
    const downloadUrl = downloadUrlOf(ebook);

    // Champ piège rempli → robot : même réponse qu'un succès, rien d'enregistré.
    if (clean(body.website, 200)) return json({ ok: true, download_url: downloadUrl, file_name: file });

    const firstName = plainText(body.first_name, 80);
    const email = clean(body.email, 160).toLowerCase();
    const company = plainText(body.company, 160);
    const phone = clean(body.phone, 40);
    const market = ["ae", "hk", "pt"].includes(clean(body.market, 4)) ? clean(body.market, 4) : "";
    if (firstName.length < 2) return json({ error: "Indique ton prénom." }, 400);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return json({ error: "Cet e-mail ne semble pas valide." }, 400);
    const { country, role, sites, revenue, recontact } = body;
    if (!isCountry(country)) return json({ error: "Choisis le pays de ton restaurant." }, 400);
    // Ancien format : toutes les réponses dans la même requête. Nouveau : le contact seul, les questions ensuite.
    const withAnswers = [role, sites, revenue, recontact].some((v) => v !== undefined && v !== null && v !== "");
    if (withAnswers && (!isRole(role) || !isSites(sites) || !isRevenue(revenue) || !isRecontact(recontact))) {
      return json({ error: ANSWERS }, 400);
    }
    const digits = intlDigits(phone, country);
    if (!digits) return json({ error: "Indique ton numéro WhatsApp ou téléphone, avec l’indicatif du pays." }, 400);

    // Limites : par connexion sur une heure, plafond global sur 24 h (garde-fou anti-abus).
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "inconnue";
    const ipHash = await sha256(`ebook-intake:${ip}`);
    const hourAgo = new Date(Date.now() - 3600_000).toISOString(), dayAgo = new Date(Date.now() - 86400_000).toISOString();
    const [{ count: perIp }, { count: perDay }] = await Promise.all([
      admin.from("ebook_downloads").select("id", { count: "exact", head: true }).eq("ip_hash", ipHash).gte("created_at", hourAgo),
      admin.from("ebook_downloads").select("id", { count: "exact", head: true }).gte("created_at", dayAgo),
    ]);
    if ((perIp ?? 0) >= MAX_PER_IP_PER_HOUR || (perDay ?? 0) >= MAX_PER_DAY) {
      // Le PDF est public : on ne bloque pas le lecteur, on n'enregistre simplement pas.
      return json({ ok: true, download_url: downloadUrl, file_name: file });
    }

    const utm: Record<string, string> = {};
    if (body.utm && typeof body.utm === "object") {
      for (const [k, v] of Object.entries(body.utm as Record<string, unknown>).slice(0, 8)) {
        if (/^utm_[a-z]{1,12}$/.test(k)) { const c = clean(v, 120); if (c) utm[k] = c; }
      }
    }

    const full = withAnswers && isRole(role) && isSites(sites) && isRevenue(revenue) && isRecontact(recontact)
      ? { role, sites, revenue, recontact } : null;
    const { score, grade } = full ? scoreLead({ country, ...full }) : scoreContactOnly(country);
    const answers = { role: full?.role ?? null, sites: full?.sites ?? null, revenue_band: full?.revenue ?? null, recontact: full?.recontact ?? null };
    const act = actionOfRow({ ...answers, grade, phone: digits });
    const title = ebookLabel(ebook);
    const leadId = await attachLead(admin, {
      email, firstName, company, phone: `+${digits}`, country, ebook, score, grade, utm, market, act,
      eventDetail: full
        ? `E-book « ${title} » téléchargé · note ${grade} (${score}/100) · rappel : ${RECONTACT[full.recontact].label}`
        : `E-book « ${title} » téléchargé · questions pas encore répondues`,
    });

    const now = new Date().toISOString();
    const { data: inserted, error: insErr } = await admin.from("ebook_downloads").insert({
      ebook, lead_id: leadId, email, first_name: firstName, company: company || null, phone: `+${digits}`,
      country, market: market || null, ...answers, score, grade, utm, ip_hash: ipHash,
      user_agent: clean(req.headers.get("user-agent"), 300) || null,
      // Contact seul : la ligne attend les réponses (ou le passage planifié) avant de partir vers Make.
      qualified_at: full ? now : null, notify_started_at: full ? now : null,
    }).select(DOWNLOAD_COLUMNS).single();
    if (insErr || !inserted) { console.error("ebook-intake insert:", insErr); return json({ ok: true, download_url: downloadUrl, file_name: file }); }
    const row = inserted as DownloadRow;

    if (full) {
      background(notifyMake(admin, row));
      return json({ ok: true, download_url: downloadUrl, file_name: file });
    }
    return json({ ok: true, download_url: downloadUrl, file_name: file, id: row.id });
  } catch (e) {
    console.error("ebook-intake:", e);
    return json({ error: GENERIC }, 500);
  }
});
