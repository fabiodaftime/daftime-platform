// Données attendues proposées par l'IA à partir d'un call (phase 61) : logique PURE, testée dans
// __tests__/docSuggestions.test.ts. La lecture du call (IA) et l'écriture en base sont dans callAnalysis.ts.
//
// L'IA lit le call d'un dossier essai et compare ce que le prospect a dit de ses données à la liste attendue du dossier
// (ou, si elle n'est pas encore faite, à l'aide-mémoire de son activité). Elle propose, le directeur financier tranche :
//   ajouter   : une donnée dont le prospect a parlé et qui n'est pas dans la liste ;
//   preciser  : une donnée de la liste à nommer comme le prospect (« Relevés Foodpanda et Deliveroo ») ;
//   pas_dispo : une donnée de la liste que le prospect dit ne pas avoir.
// Les libellés finissent sous les yeux du prospect (page de dépôt, relances) : courts, clairs, sans tiret long.

import { DOC_CHECKLIST } from "./docChecklist.ts";
import { norm, toSeconds } from "./calls.ts";

export type SuggestionAction = "ajouter" | "preciser" | "pas_dispo";
export const SUGGESTION_ACTIONS: SuggestionAction[] = ["ajouter", "preciser", "pas_dispo"];

/** Un élément de référence montré à l'IA : une donnée déjà attendue (request_id) ou une ligne de l'aide-mémoire. */
export type BaselineItem = { ref: string; request_id: string | null; label: string; note?: string | null; required: boolean; status?: string | null };

/** La référence : la liste du dossier si elle existe, sinon l'aide-mémoire de l'activité (références « M1 », « M2 »…). */
export function baselineFor(
  requests: { id: string; label: string; note?: string | null; required: boolean; status?: string | null }[],
  activitySlug?: string | null,
): { source: "liste" | "modele" | "aucune"; items: BaselineItem[] } {
  if (requests.length) {
    return { source: "liste", items: requests.map((r, i) => ({ ref: `D${i + 1}`, request_id: r.id, label: r.label, note: r.note ?? null, required: r.required, status: r.status ?? null })) };
  }
  const c = activitySlug ? DOC_CHECKLIST[activitySlug] : undefined;
  if (!c) return { source: "aucune", items: [] };
  let n = 0;
  return { source: "modele", items: c.docs.flatMap((g) => g.items.map((it) => ({ ref: `M${++n}`, request_id: null, label: it.t, note: it.note ?? null, required: !!it.req }))) };
}

const STATUS_TXT: Record<string, string> = { attendu: "attendue", recu: "déjà reçue", non_dispo: "pas disponible" };
export function baselineText(b: ReturnType<typeof baselineFor>): string {
  if (!b.items.length) return "aucune (ni liste ni aide-mémoire pour cette activité)";
  return b.items.map((x) => `${x.ref} | ${x.label}${x.note ? ` (${x.note})` : ""}${x.required ? " [obligatoire]" : ""}${x.status ? ` [${STATUS_TXT[x.status] ?? x.status}]` : ""}`).join("\n");
}

export const DOC_SUGGEST_SYSTEM = `Tu lis la transcription COMPLÈTE d'un call entre un conseiller financier (Daftime) et un prospect, avant que Daftime lui prépare un tableau de bord financier d'essai.
Ta mission : relever ce que le prospect a dit de SES DONNÉES (documents, exports, relevés, accès à un logiciel) et le comparer à la LISTE DE RÉFÉRENCE des données attendues. Tu proposes, le directeur financier décide.

Trois sortes de propositions :
- "ajouter" : une donnée dont il a été question (il l'a, il peut l'exporter, le conseiller la lui a demandée et il a dit oui) et qui n'est PAS déjà dans la référence. Ex. « Export de caisse par service (midi / soir) », « Relevés Foodpanda du mois », « Relevé du compte en HKD ».
- "preciser" : une donnée de la référence qu'il faut nommer comme le prospect l'a décrite, parce que c'est plus précis (outil, plateforme, devise, période, format). Donne "ref" et le nouveau libellé complet. Ex. référence « Relevés des plateformes de livraison » et le prospect a dit « on est sur Foodpanda et Deliveroo » : libellé « Relevés Foodpanda et Deliveroo du mois ».
- "pas_dispo" : une donnée de la référence que le prospect a dit clairement ne PAS avoir (« on ne fait pas d'inventaire », « pas de logiciel de paie »). Donne "ref".

Règles :
- Uniquement des données à TRANSMETTRE (fichiers, exports, relevés, accès). Pas les souhaits sur le rapport, pas les indicateurs, pas les paramètres à définir ensemble.
- Rien d'inventé : chaque proposition s'appuie sur une phrase de la transcription, recopiée MOT POUR MOT dans "quote" (une à deux phrases), avec son repère de temps "at" (« mm:ss ») s'il existe.
- Une donnée déjà dans la référence et décrite pareil : ne rien proposer.
- Les propositions déjà écartées par le directeur financier ne se reproposent pas.
- "label" : court (moins de 90 caractères), en français, compréhensible par le prospect qui le lira sur sa page de dépôt. Pas de tiret long.
- "note" : précision utile pour le prospect (format, période, où le trouver), facultative.
- "required" : true si le tableau de bord ne peut pas se faire sans (ventes, banque, achats principaux), false sinon.
S'il n'a été question d'aucune donnée, renvoie une liste vide. Réponds en appelant l'outil.`;

