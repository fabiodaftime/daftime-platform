// Fiche de CONTEXTE d'un client tenue à partir d'un texte du conseiller (transcription de call, notes) : partagée par
// extract-context (texte collé, fichier) et l'analyse des calls (phase 57), pour que les deux écrivent la même fiche.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { callAnthropic, extractJson, MODELS } from "./anthropic.ts";
import { writeContext } from "./contextWrite.ts";

export const ESTABLISHMENT = `"establishment": { // UNIQUEMENT ce qui est dit explicitement, sinon omets la clé
    "seats": nombre de places assises, "open_days_per_week": jours d'ouverture par semaine,
    "service_hours_per_day": heures d'ouverture au public par jour d'ouverture (nombre, ex. 12-15 h + 18-22 h = 7), "services": "déjeuner + dîner"…,
    "concept": "bistrot français, 60 places…", "cuisine": string, "address": string, "opening_hours": string,
    "service_charge_pct": pourcentage de service charge, "rent": loyer mensuel (nombre), "headcount": effectif (nombre),
    "average_ticket": "ticket moyen tel que dit", "delivery_platforms": string }`;

export const DOC_SYSTEM = (existing: string) => `Tu tiens la FICHE DE CONTEXTE d'un client d'un cabinet de pilotage financier, à partir de ce que le conseiller te donne (transcription de call, notes).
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

export type Ctx = Record<string, unknown>;
export const readable = (d: Ctx) => { const o: Ctx = {}; for (const k of ["summary", "fields"]) if (d[k] != null) o[k] = d[k]; return Object.keys(o).length ? JSON.stringify(o).slice(0, 12_000) : ""; };
export const sourceEntry = (type: string, label: string, extra: Ctx = {}) => ({ type, label, at: new Date().toISOString(), ...extra });

/** Un texte très long est lu en entier jusqu'à cette taille ; au-delà, l'appelant prévient le conseiller. */
export const DOC_CAP = 300_000;

/** Met à jour la fiche de contexte d'un client à partir d'un texte, et l'enregistre comme nouvelle version. Seuls le
 *  résumé, les champs et la liste des sources changent, sur la fiche relue au moment d'écrire : le reste (site,
 *  recherche web, règles bancaires…) est conservé, même s'il a changé pendant la lecture du texte (contextWrite.ts). */
export async function updateContextFromText(admin: SupabaseClient, o: {
  client_id: string; text: string; label: string; userId?: string | null; fileId?: string | null;
  source?: { type: string; extra?: Ctx };
}): Promise<{ context: Record<string, unknown>; usage: unknown; truncated: boolean }> {
  const { data: curRow } = await admin.from("contexts").select("data").eq("client_id", o.client_id).eq("is_current", true).maybeSingle();
  const cur = ((curRow?.data as Ctx | null) ?? {}) as Ctx;
  const res = await callAnthropic({ model: MODELS.fast, system: DOC_SYSTEM(readable(cur)), max_tokens: 6000,
    messages: [{ role: "user", content: o.text.slice(0, DOC_CAP) }] });
  const doc = extractJson<Ctx>(res.text);
  const context = (await writeContext(admin, o.client_id, () => [
    ...(doc.summary != null ? [{ path: ["summary"], value: doc.summary }] : []),
    ...(doc.fields != null ? [{ path: ["fields"], value: doc.fields }] : []),
    { path: ["context_sources"], append: sourceEntry(o.source?.type ?? "document", o.label, { chars: o.text.length, ...(o.source?.extra ?? {}) }), keep: 20 },
  ], { createdBy: o.userId ?? null, sourceFileId: o.fileId ?? null })) ?? {};
  return { context, usage: res.usage, truncated: o.text.length > DOC_CAP };
}
