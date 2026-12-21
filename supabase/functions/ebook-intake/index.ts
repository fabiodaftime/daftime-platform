// ebook-intake — téléchargement d'un e-book depuis une landing publique (/ebook/10-chiffres, /ebook/tresorerie).
// Publique : appelée sans session ni clé (déployer avec verify_jwt = false). La sécurité repose sur :
//   - une validation stricte (listes fermées pour chaque réponse, longueurs, e-mail) ;
//   - un champ piège pour les robots et une limite d'envois par connexion (IP hachée) et par jour ;
//   - aucune donnée renvoyée au navigateur, sauf le lien du PDF (public de toute façon).
//
// Body { ebook, first_name, email, phone, country, company?, role, sites, revenue, recontact, market?, utm?,
//        website? (piège) }
//   Le numéro (WhatsApp ou téléphone) est obligatoire pour tout le monde, y compris « Non merci, juste l'e-book ».
//   → { ok, download_url, file_name }
//
// Pour chaque téléchargement :
//   1. la note du lead (grille dans _shared/ebookScore.ts, recopiée dans le Google Sheet) ;
//   2. le lead du suivi commercial, créé ou rattaché (même prospect = même fiche), avec l'action à faire ;
//   3. la ligne ebook_downloads (phase 71) ;
//   4. en tâche de fond, le webhook Make (Vault : ebook_notify_webhook), qui écrit la ligne du Google Sheet,
//      envoie l'e-book par e-mail et alerte l'équipe pour les leads A et B. Un échec n'empêche jamais le
//      téléchargement : il est noté dans ebook_downloads.notify_error.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import {
  COUNTRIES, EBOOKS, RECONTACT, ROLES, SITES, actionOf,
  intlDigits, isCountry, isEbook, isRecontact, isRevenue, isRole, isSites, revenueLabel, scoreLead,
  type Country, type Ebook,
} from "../_shared/ebookScore.ts";

const SITE = "https://www.daftime-advisory-platform.com";
const MAX_PER_IP_PER_HOUR = 8;
const MAX_PER_DAY = 600;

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

/** Date et heure de Dubaï, au format que Google Sheets reconnaît comme une date dans toutes les langues. */
function dubaiStamp(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dubai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);

