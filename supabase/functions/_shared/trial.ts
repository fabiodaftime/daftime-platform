// Dossier essai d'un prospect (phase 58) : le dossier où l'on prépare son dashboard test, créé dès qu'on a sa data.
//
// ensureTrial(lead) est sûr à rappeler (bouton de l'équipe, nouveau dépôt du même prospect) :
//   1. le dossier : créé une seule fois (catégorie « essai »), nommé d'après l'établissement, secteur / implantation /
//      devise déduits de ce que le prospect a déclaré ; le lead pointe dessus (leads.client_id) ;
//   2. les fichiers déposés sur la landing (bucket privé prospect-uploads) sont recopiés dans le dossier, au mois du
//      dashboard test (dernier mois clos), comme si l'équipe les avait déposés ; un fichier déjà présent n'est pas recopié ;
//   3. les calls déjà reçus avec ce prospect (lead connu, ou un de ses e-mails parmi les invités) et restés « à classer »
//      rejoignent le dossier et sont analysés : le premier nourrit le contexte du client. Les suivants s'y rattachent
//      seuls (matchCall suit leads.client_id).

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { analyzeInBackground, kindFor } from "./callAnalysis.ts";
import { activitySlugFor, freeSlug, leadEmails, placeFor, safeFileName, slugify, trialName, trialPeriod } from "./trialRules.ts";
import { clientTimeZone } from "./clientZone.ts";

type Row = Record<string, unknown>;
type FileMeta = { name: string; path: string; size?: number; type?: string; uploaded?: boolean };

export type TrialResult = { client_id: string; name: string; created: boolean; files: number; calls: number };

const LEAD_COLUMNS = "id, name, company, email, alt_emails, kind, city, origin, submission_id, client_id, advisor_id";

