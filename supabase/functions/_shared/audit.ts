// AUDIT APPROFONDI DU MOIS — module PUR (aucun accès base), partagé par le cockpit et les tests.
//
// La démarche d'un auditeur, appliquée aux chiffres lus dans les pièces. Elle ne bloque pas l'envoi du rapport :
// c'est la vérification interne de l'équipe, en plus du Contrôle qualité.
//  1. Seuil de signification : en dessous, un écart ne change pas la lecture du mois (1 % du CA par défaut).
//  2. Programme de travail par poste : les cinq assertions (existence, exhaustivité, exactitude, bonne période,
//     bon classement) testées depuis les pièces, plus les vérifications à faire à la main, poste par poste.
//  3. Revue analytique sectorielle : chaque ratio face au repère du secteur, aux 3 mois précédents et au
//     prévisionnel. Un ratio hors repère demande une explication écrite.
//  4. Recoupements : des chiffres qui doivent se tenir entre eux (pont du CA, continuité de la trésorerie, loyer
//     face à l'échéance notée au dossier, coût horaire, capacité de la salle…).
//  5. Conclusion : un avis proposé d'après ce qui précède ; l'équipe le confirme ou le change.
import { assess, effectiveBench, type BenchOverride } from "./benchmarks.ts";
import { CONTROL_ORIGIN, ENGINE_VARIATIONS, type AuditConclusion, type CheckNature, type FailedCycle, type NotCovered } from "./auditPlan.ts";
export { ENGINE_VARIATIONS, NATURE_LABELS, type CheckNature } from "./auditPlan.ts";
import { estimateRange, rangeSwingPct, type EstimateRange } from "./estimateRange.ts";
import type { CashEvent } from "./cashEvents.ts";
import { KIND_LABELS, isDocKind, lineSources, type DocKind } from "./docKinds.ts";
import { stillJudged } from "./decisions.ts";
import { isWeakProof, proofOf, sourcesOf, type Proof, type Row } from "./proof.ts";
export { isWeakProof, proofOf, type Proof, type Row } from "./proof.ts";
import { DEFAULT_MATERIALITY_PCT, materialityOfRows, type Materiality } from "./materiality.ts";
export type { Materiality } from "./materiality.ts";
import type { Control } from "./controls.ts";
import { ROW_CHECK_ORIGIN } from "./rowChecks.ts";
import { checkNote, conclusionOf, gradeControls, isSoft, monthControls, type Grade, type Graded } from "./verdict.ts";

export type Level = "ok" | "warn" | "ko" | "na";
export type AssertionKey = "existence" | "exhaustivite" | "exactitude" | "periode" | "classement";
export const ASSERTIONS: { key: AssertionKey; short: string; label: string; question: string }[] = [
  { key: "existence", short: "Ex", label: "Existence", question: "Une pièce justifie-t-elle le chiffre ?" },
  { key: "exhaustivite", short: "Co", label: "Exhaustivité", question: "Rien ne manque-t-il (facture, compte, jour) ?" },
  { key: "exactitude", short: "Ac", label: "Exactitude", question: "Le montant est-il recoupé par une autre source ?" },
  { key: "periode", short: "Pé", label: "Bonne période", question: "La pièce porte-t-elle bien sur le mois ?" },
  { key: "classement", short: "Cl", label: "Bon classement", question: "Le chiffre vient-il de la pièce qui fait foi pour ce poste ?" },
];
export interface Assertion { key: AssertionKey; status: Level; detail: string }

export const PROOF_LABELS: Record<Proof, string> = {
  recoupe: "recoupé", piece: "une pièce", arbitre: "source qui fait foi", tranche: "tranché", lu_ia: "lu par l'IA", conflit: "en conflit",
  estime: "estimé", declare: "saisi à la main", sans_piece: "sans pièce",
};
export const PROOF_HINTS: Record<Proof, string> = {
  recoupe: "Au moins deux pièces de nature différente donnent le même montant.",
  piece: "Lu dans une seule pièce (ou dans plusieurs pièces de même nature), sans source indépendante pour le recouper.",
  arbitre: "Les pièces diffèrent : le moteur a retenu celle qui fait foi pour ce poste, sans décision humaine.",
  tranche: "Arrêté par le conseiller, pièces à l'appui : choix entre des pièces qui différaient, ou lecture confirmée.",
  lu_ia: "Lu par l'IA dans une seule pièce, sans autre pièce qui donne le même montant : à confirmer par le conseiller ou par une seconde source.",
  conflit: "Les pièces se contredisent et aucune ne fait foi : à trancher.",
  estime: "Calculé par hypothèse : aucune pièce du mois ne donne ce montant.",
  declare: "Saisi par le conseiller, sans pièce du mois pour l'appuyer.",
  sans_piece: "Aucune pièce du mois n'est rattachée à ce chiffre.",
};
export type Risk = "eleve" | "moyen" | "faible";
export const RISK_LABELS: Record<Risk, string> = { eleve: "élevé", moyen: "moyen", faible: "faible" };

export interface AuditPost {
  id: string; label: string; value: number | null; unit?: string; money: boolean;
  risk: Risk; significant: boolean;
  /** Niveau de preuve du chiffre. */
  proof: Proof;
  /** Montant au-dessus du seuil de travail qui repose sur une preuve faible : réserve automatique tant que la revue ne la lève pas. */
  weak: boolean;
  /** Fourchette d'un montant estimé (part estimée à plus ou moins 25 %), et son écart le plus grand en % du chiffre d'affaires. */
  range?: EstimateRange & { swing: number | null };
  /** Part du seuil de signification (1 = le seuil). null pour un poste qui n'est pas un montant. */
  share: number | null;
  assertions: Assertion[];
  procedures: string[];
  files: string[];
  /** Mois précédents, du plus ancien au plus récent. */
  history: (number | null)[];
  forecast: number | null;
}
export interface AnalyticLine {
  id: string; label: string; value: number; unit?: string;
  avg3: number | null; gap: number | null; gapUnit: "pts" | "%";
  forecast: number | null;
  bench: { level: "good" | "warn" | "bad"; ref: string } | null;
  flag: boolean; why: string[];
}
export type CheckStatus = "ok" | "minor" | "material" | "na";
/** kind : `amount` deux montants qui doivent être égaux, `ratio` un taux plausible, `engine` un contrôle du moteur,
 *  `variation` un poste qui bouge d'un mois à l'autre (à expliquer, pas un écart de recoupement). */
