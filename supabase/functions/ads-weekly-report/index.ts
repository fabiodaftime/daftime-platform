// ads-weekly-report — le point pubs du vendredi (demande de Fabio, 30 déc. 2026).
//
// Relève d'abord Meta (sinon les chiffres dateraient de la dernière ouverture de l'écran Publicités), puis envoie par
// Brevo le point des 7 derniers jours complets. Contenu et règles testés : _shared/adsReport.ts. Destinataire et
// interrupteur : table ads_report_settings. Expéditeur : celui de mail_settings, sans dépendre de l'interrupteur des séquences.
//
// Une seule porte : la tâche planifiée (en-tête `x-report-token`, comparé à son SHA-256 dans integration_tokens, name =
// 'ads-weekly-report'). Trois passages le vendredi (8 h, 8 h 20, 8 h 40 à Dubaï) : un seul mail, les deux autres ne
// servent qu'à rattraper un échec.
//   POST { dry: true } → rend le mail sans relever Meta, ni rien envoyer ou noter.

import { corsHeaders, json } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/supabaseClients.ts";
import { buildAdsReport, renderAdsReport, reportRanges, type ReportLead, type ReportReach } from "../_shared/adsReport.ts";
import { STAGE_LABEL, type Stage } from "../_shared/ebookSheetSync.ts";
import { dubaiDay, isLate, type FollowUpLead } from "../_shared/leadFollowUp.ts";
import type { InsightRow } from "../_shared/metaAds.ts";
import { loadAccount, sync, type Account } from "../_shared/metaAdsSync.ts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

type Db = ReturnType<typeof serviceClient>;

// Lecture complète, par pages de 1 000 (la limite de l'API) : un historique qui grossit ne doit pas fausser le compte.
// deno-lint-ignore no-explicit-any
type Row = any; // eslint-disable-line @typescript-eslint/no-explicit-any -- lignes non typées, comme le client Supabase ici
async function readAll(page: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { message: string } | null }>): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error || !data) throw new Error(error?.message ?? "lecture vide");
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

async function compose(db: Db, account: Account, firstName: string, now: Date, stale: string | null) {
  const today = dubaiDay(now), { month } = reportRanges(today);
  const [insights, reach, leads, events, downloads] = await Promise.all([
    readAll((a, b) => db.from("ad_insight_daily").select("day, campaign_id, campaign_name, adset_id, adset_name, ad_id, ad_name, objective, spend, impressions, clicks, link_clicks, actions, currency")
      .eq("account_id", account.id).gte("day", month.since).lte("day", month.until).order("day").order("ad_id").range(a, b)),
    readAll((a, b) => db.from("ad_reach_snapshot").select("level, entity_id, window_days, until, frequency").eq("account_id", account.id).gte("until", month.since).order("id").range(a, b)),
    readAll((a, b) => db.from("leads").select("id, name, company, city, created_at, origin, stage, utm, last_contact_at, awaiting_reply, next_action, next_action_at, booking_start, booking_status").order("id").range(a, b)),
    readAll((a, b) => db.from("lead_events").select("lead_id, created_at, kind, detail").in("kind", ["rdv_pris", "etape"]).order("created_at").order("id").range(a, b)),
    readAll((a, b) => db.from("ebook_downloads").select("lead_id, grade, created_at").order("created_at").order("id").range(a, b)),
  ]);
  const rows = insights.map((r) => ({ ...r, spend: Number(r.spend) || 0, actions: r.actions ?? {} })) as InsightRow[];
  // Premier rendez-vous connu de chaque lead : réservation reçue, ou passage à « RDV pris ».
  const booked = new Map<string, string>(), grade = new Map<string, string>();
  for (const e of events) if (!booked.has(e.lead_id) && (e.kind === "rdv_pris" || String(e.detail ?? "").includes("→ RDV pris"))) booked.set(e.lead_id, e.created_at);
  for (const d of downloads) if (d.lead_id && !grade.has(d.lead_id)) grade.set(d.lead_id, d.grade);
  const report = buildAdsReport({
    today, currency: account.currency ?? "AED", rows, stale, late: leads.filter((l) => isLate(l as FollowUpLead, now)).length,
    reach: reach.map((r) => ({ ...r, frequency: r.frequency == null ? null : Number(r.frequency) })) as ReportReach[],
    leads: leads.map((l) => ({ ...l, stage_label: STAGE_LABEL[l.stage as Stage] ?? l.stage, grade: grade.get(l.id) ?? null, booked_at: booked.get(l.id) ?? null })) as ReportLead[],
  });
  return { report, mail: renderAdsReport(report, firstName), lus: leads.length };
}

