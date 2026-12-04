// ① extract-context — construit et ÉTAYE le CONTEXTE métier d'un client, et l'enregistre comme nouvelle
// version dans `contexts`. Trois sources, une par appel :
//   - un document du conseiller (transcription de call, notes, .txt/.md) → résumé + fiche structurée ;
//   - le SITE WEB du client (accueil + quelques pages utiles) → ce que le client dit de lui-même ;
//   - une RECHERCHE WEB sur le nom du client → ce qu'on trouve ailleurs, sources citées.
// Chaque source est rangée à part (on sait toujours d'où vient une information) et le reste du contexte
// (règles bancaires, corrections du conseiller, objectifs…) est conservé tel quel.
//
// Body: { client_id: uuid, text?: string, file_id?: uuid, url?: string, search?: boolean }

import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { callAnthropic, callAnthropicSearch, extractJson, MODELS } from "../_shared/anthropic.ts";
import { insertVersion } from "../_shared/versioning.ts";
import { fetchSite, normalizeUrl } from "../_shared/web.ts";

const ESTABLISHMENT = `"establishment": { // UNIQUEMENT ce qui est dit explicitement, sinon omets la clé
    "seats": nombre de places assises, "open_days_per_week": jours d'ouverture par semaine, "services": "déjeuner + dîner"…,
    "concept": "bistrot français, 60 places…", "cuisine": string, "address": string, "opening_hours": string,
    "service_charge_pct": pourcentage de service charge, "rent": loyer mensuel (nombre), "headcount": effectif (nombre),
    "average_ticket": "ticket moyen tel que dit", "delivery_platforms": string }`;

const DOC_SYSTEM = (existing: string) => `Tu tiens la FICHE DE CONTEXTE d'un client d'un cabinet de pilotage financier, à partir de ce que le conseiller te donne (transcription de call, notes).
Cette fiche sert ensuite à lire les documents du client et à commenter ses chiffres : elle doit être exacte, concrète et courte.
${existing ? `\nFICHE ACTUELLE (à mettre à jour : garde ce qui reste vrai, complète, et corrige ce que la nouvelle source contredit) :\n${existing}\n` : ""}
RÈGLES :
- N'invente rien. Une information absente n'apparaît pas. Un chiffre est repris tel qu'il est dit, avec son unité et sa période.
- Phrases courtes, en français, sans jargon.
- Réponds UNIQUEMENT avec un objet JSON valide, sans texte autour :
{
  "summary": "3 à 5 phrases : qui est le client, ce qu'il vend, où il en est, ce qu'il attend",
  "fields": {
    "identity": [ { "label": "Raison sociale", "value": "…" } ],        // nom, structure, activité, lieu, devise, date d'ouverture, entités
    "offer": [ "ce qu'il vend, à qui, par quels canaux, à quels prix" ],
    "figures": [ { "label": "CA mensuel", "value": "environ 1,4 M HKD" } ],  // chiffres cités par le client
    "people": [ { "name": "…", "role": "…" } ],
    "goals": [ "objectifs et attentes du client" ],
    "reading_rules": [ "règles pour lire ses chiffres : conventions comptables, ce qui entre ou non dans le CA, comptes bancaires, particularités" ],
    "seasonality": [ "saisonnalité, événements" ],
    "watch_points": [ "points de vigilance, risques, sujets sensibles" ],
    "open_questions": [ "ce qui reste à demander au client" ],
    ${ESTABLISHMENT}
  }
}
Omets une rubrique vide.`;

const SITE_SYSTEM = `Tu lis le SITE WEB d'une entreprise pour étayer la fiche de contexte que tient son conseiller financier.
Relève ce que l'entreprise dit d'elle-même et qui aide à comprendre son activité et ses chiffres. Ignore le remplissage marketing, les mentions légales et la navigation.
RÈGLES : n'invente rien ; ne déduis aucun chiffre ; ce qui n'est pas sur le site n'apparaît pas. Français, phrases courtes.
Réponds UNIQUEMENT avec un objet JSON valide :
{
  "summary": "2 à 4 phrases : ce que fait l'entreprise, son positionnement, son offre",
  "facts": [ { "label": "Adresse", "value": "…" } ],   // adresse, horaires, téléphone, type de cuisine, capacité, prix affichés, canaux (réservation, livraison, privatisation), établissements, date de création, récompenses
  "offer": [ "produits, formules, prix relevés sur la carte" ],
  "signals": [ "ce que le site suggère pour le pilotage : privatisations, vente à emporter, plusieurs adresses, gamme de prix…" ],
  ${ESTABLISHMENT}
}
Omets une rubrique vide.`;