export interface CrossCheck { id: string; kind: "amount" | "ratio" | "engine" | "variation"; label: string; expected: number | null; actual: number | null; gap: number | null; unit?: string; status: CheckStatus; detail: string; action?: string; rowId?: string;
  /** Note du verdict unique (verdict.ts), et l'écart expliqué par l'équipe (note qui porte encore sur l'écart d'aujourd'hui). */
  grade?: Grade; explained?: boolean;
  /** cycle d'audit du recoupement, parts : montants qui composent l'écart. Servent à ne cumuler qu'une fois une erreur vue par deux tests. */
  cycle?: string; parts?: number[];
  /** Ce que le recoupement prouve (entre sources, cohérence d'une source, mois précédents, vraisemblance). */
  nature?: CheckNature;
  /** Les sources à l'origine du recoupement : pièces du mois (avec leur type) et références hors pièce (mois précédent, dossier). */
  sources?: CheckSource[];
  /** Les chiffres du mois mis en jeu : à ouvrir à côté de leur pièce pour agir sur un écart. */
  rows?: { id: string; label: string }[] }
/** rowId : le chiffre du mois qui porte cette pièce (pour l'ouvrir à côté de lui). kind : type de pièce, ou « historique » / « dossier » hors pièce. */
export interface CheckSource { file: string; kind?: string | null; rowId?: string }
export type Opinion = "sans_reserve" | "avec_reserves" | "defavorable" | "impossible";
export const OPINION_LABELS: Record<Opinion, string> = {
  sans_reserve: "Sans réserve", avec_reserves: "Avec réserves", defavorable: "Défavorable", impossible: "Impossibilité de conclure",
};
export const OPINION_HINTS: Record<Opinion, string> = {
  sans_reserve: "Les chiffres du mois sont justifiés, recoupés et cohérents avec le secteur.",
  avec_reserves: "Les chiffres tiennent, sauf les points listés : à garder en tête en lisant le rapport.",
  defavorable: "Un écart significatif fausse la lecture du mois : le rapport ne doit pas partir en l'état.",
  impossible: "Il manque des pièces essentielles : on ne peut pas se prononcer.",
};

/** Ce que l'équipe a noté pour le mois (table month_decisions, voir decisions.ts). `value` : le chiffre jugé (poste),
 *  le ratio ou l'écart expliqué. Si le chiffre a changé depuis, la note est « à revoir » : elle ne compte plus. */
export interface PostReview { status: "ok" | "reserve"; note?: string; value?: number; by?: string; at?: string }
export interface AuditNote { note: string; value?: number; by?: string; at?: string }
export interface AuditReview {
  posts?: Record<string, PostReview>;
  analytics?: Record<string, AuditNote>;
  /** Écart d'un recoupement expliqué par l'équipe (décalage de date, pièce à venir…) : traité, mais le montant reste compté dans l'avis. */
  checks?: Record<string, AuditNote>;
  conclusion?: { opinion: Opinion; note?: string; by?: string; at?: string };
}
/** La revue d'un poste, si elle porte encore sur le chiffre d'aujourd'hui. */
export function validPost(review: AuditReview | null | undefined, id: string, value: unknown): PostReview | null {
  const r = review?.posts?.[id];
  return r && stillJudged(r.value, value) ? r : null;
}
/** Une note (ratio, écart) écrite, et qui porte encore sur la valeur d'aujourd'hui. */
export const validNote = (n: AuditNote | null | undefined, value: unknown): boolean => !!n?.note?.trim() && stillJudged(n.value, value);
/** Une note devenue « à revoir » : écrite, mais le chiffre a changé depuis. */
export const staleNote = (n: { note?: string; value?: number } | null | undefined, value: unknown): boolean => !!n && n.value != null && !stillJudged(n.value, value);

const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const isDecidedRow = (r: Row) => r.confidence === "manual" && /^correction du conseiller/.test(String(r.source ?? ""));
/** Montant fragile : en devise, au-dessus du seuil de travail, et sans preuve solide (estimé, saisi à la main, sans pièce). */
export const isWeakFigure = (r: Row | undefined, currency: string, performance: number): boolean => {
  const v = r ? num(r.value) : null;
  return !!r && r.unit === currency && v != null && Math.abs(v) >= performance && isWeakProof(proofOf(r));
};
const nf = (n: number, d = 0) => n.toLocaleString("fr-FR", { maximumFractionDigits: d });
// Un seul mois d'historique : « le mois précédent », pas « la moyenne des 1 mois précédents ».
const pastAvg = (n: number) => (n > 1 ? `la moyenne des ${n} mois précédents` : "le mois précédent");

// ---------------------------------------------------------------------------------------------------------------
// 1. Seuil de signification
// ---------------------------------------------------------------------------------------------------------------
/** Seuil du mois : le seuil unique du dossier (materiality.ts), pris sur le CA net, à défaut sur les charges. */
export function materialityOf(rows: Row[], currency: string, pct: number = DEFAULT_MATERIALITY_PCT): Materiality {
  return materialityOfRows(rows, currency, pct)
    ?? { overall: 0, performance: 0, trivial: 0, basis: "ni CA ni charges lus ce mois", custom: pct !== DEFAULT_MATERIALITY_PCT, pct, on: "ca" };
}