export async function ensureTrial(admin: SupabaseClient, leadId: string, opts: { by?: string | null } = {}): Promise<TrialResult> {
  const { data: lead, error } = await admin.from("leads").select(LEAD_COLUMNS).eq("id", leadId).maybeSingle();
  if (error) throw error;
  if (!lead) throw new Error("prospect introuvable");
  const emails = leadEmails(lead);

  // Ses envois de documents : celui rattaché au lead, et tout autre envoi fait avec une de ses adresses.
  const subs = new Map<string, Row>();
  const cols = "id, establishment, kind, city, email, files, created_at, status";
  if (lead.submission_id) {
    const { data } = await admin.from("prospect_submissions").select(cols).eq("id", lead.submission_id).maybeSingle();
    if (data) subs.set(String(data.id), data);
  }
  if (emails.length) {
    const { data } = await admin.from("prospect_submissions").select(cols).in("email", emails).limit(20);
    for (const s of (data ?? []) as Row[]) subs.set(String(s.id), s);
  }
  const received = [...subs.values()].filter((s) => s.status !== "pending")
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const latest = received[received.length - 1];

  // ── 1. le dossier
  let clientId: string | null = lead.client_id ? String(lead.client_id) : null;
  let name = "";
  let created = false;
  if (clientId) {
    const { data: c } = await admin.from("clients").select("id, name").eq("id", clientId).maybeSingle();
    if (c) name = String(c.name); else clientId = null;
  }
  if (!clientId) {
    name = trialName(lead, latest?.establishment as string | null);
    const base = slugify(name) || "prospect";
    const { data: same } = await admin.from("clients").select("slug").like("slug", `${base}%`).limit(200);
    const slug = freeSlug(base, ((same ?? []) as Row[]).map((r) => String(r.slug)));
    const actSlug = activitySlugFor((lead.kind ?? latest?.kind) as string | null, lead.origin as string | null);
    const { data: act } = actSlug ? await admin.from("activity_types").select("id").eq("slug", actSlug).maybeSingle() : { data: null };
    const place = placeFor((lead.city ?? latest?.city) as string | null);
    const { data: c, error: insErr } = await admin.from("clients").insert({
      name, slug, category: "essai", activity_type_id: act?.id ?? null, advisor_id: lead.advisor_id ?? null,
      // Ville reconnue : pays, devise et fuseau du pays. Sinon devise et fuseau restent vides (plus d'euro par défaut,
      // audit C21) : le cockpit le signale et la lecture du mois attend que l'équipe choisisse la devise.
      ...(place ? { location: place.location, currency: place.currency, timezone: clientTimeZone({ location: place.location }) } : {}),
    }).select("id").single();
    if (insErr) throw insErr;
    // Un seul dossier par prospect, même si deux demandes se croisent : le premier lien posé gagne.
    const { data: linked } = await admin.from("leads").update({ client_id: c.id }).eq("id", lead.id).is("client_id", null).select("id");
    if (linked?.length) {
      clientId = String(c.id);
      created = true;
      await admin.from("lead_events").insert({ lead_id: lead.id, kind: "dossier", detail: `Dossier essai créé : ${name}`, author_id: opts.by ?? null });
    } else {
      await admin.from("clients").delete().eq("id", c.id);
      const { data: again } = await admin.from("leads").select("client_id").eq("id", lead.id).maybeSingle();
      if (!again?.client_id) throw new Error("dossier du prospect introuvable");
      clientId = String(again.client_id);
    }
  }
  const client_id = clientId!;

  // ── 2. les fichiers déposés
  let files = 0;
  const { data: have } = await admin.from("files").select("original_name").eq("client_id", client_id);
  const present = new Set(((have ?? []) as Row[]).map((f) => String(f.original_name ?? "")));
  const period = trialPeriod();
  for (const s of received) {
    for (const f of ((s.files as FileMeta[]) ?? [])) {
      if (!f?.uploaded || !f.path || present.has(f.name)) continue;
      const dl = await admin.storage.from("prospect-uploads").download(f.path);
      if (dl.error || !dl.data) { console.warn("dossier essai : fichier illisible", f.path, dl.error?.message); continue; }
      const dest = `${client_id}/${period}/${safeFileName(f.name)}`;
      const up = await admin.storage.from("client-files").upload(dest, dl.data, { upsert: true, contentType: f.type || undefined });
      if (up.error) { console.warn("dossier essai : copie impossible", dest, up.error.message); continue; }
      const { error: fe } = await admin.from("files").insert({ client_id, period, original_name: f.name, storage_path: dest, status: "uploaded", uploaded_by: null });
      if (fe) { console.warn("dossier essai : fichier non inscrit", dest, fe.message); continue; }
      present.add(f.name);
      files++;
    }
  }

  // ── 3. les calls déjà reçus avec ce prospect
  let calls = 0;
  const { data: waiting } = await admin.from("client_calls").select("id, title, lead_id, match_by, analysis")
    .is("client_id", null).eq("status", "a_classer").order("started_at", { ascending: true }).limit(500);
  for (const c of (waiting ?? []) as Row[]) {
    const invited = (((c.analysis as Row | null)?.emails as string[] | undefined) ?? []).map((e) => e.toLowerCase());
    const byLead = c.lead_id === lead.id;
    if (!byLead && !invited.some((e) => emails.includes(e))) continue;
    const kind = await kindFor(admin, client_id, String(c.title ?? ""), String(c.id));
    const { error: ce } = await admin.from("client_calls").update({
      client_id, lead_id: lead.id, kind, match_by: byLead && c.match_by ? c.match_by : "email", status: "en_attente", updated_at: new Date().toISOString(),
    }).eq("id", c.id).is("client_id", null);
    if (ce) { console.warn("dossier essai : call non rattaché", c.id, ce.message); continue; }
    analyzeInBackground(admin, String(c.id));
    calls++;
  }

  return { client_id, name, created, files, calls };
}

/** Après un dépôt de documents sur la landing : dossier essai du prospect, s'il a envoyé au moins un fichier. */
export async function ensureTrialForSubmission(admin: SupabaseClient, submissionId: string): Promise<TrialResult | null> {
  const { data: sub } = await admin.from("prospect_submissions").select("id, email, files").eq("id", submissionId).maybeSingle();
  if (!sub || !((sub.files as FileMeta[]) ?? []).some((f) => f.uploaded)) return null;
  // Le lead vient d'être créé ou mis à jour par le trigger lead_from_submission.
  let { data: lead } = await admin.from("leads").select("id").eq("submission_id", submissionId).maybeSingle();
  if (!lead && sub.email) ({ data: lead } = await admin.from("leads").select("id").eq("email", String(sub.email).trim().toLowerCase()).maybeSingle());
  if (!lead) return null;
  return ensureTrial(admin, String(lead.id));
}