export const DOC_SUGGEST_TOOL = {
  name: "proposer_donnees",
  description: "Enregistre les données attendues proposées à partir du call.",
  input_schema: {
    type: "object",
    properties: {
      items: { type: "array", items: { type: "object", properties: {
        action: { type: "string", enum: SUGGESTION_ACTIONS },
        ref: { type: "string" },
        label: { type: "string" }, note: { type: "string" }, required: { type: "boolean" },
        quote: { type: "string" }, at: { type: "string" },
      }, required: ["action", "label", "quote"] } },
    },
    required: ["items"],
  },
};

export type RawSuggestion = { action?: string; ref?: string; label?: string; note?: string; required?: boolean; quote?: string; at?: string };
export type SuggestionRow = {
  action: SuggestionAction; request_id: string | null; target_label: string | null;
  label: string; note: string | null; required: boolean; quote: string | null; at_s: number | null;
};

/** Texte montré au prospect : sans tiret long, espaces resserrés. */
export const clientText = (s: string, max: number) => s.replace(/\s*[—–]\s*/g, " : ").replace(/\s+/g, " ").trim().slice(0, max);

/** Propositions de l'IA → lignes à enregistrer : action valide, référence connue, sans doublon ni déjà décidé. */
export function cleanSuggestions(raw: RawSuggestion[], baseline: BaselineItem[], decided: { action: string; label: string }[] = []): SuggestionRow[] {
  const byRef = new Map(baseline.map((b) => [b.ref.toUpperCase(), b]));
  const seen = new Set(decided.map((d) => `${d.action}|${norm(d.label)}`));
  const baseLabels = new Set(baseline.map((b) => norm(b.label)));
  const out: SuggestionRow[] = [];
  for (const r of raw) {
    let action = SUGGESTION_ACTIONS.includes(r.action as SuggestionAction) ? (r.action as SuggestionAction) : null;
    const label = clientText(String(r.label ?? ""), 300);
    if (!action || !label) continue;
    const target = r.ref ? byRef.get(String(r.ref).trim().toUpperCase()) ?? null : null;
    if (action !== "ajouter" && !target) {
      if (action === "pas_dispo") continue;   // « il ne l'a pas », mais on ne sait pas quoi : rien à proposer
      action = "ajouter";                      // une précision sans cible devient un ajout
    }
    if (action === "preciser" && target && norm(target.label) === norm(label)) continue; // rien de plus précis
    if (action === "ajouter" && baseLabels.has(norm(label))) continue;                  // déjà attendue telle quelle
    const key = `${action}|${norm(label)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      action,
      request_id: action === "ajouter" ? null : target!.request_id,
      target_label: action === "ajouter" ? null : target!.label,
      label,
      note: r.note && String(r.note).trim() ? clientText(String(r.note), 300) : null,
      required: action === "pas_dispo" ? false : Boolean(r.required),
      quote: typeof r.quote === "string" && r.quote.trim() ? r.quote.trim().slice(0, 1000) : null,
      at_s: toSeconds(r.at ?? null),
    });
    if (out.length >= 25) break;
  }
  return out;
}

/** Faut-il lire les données dans ce call ? Dossier essai (prospect), ou premier call d'un client. */
export const wantsDocSuggestions = (category: string | null | undefined, kind: string | null | undefined) =>
  category === "essai" || kind === "onboarding";
