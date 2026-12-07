// ② standardize-data — agrège fichiers du mois + contexte courant + type d'activité,
// et produit des DONNÉES STANDARDISÉES (source de vérité) pour un client/mois.
// Signale explicitement les pièces manquantes au lieu d'inventer.
//
// INCRÉMENTAL : l'edge runtime plafonne le CPU (~2 s) et la mémoire (256 Mo). Les fichiers sont donc
// lus/parsés PAR LOTS (budget par appel) et chaque extraction est mise en cache (std_file_extracts,
// par fichier × mois × version). Tant qu'il reste des fichiers, la réponse est { partial: true } et
// le front relance ; le dernier appel agrège, complète par l'IA et enregistre.
//
// Body: { client_id: uuid, period: "YYYY-MM-01", files_period?: "YYYY-MM-01" }
//   files_period (optionnel) : mois où sont déposés les fichiers, si différent du mois standardisé
//   (ex. exports janv.→août déposés sur août, standardisation de juillet).

import { attachRefs } from "../_shared/provenance.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { callAnthropic, callAnthropicTool, extractJson, MODELS, type AnthropicMessage } from "../_shared/anthropic.ts";
import { insertVersion, poorerStandardized } from "../_shared/versioning.ts";
import { MISSING_CONTENT, readClientFiles, readOneFile, filesToContentBlocks, type FileItem } from "../_shared/readFiles.ts";
import { getCatalog, inputLines, type CatalogLine } from "../_shared/templates.ts";
import { type Candidate, type FileExtract } from "../_shared/reconcile.ts";
import { ACCOUNTING_PNL_LABELS, restaurantLinesFromAccounts, type PnlAccount } from "../_shared/accountingPnl.ts";
import { ratesToReporting } from "../_shared/fx.ts";
import { classifyDebit, parseFile, pennylaneTransactions, type ParsedExtract } from "../_shared/parsers.ts";
import { API_BANK_LABELS, API_BANK_SOURCES, bankRows, bankTxsToPennylaneCsv, extractToFacts, isApiBankSource, preferDirectBank, readFacts, type Fact } from "../_shared/registry.ts";
import { connectorFactsToExtract } from "../_shared/shopifyql.ts";
import { forecastCash, type CashForecast } from "../_shared/cashForecast.ts";
import { leverScenario, paymentLevers, type PaymentLevers } from "../_shared/paymentLevers.ts";
import { sectorOf } from "../_shared/sector.ts";
import { applyAdsSpend, applyCostParams, channelMargin, cohortMetrics, completeLogistics, estimatePaymentFees, finalize, guardComponents, mergeParsed, netShippingBilled, returnsByProduct, stockByProduct, type AdsSpend, type CostParams } from "../_shared/standardizeCore.ts";
import { diffSummary, referenceDiff } from "../_shared/referenceDiff.ts";
import { costKeysOf, reliabilityIndex, runControls, type Control } from "../_shared/controls.ts";
import { sanitizeFlowMap, type FlowMap } from "../_shared/flowMap.ts";
import { isOutOfTreasury, leverDefsFromMap, mapDiscrepancies, rulesFromMap, treasuryPerimeter } from "../_shared/flowRules.ts";
import { flatValues } from "../_shared/marginBridge.ts";
import { DOC_KINDS, KIND_LABELS, KIND_READING_HINT, KIND_TREATMENT, feedsOf, guessKind, isDocKind, lineSources, type DocKind } from "../_shared/docKinds.ts";
import { withKind, type DetectedSource } from "../_shared/detectSource.ts";
import { sanitizeRatios, withCustomRatios } from "../_shared/customRatios.ts";
import { carriesItemCosts, materialAuxLines, materialMeasures, splitMaterialAux } from "../_shared/materialsCross.ts";
import { itemCostsFromTable } from "../_shared/itemCosts.ts";
import { convertFacts, FACTS_VERSION, pieceFacts } from "../_shared/pieceFacts.ts";
import { salesAudit, salesAuxLines, splitSalesAux, type AuditCarry } from "../_shared/salesAudit.ts";
import { purchasesAudit } from "../_shared/purchasesAudit.ts";
import { personnelAudit } from "../_shared/personnelAudit.ts";
import { chargesAudit, chargesAuxLines, splitChargesAux } from "../_shared/chargesAudit.ts";
import { cashAudit } from "../_shared/cashAudit.ts";
import type { BankMove, StatementFacts } from "../_shared/parsers.ts";
import { convert } from "../_shared/fx.ts";
import { auditCoverage, tagControls, thresholdsOf, type AuditConclusion, type NotCovered } from "../_shared/auditPlan.ts";
import { auditConclusion, overallAudit } from "../_shared/overallAudit.ts";
import { CLASSIFY_SYSTEM, CLASSIFY_TOOL, classifyUserText, mergeRules, sanitizeClassified, splitByConfidence, toClassify,
  CP_CATEGORY_LABELS, type BankRule, type CpCategory, type Proposal } from "../_shared/counterparties.ts";

// Changer cette version invalide tout le cache d'extraction (nouveaux parsers → re-lecture).
const ENGINE_VERSION = "2026-12-06.2"; // heures de service estimées (jours × heures par jour) ; relevés « retraits / dépôts / solde » lus par le code ; Sonnet 5.5
// Temps de lecture+parsing (≈ CPU) par appel : marge confortable sous la limite ~2 s de l'edge.
const PARSE_BUDGET_MS = 800;
// Temps RÉEL par appel pour les téléchargements (limite edge ~150 s, agrégation + IA à garder derrière).
const WALL_BUDGET_MS = 45_000;

// Repères métier par type d'activité (chemin générique, activités sans catalogue).
const ACTIVITY_GUIDE: Record<string, string> = {
  ecommerce: "KPIs : chiffre d'affaires, marge brute, coût d'acquisition (CAC/MER/ROAS), panier moyen, taux de marge. Charges typiques : achats/COGS, publicité, frais de plateforme (Shopify/Stripe), logistique.",
  coach: "KPIs : chiffre d'affaires, nombre de clients/sessions, taux de remplissage, panier moyen. Charges typiques : outils, marketing, sous-traitance.",
  restaurant: "Restaurant. Le CA est le chiffre d'affaires NET hors taxes du rapport de caisse (Z de clôture ou export de la caisse), après remises et offerts, service charge inclus s'il reste à l'établissement — jamais les encaissements bancaires. Les couverts sont ceux servis sur place. Matières = achats de nourriture ET de boissons du mois (corrigés de l'inventaire s'il existe). Personnel = salaires, charges patronales (MPF à Hong Kong), extras, logement. Loyer = loyer, charges, management fee, taxes foncières, part variable sur le CA. Les ventes en livraison s'entendent AVANT commission ; les commissions des plateformes (Foodpanda, Keeta, Deliveroo, Talabat, Uber Eats) sont une charge à part. Ne calcule aucun ratio : ils sont dérivés par le code.",
  holding: "Structure : remontées par filiale, dividendes reçus, frais de holding, consolidation simple. KPIs : résultat consolidé, trésorerie par entité.",
  services: "KPIs : chiffre d'affaires, taux journalier moyen, taux d'occupation/staffing, créances clients. Charges typiques : masse salariale, sous-traitance, frais généraux.",
};

const SYSTEM = (activity: string, guide: string) => `Tu es un analyste financier qui standardise les données mensuelles d'un client.
Type d'activité du client : "${activity}".
À partir du CONTEXTE et des FICHIERS fournis (qui peuvent inclure des PDF et des images : relevés, factures, exports comptables), produis un jeu de données standardisé, cohérent et exploitable.

RÈGLES ABSOLUES :
- N'invente JAMAIS un chiffre. Si une donnée nécessaire est absente ou ambiguë, NE la devine pas.
- Toute information manquante doit être listée dans "missing_items" (libellé clair de ce qu'il faut demander au client).
- Réponds UNIQUEMENT avec un objet JSON valide, sans texte autour.

STRUCTURE CIBLE (à adapter aux données réelles, ne rien inventer) :
- Section "pnl" (Compte de résultat) avec, dans l'ordre : Chiffre d'affaires, Coût des ventes (COGS), Marge brute, les postes de Charges d'exploitation détaillés, EBITDA, Résultat d'exploitation, Résultat net.
  Marque CHAQUE ligne de total/sous-total avec "type":"total" (ex. Marge brute, EBITDA, Résultat d'exploitation, Résultat net).
- Section "tresorerie" si l'information est disponible : solde de trésorerie de fin de mois, variation sur le mois.
${guide ? `- Spécificités du métier : ${guide}` : ""}

Format attendu (STRICT, structure tabulaire) :
{
  "data": { "sections": [ { "key": "pnl", "label": "Compte de résultat", "rows": [ { "label": "Chiffre d'affaires", "value": 12000, "unit": "EUR" } ] } ] },
  "missing_items": [ "ce qu'il faut demander au client" ]
}`;

