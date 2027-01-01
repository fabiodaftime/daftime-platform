// prospect-analysis — page publique /analyse/<jeton> d'un restaurant prospecté (tunnel « Prospection », phase 93).
// Publique (verify_jwt = false) : le patron n'a pas de compte. La sécurité repose sur le jeton de sa page
// (prospects.token, 32 à 64 caractères tirés au hasard) : il ne donne accès qu'à SA fiche, et seulement à ce que
// `toPublic` en rend (jamais l'e-mail, le téléphone, les notes internes ni le jeton).
//
// Toutes les requêtes : POST JSON { action, token, ... } (et OPTIONS pour CORS).
//   Jeton mal formé, inconnu, ou fiche écartée → 404 { ok: false, error: "Lien invalide ou expiré." }
//   Lien expiré (expires_at passé)             → 410 { ok: false, expired: true, error: "Ce lien a expiré." }
//   Action inconnue                            → 400 { ok: false, error }
//
// Actions :
//   info              → { ok, preview, prospect }   la fiche publique (toPublic)
//   seen              → { ok }                      première ouverture : opened_at, un événement « ouverture »
//   adjust            { covers?, ticket?, rent?, staff? } → { ok, adjusted }   chiffres du patron, fusionnés avec
//                       ceux déjà saisis (les nouveaux l'emportent) ; adjusted_at, événement « ajustement »
//   book              → { ok }                      premier clic vers la prise de rendez-vous : booking_clicked_at,
//                       événement « clic_rdv ». Le rendez-vous lui-même arrive par la chaîne cal.com existante.
//   callback          { phone, email?, moment? } → { ok }   demande de rappel : callback_requested_at,
//                       callback_phone, demande à traiter (handled_at vidé), événement « rappel_demande », lead
//   deposit-start     { files: [{ name, size, type }] } → { ok, uploads: [{ name, path, signedUrl, token }] }
//                       une adresse de dépôt signée par fichier, vers le bucket privé, à un chemin choisi ici
//   deposit-complete  { paths: string[], email? } → { ok }  fichiers vérifiés dans le bucket : deposit_at, demande à
//                       traiter, événement « depot », lead
//   stop              { confirm: true } → { ok }    ne veut plus rien recevoir : statut stop, unsubscribed_at,
//                       événement « stop »
//
// Règle « en ligne » : une fiche est en ligne dès que l'équipe l'a validée (statut autre que « a_valider »), ou
// qu'elle porte une date d'envoi ou de remise papier. La validation suffit : une feuille imprimée peut être
// scannée par le patron avant que la remise soit notée dans l'onglet. Tant que la fiche n'est pas en ligne, ou
// quand la page est ouverte par l'équipe depuis l'onglet (apercu: true), chaque action répond comme d'habitude
// mais N'ÉCRIT RIEN (ni colonne, ni événement, ni lead), et `info` rend preview: true. Seule exception visible : deposit-start rend
// de vraies adresses de dépôt (pour essayer le dépôt jusqu'au bout) ; un fichier d'essai reste alors dans le
// bucket, sans aucune trace dans la fiche.
//
// Règle de la campagne « pas d'appel avant que le patron l'ait demandé » : un lead du suivi commercial n'est créé
// (ou rattaché : même prospect = même fiche, lead_find) que sur une demande de rappel ou un dépôt de Z, jamais sur
// une ouverture, un chiffre ajusté ou un clic. leads.email est obligatoire : sans e-mail connu (ni sur la fiche, ni
// dans le formulaire de rappel), aucun lead n'est créé ; la demande reste visible dans l'onglet Prospection et la
// requête n'échoue pas.
//
// Garde-fous (la page est publique) : 40 ajustements, 5 demandes de rappel et 10 dépôts enregistrés au plus par
// fiche et par 24 h (au-delà : même réponse, rien d'écrit) ; 5 fichiers par envoi, 25 Mo chacun, 30 fichiers au plus
// dans le dossier d'une fiche ; le navigateur ne lit ni ne liste aucun fichier.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/supabaseClients.ts";
import { firstContactDay } from "../_shared/leadFollowUp.ts";
import {
  cleanAdjusted, isExpired, MARKET_LABEL, PROSPECT_TOKEN_RE, toPublic,
  type ProspectAdjusted, type ProspectRow,
} from "../_shared/prospects.ts";

