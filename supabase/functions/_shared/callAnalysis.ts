// Calls clients (phase 57) : rattachement d'un call à son dossier et analyse de sa transcription COMPLÈTE.
//
// Analyse d'un call rattaché à un dossier, deux lectures du texte entier, en parallèle :
//   1. la fiche de contexte du client est mise à jour (même logique que « Ajouter du contexte ») ;
//   2. TOUS les retours du client sur son rapport sont relevés, avec ses mots exacts : ce qu'il aurait fait autrement,
//      ce qu'il ajouterait, une donnée qu'il voudrait voir, un chiffre qu'il conteste… Chacun devient une consigne
//      « active » appliquée à chaque génération suivante (voir feedbackGuidance), tant que l'équipe ne l'écarte pas.
//      Un nouveau retour qui contredit ou précise un ancien le remplace.
//   3. (dossier essai ou call d'onboarding, phase 61) les données dont le prospect a parlé sont comparées à la liste des
//      données attendues : l'IA PROPOSE des ajouts, précisions et « pas disponible » (client_doc_suggestions), le
//      directeur financier tranche dans le cockpit. Un échec de cette lecture n'empêche pas le reste de l'analyse.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { callAnthropicTool, MODELS } from "./anthropic.ts";
import { updateContextFromText } from "./contextDoc.ts";
import { baselineFor, baselineText, cleanSuggestions, DOC_SUGGEST_SYSTEM, DOC_SUGGEST_TOOL, wantsDocSuggestions, type RawSuggestion } from "./docSuggestions.ts";
import { chunks, FEEDBACK_CATEGORIES, guessKind, leadForSlot, matchByTitle, nameTokens, peopleInTitle, toSeconds, type CallKind } from "./calls.ts";

type Row = Record<string, unknown>;

// ───────────────────────────────────────────────────────────── rattachement ──

/** Le nom du membre de l'équipe qui a fait le call, tel qu'il peut figurer dans l'intitulé (« … between Fabio VIEIRA
 *  and … ») : il n'est pas l'interlocuteur. À défaut de nom sur son profil, le début de son adresse. */
async function hostNames(admin: SupabaseClient, userId?: string | null): Promise<string[]> {
  if (!userId) return [];
  const { data } = await admin.from("profiles").select("full_name, email").eq("id", userId).maybeSingle();
  const p = (data ?? {}) as Row;
  const name = [p.full_name, p.email].find((s) => typeof s === "string" && s.trim()) as string | undefined;
  return name ? [name.split("@")[0]] : [];
}

/** Trouve le dossier (ou à défaut le lead) d'un call : e-mail d'un invité (compte client, invitation, prospect),
 *  rendez-vous cal.com à la même heure (si l'intitulé ne nomme pas quelqu'un d'autre), prospect nommé dans l'intitulé,
 *  puis nom du dossier dans le titre. Rien de sûr : le call reste « à classer ». */
