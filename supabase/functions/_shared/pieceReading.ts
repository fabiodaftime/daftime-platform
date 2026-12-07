// LECTURE D'UNE PIÈCE PAR L'IA : la consigne envoyée et la clé de sa mémoire (std_file_extracts, ligne « llm »).
//
// Mémoire des lectures (audit de production C17) : une lecture est reprise telle quelle tant que ce qui change
// vraiment la lecture de CETTE pièce ne change pas :
//  - la pièce elle-même (la ligne de cache est déjà propre à la version du fichier) ;
//  - la consigne hors contexte du dossier (« version du prompt » : texte de la consigne, postes demandés et leurs
//    indications, nature de la pièce, mois cible) et la version des faits lus sans IA ;
//  - les paramètres utiles : règles de lecture du dossier (fields.reading_rules, playbook), service charge de
//    l'établissement, note et rôle donnés à CETTE pièce.
// Le résumé du dossier, son identité, ses chiffres cités, le site, les autres paramètres de l'établissement et les
// notes des autres pièces restent envoyés à l'IA comme contexte, mais une retouche ne fait plus relire (ni bouger)
// les pièces du mois.
import type { CatalogLine } from "./templates.ts";

/** Consigne de lecture d'UNE pièce. Le MOIS CIBLE est explicite (avant : absent → l'IA mélangeait août et cumul janv.→août). */
export const PERFILE_SYSTEM = (activity: string, lines: CatalogLine[], ctxText: string, period: string, nature = "") => `Tu analyses UN SEUL fichier d'un client "${activity}". Tu fais partie d'une chaîne qui agrège plusieurs fichiers ensuite : extrais SEULEMENT ce que CE fichier contient, sans déduire le reste.

MOIS CIBLE : ${period.slice(0, 7)} (du 1er au dernier jour du mois). N'extrais QUE des montants qui concernent CE mois.
- Si le document couvre PLUSIEURS mois et que tu ne peux pas isoler ce mois (cumul, capture d'un tableau de bord sur une plage de dates, total annuel…) : n'inclus AUCUNE valeur pour ces postes (value=null, provenance = « cumul multi-mois, mois non isolable »). Ne divise JAMAIS un cumul par le nombre de mois.
- Vérifie la plage de dates affichée (en-tête, filtre, titre) AVANT d'extraire.
- Si AUCUNE date ni période n'est visible (capture d'écran recadrée, tableau sans en-tête de période) : tu ne peux pas savoir quel mois elle couvre → n'inclus AUCUNE valeur (provenance = « période non visible »).

${ctxText ? `CONTEXTE DU DOSSIER (rôle des sources, montage financier — à respecter) :\n${ctxText}\n` : ""}${nature ? `${nature}\n` : ""}
1) IDENTIFIE le type de source (source_type) parmi : "sales_export", "ads_dashboard", "bank_statement", "invoice", "payroll", "pnl", "other".
2) DEVISE : "currency" = devise PRINCIPALE des montants (code ISO). Montants bruts DANS CETTE DEVISE, sans conversion.
3) EXTRAIS uniquement les postes ci-dessous que CE fichier fournit réellement pour LE MOIS CIBLE (valeur numérique brute). N'invente rien.
   - RELEVÉ BANCAIRE : catégorise les transactions du mois et additionne par poste. Les encaissements ne sont PAS du CA.
   - EXPORT DE PAIEMENTS : seulement les paiements réussis ; exclus échecs, en attente, remboursements.
   - ANTI-DOUBLE-COMPTAGE : les mouvements internes (virements entre comptes, payouts PSP) vont dans "note", pas dans "values".
4) Pour chaque valeur, indique OÙ tu l'as trouvée dans "provenance", en commençant par l'emplacement exact pour que le conseiller retrouve la pièce : « page N » pour un PDF (numéro de page du fichier, 1 = première page), « feuille X, ligne N » pour un tableur, « zone … » pour une capture d'écran ; puis le libellé lu (ex. « page 2, ligne « Total des ventes HT » »).

POSTES POSSIBLES :
${lines.map((l) => `- ${l.id} : ${l.label}${l.hint ? ` (${l.hint})` : ""}`).join("\n")}`;

/** Contexte transmis à la lecture par fichier : le playbook s'il existe, sinon le résumé et les faits du contexte
 *  client (site web compris) — jamais les règles et corrections techniques stockées à côté, qui noyaient le reste. */
export function contextText(d: Record<string, unknown> | null | undefined, establishment?: Record<string, unknown> | null): string {
  const parts: string[] = [];
  if (d?.playbook) parts.push(JSON.stringify(d.playbook));
  else if (d) {
    const pick: Record<string, unknown> = {};
    for (const k of ["summary", "fields", "reading_rules", "site"]) if (d[k] != null) pick[k] = k === "site" ? { summary: (d.site as { summary?: unknown }).summary, facts: (d.site as { facts?: unknown }).facts } : d[k];
    if (Object.keys(pick).length) parts.push(JSON.stringify(pick));
  }
  if (establishment && Object.keys(establishment).length) parts.push(`PARAMÈTRES DE L'ÉTABLISSEMENT (saisis par le conseiller) : ${JSON.stringify(establishment)}`);
  return parts.join("\n").slice(0, 6000);
}

/** Ce que la fiche de contexte et l'établissement apportent qui change vraiment la lecture d'une pièce. */
export function readingParams(d: Record<string, unknown> | null | undefined, establishment?: Record<string, unknown> | null): Record<string, unknown> {
  const fields = (d?.fields ?? null) as { reading_rules?: unknown } | null;
  const out: Record<string, unknown> = {};
  if (d?.playbook) out.playbook = d.playbook;
  if (fields?.reading_rules != null) out.reading_rules = fields.reading_rules;
  if (d?.reading_rules != null) out.reading_rules_legacy = d.reading_rules;
  const sc = establishment?.service_charge_pct;
  if (sc != null) out.service_charge_pct = sc;
  return out;
}

/** Texte dont l'empreinte est la clé de la lecture d'une pièce (voir l'en-tête). */
export function readingKeyText(o: {
  activity: string; lines: CatalogLine[]; period: string; nature: string; kind: string | null;
  params: Record<string, unknown>; piece: { role?: string | null; note?: string | null }; facts?: string | null;
}): string {
  return JSON.stringify({ v: 2, prompt: PERFILE_SYSTEM(o.activity, o.lines, "", o.period, o.nature), kind: o.kind, params: o.params,
    piece: { role: o.piece.role ?? null, note: o.piece.note ?? null }, ...(o.facts ? { facts: o.facts } : {}) });
}