const BUCKET = "prospect-uploads"; // bucket privé des dépôts de prospects (phase 46)
const MAX_FILES = 5;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FILES_PER_PROSPECT = 30;
const EXTENSIONS = new Set(["pdf", "jpg", "jpeg", "png", "webp", "heic", "csv", "xls", "xlsx"]);
const MAX_ADJUST_PER_DAY = 40;
const MAX_CALLBACK_PER_DAY = 5;
const MAX_DEPOSIT_PER_DAY = 10;
const MAX_PDF_PER_DAY = 5;

const INVALID = "Lien invalide ou expiré.";
const EXPIRED = "Ce lien a expiré.";
const UNAVAILABLE = "Votre page est indisponible pour le moment. Réessayez dans une minute.";

type Body = Record<string, unknown>;
const fail = (error: string, status = 400, extra: Body = {}) => json({ ok: false, ...extra, error }, status);
// eslint-disable-next-line no-control-regex -- caractères de contrôle retirés des champs libres
const clean = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max) : "");
const extOf = (name: string) => (name.includes(".") ? name.split(".").pop()!.toLowerCase() : "");
/** Nom de fichier sûr pour un chemin de stockage : ASCII, sans séparateur, extension conservée. */
function safeName(name: string): string {
  const ext = extOf(name);
  const base = name.slice(0, name.length - (ext ? ext.length + 1 : 0))
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+|[._]+$/g, "").slice(0, 80) || "document";
  return ext ? `${base}.${ext}` : base;
}
/** Nom lisible d'un fichier déposé : le nom rangé, sans son horodatage. */
const shownName = (stored: string) => stored.replace(/^\d+-/, "");

async function logEvent(admin: SupabaseClient, prospectId: string, kind: string, detail: Body | null = null) {
  const { error } = await admin.from("prospect_events").insert({ prospect_id: prospectId, kind, detail, author_id: null });
  if (error) console.error(`prospect-analysis (événement ${kind}) :`, error.message);
}

/** Nombre d'événements de cette nature sur la fiche depuis 24 h (garde-fou d'une page publique). */
async function recentEvents(admin: SupabaseClient, prospectId: string, kind: string): Promise<number> {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count } = await admin.from("prospect_events").select("id", { count: "exact", head: true })
    .eq("prospect_id", prospectId).eq("kind", kind).gte("created_at", since);
  return count ?? 0;
}

/**
 * Crée le lead du suivi commercial ou rattache la demande à la fiche existante (même règle que ebook-intake :
 * e-mail, adresse déjà rattachée, puis téléphone). Une fiche existante garde son origine ; seuls ses champs vides
 * sont remplis. Ne fait jamais échouer la requête du patron. Rend l'id du lead, ou null (pas d'e-mail, ou échec).
 */