export async function matchCall(admin: SupabaseClient, call: { title?: string | null; started_at?: string | null; recorded_by?: string | null; emails?: string[] }):
  Promise<{ client_id: string | null; lead_id: string | null; match_by: string | null; candidates: string[] }> {
  const title = call.title ?? "";
  let lead: Row | null = null, by: string | null = null;

  // 0. Un invité du call est un utilisateur du portail client, a reçu une invitation, ou est un prospect connu.
  const emails = (call.emails ?? []).map((e) => e.toLowerCase()).slice(0, 20);
  if (emails.length) {
    const ids = new Set<string>();
    const { data: profs } = await admin.from("profiles").select("id").in("email", emails);
    const uids = ((profs ?? []) as Row[]).map((p) => String(p.id));
    if (uids.length) {
      const { data: roles } = await admin.from("user_roles").select("client_id").in("user_id", uids).not("client_id", "is", null);
      for (const r of (roles ?? []) as Row[]) ids.add(String(r.client_id));
    }
    const { data: inv } = await admin.from("client_invitations").select("client_id").in("email", emails);
    for (const r of (inv ?? []) as Row[]) if (r.client_id) ids.add(String(r.client_id));
    if (ids.size === 1) return { client_id: [...ids][0], lead_id: null, match_by: "email", candidates: [] };
    // Un prospect a parfois deux adresses (rendez-vous pris avec l'une, documents envoyés avec l'autre).
    const { data: leads } = await admin.from("leads").select("id, name, client_id").in("email", emails).limit(5);
    let lr = (leads ?? []) as Row[];
    if (!lr.length) {
      const { data: alt } = await admin.from("leads").select("id, name, client_id").overlaps("alt_emails", emails).limit(5);
      lr = (alt ?? []) as Row[];
    }
    if (lr.length === 1) { lead = lr[0]; by = "email"; }
    if (ids.size > 1 && !lead?.client_id) return { client_id: null, lead_id: lead ? String(lead.id) : null, match_by: lead ? by : null, candidates: [...ids].slice(0, 5) };
  }

  // 1. Rendez-vous cal.com, non annulé, qui commence à moins de 45 minutes du début de l'enregistrement.
  if (!lead && call.started_at) {
    const t = new Date(call.started_at).getTime();
    if (isFinite(t)) {
      const { data } = await admin.from("leads").select("id, name, client_id, booking_start, booking_status")
        .gte("booking_start", new Date(t - 45 * 60_000).toISOString()).lte("booking_start", new Date(t + 45 * 60_000).toISOString()).limit(20);
      const rows = (data ?? []) as Row[];
      // L'horaire seul ne suffit pas : si l'intitulé nomme l'interlocuteur, il faut que ce soit ce prospect-là
      // (leadForSlot). Plusieurs rendez-vous dans le créneau : celui que l'intitulé nomme, sinon aucun. Les rendez-vous
      // annulés sont écartés là aussi : la limite est large pour qu'ils ne prennent pas la place des autres.
      lead = rows.length ? leadForSlot(title, rows, await hostNames(admin, call.recorded_by)) : null;
      if (lead) by = "rdv";
    }
  }
  // 2. Prospect nommé dans un intitulé cal.com (« … between Fabio VIEIRA and Mohand Touazi »).
  if (!lead) {
    for (const person of peopleInTitle(title)) {
      const toks = nameTokens(person);
      if (toks.length < 2) continue;
      const { data } = await admin.from("leads").select("id, name, client_id").ilike("name", `%${toks[toks.length - 1]}%`).limit(10);
      const hit = ((data ?? []) as Row[]).filter((r) => toks.every((w) => nameTokens(String(r.name ?? "")).includes(w)));
      if (hit.length === 1) { lead = hit[0]; by = "lead"; break; }
    }
  }
  if (lead?.client_id) return { client_id: String(lead.client_id), lead_id: String(lead.id), match_by: by, candidates: [] };

  // 3. Nom d'un dossier dans le titre (« 12-03 Flo Prime Circle »), parmi les dossiers actifs.
  const { data: clients } = await admin.from("clients").select("id, name").limit(2000);
  const m = matchByTitle(title, ((clients ?? []) as Row[]).map((c) => ({ id: String(c.id), name: String(c.name ?? "") })));
  if (m.id) return { client_id: m.id, lead_id: lead ? String(lead.id) : null, match_by: "titre", candidates: [] };
  return { client_id: null, lead_id: lead ? String(lead.id) : null, match_by: lead ? by : null, candidates: m.candidates };
}

/** Type de call deviné à partir du titre et de l'historique du dossier. */
export async function kindFor(admin: SupabaseClient, client_id: string, title: string, excludeCallId?: string): Promise<CallKind> {
  let q = admin.from("client_calls").select("id", { count: "exact", head: true }).eq("client_id", client_id).neq("status", "ignore");
  if (excludeCallId) q = q.neq("id", excludeCallId);
  const { count } = await q;
  const { count: pub } = await admin.from("dashboards").select("id", { count: "exact", head: true }).eq("client_id", client_id).eq("status", "publie");
  return guessKind(title, { priorCalls: count ?? 0, hasPublished: (pub ?? 0) > 0 });
}

// ─────────────────────────────────────────────────────────────────── analyse ──