async function run(db: Db, dry: boolean) {
  const now = new Date(), day = dubaiDay(now);
  const { data: s, error: se } = await db.from("ads_report_settings").select("enabled, to_email, first_name").eq("id", 1).maybeSingle();
  if (se || !s?.to_email) return { ok: false, error: se?.message ?? "destinataire absent" };
  if (dry) {
    const account = await loadAccount(db, "advisory");
    if (!account) return { ok: false, error: "compte publicitaire absent" };
    const { mail, lus } = await compose(db, account, s.first_name, now, null);
    return { ok: true, dry: true, leads_lus: lus, ...mail };
  }
  if (!s.enabled) return { ok: true, skipped: "coupe" };

  // Un mail par vendredi : la ligne du jour se réserve avant l'envoi. Un échec se rejoue au passage suivant.
  const { data: first } = await db.from("ads_report_sends").insert({ day, status: "en_cours" }).select("day").maybeSingle();
  if (!first) {
    const { data: again } = await db.from("ads_report_sends").update({ status: "en_cours" }).eq("day", day).eq("status", "echec").select("day");
    if (!again?.length) return { ok: true, skipped: "deja_envoye" };
  }
  try {
    const key = Deno.env.get("BREVO_API_KEY") ?? "";
    const { data: sender } = await db.from("mail_settings").select("sender_email, reply_to").eq("id", true).maybeSingle();
    if (!key || !sender?.sender_email) throw new Error("Brevo ou l’adresse d’expédition n’est pas réglé");
    const account = await loadAccount(db, "advisory");
    if (!account) throw new Error("compte publicitaire absent");
    // Meta muet : le point part quand même, en disant de quand datent ses chiffres.
    const got = await sync(db, account).catch((e) => ({ ok: false, reason: message(e) }));
    const stale = got.ok ? null : `Meta n'a pas répondu ce matin, les chiffres datent du ${account.last_sync_at ? dubaiDay(account.last_sync_at).split("-").reverse().join("/") : "dernier relevé"}. Relance un relevé depuis l'écran Publicités.`;
    if (!got.ok) console.error("ads-weekly-report, relevé Meta :", got.reason);
    const { report, mail } = await compose(db, account, s.first_name, now, stale);
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST", headers: { "api-key": key, "content-type": "application/json", accept: "application/json" }, signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        sender: { name: "Daftime · publicités", email: sender.sender_email }, to: [{ email: s.to_email, name: s.first_name }],
        ...(sender.reply_to ? { replyTo: { email: sender.reply_to } } : {}),
        subject: mail.subject, htmlContent: mail.html, textContent: mail.text, tags: ["pubs-vendredi"],
      }),
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`Brevo ${res.status} ${body.slice(0, 200)}`);
    await db.from("ads_report_sends").update({ status: "envoye", subject: mail.subject, spend: report.total.week.spend, leads: report.total.week.leads, booked: report.total.week.booked, error: got.ok ? null : `relevé Meta : ${got.reason}`, sent_at: new Date().toISOString() }).eq("day", day);
    return { ok: true, sent: true, releve: got.ok };
  } catch (e) {
    console.error("ads-weekly-report :", message(e));
    await db.from("ads_report_sends").update({ status: "echec", error: message(e) }).eq("day", day);
    return { ok: false, error: message(e) };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  try {
    const token = req.headers.get("x-report-token") ?? "";
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return json({ error: "Non autorisé." }, 401);
    const db = serviceClient();
    const { data: known } = await db.from("integration_tokens").select("token_sha256").eq("name", "ads-weekly-report").maybeSingle();
    if (!known?.token_sha256 || known.token_sha256 !== (await sha256(token))) return json({ error: "Non autorisé." }, 401);
    const body = await req.json().catch(() => ({}));
    return json(await run(db, body?.dry === true));
  } catch (e) {
    console.error("ads-weekly-report :", e);
    return json({ error: "Le point pubs n’a pas pu être préparé." }, 500);
  }
});