async function attachLead(admin: SupabaseClient, p: ProspectRow, d: {
  email: string; phone: string; nextAction: string; eventDetail: string; preferGiven?: boolean;
}): Promise<string | null> {
  try {
    // L'adresse de la fiche prime, sauf quand le patron vient de donner la sienne pour recevoir quelque chose.
    const email = (d.preferGiven ? d.email || clean(p.email, 160) : clean(p.email, 160) || d.email).toLowerCase();
    const phone = d.phone || clean(p.callback_phone, 40) || clean(p.phone, 40);
    const now = new Date();

    let id: string | null = null;
    if (p.lead_id) {
      const { data: own } = await admin.from("leads").select("id").eq("id", p.lead_id).maybeSingle();
      id = own?.id ?? null;
    }
    if (!id) {
      if (!email) return null; // leads.email est obligatoire : la demande reste dans l'onglet Prospection
      const { data: found } = await admin.rpc("lead_find", { p_email: email, p_phone: phone || null });
      id = (found as string | null) ?? null;
    }

    if (id) {
      const { data: cur } = await admin.from("leads").select("name, company, phone, city, next_action").eq("id", id).maybeSingle();
      const patch: Body = { last_event_at: now.toISOString() };
      if (cur && !cur.name && p.owner_name) patch.name = p.owner_name;
      if (cur && !cur.company && p.restaurant) patch.company = p.restaurant;
      if (cur && !cur.phone && phone) patch.phone = phone;
      if (cur && !cur.city && p.city) patch.city = p.city;
      if (cur && !cur.next_action) { patch.next_action = d.nextAction; patch.next_action_at = firstContactDay(now); }
      await admin.from("leads").update(patch).eq("id", id);
    } else {
      const row = {
        email, name: p.owner_name || null, company: p.restaurant || null, phone: phone || null, kind: "Restaurant",
        city: p.city || null, source: "prospection", origin: `prospection-${p.market}`, stage: "nouveau",
        next_action: d.nextAction, next_action_at: firstContactDay(now),
      };
      const { data: created, error } = await admin.from("leads").insert(row).select("id").single();
      if (error) {
        // Créé entre-temps par un autre appel (un seul lead par e-mail) : on se rattache à lui.
        const { data: again } = await admin.rpc("lead_find", { p_email: email, p_phone: phone || null });
        if (!again) throw error;
        id = again as string;
        await admin.from("leads").update({ last_event_at: now.toISOString() }).eq("id", id);
      } else id = created?.id ?? null;
    }
    if (id) await admin.from("lead_events").insert({ lead_id: id, kind: "prospection", detail: d.eventDetail });
    return id;
  } catch (e) {
    console.error("prospect-analysis (suivi commercial) :", e instanceof Error ? e.message : e);
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return fail("Méthode non autorisée.", 405);

  try {
    const body = (await req.json().catch(() => null)) as Body | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail(INVALID, 400);
    const token = typeof body.token === "string" ? body.token : "";
    if (!PROSPECT_TOKEN_RE.test(token)) return fail(INVALID, 404);

    const admin = serviceClient();
    const { data, error: readError } = await admin.from("prospects").select("*").eq("token", token).maybeSingle();
    if (readError) throw readError;
    const p = data as ProspectRow | null;
    // Écartée par l'équipe, ou fermée par le patron (« ne plus rien recevoir ») : la page n'existe plus.
    if (!p || p.status === "ecarte" || p.status === "stop") return fail(INVALID, 404);
    if (isExpired(p)) return fail(EXPIRED, 410, { expired: true });

    // En ligne : validée, envoyée ou remise en main propre, et pas ouverte en aperçu par l'équipe.
    const live = (p.status !== "a_valider" || !!p.sent_at || !!p.paper_given_at) && body.apercu !== true;
    const now = new Date().toISOString();
    const action = typeof body.action === "string" ? body.action : "";
    const place = `${p.restaurant}, ${p.city || MARKET_LABEL[p.market] || p.market}`;

    // ───────────────────────────────────────────────────────────────── info ──
    if (action === "info") return json({ ok: true, preview: !live, prospect: toPublic(p) });

    // ───────────────────────────────────────────────────────────────── seen ──
    if (action === "seen") {
      if (live && !p.opened_at) {
        // Condition dans la requête : deux ouvertures simultanées ne donnent qu'un événement.
        const { data: first, error } = await admin.from("prospects").update({ opened_at: now }).eq("id", p.id).is("opened_at", null).select("id");
        if (error) throw error;
        if (first?.length) await logEvent(admin, p.id, "ouverture");
      }
      return json({ ok: true });
    }

    // ─────────────────────────────────────────────────────────────── adjust ──
    if (action === "adjust") {
      const cleaned = cleanAdjusted(body);
      if (!cleaned.ok) return fail(cleaned.error, 400);
      const adjusted: ProspectAdjusted = { ...(p.adjusted ?? {}), ...cleaned.value };
      if (live && (await recentEvents(admin, p.id, "ajustement")) < MAX_ADJUST_PER_DAY) {
        const { error } = await admin.from("prospects").update({ adjusted, adjusted_at: now, opened_at: p.opened_at ?? now }).eq("id", p.id);
        if (error) throw error;
        await logEvent(admin, p.id, "ajustement", { ...cleaned.value });
      }
      return json({ ok: true, adjusted });
    }

    // ───────────────────────────────────────────────────────────────── book ──
    if (action === "book") {
      if (live && !p.booking_clicked_at) {
        const { data: first, error } = await admin.from("prospects").update({ booking_clicked_at: now }).eq("id", p.id).is("booking_clicked_at", null).select("id");
        if (error) throw error;
        if (first?.length) await logEvent(admin, p.id, "clic_rdv");
      }
      return json({ ok: true });
    }

    // ───────────────────────────────────────────────────────────── callback ──
    if (action === "callback") {
      const phone = typeof body.phone === "string" ? body.phone.trim() : "";
      if (phone.length < 7 || phone.length > 20 || !/^[0-9 +().-]+$/.test(phone) || phone.replace(/\D/g, "").length < 6) {
        return fail("Indiquez votre numéro de téléphone, avec l’indicatif du pays.", 400);
      }
      const email = clean(body.email, 160).toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail("Cet e-mail ne semble pas valide.", 400);
      const moment = clean(body.moment, 120);
      if (live && (await recentEvents(admin, p.id, "rappel_demande")) < MAX_CALLBACK_PER_DAY) {
        const { error } = await admin.from("prospects")
          .update({ callback_requested_at: now, callback_phone: phone, handled_at: null, handled_by: null }).eq("id", p.id);
        if (error) throw error;
        await logEvent(admin, p.id, "rappel_demande", { phone, ...(email ? { email } : {}), ...(moment ? { moment } : {}) });
        const leadId = await attachLead(admin, p, {
          email, phone,
          nextAction: "Rappeler : a demandé à être rappelé depuis son analyse",
          eventDetail: `A demandé à être rappelé depuis son analyse (${place}) · ${phone}${moment ? ` · ${moment}` : ""}`,
        });
        if (leadId && leadId !== p.lead_id) await admin.from("prospects").update({ lead_id: leadId }).eq("id", p.id);
      }
      return json({ ok: true });
    }

    // ────────────────────────────────────────────────────────────────── pdf ──
    // Le pas léger : il laisse son e-mail et télécharge son analyse en PDF (fabriqué dans son navigateur).
    if (action === "pdf") {
      const email = clean(body.email, 160).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return fail("Cet e-mail ne semble pas valide.", 400);
      if (live && (await recentEvents(admin, p.id, "pdf_demande")) < MAX_PDF_PER_DAY) {
        const { error } = await admin.from("prospects").update({ pdf_requested_at: now, pdf_email: email }).eq("id", p.id);
        if (error) throw error;
        await logEvent(admin, p.id, "pdf_demande", { email });
        const leadId = await attachLead(admin, p, {
          email, phone: "", preferGiven: true,
          nextAction: "Relancer pour son Z : a téléchargé son analyse en PDF",
          eventDetail: `A téléchargé son analyse en PDF (${place})`,
        });
        if (leadId && leadId !== p.lead_id) await admin.from("prospects").update({ lead_id: leadId }).eq("id", p.id);
      }
      return json({ ok: true });
    }

    // ──────────────────────────────────────────────────────── deposit-start ──
    const folder = `prospection/${p.id}`;
    if (action === "deposit-start") {
      const raw = Array.isArray(body.files) ? (body.files as Body[]) : [];
      if (!raw.length || raw.length > MAX_FILES) return fail(`Entre 1 et ${MAX_FILES} fichiers par envoi.`, 400);
      const names: string[] = [];
      for (const f of raw) {
        const name = clean(f?.name, 180), size = Number(f?.size);
        if (!name || !EXTENSIONS.has(extOf(name))) return fail(`« ${name || "fichier"} » : format non accepté (PDF, photo, CSV ou Excel).`, 400);
        if (!Number.isFinite(size) || size <= 0 || size > MAX_FILE_BYTES) return fail(`« ${name} » dépasse 25 Mo.`, 400);
        names.push(name);
      }
      const { data: present } = await admin.storage.from(BUCKET).list(folder, { limit: 1000 });
      if ((present?.length ?? 0) + names.length > MAX_FILES_PER_PROSPECT) {
        return fail("Vous avez déjà déposé beaucoup de fichiers. Écrivez-nous si vous voulez en envoyer d’autres.", 429);
      }
      const stamp = Date.now();
      const uploads: { name: string; path: string; signedUrl: string; token: string }[] = [];
      for (let i = 0; i < names.length; i++) {
        // Horodatage décalé d'une milliseconde par fichier : deux fichiers du même nom ne s'écrasent pas.
        const path = `${folder}/${stamp + i}-${safeName(names[i])}`;
        const { data: signed, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path);
        if (error || !signed?.signedUrl) {
          console.error("prospect-analysis (adresse de dépôt) :", error?.message);
          return fail("Le dépôt est indisponible pour le moment. Réessayez dans une minute.", 500);
        }
        uploads.push({ name: names[i], path, signedUrl: signed.signedUrl, token: signed.token });
      }
      return json({ ok: true, uploads });
    }

    // ───────────────────────────────────────────────────── deposit-complete ──
    if (action === "deposit-complete") {
      const paths = Array.isArray(body.paths) ? (body.paths as unknown[]) : [];
      if (!paths.length || paths.length > MAX_FILES) return fail(`Entre 1 et ${MAX_FILES} fichiers par envoi.`, 400);
      // On ne croit pas le navigateur sur parole : seuls comptent les fichiers de CETTE fiche réellement présents.
      const { data: objects } = await admin.storage.from(BUCKET).list(folder, { limit: 1000 });
      const present = new Set((objects ?? []).map((o) => o.name));
      const stored: string[] = [];
      for (const raw of paths) {
        const path = typeof raw === "string" ? raw : "";
        const name = path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : "";
        if (!name || name.includes("/") || !present.has(name)) return fail("Le dépôt n’a pas abouti. Renvoyez vos fichiers.", 400);
        if (!stored.includes(name)) stored.push(name);
      }
      // Fiche sans e-mail (remise papier) : le patron dit où lui envoyer son premier jet.
      const depositEmail = clean(body.email, 160).toLowerCase();
      if (depositEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(depositEmail)) return fail("Cet e-mail ne semble pas valide.", 400);
      if (live && (await recentEvents(admin, p.id, "depot")) < MAX_DEPOSIT_PER_DAY) {
        const { error } = await admin.from("prospects").update({ deposit_at: now, handled_at: null, handled_by: null }).eq("id", p.id);
        if (error) throw error;
        const files = stored.map(shownName);
        await logEvent(admin, p.id, "depot", { files, paths: stored.map((n) => `${folder}/${n}`), ...(depositEmail ? { email: depositEmail } : {}) });
        const leadId = await attachLead(admin, p, {
          email: depositEmail, phone: "",
          nextAction: "Lancer le premier jet : Z déposé depuis son analyse",
          eventDetail: `A déposé son Z depuis son analyse (${place}) · ${files.length} fichier(s) : ${files.join(", ")}`.slice(0, 500),
        });
        if (leadId && leadId !== p.lead_id) await admin.from("prospects").update({ lead_id: leadId }).eq("id", p.id);
      }
      return json({ ok: true });
    }

    // ───────────────────────────────────────────────────────────────── stop ──
    if (action === "stop") {
      if (body.confirm !== true) return fail("Confirmez que vous ne voulez plus rien recevoir.", 400);
      if (live && p.status !== "stop") {
        const { error } = await admin.from("prospects").update({ status: "stop", unsubscribed_at: now }).eq("id", p.id);
        if (error) throw error;
        await logEvent(admin, p.id, "stop");
      }
      return json({ ok: true });
    }

    return fail("Action inconnue.", 400);
  } catch (e) {
    console.error("prospect-analysis :", e instanceof Error ? e.message : e);
    return fail(UNAVAILABLE, 500);
  }
});