/** Lien WhatsApp prêt à l'emploi pour l'équipe (message d'ouverture prérempli, modifiable avant envoi). */
function whatsappUrl(digits: string, firstName: string, ebook: Ebook): string {
  if (!digits) return "";
  const sujet = ebook === "tresorerie" ? "la trésorerie à 3 mois" : "les 10 chiffres du restaurateur";
  const text = `Bonjour ${firstName}, c'est Clément de Daftime. Tu as téléchargé notre e-book sur ${sujet} : as-tu 10 minutes cette semaine pour qu'on regarde tes chiffres ensemble ?`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/** Crée le lead du suivi commercial ou rattache ce téléchargement à la fiche existante. Ne fait jamais échouer l'envoi. */
async function attachLead(admin: SupabaseClient, d: {
  email: string; firstName: string; company: string; phone: string; country: Country; ebook: Ebook;
  score: number; grade: "A" | "B" | "C" | "D"; recontactLabel: string; utm: Record<string, string>; market: string;
  act: ReturnType<typeof actionOf>;
}): Promise<{ id: string | null; repeat: boolean }> {
  try {
    const now = new Date();
    const act = d.act;
    const nextAction = act.callWithinDays ? `${act.action} · lead ${d.grade} (${d.score}/100), e-book ${d.ebook === "tresorerie" ? "trésorerie" : "10 chiffres"}` : null;
    const nextAt = act.callWithinDays ? addDays(now, act.callWithinDays === 1 ? 0 : act.callWithinDays - 1) : null;

    const { data: found } = await admin.rpc("lead_find", { p_email: d.email, p_phone: d.phone || null });
    let id = (found as string | null) ?? null;
    let repeat = false;
    if (id) {
      const { data: cur } = await admin.from("leads").select("name, company, phone, city, next_action").eq("id", id).maybeSingle();
      const { count } = await admin.from("ebook_downloads").select("id", { count: "exact", head: true }).eq("lead_id", id);
      repeat = (count ?? 0) > 0;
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
    if (id) {
      await admin.from("lead_events").insert({
        lead_id: id, kind: "ebook",
        detail: `E-book « ${d.ebook === "tresorerie" ? "Trésorerie à 3 mois" : "Les 10 chiffres"} » téléchargé · note ${d.grade} (${d.score}/100) · rappel : ${d.recontactLabel}`,
      });
    }
    return { id, repeat };
  } catch (e) {
    console.error("ebook-intake (suivi commercial) :", e instanceof Error ? e.message : e);
    return { id: null, repeat: false };
  }
}

async function notifyMake(admin: SupabaseClient, downloadId: string, payload: Record<string, unknown>) {
  let hook = Deno.env.get("EBOOK_NOTIFY_WEBHOOK") ?? "";
  if (!hook) {
    const { data } = await admin.rpc("ebook_notify_webhook");
    hook = typeof data === "string" ? data : "";
  }
  if (!hook) {
    await admin.from("ebook_downloads").update({ notify_error: "webhook non configuré" }).eq("id", downloadId);
    return;
  }
  let error: string | null = null;
  try {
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
    .eq("id", downloadId);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== "object") return json({ error: GENERIC }, 400);
    if (!isEbook(body.ebook)) return json({ error: GENERIC }, 400);
    const ebook = body.ebook;
    const file = EBOOKS[ebook].file;
    const downloadUrl = `${SITE}/ebooks/${file}`;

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
    if (!isCountry(country) || !isRole(role) || !isSites(sites) || !isRevenue(revenue) || !isRecontact(recontact)) {
      return json({ error: "Réponds aux questions du formulaire, ça prend 10 secondes." }, 400);
    }
    const digits = intlDigits(phone, country);
    if (!digits) return json({ error: "Indique ton numéro WhatsApp ou téléphone, avec l’indicatif du pays." }, 400);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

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

    const { score, grade, detail } = scoreLead({ country, role, sites, revenue, recontact });
    const act = actionOf(grade, recontact, Boolean(digits));
    const lead = await attachLead(admin, {
      email, firstName, company, phone: digits ? `+${digits}` : "", country, ebook, score, grade,
      recontactLabel: RECONTACT[recontact].label, utm, market, act,
    });

    const now = new Date();
    const { data: row, error: insErr } = await admin.from("ebook_downloads").insert({
      ebook, lead_id: lead.id, email, first_name: firstName, company: company || null, phone: digits ? `+${digits}` : null,
      country, market: market || null, role, sites, revenue_band: revenue, recontact, score, grade, utm, ip_hash: ipHash,
      user_agent: clean(req.headers.get("user-agent"), 300) || null,
    }).select("id, created_at").single();
    if (insErr || !row) { console.error("ebook-intake insert:", insErr); return json({ ok: true, download_url: downloadUrl, file_name: file }); }

    const source = [utm.utm_source, utm.utm_content ? `pub ${utm.utm_content}` : "", market ? `lien ${market}` : ""].filter(Boolean).join(" · ") || "direct";
    background(notifyMake(admin, row.id, {
      type: "ebook_download",
      id: row.id,
      created_at: row.created_at,
      date_dubai: dubaiStamp(now),
      ebook,
      ebook_label: ebook === "tresorerie" ? "Trésorerie à 3 mois" : "Les 10 chiffres",
      ebook_title: EBOOKS[ebook].title,
      download_url: downloadUrl,
      first_name: firstName,
      email,
      company,
      phone: digits ? `+${digits}` : "",
      whatsapp_url: whatsappUrl(digits, firstName, ebook),
      country,
      country_label: COUNTRIES[country].label,
      role_label: ROLES[role].label,
      sites_label: SITES[sites].label,
      revenue_label: revenueLabel(country, revenue),
      recontact,
      recontact_label: RECONTACT[recontact].label,
      score,
      grade,
      score_detail: `Rappel ${detail.rappel} · CA ${detail.ca} · Rôle ${detail.role} · Établissements ${detail.etablissements} · Pays ${detail.pays}`,
      action: act.action,
      status: act.status,
      alert: grade === "A" || grade === "B",
      repeat: lead.repeat,
      source,
      utm_campaign: utm.utm_campaign ?? "",
      utm_content: utm.utm_content ?? "",
      lead_id: lead.id ?? "",
      crm_url: `${SITE}/?view=commercial`,
    }));

    return json({ ok: true, download_url: downloadUrl, file_name: file });
  } catch (e) {
    console.error("ebook-intake:", e);
    return json({ error: GENERIC }, 500);
  }
});