const SEARCH_SYSTEM = `Tu cherches sur le web des informations PUBLIQUES sur une entreprise, pour étayer la fiche de contexte que tient son conseiller financier.
Fais quelques recherches ciblées (nom + ville, nom + activité, avis, presse, annuaires), puis réponds.
RÈGLES :
- Ne garde que ce qui concerne SÛREMENT cette entreprise. En cas d'homonyme ou de doute, écarte et dis-le dans "note".
- N'invente rien. Chaque fait porte l'adresse de la page où tu l'as lu.
- Pas de données personnelles sur des particuliers au-delà du nom et du rôle des dirigeants dans l'entreprise.
- Termine par UN SEUL objet JSON valide, sans texte après :
{
  "summary": "2 à 4 phrases sur ce qu'on apprend en dehors de ce que dit l'entreprise elle-même",
  "findings": [ { "fact": "…", "source_url": "https://…", "source_title": "…" } ],   // notoriété, avis et notes, presse, ouverture ou fermeture d'établissements, gamme de prix, concurrents cités, immatriculation
  "confidence": "haute | moyenne | faible",
  "note": "homonymes écartés, limites de la recherche"
}
Si rien de sûr n'est trouvé : "findings": [] et explique dans "note".`;

type Ctx = Record<string, unknown>;
const readable = (d: Ctx) => { const o: Ctx = {}; for (const k of ["summary", "fields"]) if (d[k] != null) o[k] = d[k]; return Object.keys(o).length ? JSON.stringify(o).slice(0, 12_000) : ""; };
const sourceEntry = (type: string, label: string, extra: Ctx = {}) => ({ type, label, at: new Date().toISOString(), ...extra });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin, user } = guard;

    const body = await req.json().catch(() => ({}));
    const client_id: string | undefined = body.client_id;
    const file_id: string | undefined = body.file_id;
    let sourceText: string = body.text ?? "";

    if (!client_id) return json({ error: "client_id requis" }, 400);
    const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden;

    const { data: client } = await admin.from("clients").select("id, name, brand, activity_types:activity_type_id(name)").eq("id", client_id).maybeSingle();
    if (!client) return json({ error: "client introuvable" }, 404);
    const { data: curRow } = await admin.from("contexts").select("data").eq("client_id", client_id).eq("is_current", true).maybeSingle();
    const cur = ((curRow?.data as Ctx | null) ?? {}) as Ctx;
    const history = (Array.isArray(cur.context_sources) ? cur.context_sources : []) as Ctx[];
    let next: Ctx; let usage: unknown; let summary = "";

    if (body.url) {
      // ── SITE WEB du client ──
      const url = normalizeUrl(String(body.url));
      if (!url) return json({ error: "Adresse du site invalide (https et site public requis)." }, 400);
      const pages = await fetchSite(url);
      if (!pages.length) return json({ error: "Le site ne répond pas ou ne renvoie pas de texte lisible. Vérifie l'adresse, ou colle le texte de la page dans le contexte." }, 400);
      const res = await callAnthropic({ model: MODELS.fast, system: SITE_SYSTEM, max_tokens: 3000,
        messages: [{ role: "user", content: `Entreprise : ${(client as { name?: string }).name ?? ""}\n\n${pages.map((p) => `=== PAGE ${p.url} ===\n${p.text}`).join("\n\n").slice(0, 60_000)}` }] });
      usage = res.usage;
      const site = extractJson<Ctx>(res.text);
      next = { ...cur, site: { ...site, url, pages: pages.map((p) => p.url), fetched_at: new Date().toISOString() },
        context_sources: [...history.filter((s) => s.type !== "site"), sourceEntry("site", url, { pages: pages.length })] };
      summary = `Site lu (${pages.length} page${pages.length > 1 ? "s" : ""}).`;
    } else if (body.search === true) {
      // ── RECHERCHE WEB sur le nom du client ──
      const name = String((client as { name?: string }).name ?? "").trim();
      if (!name) return json({ error: "Le client n'a pas de nom à rechercher." }, 400);
      const est = ((cur.fields as Ctx | undefined)?.establishment ?? (cur.site as Ctx | undefined)?.establishment ?? {}) as Ctx;
      const hints = [
        (client as { activity_types?: { name?: string } }).activity_types?.name ? `Activité : ${(client as { activity_types?: { name?: string } }).activity_types!.name}` : "",
        est.address ? `Adresse connue : ${est.address}` : "",
        (cur.site as Ctx | undefined)?.url ? `Site officiel : ${(cur.site as Ctx).url}` : "",
        typeof cur.summary === "string" ? `Ce qu'on sait déjà : ${cur.summary.slice(0, 600)}` : "",
      ].filter(Boolean).join("\n");
      const res = await callAnthropicSearch({ model: MODELS.fast, system: SEARCH_SYSTEM, max_uses: 5, max_tokens: 4000, signal: AbortSignal.timeout(120_000),
        user: `Entreprise à rechercher : « ${name} »\n${hints}` });
      usage = res.usage;
      const web = extractJson<Ctx>(res.text);
      next = { ...cur, web: { ...web, query: name, searched_at: new Date().toISOString(), pages: res.sources.slice(0, 20) },
        context_sources: [...history.filter((s) => s.type !== "web"), sourceEntry("web", `Recherche « ${name} »`, { pages: res.sources.length })] };
      const n = Array.isArray(web.findings) ? web.findings.length : 0;
      summary = n ? `${n} information${n > 1 ? "s" : ""} trouvée${n > 1 ? "s" : ""} sur le web.` : "Rien de sûr trouvé sur le web pour ce nom.";
    } else {
      // ── DOCUMENT du conseiller (call, notes) ──
      let label = "Texte collé";
      if (!sourceText && file_id) {
        const { data: file } = await admin.from("files").select("*").eq("id", file_id).maybeSingle();
        if (!file) return json({ error: "fichier introuvable" }, 404);
        if (file.client_id !== client_id) return json({ error: "fichier d'un autre client" }, 403);
        label = file.original_name ?? "Fichier";
        if (file.storage_path) {
          const { data: blob, error: dlErr } = await admin.storage.from("client-files").download(file.storage_path);
          if (dlErr || !blob) return json({ error: `téléchargement: ${dlErr?.message ?? "vide"}` }, 400);
          sourceText = await blob.text();
        }
      }
      if (!sourceText.trim()) return json({ error: "aucun texte à analyser (fournir 'text', un 'file_id' .txt/.md, 'url' ou 'search')" }, 400);
      // Un document très long est lu en entier jusqu'à 300 000 caractères ; au-delà, le conseiller est prévenu.
      const CAP = 300_000;
      const res = await callAnthropic({ model: MODELS.fast, system: DOC_SYSTEM(readable(cur)), max_tokens: 6000,
        messages: [{ role: "user", content: sourceText.slice(0, CAP) }] });
      usage = res.usage;
      const doc = extractJson<Ctx>(res.text);
      next = { ...cur, summary: doc.summary ?? cur.summary, fields: doc.fields ?? cur.fields,
        context_sources: [...history, sourceEntry("document", label, { chars: sourceText.length })].slice(-20) };
      summary = sourceText.length > CAP ? `Contexte mis à jour. Attention : le texte dépasse ${CAP.toLocaleString("fr-FR")} caractères, la fin n'a pas été lue.` : "Contexte mis à jour.";
    }

    const saved = await insertVersion(admin, "contexts", { client_id }, { source_file_id: file_id ?? null, data: next, created_by: user.id });
    return json({ ok: true, context: saved, usage, summary });
  } catch (e) {
    console.error("extract-context:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