const FEEDBACK_SYSTEM = `Tu lis la transcription COMPLÈTE d'un call entre un conseiller financier (Daftime) et son client. Le conseiller produit chaque mois un rapport (dashboard) des chiffres du client.
Ta mission : relever TOUS les retours du client utiles aux PROCHAINS rapports, sans en oublier un seul. Lis la transcription du début à la fin.

À relever (chaque élément séparément, même petit, même dit en passant ou avec hésitation : « peut-être », « j'aurais bien aimé », « ce serait bien ») :
- ce que le client aurait fait autrement, trouve peu clair, trop chargé, inutile ou mal placé dans le rapport ;
- ce qu'il voudrait AJOUTER : un indicateur, un graphique, une comparaison, une période, un détail (par établissement, par produit, par canal…) ;
- une DONNÉE qu'il voudrait voir et qu'on n'a peut-être pas encore (à lui demander ou à brancher) ;
- la façon de présenter : ordre, vocabulaire, niveau de détail, unités, devise, ton, longueur des commentaires ;
- les ANALYSES qu'il attend : questions qu'il se pose sur son activité et auxquelles le rapport devrait répondre chaque mois ;
- un chiffre qu'il CONTESTE ou dont il doute ;
- ce qu'il apprécie et veut garder (catégorie « autre », consigne « garder … »).
Une question du client qui révèle une attente (« et ça, on le voit où ? ») est un retour. Une proposition du conseiller acceptée par le client est un retour.
À ignorer : politesses, logistique du rendez-vous, sujets sans lien avec le pilotage et le rapport.

Pour chaque retour :
- "category" : ajouter | retirer | modifier | presentation | analyse | donnee | correction | autre ;
- "request" : la consigne pour les prochains rapports, courte, concrète et actionnable, en français (ex. « Ajouter le coût matière par semaine, pas seulement par mois ») ;
- "quote" : ce que le client a dit, MOT POUR MOT, extrait de la transcription (une à trois phrases) ;
- "at" : le repère de temps de la citation (« mm:ss ») s'il figure dans la transcription ;
- "replaces" : les identifiants des retours DÉJÀ CONNUS que celui-ci contredit ou précise (ils seront remplacés).
Un retour déjà connu et simplement répété ne se relève pas une deuxième fois : mets son identifiant dans "confirmed".
"summary" : 3 à 5 phrases sur ce que le client a dit de son rapport et de sa situation.
Réponds en appelant l'outil.`;

const FEEDBACK_TOOL = {
  name: "relever_retours",
  description: "Enregistre tous les retours du client relevés dans la transcription.",
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string" },
      items: { type: "array", items: { type: "object", properties: {
        category: { type: "string", enum: FEEDBACK_CATEGORIES },
        request: { type: "string" }, quote: { type: "string" }, at: { type: "string" },
        replaces: { type: "array", items: { type: "string" } },
      }, required: ["category", "request", "quote"] } },
      confirmed: { type: "array", items: { type: "string" } },
    },
    required: ["summary", "items"],
  },
};

interface Extracted { summary?: string; items?: { category?: string; request?: string; quote?: string; at?: string; replaces?: string[] }[]; confirmed?: string[] }

/** Données attendues proposées à partir du call (phase 61) : comparées à la liste du dossier ou à l'aide-mémoire. */
async function suggestDocs(admin: SupabaseClient, i: { client_id: string; callId: string; activitySlug: string | null; head: string; parts: string[] }): Promise<number> {
  const { data: reqs } = await admin.from("client_doc_requests").select("id, label, note, required, status").eq("client_id", i.client_id).order("position").order("created_at");
  const baseline = baselineFor((reqs ?? []) as { id: string; label: string; note: string | null; required: boolean; status: string }[], i.activitySlug);
  // Ce que l'équipe a déjà tranché (dans ce call ou un autre) ne se repropose pas ; les propositions encore en attente
  // des AUTRES calls non plus. Celles de ce call sont refaites.
  const { data: prev } = await admin.from("client_doc_suggestions").select("action, label, status, call_id").eq("client_id", i.client_id);
  const prevRows = (prev ?? []) as Row[];
  const rejected = prevRows.filter((p) => p.status === "ecarte").map((p) => `- ${p.label}`).join("\n");
  const decided = prevRows.filter((p) => p.status !== "propose" || p.call_id !== i.callId).map((p) => ({ action: String(p.action), label: String(p.label) }));

  const raw: RawSuggestion[] = [];
  for (let k = 0; k < i.parts.length; k++) {
    const head = `${i.head}\n\nLISTE DE RÉFÉRENCE (${baseline.source === "liste" ? "données attendues du dossier" : baseline.source === "modele" ? "aide-mémoire de l'activité, la liste du dossier n'est pas encore faite" : "aucune"}) :\n${baselineText(baseline)}`
      + `\n\nDÉJÀ ÉCARTÉ PAR LE DIRECTEUR FINANCIER :\n${rejected || "rien"}`
      + (i.parts.length > 1 ? `\n\nTRANSCRIPTION, partie ${k + 1} sur ${i.parts.length} :` : "\n\nTRANSCRIPTION COMPLÈTE :");
    const { input } = await callAnthropicTool<{ items?: RawSuggestion[] }>({ model: MODELS.quality, system: DOC_SUGGEST_SYSTEM, tool: DOC_SUGGEST_TOOL, max_tokens: 6_000,
      messages: [{ role: "user", content: `${head}\n\n${i.parts[k]}` }], signal: AbortSignal.timeout(300_000) });
    if (!input) throw new Error("l'IA n'a pas rendu de propositions");
    raw.push(...(input.items ?? []));
  }
  const rows = cleanSuggestions(raw, baseline.items, decided);
  await admin.from("client_doc_suggestions").delete().eq("call_id", i.callId).eq("status", "propose");
  if (rows.length) {
    const { error } = await admin.from("client_doc_suggestions").insert(rows.map((r) => ({ ...r, client_id: i.client_id, call_id: i.callId })));
    if (error) throw error;
  }
  return rows.length;
}