// ---------------------------------------------------------------------------------------------------------------
// 2. Programme de travail par poste
// ---------------------------------------------------------------------------------------------------------------
const PROCEDURES: Record<string, string[]> = {
  gross_sales: ["Rapprocher le Z mensuel du cumul des Z journaliers.", "Vérifier qu'aucun jour d'ouverture ne manque au détail des ventes."],
  discounts: ["Parcourir les remises les plus fortes : motif, qui les a accordées.", "Comparer au taux des mois précédents."],
  comps: ["Parcourir les offerts et annulations : motif, responsable, heure (annulations après encaissement).", "Rapprocher les offerts personnel de la politique de l'établissement."],
  ca: ["Rapprocher le CA du Z de caisse mensuel et du cumul des Z journaliers.", "Rapprocher les encaissements (terminal carte, plateformes, espèces déposées) des ventes.",
    "Contrôler les ventes des 2 premiers et 2 derniers jours du mois (séparation des périodes).", "Vérifier le traitement du service charge (gardé par l'établissement ou reversé)."],
  service_charge: ["Vérifier le taux appliqué sur les additions et ce qui est reversé au personnel."],
  food_sales: ["Rapprocher du détail des ventes par famille."],
  beverage_sales: ["Rapprocher du détail des ventes par famille."],
  delivery_sales: ["Rapprocher des relevés des plateformes (ventes brutes, remboursements)."],
  food_cost: ["Recalculer : stock d'ouverture + achats du mois − stock de clôture.", "Rapprocher les achats des 3 plus grosses factures fournisseurs.",
    "Vérifier l'inventaire de clôture : date, valorisation au coût d'achat, signature.", "Repérer les factures datées du mois voisin (livrées un mois, facturées l'autre)."],
  beverage_cost: ["Recalculer la consommation boissons depuis l'inventaire de cave.", "Vérifier les sorties non vendues (casse, offerts, personnel)."],
  payroll: ["Rapprocher le journal de paie des virements de salaires sur le relevé.", "Vérifier que charges sociales et cotisations retraite (MPF à Hong Kong) sont comprises.",
    "Contrôler extras, heures supplémentaires et primes inhabituelles.", "Vérifier effectif et heures face au planning."],
  labor_hours: ["Rapprocher du planning et des pointages."],
  headcount: ["Rapprocher de la liste du personnel (entrées, sorties du mois)."],
  rent: ["Rapprocher du bail : loyer de base, charges, indexation, loyer variable sur le CA.", "Vérifier le paiement sur le relevé bancaire.",
    "Un loyer payé d'avance doit être étalé : noter l'échéance au dossier."],
  energy: ["Vérifier la période de consommation des factures (relevés à cheval sur deux mois).", "Comparer à la moyenne des 3 derniers mois et à la saison."],
  delivery_fees: ["Rapprocher des relevés des plateformes : commission, frais marketing, remboursements.", "Comparer le taux au contrat de chaque plateforme."],
  payment_fees: ["Rapprocher du rapport de règlement du terminal.", "Comparer le taux moyen au contrat de l'acquéreur."],
  marketing: ["Parcourir les dépenses : nature, pièce, période couverte.", "Repérer les engagements pluri-mensuels à étaler."],
  other_opex: ["Parcourir le détail des frais généraux : nature, pièce, période.", "Repérer les charges non récurrentes, d'investissement ou personnelles."],
  covers: ["Rapprocher du Z de caisse et du logiciel de réservation.", "Vérifier le traitement des couverts de privatisation et de livraison."],
  open_days: ["Rapprocher du calendrier d'ouverture (fermetures, jours fériés)."],
  service_hours: ["Rapprocher des horaires d'ouverture et des services exceptionnels."],
  seats: ["Vérifier la capacité de la salle (terrasse saisonnière comprise ou non)."],
  cash_start: ["Doit être égal au solde de clôture du mois précédent, compte par compte."],
  cash_end: ["Rapprocher du relevé de fin de mois de chaque compte (tous les comptes de l'établissement).", "Lister les opérations en suspens (chèques, virements non encore passés)."],
};
const GENERIC_PROCEDURES = ["Rapprocher le montant de sa pièce source.", "Comparer aux mois précédents et expliquer toute variation significative."];
const HIGH_RISK = new Set(["ca", "food_cost", "payroll", "cash_end"]);
const MONTHS: Record<string, number> = {
  jan: 1, janv: 1, january: 1, janvier: 1, feb: 2, fev: 2, "fév": 2, february: 2, "février": 2, fevrier: 2, mar: 3, march: 3, mars: 3,
  apr: 4, avr: 4, april: 4, avril: 4, may: 5, mai: 5, jun: 6, june: 6, juin: 6, jul: 7, july: 7, juil: 7, juillet: 7,
  aug: 8, august: 8, "aoû": 8, aout: 8, "août": 8, sep: 9, sept: 9, september: 9, septembre: 9, oct: 10, october: 10, octobre: 10,
  nov: 11, november: 11, novembre: 11, dec: 12, "déc": 12, december: 12, "décembre": 12, decembre: 12,
};
/** Les mois (AAAA-MM) cités dans un texte de pièce : « 2026-11 », « 2026_11_30 », « Nov 2026 », « 30 novembre 2026 ». */
export function monthsIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/(20\d{2})[-_./](0[1-9]|1[0-2])(?![0-9])/g)) out.add(`${m[1]}-${m[2]}`);
  for (const m of text.matchAll(/\b([A-Za-zÀ-ÿ]{3,9})\.?\s+(20\d{2})\b/g)) {
    const k = MONTHS[m[1].toLowerCase()];
    if (k) out.add(`${m[2]}-${String(k).padStart(2, "0")}`);
  }
  return [...out];
}
const monthFr = (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });

function existence(r: Row | undefined): Assertion {
  const k = "existence" as const;
  if (!r || num(r.value) == null) return { key: k, status: "ko", detail: "Chiffre absent du mois." };
  const proof = proofOf(r);
  if (proof === "tranche") return { key: k, status: "ok", detail: "Tranché par le conseiller, d'après les pièces." };
  if (proof === "declare") return { key: k, status: "warn", detail: "Saisi par le conseiller : aucune pièce du mois ne le donne." };
  if (r.confidence === "estimated") return { key: k, status: "ko", detail: "Estimé : aucune pièce du mois ne le donne." };
  const file = sourcesOf(r)[0]?.file;
  if (file || r.source) return { key: k, status: "ok", detail: file ? `Pièce : ${file}.` : `Origine : ${String(r.source).slice(0, 120)}.` };
  return { key: k, status: "warn", detail: "Origine non tracée." };
}
function exactitude(r: Row | undefined, significant: boolean): Assertion {
  const k = "exactitude" as const;
  if (!r || num(r.value) == null) return { key: k, status: "na", detail: "Pas de montant à recouper." };
  const n = r.candidates?.length ?? 0;
  switch (r.confidence) {
    case "corroborated": return { key: k, status: "ok", detail: `${n || 2} pièces concordent.` };
    case "parsed": return { key: k, status: "ok", detail: "Lu ligne à ligne dans le relevé." };
    case "manual": return proofOf(r) === "tranche"
      ? { key: k, status: "ok", detail: "Valeur arrêtée par le conseiller, pièces à l'appui." }
      : { key: k, status: significant ? "warn" : "ok", detail: "Valeur saisie par le conseiller, sans pièce pour la recouper." };
    case "arbitrated": return { key: k, status: "warn", detail: r.origin === "ia" && !r.read_twice
      ? "Les pièces diffèrent : le moteur a retenu la plus fiable, lue par l'IA, sans décision humaine." : "Les pièces diffèrent : le moteur a choisi la plus fiable, sans décision humaine." };
    case "conflict": return { key: k, status: "ko", detail: "Les pièces se contredisent : à trancher dans Données." };
    case "estimated": return { key: k, status: "ko", detail: "Valeur estimée : rien à recouper." };
    default: if (r.origin === "ia" && !r.read_twice) return { key: k, status: significant ? "warn" : "ok", detail: "Lu par l'IA dans une seule pièce : à confirmer en ouvrant la pièce." };
      return significant
      ? { key: k, status: "warn", detail: "Une seule pièce : pas de recoupement automatique, à vérifier à la main." }
      : { key: k, status: "ok", detail: "Une seule pièce ; montant sous le seuil de travail." };
  }
}
function periode(r: Row | undefined, period: string): Assertion {
  const k = "periode" as const;
  if (!r || num(r.value) == null) return { key: k, status: "na", detail: "Pas de pièce." };
  const text = [...sourcesOf(r).map((x) => `${x.file} ${x.loc}`), r.source ?? ""].join(" ");
  const ym = period.slice(0, 7);
  const found = monthsIn(text);
  if (!found.length) return { key: k, status: "na", detail: "Aucune date lisible dans la pièce : vérifier la période à la main." };
  const others = found.filter((m) => m !== ym);
  if (!others.length) return { key: k, status: "ok", detail: `La pièce porte sur ${monthFr(ym)}.` };
  if (found.includes(ym)) return { key: k, status: "warn", detail: `Pièce à cheval : cite aussi ${others.map(monthFr).join(", ")}.` };
  return { key: k, status: "warn", detail: `Pièce datée de ${others.map(monthFr).join(", ")}, pas de ${monthFr(ym)}.` };
}
function classement(r: Row | undefined, kindOf: (file: string) => DocKind | null, activity?: string): Assertion {
  const k = "classement" as const;
  if (!r || num(r.value) == null) return { key: k, status: "na", detail: "Pas de pièce." };
  if (isDecidedRow(r)) return { key: k, status: "ok", detail: "Source choisie par le conseiller." };
  const list = lineSources(activity)?.[r.id];
  if (!list) return { key: k, status: "na", detail: "Pas d'ordre de sources défini pour ce poste." };
  const files = [...new Set(sourcesOf(r).map((x) => x.file))];
  const kinds = files.map(kindOf).filter((x): x is DocKind => !!x && x !== "other");
  if (!kinds.length) return { key: k, status: files.length ? "warn" : "na", detail: files.length ? "Nature de la pièce non déterminée." : "Pas de pièce rattachée." };
  const best = Math.min(...kinds.map((x) => (list.indexOf(x) < 0 ? 99 : list.indexOf(x))));
  if (best === 0) return { key: k, status: "ok", detail: `Lu dans la pièce qui fait foi (${KIND_LABELS[list[0]].toLowerCase()}).` };
  if (best === 99) return { key: k, status: "warn", detail: `Lu dans ${kinds.map((x) => KIND_LABELS[x].toLowerCase()).join(", ")}, qui ne fait pas foi pour ce poste.` };
  return { key: k, status: "warn", detail: `Lu dans ${KIND_LABELS[list[best]].toLowerCase()}, faute de ${KIND_LABELS[list[0]].toLowerCase()}.` };
}
function exhaustivite(r: Row | undefined, history: (number | null)[], m: Materiality, money: boolean): Assertion {
  const k = "exhaustivite" as const;
  const v = r ? num(r.value) : null;
  const past = history.filter((x): x is number => x != null);
  if (v == null) return past.length
    ? { key: k, status: "ko", detail: "Présent les mois précédents, absent ce mois : pièce manquante ?" }
    : { key: k, status: "na", detail: "Absent ce mois comme les précédents." };
  if (!past.length) return { key: k, status: "na", detail: "Pas d'historique pour juger." };
  const avg = past.reduce((s, x) => s + x, 0) / past.length;
  if (money && avg > 0 && v < avg * 0.6 && avg - v >= m.performance)
    return { key: k, status: "warn", detail: `Nettement sous ${pastAvg(past.length)} (${nf(avg)}) : facture ou compte manquant ?` };
  return { key: k, status: "ok", detail: past.length > 1 ? `Cohérent avec les ${past.length} mois précédents.` : "Cohérent avec le mois précédent." };
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Revue analytique sectorielle
// ---------------------------------------------------------------------------------------------------------------
/** Ratios du prévisionnel calculables depuis ses postes (numérateur, dénominateur). */
const FORECAST_RATIOS: Record<string, [string[], string]> = {
  food_cost_rate: [["food_cost"], "ca"], payroll_rate: [["payroll"], "ca"], rent_rate: [["rent"], "ca"],
  prime_cost_rate: [["food_cost", "payroll"], "ca"], cogs_rate: [["cogs"], "ca"],
};
const UNIT_KPIS = new Set(["ticket_moyen", "food_cost_per_cover", "payroll_per_cover", "ca_par_heure", "seat_turnover", "covers_per_day", "revpash", "aov"]);

// ---------------------------------------------------------------------------------------------------------------
// Entrée principale
// ---------------------------------------------------------------------------------------------------------------
export interface AuditInput {
  rows: Row[];
  period: string;
  /** Mois précédents, du plus récent au plus ancien. */
  prev: { period: string; rows: Row[] }[];
  activity?: string;
  currency: string;
  forecast?: Record<string, number> | null;
  cashEvents?: CashEvent[];
  benchOverrides?: Record<string, BenchOverride>;
  /** Contrôles du mois rangés par le moteur (data.controls). */
  controls?: Control[];
  /** Les recoupements des chiffres du mois sont déjà dans `controls` (mois lu depuis le 8 déc. 2026) : ne pas les refaire. */
  rowChecksStored?: boolean;
  documents?: { file: string; kind?: string | null }[];
  /** Pièces déposées du mois avec leur type. Les relevés bancaires, lus à part, ne sont pas dans `documents` : cette
   *  liste ne sert qu'à nommer les pièces à l'origine d'un recoupement, elle ne change ni les assertions ni les statuts. */
  pieces?: { file: string; kind?: string | null }[];
  /** Signalements du moteur (lignes vendues sans coût, pour la fourchette du coût des marchandises). */
  flags?: { id?: string; label?: string }[] | null;
  /** Seuil du dossier, en % du CA (clients.cost_params.materiality.pct). */
  pct?: number;
  /** Notes de l'équipe (month_decisions) : un écart expliqué compte dans la notation, comme partout ailleurs. */
  review?: AuditReview | null;
  /** Tests non couverts et cycles en échec du mois (data.audit_coverage), pour la conclusion. */
  notCovered?: NotCovered[];
  failed?: FailedCycle[];
}
/** conclusion : celle du verdict unique (verdict.ts), la même que le Contrôle qualité. */
export interface AuditFile { materiality: Materiality; posts: AuditPost[]; analytics: AnalyticLine[]; checks: CrossCheck[]; conclusion: AuditConclusion }

export function runAudit(inp: AuditInput): AuditFile {
  const { rows, period, activity, currency } = inp;
  const m = materialityOf(rows, currency, inp.pct);
  const by = new Map(rows.map((r) => [r.id, r]));
  const prevBy = inp.prev.slice(0, 3).map((p) => new Map(p.rows.map((r) => [r.id, r])));
  const hist = (id: string) => prevBy.map((mp) => num(mp.get(id)?.value)).reverse();
  const kinds = new Map((inp.documents ?? []).map((d) => [d.file, isDocKind(d.kind) ? d.kind : null]));
  const kindOf = (file: string) => kinds.get(file) ?? null;
  const v = (id: string) => num(by.get(id)?.value);

  // --- Postes : tout ce qui est lu (pas calculé), plus les postes des mois précédents absents ce mois.
  const ids: { id: string; label: string; unit?: string }[] = rows.filter((r) => !r.derived).map((r) => ({ id: r.id, label: r.label, unit: r.unit }));
  for (const mp of prevBy) for (const r of mp.values()) {
    if (!r.derived && num(r.value) != null && !ids.some((x) => x.id === r.id)) ids.push({ id: r.id, label: r.label, unit: r.unit });
  }
  const posts: AuditPost[] = ids.map(({ id, label, unit }) => {
    const r = by.get(id);
    const value = r ? num(r.value) : null;
    const money = unit === currency;
    const history = hist(id);
    const significant = money ? Math.abs(value ?? Math.max(0, ...history.map((x) => Math.abs(x ?? 0)))) >= m.performance : HIGH_RISK.has(id) || ["covers", "labor_hours"].includes(id);
    const assertions = [existence(r), exhaustivite(r, history, m, money), exactitude(r, significant), periode(r, period), classement(r, kindOf, activity)];
    const bad = assertions.filter((a) => a.status === "ko").length, warn = assertions.filter((a) => a.status === "warn").length;
    const risk: Risk = bad || (HIGH_RISK.has(id) && (warn || significant)) || (money && Math.abs(value ?? 0) >= m.overall * 10) ? "eleve"
      : significant || warn ? "moyen" : "faible";
    const files = r ? [...new Set(sourcesOf(r).map((x) => x.file))] : [];
    const proof = proofOf(r);
    const rg = proof === "estime" && money ? estimateRange(r, inp.flags) : null;
    return {
      id, label, value, unit, money, risk, significant, proof,
      weak: isWeakFigure(r, currency, m.performance),
      ...(rg && value != null ? { range: { ...rg, swing: rangeSwingPct(value, rg, v("ca")) } } : {}),
      share: money && value != null && m.overall > 0 ? Math.abs(value) / m.overall : null,
      assertions, procedures: PROCEDURES[id] ?? GENERIC_PROCEDURES, files, history,
      forecast: num(inp.forecast?.[id]),
    };
  });

  // --- Revue analytique : ratios avec un repère secteur, ratios en %, et indicateurs unitaires.
  const analytics: AnalyticLine[] = [];
  for (const r of rows) {
    const value = num(r.value);
    if (value == null || !r.derived) continue;
    const bench = effectiveBench(r.id, activity, inp.benchOverrides);
    if (!bench && r.unit !== "%" && !UNIT_KPIS.has(r.id)) continue;
    const past = hist(r.id).filter((x): x is number => x != null);
    const avg3 = past.length ? past.reduce((s, x) => s + x, 0) / past.length : null;
    const pts = r.unit === "%";
    const gap = avg3 == null ? null : pts ? value - avg3 : avg3 !== 0 ? ((value - avg3) / Math.abs(avg3)) * 100 : null;
    const fr = FORECAST_RATIOS[r.id];
    let forecast: number | null = null;
    if (fr && inp.forecast) {
      const den = num(inp.forecast[fr[1]]);
      const nums = fr[0].map((k) => num(inp.forecast![k]));
      if (den && den > 0 && nums.every((x) => x != null)) forecast = (nums.reduce((s, x) => s! + x!, 0)! / den) * 100;
    }
    const verdict = assess(r.id, value, activity, inp.benchOverrides);
    const why: string[] = [];
    if (verdict && verdict.level !== "good") why.push(`${verdict.level === "bad" ? "Hors repère du secteur" : "En limite du repère du secteur"} (${bench?.ref || "repère"})`);
    if (gap != null && (pts ? Math.abs(gap) >= 3 : Math.abs(gap) >= 15))
      why.push(`${gap > 0 ? "+" : "−"}${nf(Math.abs(gap), 1)} ${pts ? "pts" : "%"} vs ${pastAvg(past.length)}`);
    if (forecast != null && Math.abs(value - forecast) >= 3) why.push(`${value > forecast ? "+" : "−"}${nf(Math.abs(value - forecast), 1)} pts vs le prévisionnel`);
    analytics.push({ id: r.id, label: r.label, value, unit: r.unit, avg3, gap, gapUnit: pts ? "pts" : "%", forecast,
      bench: verdict ? { level: verdict.level, ref: bench?.ref ?? "" } : null, flag: why.length > 0, why });
  }
  analytics.sort((a, b) => Number(b.flag) - Number(a.flag));

  // --- Recoupements : les contrôles du mois tels que le moteur les a rangés (cycles et recoupements des chiffres),
  // notés par le verdict unique (verdict.ts) avec le seuil du dossier et les notes de l'équipe. Rien n'est re-noté ici.
  const PREV: CheckSource = { file: "Lecture du mois précédent", kind: "historique" };
  const DOSSIER: CheckSource = { file: "Échéance notée au dossier", kind: "dossier" };
  // Type de chaque pièce connue du mois : celles lues par le moteur, complétées par celles déposées (relevés bancaires).
  const known = new Map<string, DocKind | null>();
  for (const d of [...(inp.documents ?? []), ...(inp.pieces ?? [])]) if (d.file && !known.get(d.file)) known.set(d.file, isDocKind(d.kind) ? d.kind : null);
  const pieceKind = (file: string) => known.get(file) ?? null;
  const filesOf = (r: Row) => [...new Set((r.refs?.length ? r.refs.map((x) => x.file ?? "") : sourcesOf(r).map((x) => x.file)).filter(Boolean))];
  // Deux pièces ne sont indépendantes que si elles ne sortent pas du même système (le détail de la caisse et son rapport n'en font qu'un).
  const systemOf = (s: CheckSource) => (s.kind === "pos_detail" ? "pos" : s.kind || s.file);
  // Origine d'un recoupement des chiffres : les chiffres mis en jeu, les pièces qui les portent, et ce que la comparaison
  // prouve. Sans nature imposée : « entre sources » dès que deux pièces différentes portent les chiffres, sinon « cohérence d'une source ».
  const origin = (ids: string[], nature?: CheckNature, extra: CheckSource[] = [], keepEmpty = false): Pick<CrossCheck, "nature" | "sources" | "rows"> => {
    const used = ids.map((id) => by.get(id)).filter((r): r is Row => !!r && (keepEmpty || num(r.value) != null));
    const sources: CheckSource[] = [];
    for (const r of used) for (const file of filesOf(r)) if (!sources.some((s) => s.file === file)) sources.push({ file, kind: pieceKind(file), rowId: r.id });
    const independent = new Set(sources.map(systemOf)).size >= 2;
    return { nature: nature ?? (independent ? "croise" : "interne"), sources: [...sources, ...extra], rows: used.map((r) => ({ id: r.id, label: r.label })) };
  };
  // Origine d'un contrôle du moteur : les pièces du mois des familles qu'il lit, plus celles qui portent ses chiffres.
  const engineOrigin = (id: string): Pick<CrossCheck, "nature" | "sources" | "rows"> | Record<string, never> => {
    const ro = ROW_CHECK_ORIGIN[id];
    if (ro) return origin(ro.rows, ro.nature, ro.extra === "prev" ? [PREV] : ro.extra === "dossier" ? [DOSSIER] : []);
    const o = CONTROL_ORIGIN[id];
    if (!o) return {};
    const fromRows = origin(o.rows, o.nature, [], true);
    const carried = new Map((fromRows.sources ?? []).map((s) => [s.file, s.rowId]));
    // Les pièces du mois des familles que le contrôle lit, puis celles qui portent ses chiffres quand leur type n'est
    // pas connu (dossier ancien). Une pièce d'une autre famille n'est pas citée : le contrôle ne la lit pas.
    const byKind: CheckSource[] = [...known].filter(([, kind]) => !!kind && o.kinds.includes(kind))
      .map(([file, kind]) => ({ file, kind, ...(carried.get(file) ? { rowId: carried.get(file) } : {}) }));
    const untyped = (fromRows.sources ?? []).filter((s) => !isDocKind(s.kind));
    // Un calcul « dans une même pièce » dont un chiffre est saisi à la main (trésorerie déclarée face au relevé) compare
    // en réalité deux sources : la saisie et la pièce.
    const hand = o.nature === "interne" && byKind.length
      ? o.rows.map((x) => by.get(x)).find((r) => !!r && num(r.value) != null && r.confidence === "manual" && !filesOf(r).length) : undefined;
    const sources = [...byKind, ...untyped, ...(hand ? [{ file: "Chiffre saisi à la main", kind: "dossier", rowId: hand.id }] : []), ...(o.nature === "historique" ? [PREV] : [])];
    return { nature: hand ? "croise" : o.nature, sources, rows: fromRows.rows };
  };
  const controls = monthControls({ sections: [{ rows }], controls: inp.controls ?? [], meta: { currency, ...(inp.rowChecksStored ? { row_checks: true } : {}) } },
    { pct: inp.pct, currency, period, prev: inp.prev.map((p) => ({ sections: [{ rows: p.rows }] })), cashEvents: inp.cashEvents });
  const graded = gradeControls(controls, m.overall > 0 ? m : null, inp.review);
  const STATUS_OF: Record<Grade, CheckStatus> = { ok: "ok", negligible: "ok", minor: "minor", variation: "minor", material: "material", open: "material", not_covered: "na" };
  const checks: CrossCheck[] = graded.map((c) => {
    // Un recoupement de deux montants garde son écart, même nul ; un contrôle du moteur sans écart n'en montre pas.
    const g = typeof c.gap === "number" && isFinite(c.gap) && (c.gap !== 0 || c.measure === "amount") ? c.gap
      : c.measure === "amount" && typeof c.expected === "number" && typeof c.actual === "number" ? Math.round((c.actual - c.expected) * 100) / 100 : null;
    const kind: CrossCheck["kind"] = c.measure === "ratio" ? "ratio" : isSoft(c) ? "variation" : g != null || c.measure === "amount" ? "amount" : "engine";
    return { id: c.id, kind, label: c.label, expected: c.expected ?? null, actual: c.actual ?? null, gap: g, ...(c.unit ? { unit: c.unit } : g != null ? { unit: currency } : {}),
      status: STATUS_OF[c.grade], grade: c.grade, explained: c.explained, detail: c.detail, ...(c.status !== "ok" && c.action ? { action: c.action } : {}),
      ...(c.row ? { rowId: c.row } : {}), ...(c.cycle ? { cycle: c.cycle } : {}), ...(g != null && c.gap_parts?.length ? { parts: c.gap_parts } : {}),
      ...engineOrigin(c.id) };
  });
  // Cycle d'audit de chaque recoupement : celui du contrôle du moteur, sinon celui du poste qu'il vérifie.
  for (const c of checks) if (!c.cycle && c.rowId && ROW_CYCLE[c.rowId]) c.cycle = ROW_CYCLE[c.rowId];
  const order: Record<CheckStatus, number> = { material: 0, minor: 1, na: 3, ok: 2 };
  checks.sort((a, b) => order[a.status] - order[b.status]);
  const values: Record<string, number | undefined> = {};
  for (const r of rows) { const x = num(r.value); if (x != null) values[r.id] = x; }
  const money = (x: number) => `${nf(Math.round(x))} ${currency}`;
  const conclusion = conclusionOf(graded, inp.notCovered ?? [], values, m.overall > 0 ? m : null, money, inp.failed ?? []);

  // Postes : les plus risqués et les plus lourds d'abord.
  const rk: Record<Risk, number> = { eleve: 0, moyen: 1, faible: 2 };
  posts.sort((a, b) => rk[a.risk] - rk[b.risk] || Math.abs(b.share ?? 0) - Math.abs(a.share ?? 0));
  return { materiality: m, posts, analytics, checks, conclusion };
}

/** Postes qui demandent une revue : significatifs, ou avec une assertion en défaut. */
export const needsReview = (p: AuditPost) => p.significant || p.assertions.some((a) => a.status === "warn" || a.status === "ko");

/** Variation à expliquer (ratio hors bornes, poste qui bouge) : selon la note du verdict, à défaut le genre du recoupement. */
export const isVariation = (c: CrossCheck) => (c.grade ? c.grade === "variation" : c.kind === "variation");
/** Ce qui reste ouvert, compte tenu des revues notées par l'équipe. */
export function openPoints(file: AuditFile, review: AuditReview | null | undefined) {
  // Une revue ou une note dont le chiffre a changé depuis ne compte plus : le point est de nouveau ouvert.
  const posts = file.posts.filter((p) => needsReview(p) && !validPost(review, p.id, p.value));
  const reserved = file.posts.filter((p) => validPost(review, p.id, p.value)?.status === "reserve");
  const analytics = file.analytics.filter((a) => a.flag && !validNote(review?.analytics?.[a.id], a.value));
  // Écart au-dessus du seuil, écart sans montant et variation : à expliquer tant que l'équipe ne l'a pas fait (même
  // lecture que le verdict). Un écart expliqué est traité ; il reste dit dans l'avis.
  const told = (c: CrossCheck) => !!c.explained || !!validNote(checkNote(review, c.id), c.gap);
  const checks = file.checks.filter((c) => (c.status === "material" || (isVariation(c) && c.status === "minor")) && !told(c));
  // Estimé = pas de pièce : déjà compté dans la preuve faible quand le montant est significatif.
  const weak = file.posts.filter((p) => p.weak && !validPost(review, p.id, p.value));
  const missing = file.posts.filter((p) => !p.weak && p.assertions.some((a) => a.key === "existence" && a.status === "ko"));
  return { posts, reserved, analytics, checks, missing, weak };
}

// Cycle d'audit des recoupements de l'audit approfondi, par poste vérifié.
const ROW_CYCLE: Record<string, string> = { ca: "ventes", gross_sales: "ventes", food_sales: "ventes", beverage_sales: "ventes", delivery_sales: "ventes",
  discounts: "ventes", comps: "ventes", service_charge: "ventes", covers: "ventes", open_days: "ventes", seats: "ventes", payment_fees: "ventes", delivery_fees: "ventes",
  food_cost: "achats", payroll: "personnel", labor_hours: "personnel", headcount: "personnel",
  rent: "charges", energy: "charges", other_opex: "charges", marketing: "charges", cash_start: "tresorerie", cash_end: "tresorerie" };

/** Avis proposé : impossibilité si le CA manque, défavorable quand le verdict du mois dit les écarts non expliqués
 *  au-dessus du seuil du dossier, réserves s'il reste des points ouverts, réservés ou des écarts expliqués mais non
 *  corrigés, sinon sans réserve. */
export function suggestOpinion(file: AuditFile, review: AuditReview | null | undefined): { opinion: Opinion; reasons: string[] } {
  const o = openPoints(file, review);
  const reasons: string[] = [];
  const ca = file.posts.find((p) => p.id === "ca");
  if (!ca || ca.value == null) return { opinion: "impossible", reasons: ["Le CA du mois n'est pas lu : il manque le rapport de ventes."] };
  const c = file.conclusion;
  if (c.level === "ecarts_significatifs") {
    const todo = c.gaps.filter((g) => g.gap != null && !g.explained);
    return { opinion: "defavorable", reasons: [`Écarts non expliqués de ${nf(c.total)} au total, au-dessus du seuil de signification (${nf(file.materiality.overall)}) : ${todo.map((g) => g.label).join(", ")}.`] };
  }
  if (o.weak.length) reasons.push(`Preuve insuffisante sur ${o.weak.map((p) => `${p.label} (${PROOF_LABELS[p.proof]})`).join(", ")}.`);
  if (o.missing.length) reasons.push(`${o.missing.length} poste${o.missing.length > 1 ? "s" : ""} sans pièce : ${o.missing.map((p) => p.label).join(", ")}.`);
  const open = o.checks.filter((x) => !isVariation(x)).length, vary = o.checks.length - open;
  if (open) reasons.push(`${open} écart${open > 1 ? "s" : ""} à traiter (au-dessus du seuil ou sans montant).`);
  // Un écart expliqué reste un écart tant qu'il n'est pas corrigé : il pèse toujours sur l'avis.
  if (c.explained?.count) reasons.push(`${c.explained.count} écart${c.explained.count > 1 ? "s" : ""} expliqué${c.explained.count > 1 ? "s" : ""}, non corrigé${c.explained.count > 1 ? "s" : ""}.`);
  if (vary) reasons.push(`${vary} variation${vary > 1 ? "s" : ""} à expliquer.`);
  if (o.reserved.length) reasons.push(`Réserve sur ${o.reserved.map((p) => p.label).join(", ")}.`);
  if (o.analytics.length) reasons.push(`${o.analytics.length} ratio${o.analytics.length > 1 ? "s" : ""} hors repère sans explication.`);
  if (o.posts.length) reasons.push(`${o.posts.length} poste${o.posts.length > 1 ? "s" : ""} à revoir.`);
  return { opinion: reasons.length ? "avec_reserves" : "sans_reserve", reasons };
}

/** Une modification des notes d'audit, telle que l'écran l'envoie (null efface). */
export type AuditPatch = {
  /** Seuil du dossier, en % du CA (null : retour au 1 % par défaut). Rangé avec le dossier, pas avec le mois. */
  materiality_pct?: number | null;
  /** value : le chiffre jugé (poste), le ratio expliqué, l'écart expliqué — ajouté par withJudgedValues. */
  posts?: Record<string, { status: "ok" | "reserve"; note?: string; value?: number | null } | null>;
  analytics?: Record<string, { note: string; value?: number | null } | null>;
  checks?: Record<string, { note: string; value?: number | null } | null>;
  conclusion?: { opinion: Opinion; note?: string } | null;
};
/** Joint à chaque note la valeur qu'elle juge, telle que l'écran la montre : chiffre du poste, ratio, écart. */
export function withJudgedValues(patch: AuditPatch, file: Pick<AuditFile, "posts" | "analytics" | "checks">): AuditPatch {
  const out: AuditPatch = { ...patch };
  const fill = <T extends { value?: number | null }>(m: Record<string, T | null> | undefined, valueOf: (id: string) => number | null | undefined) =>
    m ? Object.fromEntries(Object.entries(m).map(([id, v]) => [id, v ? { ...v, value: v.value ?? valueOf(id) ?? null } : v])) : m;
  out.posts = fill(patch.posts, (id) => file.posts.find((p) => p.id === id)?.value);
  out.analytics = fill(patch.analytics, (id) => file.analytics.find((a) => a.id === id)?.value);
  out.checks = fill(patch.checks, (id) => file.checks.find((c) => c.id === id)?.gap);
  for (const k of ["posts", "analytics", "checks"] as const) if (out[k] === undefined) delete out[k];
  return out;
}
/** Applique une modification aux notes du mois, comme le serveur le fera : l'écran l'affiche sans attendre. */
export function applyAuditPatch(review: AuditReview | null | undefined, patch: AuditPatch, stamp: { by?: string; at: string }): AuditReview {
  const out: AuditReview = { ...(review ?? {}) };
  const meta = { ...(stamp.by ? { by: stamp.by } : {}), at: stamp.at };
  if (patch.posts) {
    const p = { ...(out.posts ?? {}) };
    for (const [id, v] of Object.entries(patch.posts)) {
      if (!v) delete p[id]; else p[id] = { status: v.status, ...(v.note?.trim() ? { note: v.note.trim() } : {}), ...(typeof v.value === "number" ? { value: v.value } : {}), ...meta };
    }
    if (Object.keys(p).length) out.posts = p; else delete out.posts;
  }
  for (const part of ["analytics", "checks"] as const) {
    const p = patch[part];
    if (!p) continue;
    const a = { ...(out[part] ?? {}) };
    for (const [id, v] of Object.entries(p)) {
      if (!v || !v.note.trim()) delete a[id]; else a[id] = { note: v.note.trim(), ...(typeof v.value === "number" ? { value: v.value } : {}), ...meta };
    }
    if (Object.keys(a).length) out[part] = a; else delete out[part];
  }
  if ("conclusion" in patch) {
    if (!patch.conclusion) delete out.conclusion;
    else out.conclusion = { opinion: patch.conclusion.opinion, ...(patch.conclusion.note?.trim() ? { note: patch.conclusion.note.trim() } : {}), ...meta };
  }
  return out;
}