// IA de SECOURS : un fichier NON reconnu par les parsers, pour les postes encore manquants.
// Le MOIS CIBLE est explicite (avant : absent → l'IA mélangeait août et cumul janv.→août).
const PERFILE_SYSTEM = (activity: string, lines: CatalogLine[], ctxText: string, period: string, nature = "") => `Tu analyses UN SEUL fichier d'un client "${activity}". Tu fais partie d'une chaîne qui agrège plusieurs fichiers ensuite : extrais SEULEMENT ce que CE fichier contient, sans déduire le reste.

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

async function mapLimit<T, R>(arr: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(arr.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, arr.length || 1) }, async () => {
    while (i < arr.length) { const idx = i++; out[idx] = await fn(arr[idx]); }
  });
  await Promise.all(workers);
  return out;
}

async function sha1(s: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

type FileRow = { id: string; client_id: string | null; original_name: string | null; storage_path: string | null; updated_at: string | null; doc_role?: string | null; doc_note?: string | null; detected?: DetectedSource | null };

// Contexte transmis à la lecture par fichier : le playbook s'il existe, sinon le résumé et les faits du contexte
// client (site web compris) — jamais les règles et corrections techniques stockées à côté, qui noyaient le reste.
function contextText(d: Record<string, unknown> | null | undefined, establishment?: Record<string, unknown> | null): string {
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

// Classement d'UN document par l'IA (bouton « Classer les fichiers ») quand ni le nom ni le contenu ne tranchent.
const KIND_TOOL = {
  name: "emit_kind",
  description: "Classe le document par nature. Ne lis aucun montant : dis seulement ce qu'est le document.",
  input_schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: DOC_KINDS },
      reason: { type: "string", description: "En une phrase courte : ce que tu as vu qui justifie ce classement (titre, colonnes, émetteur)." },
    },
    required: ["kind", "reason"],
    additionalProperties: false,
  },
};
const KIND_SYSTEM = (activity: string) => `Tu classes UN document déposé par un client "${activity}" pour préparer la lecture de ses chiffres du mois.
Choisis la nature qui décrit le mieux le document :
${DOC_KINDS.map((k) => `- ${k} : ${KIND_LABELS[k]} — ${KIND_TREATMENT[k]}`).join("\n")}
Un document qui ne porte pas les chiffres d'UN mois précis (bail, contrat, prévisionnel, échéancier d'emprunt, fiche de présentation) est "reference".
Si tu hésites vraiment, réponds "other".`;

// ── REGISTRE (chantier B, étape 1 : double écriture) ───────────────────────────────────────────
// Jamais bloquant : une erreur d'écriture du registre est journalisée, la standardisation continue.
type Admin = Parameters<typeof insertVersion>[0];
async function registerBankFile(admin: Admin, client_id: string, f: FileRow, text: string | (() => Promise<string | null>)): Promise<void> {
  try {
    // Déjà enregistré pour CETTE version du fichier (re-standardisation d'un autre mois) → rien à faire.
    const { data: done } = await admin.from("src_bank_transactions").select("id").eq("file_id", f.id).gte("synced_at", f.updated_at ?? "1970-01-01").limit(1);
    if (done?.length) return;
    const content = typeof text === "string" ? text : await text();
    if (!content) return;
    const txs = pennylaneTransactions(content);
    if (!txs?.length) return;
    const rows = bankRows(txs, { client_id, source: "pennylane_file", file_id: f.id });
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await admin.from("src_bank_transactions").upsert(rows.slice(i, i + 500), { onConflict: "dedup_key" });
      if (error) throw error;
    }
  } catch (e) { console.warn("registre (transactions) :", e instanceof Error ? e.message : String(e)); }
}
async function registerFacts(admin: Admin, client_id: string, period: string, parsed: ParsedExtract[], files: FileRow[], mergedValues: Record<string, number>, connectorFacts: Fact[] = []) {
  try {
    const idOf = new Map(files.map((f) => [f.original_name ?? f.id, f.id]));
    const facts = parsed.flatMap((e) => extractToFacts(e, { client_id, period, file_id: idOf.get(e.file ?? "") ?? null, file_name: e.file ?? "" }))
      .map((x) => ({ ...x, engine: ENGINE_VERSION }));
    // Les faits « fichiers » du mois sont entièrement dérivés des fichiers présents : on les remplace
    // (un fichier supprimé ne laisse pas de fait orphelin). Les faits des connecteurs (file_id nul) restent.
    await admin.from("std_facts").delete().eq("client_id", client_id).eq("period", period).not("file_id", "is", null);
    const uniq = [...new Map(facts.map((x) => [x.dedup_key, x])).values()];
    if (uniq.length) { const { error } = await admin.from("std_facts").upsert(uniq, { onConflict: "dedup_key" }); if (error) throw error; }
    const read = readFacts([...facts, ...connectorFacts.filter((f) => !f.concept.startsWith("_"))]);
    // Validation d'un connecteur : même poste vu par l'API et par un export → écart mesuré.
    const fileRead = readFacts(facts);
    const connRead = readFacts(connectorFacts.filter((f) => !f.concept.startsWith("_")));
    const connector_vs_files = Object.keys(connRead).filter((k) => fileRead[k] != null)
      .map((k) => ({ id: k, api: connRead[k], fichiers: fileRead[k], ecart: Math.round((connRead[k] - fileRead[k]) * 100) / 100 }));
    const diffs = Object.keys({ ...read, ...mergedValues }).filter((k) => Math.abs((read[k] ?? NaN) - (mergedValues[k] ?? NaN)) > 0.005 || (read[k] == null) !== (mergedValues[k] == null))
      .map((k) => ({ id: k, registre: read[k] ?? null, fusion: mergedValues[k] ?? null }));
    return { facts: uniq.length, connector_facts: connectorFacts.length, equal: diffs.length === 0, diffs: diffs.slice(0, 20),
      ...(connector_vs_files.length ? { connector_vs_files } : {}) };
  } catch (e) { console.warn("registre (faits) :", e instanceof Error ? e.message : String(e)); return { error: e instanceof Error ? e.message : String(e) }; }
}
// Postes de charges saisis du catalogue (section « coûts », hors sous-lignes « dont … » déjà comprises dans un autre
// poste) : leur somme se compare aux charges du compte de résultat de la comptabilité.
type CacheRow = { file_id: string; fingerprint: string; status: "parsed" | "llm" | "skipped"; extract: ParsedExtract | null; reason: string | null };
// Lecture par l'IA mise en cache sur la ligne « llm » du fichier : mêmes fichier, nature, postes demandés et
// contexte → même lecture. Une décision prise dans l'Audit ne fait donc pas relire (ni bouger) les autres chiffres.
type LlmCache = { llm_key?: string; llm?: FileExtract };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const tStart = Date.now();
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin, user } = guard;

    const body = await req.json().catch(() => ({}));
    const client_id: string | undefined = body.client_id;
    const period: string | undefined = body.period;
    const filesPeriod: string = body.files_period ?? period;
    if (!client_id || !period) return json({ error: "client_id et period (YYYY-MM-01) requis" }, 400);
    const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden;

    const { data: client } = await admin
      .from("clients")
      .select("id, name, currency, activity_type_id, cost_params, activity_types:activity_type_id(slug, name, config)")
      .eq("id", client_id)
      .maybeSingle();
    if (!client) return json({ error: "client introuvable" }, 404);

    const { data: ctx } = await admin
      .from("contexts").select("data").eq("client_id", client_id).eq("is_current", true).maybeSingle();

    // MODE « AUDIT » (Contrôle qualité › Audit approfondi) : ce que l'équipe note pour le mois, rangé dans la fiche de
    // contexte (une version) : seuil de signification, revue de chaque poste, explication des ratios hors repère, avis.
    // Une valeur null efface la note. Rien n'est relu : l'audit ne change aucun chiffre et ne bloque pas l'envoi. Placé avant
    // la lecture des fichiers : il n'en a pas besoin.
    if (body.mode === "audit") {
      const patch = (body.patch ?? {}) as Record<string, unknown>;
      const { data: prof } = await admin.from("profiles").select("full_name, email").eq("id", user.id).maybeSingle();
      const by = String((prof as { full_name?: string | null } | null)?.full_name || ((prof as { email?: string | null } | null)?.email ?? "").split("@")[0] || "").slice(0, 80) || undefined;
      const at = new Date().toISOString();
      const txt = (x: unknown) => String(x ?? "").trim().slice(0, 1000);
      const key = (x: string) => /^[a-z0-9_]{1,64}$/.test(x);
      const cur = { ...((ctx?.data as Record<string, unknown>) ?? {}) } as Record<string, unknown> & { audit_reviews?: Record<string, Record<string, unknown>> };
      const all = { ...(cur.audit_reviews ?? {}) };
      const month = { ...(all[period] ?? {}) } as Record<string, unknown>;
      if ("materiality" in patch) {
        const m = Number(patch.materiality);
        if (patch.materiality == null || !(m > 0)) delete month.materiality; else month.materiality = m;
      }
      for (const part of ["posts", "analytics", "checks"] as const) {
        const p = patch[part];
        if (!p || typeof p !== "object") continue;
        const cur2 = { ...((month[part] as Record<string, unknown>) ?? {}) };
        for (const [id, val] of Object.entries(p as Record<string, unknown>)) {
          if (!key(id)) continue;
          if (val == null) { delete cur2[id]; continue; }
          const o = val as Record<string, unknown>;
          if (part === "posts") {
            if (o.status !== "ok" && o.status !== "reserve") return json({ error: "revue de poste : statut ok ou reserve" }, 400);
            cur2[id] = { status: o.status, ...(txt(o.note) ? { note: txt(o.note) } : {}), ...(by ? { by } : {}), at };
          } else {
            if (!txt(o.note)) { delete cur2[id]; continue; }
            cur2[id] = { note: txt(o.note), ...(by ? { by } : {}), at };
          }
        }
        if (Object.keys(cur2).length) month[part] = cur2; else delete month[part];
      }
      if ("conclusion" in patch) {
        const c = patch.conclusion as Record<string, unknown> | null;
        if (!c) delete month.conclusion;
        else {
          if (!["sans_reserve", "avec_reserves", "defavorable", "impossible"].includes(String(c.opinion))) return json({ error: "avis inconnu" }, 400);
          month.conclusion = { opinion: c.opinion, ...(txt(c.note) ? { note: txt(c.note) } : {}), ...(by ? { by } : {}), at };
        }
      }
      if (Object.keys(month).length) all[period] = month; else delete all[period];
      cur.audit_reviews = all;
      await insertVersion(admin, "contexts", { client_id }, { data: cur, created_by: user.id });
      return json({ ok: true, review: month });
    }

    const { data: filesRaw } = await admin
      .from("files").select("id, client_id, original_name, storage_path, updated_at, doc_role, doc_note, detected").eq("client_id", client_id).eq("period", filesPeriod);
    // Doublons de ligne pour un même objet (anciens ré-uploads du même nom) : une seule lecture,
    // la plus récente — sinon un relevé bancaire déposé deux fois était compté deux fois.
    const byPath = new Map<string, FileRow>();
    for (const f of (filesRaw ?? []) as FileRow[]) {
      const k = f.storage_path ?? f.id; const cur = byPath.get(k);
      if (!cur || (f.updated_at ?? "") > (cur.updated_at ?? "")) byPath.set(k, f);
    }
    const files = [...byPath.values()];

    const at = (client as { activity_types?: { slug?: string; config?: Record<string, unknown> } }).activity_types;
    const activity = at?.slug ?? "inconnu";
    const currency = (client as { currency?: string }).currency ?? "EUR";
    const tpl = getCatalog(at?.config);
    // NATURE de chaque document (classement) : décidée à la main ou par le bouton « Classer », sinon devinée par le nom.
    const sectorTable = lineSources(activity);
    const kindOf = (f: FileRow): DocKind | null => {
      if (!sectorTable) return null;
      if (isDocKind(f.detected?.kind)) return f.detected!.kind!;
      return guessKind(f.original_name ?? "")?.kind ?? null;
    };

    // MODE « TRANCHER » (Données › Vérifier : choix entre les valeurs des pièces, confirmation, ou « Enregistrer mes corrections ») : le conseiller fixe la
    // valeur d'un ou plusieurs postes pour ce mois, ou revient au choix automatique (value absente). Écrit la correction
    // durable du contexte (une seule version pour tout le lot) ; le front relance ensuite la standardisation, qui garde
    // contrôles, traces et origines.
    if (body.mode === "decide") {
      const raw: { id?: unknown; value?: unknown; source?: unknown }[] = Array.isArray(body.decisions)
        ? body.decisions.slice(0, 200) : [{ id: body.id, value: body.value, source: body.source }];
      const known = new Set(tpl ? inputLines(tpl).map((l) => l.id) : []);
      const bad = raw.map((d) => String(d.id ?? "")).filter((lid) => !known.has(lid));
      if (!raw.length || bad.length) return json({ error: `poste inconnu : ${bad.join(", ") || "aucun"}` }, 400);
      const cur = { ...((ctx?.data as Record<string, unknown>) ?? {}) } as Record<string, unknown> & { value_overrides?: Record<string, Record<string, { value: number; source: string; by?: string; at?: string }>> };
      const vo = { ...(cur.value_overrides ?? {}) }; const month = { ...(vo[period] ?? {}) };
      // Qui a tranché, et quand : repris dans le journal des décisions de la page « Contrôle qualité ».
      const { data: prof } = await admin.from("profiles").select("full_name, email").eq("id", user.id).maybeSingle();
      const by = String((prof as { full_name?: string | null } | null)?.full_name || ((prof as { email?: string | null } | null)?.email ?? "").split("@")[0] || "").slice(0, 80) || undefined;
      const at = new Date().toISOString();
      for (const d of raw) {
        const lineId = String(d.id);
        if (typeof d.value === "number" && isFinite(d.value)) month[lineId] = { value: d.value, source: String(d.source ?? "choix du conseiller").slice(0, 240), ...(by ? { by } : {}), at };
        else delete month[lineId];
      }
      if (Object.keys(month).length) vo[period] = month; else delete vo[period];
      cur.value_overrides = vo;
      await insertVersion(admin, "contexts", { client_id }, { data: cur, created_by: user.id });
      const one = String(raw[0].id);
      return json({ ok: true, decided: one, value: month[one]?.value ?? null, count: raw.length });
    }

    // MODE « RATIOS » (onglet Personnalisation) : les ratios propres au dossier, rangés dans la fiche de contexte (une
    // version). Ils sont calculés à la prochaine lecture et à chaque génération du rapport, sans revalider le mois.
    if (body.mode === "ratios") {
      const { ratios, errors } = sanitizeRatios(body.ratios);
      if (errors.length) return json({ error: errors.join(" · ") }, 400);
      const cur = { ...((ctx?.data as Record<string, unknown>) ?? {}) };
      cur.custom_ratios = ratios;
      await insertVersion(admin, "contexts", { client_id }, { data: cur, created_by: user.id });
      return json({ ok: true, ratios });
    }

    // MODE « CLASSER » : l'IA regarde les documents que ni le nom ni le contenu n'ont permis de classer (PDF, images,
    // noms neutres) et enregistre leur nature. Aucun chiffre n'est lu ici ; un classement manuel n'est jamais écrasé.
    if (body.mode === "classify") {
      const only: string[] | null = Array.isArray(body.file_ids) ? body.file_ids : null;
      const targets = files.filter((f) => (only ? only.includes(f.id) : !isDocKind(f.detected?.kind)) && f.detected?.kind_by !== "manuel");
      const batch = targets.slice(0, 8);
      const done = (await mapLimit(batch, 3, async (f) => {
        try {
          const r = await readOneFile(admin, f, { allowEdgeXlsx: false });
          if ("kind" in r || r.item.kind === "skipped") return null;
          const content: unknown[] = [...filesToContentBlocks([r.item]), { type: "text", text: `Nom du fichier : ${f.original_name ?? ""}. Classe ce document via l'outil.` }];
          const { input } = await callAnthropicTool<{ kind?: string; reason?: string }>({ model: MODELS.fast, system: KIND_SYSTEM(activity),
            messages: [{ role: "user", content } as AnthropicMessage], tool: KIND_TOOL, max_tokens: 300, signal: AbortSignal.timeout(60_000) });
          if (!isDocKind(input?.kind)) return null;
          const base: DetectedSource = f.detected ?? { recognized: false, family: "other", label: "Non reconnu → lu par l'IA" };
          const det = withKind(base, input!.kind as DocKind, "ia", (input!.reason ?? "").slice(0, 240));
          const { error } = await admin.from("files").update({ detected: det }).eq("id", f.id);
          return error ? null : { id: f.id, kind: det.kind, note: det.kind_note ?? null };
        } catch (e) { console.warn("classement IA :", e instanceof Error ? e.message : String(e)); return null; }
      })).filter(Boolean);
      // Les fichiers du lot que l'IA n'a pas su lire ne sont pas redemandés : le front s'arrête quand rien n'avance.
      return json({ ok: true, classified: done, remaining: Math.max(0, targets.length - batch.length), unreadable: batch.length - done.length });
    }
    const manualByName = new Map<string, { role?: string; note?: string }>();
    for (const f of files) if (f.original_name) manualByName.set(f.original_name, { role: f.doc_role ?? undefined, note: f.doc_note ?? undefined });

    let dataToSave: unknown;
    let missing: unknown[];
    let usage: unknown;
    let qualification: { auto: BankRule[]; proposals: Proposal[] } | null = null;

    if (tpl) {
      const costParams = ((client as { cost_params?: CostParams }).cost_params ?? null) as CostParams | null;
      const ctxData = (ctx?.data ?? {}) as { fx_rates?: Record<string, number>; bank_rules?: BankRule[]; playbook?: { bank_rules?: { match: string; category: string }[] };
        value_overrides?: Record<string, Record<string, { value: number; source: string }>>;
        bank_rule_proposals?: Proposal[]; bank_rules_rejected?: string[]; objectives?: Record<string, number>;
        ads_spend?: Record<string, AdsSpend> };
      const { factor, source: fxSource } = await ratesToReporting(period, currency, ctxData.fx_rates);
      // CARTE DES FLUX publiée (relue par le conseiller) : périmètre de trésorerie, règles, leviers, contrôle.
      const { data: fmRow } = await admin.from("client_flow_maps").select("data").eq("client_id", client_id).eq("status", "published").maybeSingle();
      const flowMap: FlowMap | null = fmRow?.data ? sanitizeFlowMap(fmRow.data) : null;
      const perimeter = treasuryPerimeter(flowMap);
      // Priorité : décisions du conseiller > carte des flux > hypothèses de l'IA > playbook > dictionnaire global (> classement intégré).
      const { data: globalCp } = await admin.from("std_counterparties").select("match, category").order("match");
      const asRule = (r: BankRule) => ({ match: r.match, category: r.category, ...(typeof r.amount === "number" ? { amount: r.amount } : {}) });
      const ctxRules = ctxData.bank_rules ?? [];
      const categoryRules = [...ctxRules.filter((r) => r.source !== "ia").map(asRule),
        ...rulesFromMap(flowMap).map(({ match, category, amount }) => ({ match, category, ...(amount != null ? { amount } : {}) })),
        ...ctxRules.filter((r) => r.source === "ia").map(asRule),
        ...(ctxData.playbook?.bank_rules ?? []), ...((globalCp ?? []) as { match: string; category: string }[])];
      const bankAnchors = costParams?.bank_anchors;
      const pctx = { reporting: currency, factor, period, activity, categoryRules, bankAnchors, treasuryPerimeter: perimeter };
      // Empreinte à 2 niveaux : les règles bancaires / soldes de référence n'invalident QUE les relevés
      // bancaires (une nouvelle règle « paypal → pub » ne relit pas les 34 fichiers).
      const baseHash = await sha1(JSON.stringify({ ENGINE_VERSION, currency, factor }));
      // bankParser : version du lecteur de relevés (nouvelles données extraites → relecture des seuls relevés).
      const bankHash = await sha1(JSON.stringify({ baseHash, categoryRules, bankAnchors: bankAnchors ?? null, perimeter: perimeter ?? null, bankParser: "moves-2" }));
      const fpOf = (f: FileRow, bank = false) => `${f.updated_at ?? ""}|${bank ? bankHash : baseHash}`;
      const isBank = (e: ParsedExtract | null | undefined) => e?.role === "bank";

      // 1) CACHE : extractions déjà faites pour ce mois avec la même empreinte.
      const cache = new Map<string, CacheRow>();
      if (files.length) {
        const { data: rows } = await admin.from("std_file_extracts")
          .select("file_id, fingerprint, status, extract, reason").eq("client_id", client_id).eq("period", period).in("file_id", files.map((f) => f.id));
        for (const r of (rows ?? []) as CacheRow[]) { const f = files.find((x) => x.id === r.file_id); if (f && r.fingerprint === fpOf(f, isBank(r.extract))) cache.set(r.file_id, r); }
      }

      // 2) LOT : lecture + parsing des fichiers pas encore en cache, dans la limite du budget.
      const todo = files.filter((f) => !cache.has(f.id));
      const pending: string[] = [], toPrepare: { id: string; name: string }[] = [];
      const missingContent = new Set<string>(); // contenu absent du stockage : signalé, JAMAIS mis en cache
      let spent = 0, doneNow = 0;
      for (const f of todo) {
        const name = f.original_name ?? f.id;
        if ((spent >= PARSE_BUDGET_MS || Date.now() - tStart > WALL_BUDGET_MS) && doneNow > 0) { pending.push(name); continue; }
        const r = await readOneFile(admin, f, { allowEdgeXlsx: doneNow === 0 });
        if ("kind" in r) { if (r.kind === "prepare") toPrepare.push({ id: f.id, name }); else pending.push(name); continue; }
        if (r.item.kind === "skipped" && r.item.reason === MISSING_CONTENT) { missingContent.add(f.id); continue; }
        const t0 = performance.now();
        let row: CacheRow;
        if (r.item.kind === "skipped") row = { file_id: f.id, fingerprint: fpOf(f), status: "skipped", extract: null, reason: r.item.reason };
        else if (r.item.kind === "text") {
          const p = parseFile(name, r.item.content, pctx);
          if (p) {
            p.file = name; row = { file_id: f.id, fingerprint: fpOf(f, isBank(p)), status: "parsed", extract: p, reason: null };
            // REGISTRE (double écriture) : transactions bancaires BRUTES, une seule fois par version du fichier.
            if (p.parser === "pennylane_bank") await registerBankFile(admin, client_id, f, r.item.content);
          } else row = { file_id: f.id, fingerprint: fpOf(f), status: "llm", extract: null, reason: "format non reconnu → IA" };
        } else row = { file_id: f.id, fingerprint: fpOf(f), status: "llm", extract: null, reason: "PDF/image → IA" };
        spent += performance.now() - t0 + r.cpuMs; doneNow++;
        await admin.from("std_file_extracts").delete().eq("file_id", f.id).eq("period", period).neq("fingerprint", row.fingerprint);
        await admin.from("std_file_extracts").upsert({ client_id, period, ...row }, { onConflict: "file_id,period,fingerprint" });
        cache.set(f.id, row);
      }
      if (pending.length || toPrepare.length) {
        return json({ ok: true, partial: true, total: files.length, done: cache.size, pending, needs_preparation: toPrepare });
      }

      // 3) AGRÉGATION déterministe + onboarding.
      const lines = inputLines(tpl);
      const labelOf = (id: string) => tpl.lines.find((l) => l.id === id)?.label ?? id;
      const parsed: ParsedExtract[] = [];
      const llmFiles: FileRow[] = [];
      const skipped: { name: string; reason: string }[] = [];
      const accountingNotes: string[] = [];
      for (const f of files) {
        const c = cache.get(f.id); const name = f.original_name ?? f.id;
        if (!c) { skipped.push({ name, reason: missingContent.has(f.id) ? MISSING_CONTENT : "non lu" }); continue; }
        if (c.status === "parsed" && c.extract) { c.extract.file = name; if (manualByName.get(name)?.role !== "ignore") parsed.push(c.extract); }
        else if (c.status === "llm") { if (manualByName.get(name)?.role !== "ignore") llmFiles.push(f); }
        else skipped.push({ name, reason: c.reason ?? "non lu" });
      }
      // CONNECTEURS : faits du mois déposés par les connecteurs (API Shopify…) → une source de plus pour la
      // fusion, prioritaire sur l'export équivalent. L'écart API vs export est mesuré (validation au centime).
      const { data: connRaw } = await admin.from("std_facts").select("*").eq("client_id", client_id).eq("period", period).is("file_id", null);
      const connFacts = ((connRaw ?? []) as Fact[]).map((f) => ({ ...f, amount: Number(f.amount), priority: Number(f.priority) })); // numeric → nombre
      const connectorExtracts = connectorFactsToExtract((connFacts ?? []) as Fact[]) as unknown as ParsedExtract[];
      // COMPTABILITÉ connectée (compte de résultat du mois). Secteur à table des sources (restauration) : elle n'entre
      // pas dans la fusion déterministe ; ses comptes sont rangés par poste et arbitrés par NATURE avec les autres
      // documents du mois (rapport de caisse, paie, inventaire, banque). Ailleurs : son CA est un candidat de plus.
      const accountingConn = connectorExtracts.filter((e) => e.aux?.accounting);
      const accountingDocs: FileExtract[] = [];
      if (sectorTable) for (const e of accountingConn) {
        connectorExtracts.splice(connectorExtracts.indexOf(e), 1);
        const al = restaurantLinesFromAccounts((e.aux?.accounts ?? []) as PnlAccount[], { revenue: e.revenueCandidate ?? null });
        if (Object.keys(al.values).length) accountingDocs.push({ file: String(e.file ?? "Comptabilité").split(" · ")[0], type: "pnl", kind: "accounting", currency, values: al.values, sources: al.sources });
        if (al.excluded.length) accountingNotes.push(`${String(e.file ?? "Comptabilité").split(" · ")[0]} : ${al.excluded.map((a) => a.name).slice(0, 6).join(", ")} laissés hors des charges du mois (amortissements, provisions, change).`);
      }
      // BANQUE via un connecteur (Pennylane, Xero, QuickBooks, Zoho Books, Lean et Airwallex en direct — préféré au relevé déposé,
      // jamais les deux) : transactions du registre depuis le mois précédent (soldes de début) jusqu'à la
      // dernière connue (soldes de référence).
      try {
        const [y0, m0] = period.slice(0, 7).split("-").map(Number);
        const since = new Date(Date.UTC(y0, m0 - 2, 1)).toISOString().slice(0, 10);
        let apiTx: { tx_date: string; amount: number; label: string | null; account: string; currency: string | null; source: string }[] = [];
        for (let off = 0; off < 60000; off += 1000) {
          const { data: pg } = await admin.from("src_bank_transactions").select("tx_date, amount, label, account, currency, source")
            .eq("client_id", client_id).in("source", [...API_BANK_SOURCES]).gte("tx_date", since).order("tx_date").range(off, off + 999);
          apiTx.push(...((pg ?? []) as typeof apiTx).map((t) => ({ ...t, amount: Number(t.amount) })));
          if (!pg || pg.length < 1000) break;
        }
        apiTx = preferDirectBank(apiTx);
        if (apiTx.length) {
          // Le lecteur est celui des exports Pennylane ; la provenance affichée est celle de la source réellement lue.
          const via = [...new Set(apiTx.map((t) => API_BANK_LABELS[t.source] ?? t.source))].join(", ");
          const p = parseFile("API Pennylane.csv", bankTxsToPennylaneCsv(apiTx), { ...pctx, bankLabel: via });
          if (p) {
            p.file = `API ${via} (connecteur)`; p.aux = { ...(p.aux ?? {}), connector: true };
            for (let i = parsed.length - 1; i >= 0; i--) if (parsed[i].parser === "pennylane_bank") parsed.splice(i, 1);
            connectorExtracts.push(p);
          }
        }
      } catch (e) { console.warn("banque via connecteur comptable ignorée :", e instanceof Error ? e.message : String(e)); }
      const fileParsed = [...parsed];
      parsed.push(...connectorExtracts);
      let proposals = ctxData.bank_rule_proposals ?? [];
      let merged = mergeParsed(parsed, manualByName, labelOf, currency, proposals);
      // REGISTRE (double écriture) : faits du mois + contrôle « lecture du registre = fusion » au centime.
      const registryCheck = await registerFacts(admin, client_id, period, fileParsed, files, merged.values,
        ((connFacts ?? []) as Fact[]).filter((f) => !(sectorTable && ACCOUNTING_PNL_LABELS[f.source])));
      // Rattrapage : relevé déjà en cache (lu avant le registre) → ses transactions sont enregistrées une fois.
      for (const f of files) {
        if (cache.get(f.id)?.extract?.parser !== "pennylane_bank") continue;
        await registerBankFile(admin, client_id, f, async () => {
          const r = await readOneFile(admin, f, { allowEdgeXlsx: false });
          return "kind" in r || r.item.kind !== "text" ? null : r.item.content;
        });
      }

      // 3b) QUALIFICATION IA des débits bancaires encore inconnus (contrepartie + montant seulement).
      //  ≥ 90 % → règle du dossier « IA » (appliquée, révocable) puis re-lecture du relevé ; sinon proposition.
      const unq = merged.kept.flatMap((e) => (e.aux?.unqualifiedDebits as { label: string; value: number }[] | undefined) ?? []);
      const asked = toClassify(unq, [...categoryRules.map((r) => r.match), ...proposals.map((p) => p.match), ...(ctxData.bank_rules_rejected ?? [])]).slice(0, 40);
      if (asked.length && body.no_ai_rules !== true) {
        try {
          const { input } = await callAnthropicTool({ model: MODELS.fast, system: CLASSIFY_SYSTEM(activity),
            messages: [{ role: "user", content: classifyUserText(asked, currency) }], tool: CLASSIFY_TOOL, max_tokens: 4000, signal: AbortSignal.timeout(60_000) });
          const cls = sanitizeClassified(input, asked);
          const split = splitByConfidence(cls, new Map(asked.map((a) => [a.label, a.value])), period);
          // Contreparties que l'IA n'a pas su qualifier : mémorisées (confiance 0) pour ne pas être redemandées.
          const got = new Set(cls.map((c) => c.counterparty));
          const unknown: Proposal[] = asked.filter((a) => !got.has(a.label)).map((a) => ({ match: a.label.toLowerCase().replace(/\s+/g, " ").trim(),
            category: "other" as CpCategory, label: a.label, confidence: 0, amount: a.value, period, reason: "non qualifiable automatiquement" }));
          qualification = { auto: split.auto, proposals: [...split.proposals, ...unknown] };
          if (!body.dry_run) {
            const nextCtx = { ...((ctx?.data as Record<string, unknown>) ?? {}),
              bank_rules: mergeRules(ctxData.bank_rules ?? [], split.auto), bank_rule_proposals: [...proposals, ...qualification.proposals] };
            await insertVersion(admin, "contexts", { client_id }, { data: nextCtx, created_by: user.id });
            for (const u of split.universal) {
              const { data: cur } = await admin.from("std_counterparties").select("id, hits").eq("match", u.match).maybeSingle();
              if (cur) await admin.from("std_counterparties").update({ hits: ((cur as { hits: number }).hits ?? 0) + 1, updated_at: new Date().toISOString() }).eq("id", (cur as { id: string }).id);
              else await admin.from("std_counterparties").insert({ match: u.match, category: u.category, label: u.label, source: "ai", confidence: u.confidence });
            }
            // Nouvelles règles → le relevé doit être relu (empreinte bancaire changée) : on rend la main au front.
            if (split.auto.length) {
              const bankNames = files.filter((f) => isBank(cache.get(f.id)?.extract)).map((f) => f.original_name ?? f.id);
              return json({ ok: true, partial: true, total: files.length, done: files.length - bankNames.length, pending: bankNames,
                step: `Débits qualifiés par l'IA : ${split.auto.length}`, auto_rules: split.auto.length });
            }
          }
          proposals = [...proposals, ...qualification.proposals];
          merged = mergeParsed(parsed, manualByName, labelOf, currency, proposals);
        } catch (e) { console.warn("standardize-data: qualification IA ignorée", e); }
      }
      // Traçabilité fait / hypothèse : les règles posées par l'IA restent visibles tant qu'un humain ne les a pas validées.
      const iaRules = (ctxData.bank_rules ?? []).filter((r) => r.source === "ia");
      if (iaRules.length) merged.flags.push({ id: "_ia_rules", severity: "info",
        label: `Débits qualifiés automatiquement par l'IA (hypothèse, à vérifier dans « Contreparties ») : ${iaRules.slice(0, 8).map((r) => `${r.label ?? r.match} → ${CP_CATEGORY_LABELS[r.category as CpCategory] ?? r.category}${r.confidence ? ` (${Math.round(r.confidence * 100)} %)` : ""}`).join(" · ")}${iaRules.length > 8 ? ` · +${iaRules.length - 8}` : ""}.` });
      applyCostParams(merged, costParams, currency);
      completeLogistics(merged, period, currency);
      netShippingBilled(merged, currency);
      estimatePaymentFees(merged, currency, costParams?.psp_rates);
      returnsByProduct(merged);
      stockByProduct(merged, period, currency);
      cohortMetrics(merged);
      applyAdsSpend(merged, ctxData.ads_spend?.[period], currency); // dépense des plateformes (engagement) si fournie
      channelMargin(merged, ctxData.ads_spend?.[period], currency);  // marge par canal si la valeur attribuée est fournie
      // Corrections explicites du conseiller pour ce mois (réponses aux pièces manquantes / audit) : priment.
      for (const [id, o] of Object.entries(ctxData.value_overrides?.[period] ?? {})) {
        if (typeof o?.value !== "number" || !isFinite(o.value)) continue;
        if (merged.values[id] != null) (merged.replaced ??= {})[id] = { value: merged.values[id], source: merged.sources[id] ?? "" };
        merged.values[id] = o.value; merged.sources[id] = `correction du conseiller : ${o.source}`;
        merged.traces[id] = [{ src: merged.sources[id], value: o.value }, ...(merged.traces[id] ?? []).map((t) => ({ ...t, src: `${t.src} (remplacé)` }))];
        merged.confidence[id] = "manual";
      }
      // Trésorerie de DÉBUT = trésorerie de fin du mois précédent, si le conseiller l'a déclarée.
      const prevP = (() => { const [y, m] = period.slice(0, 7).split("-").map(Number); const d = new Date(Date.UTC(y, m - 2, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`; })();
      const prevEnd = ctxData.value_overrides?.[prevP]?.cash_end;
      if (!ctxData.value_overrides?.[period]?.cash_start && typeof prevEnd?.value === "number" && isFinite(prevEnd.value)) {
        merged.values.cash_start = prevEnd.value;
        merged.sources.cash_start = `trésorerie de fin ${prevP.slice(0, 7)} déclarée par le conseiller`;
        merged.traces.cash_start = [{ src: merged.sources.cash_start, value: prevEnd.value }];
        merged.confidence.cash_start = "manual";
      }
      // Contrôle : une trésorerie DÉCLARÉE doit être cohérente avec le flux net du relevé bancaire du mois.
      const flows = merged.kept.map((e) => e.aux?.netFlow as number | undefined).filter((x): x is number => typeof x === "number");
      const netFlow = flows.length ? Math.round(flows.reduce((a, b) => a + b, 0) * 100) / 100 : undefined; // un relevé par compte : flux additionnés
      const declared = merged.confidence.cash_end === "manual" || merged.confidence.cash_start === "manual";
      if (declared && netFlow != null && merged.values.cash_end != null && merged.values.cash_start != null) {
        const fe = (x: number) => Math.round(x).toLocaleString("fr-FR");
        const variation = merged.values.cash_end - merged.values.cash_start, gap = variation - netFlow;
        merged.flags.push(Math.abs(gap) > Math.max(500, Math.abs(merged.values.cash_start) * 0.01)
          ? { id: "_cash_recon", severity: "warn" as const, label: `Contrôle trésorerie : variation du mois ${fe(variation)} ${currency} (fin − début déclarées) vs flux net du relevé bancaire ${fe(netFlow)} ${currency} — écart ${fe(gap)} ${currency}. Un compte manque au relevé, ou un compte du relevé n'est pas dans ta trésorerie déclarée (ex. solde Shopify Payments, carte).` }
          : { id: "_cash_recon", severity: "info" as const, label: `Contrôle trésorerie OK : la variation déclarée correspond au flux net du relevé (${fe(netFlow)} ${currency}).` });
      }

      // 4) IA DE SECOURS : fichiers non reconnus, postes encore manquants, MOIS CIBLE explicite.
      const missingLines = lines.filter((l) => merged.values[l.id] == null);
      const missingIds = missingLines.map((l) => l.id);
      const fileNotes = [...manualByName.entries()].filter(([, m]) => m.note).map(([n, m]) => `${n} : ${m.note}`).join(" | ");
      const ctxText = [contextText(ctx?.data as Record<string, unknown> | null, sectorTable ? (costParams?.restaurant as Record<string, unknown> | undefined) : null),
        fileNotes ? `NOTES PAR FICHIER (contexte imposé) : ${fileNotes}` : ""].filter(Boolean).join("\n");
      // Secteur avec table des sources : chaque document est lu pour les postes que SA nature peut renseigner (même déjà
      // lus ailleurs — c'est ce qui permet de recouper et de retenir la source qui fait foi). Les documents de
      // référence (bail, prévisionnel, contexte) ne sont pas lus comme des données du mois.
      const references = sectorTable ? llmFiles.filter((f) => kindOf(f) === "reference") : [];
      if (references.length) merged.flags.push({ id: "_reference", severity: "info",
        label: `Documents de référence, non lus comme données du mois (${references.length}) : ${references.map((f) => f.original_name ?? f.id).join(", ")}. Change leur nature dans l'onglet Données s'ils portent des chiffres du mois.` });
      const readable = llmFiles.filter((f) => !references.includes(f));
      const linesFor = (f: FileRow): CatalogLine[] => {
        if (!sectorTable) return missingLines;
        const feeds = feedsOf(kindOf(f), activity);
        return feeds ? lines.filter((l) => feeds.includes(l.id)) : lines;
      };
      const natureFor = (f: FileRow): string => {
        if (!sectorTable) return "";
        const k = kindOf(f);
        return k && k !== "other"
          ? `NATURE DU DOCUMENT (classée avant lecture) : ${KIND_LABELS[k]}. ${KIND_READING_HINT[k] ?? ""}`
          : `NATURE DU DOCUMENT : non classée. Renseigne "doc_kind" parmi : ${DOC_KINDS.filter((x) => x !== "reference").map((x) => `${x} (${KIND_LABELS[x]})`).join(", ")}.`;
      };
      const extractTool = (ids: string[], askKind: boolean) => ({
        name: "emit_extraction",
        description: "Renvoie les postes que CE fichier permet de renseigner POUR LE MOIS CIBLE. N'invente jamais : si un poste est introuvable ou seulement disponible en cumul multi-mois, value=null avec la raison.",
        input_schema: {
          type: "object",
          properties: {
            source_type: { type: "string", enum: ["sales_export", "ads_dashboard", "bank_statement", "invoice", "payroll", "pnl", "other"] },
            ...(askKind ? { doc_kind: { type: "string", enum: DOC_KINDS.filter((x) => x !== "reference"), description: "Nature du document." } } : {}),
            currency: { type: "string", description: "Code ISO de la devise principale des montants (EUR, AED, HKD, USD, GBP…)" },
            period_covered: { type: "string", description: "Plage de dates couverte par le document, telle qu'affichée (ex. 2026-01-01 → 2026-08-31)" },
            fields: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  id: { type: "string", enum: ids.length ? ids : ["_none"] },
                  value: { type: ["number", "null"], description: "Montant brut DANS la devise du fichier, pour le MOIS CIBLE uniquement, ou null." },
                  provenance: { type: "string", description: "Où trouvé si value≠null ; sinon raison de l'absence." },
                },
                required: ["id", "value", "provenance"],
                additionalProperties: false,
              },
            },
          },
          required: ["currency", "fields"],
          additionalProperties: false,
        },
      });
      type ToolOut = { source_type?: string; doc_kind?: string; currency?: string; period_covered?: string; fields?: { id: string; value: number | null; provenance: string }[] };
      const llmExtracts: FileExtract[] = (readable.length && (sectorTable || missingIds.length))
        ? (await mapLimit(readable, 3, async (f) => {
            const catalogWant = linesFor(f); const known = kindOf(f);
            if (!catalogWant.length) return null;
            // Restauration : en plus des postes, les repères qui servent à croiser les matières (coût théorique des
            // articles vendus, valeurs de stock, achats repris dans l'inventaire). Ils ne deviennent jamais des postes.
            const want = sectorTable ? [...catalogWant, ...materialAuxLines(known), ...salesAuxLines(known), ...chargesAuxLines(known)] : catalogWant;
            const llmKey = await sha1(JSON.stringify({ v: 1, ids: want.map((l) => l.id), kind: known, ctx: ctxText, period, ...(sectorTable ? { facts: FACTS_VERSION } : {}) }));
            const hit = cache.get(f.id)?.extract as LlmCache | null | undefined;
            if (body.refresh !== true && hit?.llm_key === llmKey && hit.llm) return hit.llm;
            const r = await readOneFile(admin, f, { allowEdgeXlsx: false });
            if ("kind" in r || r.item.kind === "skipped") return null;
            const doc: FileItem = r.item;
            // Pièce en tableau : ses lignes (jours de vente, terminal, plateformes) sont lues ici, sans IA, et gardées
            // pour le programme d'audit. Si l'IA ne répond pas ou ne retient rien, la pièce reste lue pour l'audit
            // (rien n'est alors mis en cache : la lecture par l'IA sera retentée la fois suivante).
            const factsOf = (k: DocKind | null) => (sectorTable && doc.kind === "text" ? pieceFacts(k, doc.content) : null);
            const factsOnly = (): FileExtract | null => { const facts = factsOf(known);
              return facts ? { file: doc.name, type: "other", values: {}, sources: {}, ...(known ? { kind: known } : {}), facts } : null; };
            const content: unknown[] = [...filesToContentBlocks([doc]), { type: "text", text: `Classe ce fichier et renseigne UNIQUEMENT les postes présents pour ${period.slice(0, 7)}, via l'outil.` }];
            try {
              const askKind = !!sectorTable && (!known || known === "other");
              const { input } = await callAnthropicTool<ToolOut>({ model: MODELS.fast, system: PERFILE_SYSTEM(activity, want, ctxText, period, natureFor(f)),
                messages: [{ role: "user", content } as AnthropicMessage], tool: extractTool(want.map((l) => l.id), askKind), max_tokens: sectorTable ? 3000 : 1500 });
              if (!input) return factsOnly();
              const values: Record<string, number> = {}; const sources: Record<string, string> = {};
              for (const x of input.fields ?? []) {
                if (typeof x.value === "number" && isFinite(x.value) && x.provenance && x.provenance.trim())
                  { values[x.id] = x.value; sources[x.id] = x.provenance.trim(); }
              }
              const kind = known && known !== "other" ? known : isDocKind(input.doc_kind) ? input.doc_kind : known;
              // Détail des ventes en tableau : le coût théorique est additionné ligne à ligne ici, pas par l'IA.
              // Seulement si la lecture a retenu la pièce pour ce mois (au moins un poste donné).
              if (sectorTable && carriesItemCosts(kind) && doc.kind === "text" && Object.keys(values).length) {
                const ic = itemCostsFromTable(doc.content);
                if (ic) {
                  values._theoretical_cost = ic.cost; sources._theoretical_cost = ic.how;
                  if (ic.sales != null) values._theoretical_sales = ic.sales;
                }
              }
              const facts = factsOf(kind ?? null);
              const ex = { file: doc.name, type: (input.source_type ?? "other") as FileExtract["type"], currency: input.currency, values, sources, ...(kind ? { kind } : {}), ...(facts ? { facts } : {}) } as FileExtract;
              await admin.from("std_file_extracts").update({ extract: { llm_key: llmKey, llm: ex } as LlmCache }).eq("file_id", f.id).eq("period", period).eq("fingerprint", fpOf(f));
              return ex;
            } catch (e) { console.warn("lecture par fichier :", doc.name, e instanceof Error ? e.message : String(e)); return factsOnly(); }
          })).filter((x): x is FileExtract => !!x)
        : [];

      // 5) FINALISATION (calcul, contrôles, tri des absences).
      // Garde-fou de cohérence sur les valeurs lues par l'IA : une composante ne dépasse pas son total du mois
      // (ex. une capture Triple Whale non datée, cumul janv.→août, lue comme « pub Meta de juillet »).
      // Les pièces lues par l'IA et la comptabilité connectée passent ensemble dans l'arbitrage par nature de document.
      // Les repères des matières (stock, coût théorique) sont retirés des pièces : ils ne servent qu'au contrôle croisé.
      const { docs: matDocs, aux: materialAux } = splitMaterialAux(llmExtracts);
      const { docs: salesDocs, tenders } = splitSalesAux(matDocs, factor);
      const { docs: llmDocs, rentParts } = splitChargesAux(salesDocs, factor);
      const docExtracts: FileExtract[] = [...accountingDocs, ...llmDocs];
      for (const n of accountingNotes) merged.flags.push({ id: "_accounting_excluded", severity: "info", label: n });
      guardComponents(docExtracts, merged.values, merged.flags, currency);
      const out = finalize({ tpl: withCustomRatios(tpl, (ctx?.data as { custom_ratios?: unknown } | null)?.custom_ratios)!, activity, currency, period, entity: (client as { name?: string }).name ?? null,
        merged, llmExtracts: docExtracts, factor, fxSource, skipped,
        establishment: sectorOf(activity) === "restaurant" ? costParams?.restaurant : null,
        expectedBreakdowns: (at?.config as { expected_breakdowns?: { key: string; label: string }[] })?.expected_breakdowns });
      // Origine des chiffres : chaque ligne garde le fichier (identifiant), la page, la feuille ou la ligne qui l'ont donnée.
      attachRefs(out.data as Parameters<typeof attachRefs>[0], files.map((f) => ({ id: f.id, original_name: f.original_name })));
      const bankAccounts = [...new Set(merged.kept.flatMap((e) => (e.aux?.bankAccounts as string[] | undefined) ?? []))];
      // 6) CONTRÔLES CROISÉS + INDICE DE FIABILITÉ (onglet Audit, accueil) — comparés au mois précédent standardisé.
      const { data: prevSd } = await admin.from("standardized_data").select("data").eq("client_id", client_id).eq("period", prevP).eq("is_current", true).maybeSingle();
      const cur = flatValues(out.data);
      // Sources du CA posées côte à côte : candidats de l'arbitrage par nature (restauration) ou pièces au rôle « CA ».
      const outRows = (out.data as { sections?: { rows: { id: string; value?: unknown; source?: unknown; candidates?: Candidate[] }[] }[] }).sections?.flatMap((x) => x.rows) ?? [];
      const caRow = outRows.find((r) => r.id === "ca");
      // Charges dont la valeur retenue vient de la comptabilité elle-même : elles ne peuvent pas servir à la contrôler.
      const fromAccounting = (r: (typeof outRows)[number]) => { const ret = (r.candidates ?? []).filter((c) => c.retained);
        return ret.length ? ret.every((c) => c.kind === "accounting") : accountingDocs.some((d) => String(r.source ?? "").startsWith(d.file)); };
      const costKeys = costKeysOf(tpl.lines);
      const costsFromAccounting = outRows.filter((r) => costKeys.includes(r.id) && typeof r.value === "number" && fromAccounting(r)).reduce((t, r) => t + (r.value as number), 0);
      const caSources = sectorTable ? (caRow?.candidates ?? []).map((c) => ({ label: c.file, value: c.value, retained: c.retained, accounting: c.kind === "accounting" })) : undefined;
      // Matières : ce que chaque source en dit (caisse, inventaire, achats, comptabilité), la banque en repère.
      const bankMaterials = merged.confidence.food_cost !== "manual" ? merged.values.food_cost : merged.replaced?.food_cost?.value;
      const materials = sectorTable ? materialMeasures(docExtracts, materialAux, factor,
        typeof bankMaterials === "number" ? { value: bankMaterials, file: "relevé bancaire" } : null) : null;
      const controls = runControls(cur, prevSd ? flatValues(prevSd.data) : null, sectorTable ? [...merged.kept, ...accountingConn] : merged.kept, currency,
        { cogsMissing: merged.cogsMissing, activity, costKeys, revenueDocs: merged.revenueDocs, caSources, costsFromAccounting, materials });
      // Transactions brutes des 90 derniers jours (registre) : projection de trésorerie, leviers, contrôle de la carte.
      const [y, mo] = period.slice(0, 7).split("-").map(Number);
      const asOf = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
      type RegTx = { tx_date: string; amount: number; counterparty: string | null; label: string | null; account?: string | null; currency?: string | null; source?: string };
      let txsUsed: RegTx[] = [];
      if (typeof cur.cash_end === "number" || flowMap) {
        try {
          const since = new Date(Date.UTC(y, mo, 0) - 90 * 86400000).toISOString().slice(0, 10);
          const txs: RegTx[] = [];
          for (let off = 0; off < 20000; off += 1000) {
            const { data: page } = await admin.from("src_bank_transactions").select("tx_date, amount, counterparty, label, account, currency, source")
              .eq("client_id", client_id).gte("tx_date", since).lte("tx_date", asOf).order("tx_date").range(off, off + 999);
            // Devise d'origine conservée dans le registre : un compte tenu dans une autre devise (compte USD d'un
            // dossier en HKD, par exemple) est converti au taux du mois ; sans taux connu, ses flux restent écartés.
            txs.push(...((page ?? []) as RegTx[]).flatMap((t) => {
              const c = (t.currency ?? "").toUpperCase();
              if (!c || c === currency.toUpperCase()) return [{ ...t, amount: Number(t.amount) }];
              return typeof factor[c] === "number" ? [{ ...t, amount: Number(t.amount) * factor[c] }] : [];
            }));
            if (!page || page.length < 1000) break;
          }
          // Connecteur comptable préféré au relevé déposé (jamais les deux : pas de double comptage).
          // Banque reliée en direct (Lean, Airwallex) : préférée aussi aux mêmes comptes lus dans un logiciel comptable.
          txsUsed = preferDirectBank(txs.some((t) => isApiBankSource(t.source)) ? txs.filter((t) => t.source !== "pennylane_file") : txs);
        } catch (e) { console.warn("registre bancaire :", e instanceof Error ? e.message : String(e)); }
      }
      const classOf = (t: RegTx) => classifyDebit(`${t.label ?? ""} ${t.counterparty ?? ""}`, categoryRules, t.amount);
      // CONTRÔLE CARTE ↔ CLASSEMENT : un coût mal classé fausse la cascade (doctrine) — tous comptes, mois du rapport.
      if (flowMap?.outflows?.length && txsUsed.length) {
        const ym = period.slice(0, 7);
        const monthDebits = txsUsed.filter((t) => t.amount < 0 && t.tx_date.slice(0, 7) === ym).map((t) => ({ amount: t.amount, cat: classOf(t).cat, text: `${t.label ?? ""} ${t.counterparty ?? ""}` }));
        const gaps = mapDiscrepancies(flowMap, monthDebits);
        const catFr: Record<string, string> = { ...CP_CATEGORY_LABELS, unknown: "non classé", social: "charges sociales", refund: "remboursements" };
        const fe = (x: number) => Math.round(x).toLocaleString("fr-FR");
        const ctl: Control = gaps.length
          ? { id: "carte_flux", label: "Carte des flux ↔ classement du relevé", status: "ecart",
              detail: gaps.slice(0, 6).map((g) => `« ${g.payee} » : ${fe(g.amount)} ${currency} classés « ${catFr[g.found] ?? g.found} » alors que la carte dit « ${g.expected} » (${g.count} débit${g.count > 1 ? "s" : ""})`).join(" · "),
              action: "Corrige la règle dans « Contreparties », ou mets à jour la carte des flux si c'est elle qui est fausse." }
          : { id: "carte_flux", label: "Carte des flux ↔ classement du relevé", status: "ok", detail: `Les dépenses du mois sont classées comme le décrit la carte des flux (${flowMap.outflows.length} postes de sortie).` };
        controls.push(ctl);
      }
      // PROGRAMME D'AUDIT (restauration), cycle par cycle : chaque test ne tourne que si ses pièces sont là ; ceux qui
      // n'ont pas pu tourner sont listés à part avec la pièce qui manque, sans peser sur la fiabilité.
      const notCovered: NotCovered[] = [];
      let auditCarry: AuditCarry | null = null;
      let conclude: ((cs: Control[]) => AuditConclusion) | null = null;
      if (sectorTable) {
        try {
          const ymA = period.slice(0, 7);
          const money = (x: number) => { try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(x); } catch { return `${Math.round(x).toLocaleString("fr-FR")} ${currency}`; } };
          // Mouvements bancaires du mois : ceux des relevés déposés, sinon ceux des banques connectées (registre).
          const fileMoves = merged.kept.flatMap((e) => (e.aux?.moves as BankMove[] | undefined) ?? []);
          const moves: BankMove[] = fileMoves.length ? fileMoves
            : txsUsed.filter((t) => t.tx_date.slice(0, 7) === ymA).map((t): BankMove => [t.tx_date, t.amount, `${t.label ?? ""} ${t.counterparty ?? ""}`.trim(), t.account ?? ""]);
          const pieces = llmExtracts.filter((e) => e.facts).map((e) => ({ file: e.file, facts: convertFacts(e.facts!, (x) => convert(x, e.currency, factor)) }));
          const prevV = prevSd ? flatValues(prevSd.data) : null, carry = (prevSd?.data as { audit_carry?: AuditCarry } | null)?.audit_carry ?? null;
          const common = { v: cur, prev: prevV, period, pieces, moves, hasBank: moves.length > 0, carry, money, t: thresholdsOf(cur.ca) };
          const sales = salesAudit({ ...common, tenders, establishment: costParams?.restaurant as { service_charge_pct?: number } | undefined });
          const purchases = purchasesAudit({ ...common, materials });
          const personnel = personnelAudit(common);
          const rentSource = String(outRows.find((r) => r.id === "rent")?.source ?? "");
          const charges = chargesAudit({ ...common, rentParts, establishment: costParams?.restaurant as { rent?: number } | undefined, rentFromDossier: rentSource.startsWith("paramètres de l'établissement") });
          const statements = merged.kept.flatMap((e) => (e.aux?.statement ? [e.aux.statement as StatementFacts] : []));
          const cash = cashAudit({ ...common, statements });
          auditCarry = { ...sales.carry, ...purchases.carry, ...personnel.carry, ...charges.carry, ...cash.carry };
          // Revue d'ensemble : du résultat à la trésorerie, avec ce que les cycles viennent d'établir.
          const overall = overallAudit({ ...common, flows: cash.flows, now: auditCarry });
          for (const part of [sales, purchases, personnel, charges, cash, overall]) { controls.push(...part.controls); notCovered.push(...part.notCovered); }
          conclude = (cs) => auditConclusion(cs, notCovered, cur, common.t, money);
        } catch (e) { console.warn("programme d'audit :", e instanceof Error ? e.message : String(e)); }
      }
      const reliability = reliabilityIndex(cur, controls, merged.kept, activity);
      const controlsOut = sectorTable ? tagControls(controls) : controls;
      const coverage = sectorTable ? auditCoverage(controlsOut, notCovered, conclude?.(controlsOut)) : null;
      // 7) TRÉSORERIE À 13 SEMAINES (registre : flux au jour) — seulement si la trésorerie de fin de mois est connue.
      let cashForecast: unknown = null;
      let paymentLv: PaymentLevers | null = null;
      if (typeof cur.cash_end === "number") {
        try {
          // Neutralisés : débits qualifiés « interne » par les règles du dossier (virements entre comptes, interco).
          // Un virement « interne » vers un compte HORS trésorerie (carte des flux) sort bien de la trésorerie suivie.
          const exclude = (t: { amount: number; label?: string | null; counterparty?: string | null }) =>
            t.amount < 0 && classifyDebit(`${t.label ?? ""} ${t.counterparty ?? ""}`, categoryRules, t.amount).cat === "internal"
            && !isOutOfTreasury(`${t.label ?? ""} ${t.counterparty ?? ""}`, perimeter);
          // Scénario PLAN : objectif de CA annuel (même base que le CA du dashboard) → CA mensuel nécessaire
          // d'ici décembre, rapporté au rythme des 2 derniers mois → facteur appliqué aux flux variables.
          // L'objectif peut être donné tel que le client le dit : ca_annual = CA net (base du dashboard) ;
          // ca_annual_gross = CA HT AVANT retours et remises → converti en net au ratio net / brut de l'année.
          let plan: { label: string; factor: (ym: string) => number } | undefined;
          const caNetObj = Number(ctxData.objectives?.ca_annual), caGrossObj = Number(ctxData.objectives?.ca_annual_gross);
          if ((caNetObj > 0 || caGrossObj > 0) && typeof cur.ca === "number" && cur.ca > 0) {
            const { data: ytd } = await admin.from("standardized_data").select("period, data").eq("client_id", client_id).eq("is_current", true)
              .gte("period", `${y}-01-01`).lt("period", period);
            const valOf = (d: unknown, k: string) => { const v = flatValues(d as never)[k]; return typeof v === "number" ? v : 0; };
            const done = (ytd ?? []).reduce((s, r) => s + valOf(r.data, "ca"), 0) + cur.ca;
            const doneGross = (ytd ?? []).reduce((s, r) => s + valOf(r.data, "gross_sales"), 0) + (typeof cur.gross_sales === "number" ? cur.gross_sales : 0);
            const netRatio = doneGross > 0 ? done / doneGross : null;
            const caAnnual = caNetObj > 0 ? caNetObj : netRatio ? caGrossObj * netRatio : 0;
            const M = (x: number) => `${(Math.round(x / 1e4) / 100).toLocaleString("fr-FR")} M`;
            const prevCa = prevSd ? valOf(prevSd.data, "ca") : 0;
            const recentMonthly = prevCa > 0 ? (cur.ca + prevCa) / 2 : cur.ca;
            const left = 12 - mo;
            if (left > 0 && caAnnual > 0) {
              const need = Math.max(0, caAnnual - done) / left;
              const k = Math.min(3, Math.max(0.3, need / recentMonthly));
              plan = { label: caNetObj > 0 ? `plan ${M(caAnnual)}` : `plan ${M(caGrossObj)} HT avant retours (≈ ${M(caAnnual)} net)`,
                factor: (ym) => (ym.startsWith(String(y)) ? k : 1) };
            }
          }
          // Périmètre (carte des flux) : un compte hors trésorerie ne pèse ni sur la projection ni sur les leviers.
          const inScope = txsUsed.filter((t) => !isOutOfTreasury(t.account, perimeter));
          const outAccounts = [...new Set(txsUsed.filter((t) => isOutOfTreasury(t.account, perimeter)).map((t) => t.account as string))];
          cashForecast = forecastCash(inScope, asOf, cur.cash_end, { exclude, plan });
          if (cashForecast && outAccounts.length) {
            const outMonthly = -txsUsed.filter((t) => t.amount < 0 && outAccounts.includes(t.account as string)).reduce((s, t) => s + t.amount, 0) / 3;
            (cashForecast as CashForecast).hypotheses.push(`Hors trésorerie (carte des flux) : ${outAccounts.join(", ")} — ses paiements (≈ ${Math.round(outMonthly).toLocaleString("fr-FR")} ${currency}/mois) ne sont pas projetés sur ta trésorerie ; s'ils doivent être remboursés par le shop, c'est une dette à prévoir.`);
          }
          // LEVIERS DE DÉCALAGE : argent avancé dans le mois par poste (débits classés par les règles du dossier)
          // + scénario de projection si 30 jours de délai sont obtenus.
          const debits = inScope.filter((t) => t.amount < 0).map((t) => {
            const c = classOf(t);
            return { tx_date: t.tx_date, amount: t.amount, cat: c.cat, platform: c.platform, counterparty: t.counterparty, label: t.label };
          });
          // Leviers décrits par la carte (un par poste pub / stock / logistique payé depuis la trésorerie) ; à défaut, postes par défaut.
          const lv = paymentLevers(debits, period, ((cashForecast as CashForecast | null)?.oneoffs ?? []).map((o) => o.counterparty), leverDefsFromMap(flowMap));
          if (lv) { if (cashForecast) lv.scenario = leverScenario(cashForecast as CashForecast, lv.total); paymentLv = lv; }
        } catch (e) { console.warn("trésorerie 13 semaines :", e instanceof Error ? e.message : String(e)); }
      }
      dataToSave = { ...out.data, controls: controlsOut, reliability, ...(coverage ? { audit_coverage: coverage } : {}), ...(auditCarry ? { audit_carry: auditCarry } : {}), ...(cashForecast ? { cash_forecast: cashForecast } : {}), ...(paymentLv ? { payment_levers: paymentLv } : {}), meta: { ...(out.data.meta as Record<string, unknown>), engine: ENGINE_VERSION, files_period: filesPeriod, registry_check: registryCheck,
        ...(merged.cogsMissingProducts?.length ? { cogs_missing_products: merged.cogsMissingProducts.slice(0, 60) } : {}),
        ...(bankAccounts.length ? { bank_accounts: bankAccounts } : {}) } };
      missing = out.missing;
      usage = { parsers: merged.kept.length, llm: llmExtracts.length, files: files.length };
    } else {
      // GÉNÉRIQUE (activités sans catalogue) : l'IA produit directement la structure.
      const docs = await readClientFiles(admin, files);
      const configGuide = at?.config && Object.keys(at.config).length ? JSON.stringify(at.config) : "";
      const guide = [ACTIVITY_GUIDE[activity] ?? "", configGuide].filter(Boolean).join(" ");
      const ctxBlock = { type: "text", text: `CONTEXTE CLIENT:\n${JSON.stringify(ctx?.data ?? {}, null, 2)}\n\nFICHIERS DU MOIS (${docs.length}) :` };
      const fileBlocks = docs.length ? filesToContentBlocks(docs) : [{ type: "text", text: "(aucun fichier déposé pour ce mois)" }];
      const content: unknown[] = [ctxBlock, ...fileBlocks, { type: "text", text: "Produis maintenant le JSON standardisé selon les règles." }];
      const res = await callAnthropic({ model: MODELS.fast, system: SYSTEM(activity, guide), messages: [{ role: "user", content } as AnthropicMessage], max_tokens: 8000 });
      usage = res.usage;
      const parsed = extractJson<{ data?: unknown; missing_items?: unknown[] }>(res.text);
      dataToSave = parsed.data ?? {};
      missing = parsed.missing_items ?? [];
      if (activity && activity !== "inconnu") {
        console.warn(`standardize-data: chemin générique pour activité « ${activity} » (pas de catalogue)`);
        const d = dataToSave as { flags?: unknown[] };
        d.flags = [...(Array.isArray(d.flags) ? d.flags : []),
          { id: "_degraded", severity: "warn", label: `Extraction en mode générique (pas de catalogue pour l'activité « ${activity} ») — données appauvries. Vérifie la configuration de l'activité.` }];
      }
    }

    // Diagnostic : calcule tout SANS enregistrer de version (le cache d'extraction, lui, est alimenté).
    // Avec `compare_version` (cas de test réel) : la relecture est comparée à cette version figée du même mois, et
    // seule la liste des écarts est renvoyée. `ignore` : chiffres à ne pas comparer (écarts connus du cas de test).
    if (body.dry_run && body.compare_version != null) {
      const { data: ref } = await admin.from("standardized_data").select("version, data, created_at")
        .eq("client_id", client_id).eq("period", period).eq("version", Number(body.compare_version)).maybeSingle();
      if (!ref) return json({ error: `version ${body.compare_version} introuvable pour ce mois` }, 404);
      const diff = referenceDiff(ref.data, dataToSave, Array.isArray(body.ignore) ? body.ignore.slice(0, 200) : null);
      return json({ ok: true, dry_run: true, usage, compare: { version: ref.version, saved_at: ref.created_at,
        engine_ref: (ref.data as { meta?: { engine?: string } } | null)?.meta?.engine ?? null, engine_now: ENGINE_VERSION, summary: diffSummary(diff), ...diff } });
    }
    if (body.dry_run) return json({ ok: true, partial: false, dry_run: true, data: dataToSave, missing_items: missing, usage, qualification });

    const saved = await insertVersion(admin, "standardized_data", { client_id, period }, {
      activity_type_id: client.activity_type_id,
      data: dataToSave ?? {},
      missing_items: missing ?? [],
      source: "ai",
      created_by: user.id,
    }, {
      // Garde-fou anti-régression seulement À MOTEUR ÉGAL : une version d'un moteur plus récent n'est pas
      // une régression (répartitions erronées supprimées, nouvelles sources) → toujours appliquée.
      demoteIfPoorer: (cand, cur) => ((cur.data as { meta?: { engine?: string } })?.meta?.engine === ENGINE_VERSION) && poorerStandardized(cand, cur),
    });

    const demoted = (saved as { _demoted?: boolean })._demoted === true;
    return json({ ok: true, partial: false, standardized_data: saved, usage, demoted,
      ...(demoted ? { warning: "Version enregistrée mais NON appliquée : elle est plus pauvre (moins de breakdowns) que la version courante. L'ancienne, plus riche, est conservée." } : {}) });
  } catch (e) {
    console.error("standardize-data:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