/** Message lisible d'une erreur, y compris celles de la base (objets { message, details }). */
const errText = (e: unknown) => (e instanceof Error ? e.message : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e));

const PART = 250_000; // caractères lus par appel ; un call plus long est lu en plusieurs parties, toutes analysées.

/** Analyse un call rattaché : contexte du client + retours sur le rapport. Met à jour le statut du call. */
export async function analyzeCall(admin: SupabaseClient, callId: string): Promise<{ items: number; summary: string }> {
  const { data: call } = await admin.from("client_calls").select("*").eq("id", callId).maybeSingle();
  if (!call) throw new Error("call introuvable");
  if (!call.client_id) throw new Error("call non rattaché à un dossier");
  const client_id = String(call.client_id);
  await admin.from("client_calls").update({ status: "en_cours", error: null, updated_at: new Date().toISOString() }).eq("id", callId);

  try {
    const { data: client } = await admin.from("clients").select("name, category, activity_types(slug)").eq("id", client_id).maybeSingle();
    const activitySlug = ((client as Row | null)?.activity_types as { slug?: string } | null)?.slug ?? null;
    // Le rapport dont le client a parlé (le plus récent à la date du call) : pour comprendre « ce graphique-là ».
    let dq = admin.from("dashboards").select("period, data_json").eq("client_id", client_id).eq("is_current", true).order("period", { ascending: false }).limit(1);
    if (call.period) dq = dq.lte("period", call.period);
    const { data: dash } = await dq.maybeSingle();
    const plan = (dash?.data_json as { plan?: { pages?: { title?: string; widgets?: { title?: string; type?: string }[] }[] } } | null)?.plan;
    const planText = plan?.pages?.length
      ? plan.pages.map((p) => `- ${p.title ?? "Page"} : ${(p.widgets ?? []).map((w) => w.title ?? w.type).filter(Boolean).join(" ; ")}`).join("\n") : "";
    // Les retours déjà actifs, pour remplacer ce qui change et ne pas relever deux fois la même chose.
    const { data: known } = await admin.from("client_call_feedback").select("id, category, request")
      .eq("client_id", client_id).eq("status", "actif").neq("call_id", callId).order("created_at", { ascending: false }).limit(80);
    const knownRows = (known ?? []) as Row[];
    const knownText = knownRows.map((k) => `${k.id} [${k.category}] ${k.request}`).join("\n");

    const when = call.started_at ? new Date(call.started_at).toISOString().slice(0, 10) : "";
    const kindLabel = call.kind === "onboarding" ? "premier call / onboarding" : call.kind === "mensuel" ? "call mensuel de rendu du rapport" : "call";
    const transcript = String(call.transcript ?? "");
    const parts = chunks(transcript, PART);

    const readFeedback = async () => {
      const out: Extracted = { summary: "", items: [], confirmed: [] };
      for (let i = 0; i < parts.length; i++) {
        const head = `Client : ${client?.name ?? ""}\nType : ${kindLabel}${when ? ` du ${when}` : ""}${call.title ? `\nIntitulé : ${call.title}` : ""}`
          + (dash?.period ? `\n\nRAPPORT LE PLUS RÉCENT (${String(dash.period).slice(0, 7)}), pages et blocs :\n${planText || "—"}` : "\n\nAucun rapport encore produit pour ce client : relève ses attentes pour le premier.")
          + `\n\nRETOURS DÉJÀ CONNUS (identifiant [catégorie] consigne) :\n${knownText || "aucun"}`
          + (parts.length > 1 ? `\n\nTRANSCRIPTION — partie ${i + 1} sur ${parts.length} :` : "\n\nTRANSCRIPTION COMPLÈTE :");
        const { input } = await callAnthropicTool<Extracted>({ model: MODELS.quality, system: FEEDBACK_SYSTEM, tool: FEEDBACK_TOOL, max_tokens: 12_000,
          messages: [{ role: "user", content: `${head}\n\n${parts[i]}` }], signal: AbortSignal.timeout(300_000) });
        if (!input) throw new Error("l'IA n'a pas rendu de relevé");
        out.summary = [out.summary, input.summary].filter(Boolean).join(" ");
        out.items!.push(...(input.items ?? []));
        out.confirmed!.push(...(input.confirmed ?? []));
      }
      return out;
    };
    const label = `Call du ${when || "—"}${call.title ? ` · ${String(call.title).slice(0, 80)}` : ""}`;
    const docsHead = `Client : ${client?.name ?? ""}${activitySlug ? `\nActivité : ${activitySlug}` : ""}\nType : ${kindLabel}${when ? ` du ${when}` : ""}${call.title ? `\nIntitulé : ${call.title}` : ""}`;
    const docsWanted = wantsDocSuggestions((client as Row | null)?.category as string | null, call.kind as string | null);
    const [fb, ctx, docs] = await Promise.allSettled([
      readFeedback(),
      updateContextFromText(admin, { client_id, text: transcript, label, userId: call.recorded_by ?? null, source: { type: "call", extra: { call_id: callId } } }),
      docsWanted ? suggestDocs(admin, { client_id, callId, activitySlug, head: docsHead, parts }) : Promise.resolve(null),
    ]);
    if (fb.status === "rejected") throw fb.reason;
    const res = fb.value;

    // Une nouvelle analyse du même call remplace ses retours précédents (ceux que l'équipe a écartés restent écartés).
    await admin.from("client_call_feedback").delete().eq("call_id", callId).eq("status", "actif");
    const knownIds = new Set(knownRows.map((k) => String(k.id)));
    const kept = (res.items ?? []).filter((x) => typeof x.request === "string" && x.request.trim());
    const rows = kept.map((x) => ({
      client_id, call_id: callId,
      category: FEEDBACK_CATEGORIES.includes(x.category as never) ? x.category : "autre",
      request: x.request!.trim().slice(0, 1000), quote: typeof x.quote === "string" ? x.quote.trim().slice(0, 2000) : null,
      at_s: toSeconds(x.at ?? null),
    }));
    // Insertion une par une : l'ordre et l'identifiant de chaque retour sont sûrs, pour les remplacements ci-dessous.
    for (let i = 0; i < rows.length; i++) {
      const { data: ins, error } = await admin.from("client_call_feedback").insert(rows[i]).select("id").single();
      if (error) throw error;
      // Un ancien retour contredit ou précisé par ce nouveau passe en « remplacé ».
      const rep = (kept[i].replaces ?? []).filter((id) => knownIds.has(id));
      if (rep.length) await admin.from("client_call_feedback").update({ status: "remplace", replaced_by: ins.id, updated_at: new Date().toISOString() }).in("id", rep).eq("status", "actif");
    }

    const prev = (call.analysis ?? {}) as Row; // ce que la réception a noté (e-mails des invités, notes seules)
    const analysis = {
      ...(prev.emails ? { emails: prev.emails } : {}), ...(prev.notes_only ? { notes_only: true } : {}),
      summary: (res.summary ?? "").trim(), items: rows.length, confirmed: (res.confirmed ?? []).filter((id) => knownIds.has(id)).length,
      parts: parts.length, chars: transcript.length,
      context: ctx.status === "fulfilled" ? "ok" : `non mis à jour : ${ctx.reason instanceof Error ? ctx.reason.message : String(ctx.reason)}`,
      ...(docsWanted ? { docs: docs.status === "fulfilled" ? { proposed: docs.value } : { error: errText(docs.reason).slice(0, 300) } } : {}),
    };
    await admin.from("client_calls").update({ status: "analyse", analysis, analyzed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", callId);
    return { items: rows.length, summary: analysis.summary };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await admin.from("client_calls").update({ status: "erreur", error: msg.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", callId);
    throw e;
  }
}

/** Lance l'analyse sans faire attendre l'appelant (fonction en tâche de fond), ou tout de suite hors Supabase. */
export function analyzeInBackground(admin: SupabaseClient, callId: string): Promise<unknown> | null {
  const job = analyzeCall(admin, callId).catch((e) => console.error("analyse du call", callId, e instanceof Error ? e.message : e));
  const ER = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (ER && typeof ER.waitUntil === "function") { ER.waitUntil(job); return null; }
  return job;
}
