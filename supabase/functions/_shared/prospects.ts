/**
 * Tunnel « Prospection » : la fiche d'un restaurant contacté à froid, ses statuts, ce que la page publique
 * a le droit de voir, l'e-mail préparé et les compteurs de l'onglet d'équipe.
 *
 * Module pur, partagé par la fonction publique `prospect-analysis`, la page `/analyse/<jeton>` et l'onglet
 * Prospection. Le calcul lui-même est dans `prospectAnalysis.ts`.
 *
 * Règles de la campagne tenues ici :
 *   - rien ne part sans une validation d'équipe (statut `a_valider` → `valide`) ;
 *   - pas d'appel avant que le patron l'ait demandé : un lead du suivi commercial n'est créé que sur une
 *     demande de rappel ou un dépôt de Z, jamais sur une simple ouverture ni sur un chiffre ajusté ;
 *   - la page publique ne reçoit ni e-mail, ni téléphone, ni note interne.
 */
import {
  analyseProspect,
  breakEvenPhrase,
  type ProspectAnalysisResult,
  type ProspectHypotheses,
  type ProspectSources,
  type Provenance,
} from "./prospectAnalysis.ts";

/** Statut tenu par l'équipe. Le reste (ouvert, ajusté, rappel demandé…) se lit sur les dates. */
export const PROSPECT_STATUSES = ["a_valider", "valide", "envoye", "ecarte", "archive", "stop"] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

export const PROSPECT_STATUS_LABEL: Record<ProspectStatus, string> = {
  a_valider: "À valider",
  valide: "Validé, prêt à partir",
  envoye: "Envoyé",
  ecarte: "Écarté",
  archive: "Archivé, sans réaction",
  stop: "Ne veut plus rien recevoir",
};

/** Les trois marchés de la campagne. */
export type ProspectMarket = "ae" | "hk" | "pt";
export const MARKET_LABEL: Record<ProspectMarket, string> = { ae: "Dubaï", hk: "Hong Kong", pt: "Portugal" };

/** Un fait public relevé sur le restaurant (« Ouvert 6 jours sur 7 », source « fiche Google »). */
export interface ProspectFact {
  label: string;
  value: string;
  source: string;
}

export type HypothesisKey = "ticket" | "openDays" | "foodCostPct" | "staff" | "rent" | "otherFixed";
export const HYPOTHESIS_KEYS: HypothesisKey[] = ["ticket", "openDays", "foodCostPct", "staff", "rent", "otherFixed"];

export const HYPOTHESIS_LABEL: Record<HypothesisKey, string> = {
  ticket: "Ticket moyen",
  openDays: "Jours ouverts",
  foodCostPct: "Matières",
  staff: "Salaires",
  rent: "Loyer",
  otherFixed: "Autres charges fixes",
};

/** D'où vient une hypothèse, avec un mot sur la source (« ta carte », « tes horaires » : voir formalNote). */
export interface HypothesisSource {
  kind: Provenance;
  note?: string;
}

export const PROVENANCE_LABEL: Record<Provenance, string> = {
  vu: "vu",
  suppose: "supposé",
  repere: "repère",
  declare: "votre chiffre",
};

/**
 * La page et le mail du patron le vouvoient (prospection à froid, décision de Fabio du 1er janv. 2027). Les notes
 * de source des fiches, elles, sont souvent saisies au tutoiement (« ta carte », « tes horaires ») : on les passe
 * au « vous » à l'affichage, sans toucher à la fiche.
 */
export function formalNote(note: string | null | undefined): string {
  const keepCase = (from: string, to: string) => (from[0] === from[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to);
  return (note ?? "")
    .replace(/(^|[^\p{L}])(ton|ta)(?=\s)/giu, (_m, before: string, word: string) => `${before}${keepCase(word, "votre")}`)
    .replace(/(^|[^\p{L}])(tes)(?=\s)/giu, (_m, before: string, word: string) => `${before}${keepCase(word, "vos")}`);
}

/** Les quatre chiffres que le patron peut remplacer sur sa page. */
export interface ProspectAdjusted {
  covers?: number;
  ticket?: number;
  rent?: number;
  staff?: number;
}
export const ADJUSTABLE_KEYS: (keyof ProspectAdjusted)[] = ["covers", "ticket", "rent", "staff"];

/** Une ligne de la table `prospects`. */
export interface ProspectRow {
  id: string;
  created_at: string;
  updated_at: string;
  /** Jeton privé de la page d'analyse (32 à 64 caractères base64url). */
  token: string;
  /** Lot de préparation (« pilote-lisbonne »). */
  batch: string;
  market: ProspectMarket;
  city: string;
  language: "fr" | "en";
  restaurant: string;
  owner_name: string | null;
  owner_first_name: string | null;
  email: string | null;
  /** « patron » : adresse du patron ; « general » : adresse générale du restaurant. */
  email_kind: "patron" | "general" | null;
  phone: string | null;
  website: string | null;
  address: string | null;
  district: string | null;
  facts: ProspectFact[];
  hypotheses: ProspectHypotheses;
  sources: Partial<Record<HypothesisKey, HypothesisSource>>;
  email_subject: string | null;
  email_body: string | null;
  status: ProspectStatus;
  validated_at: string | null;
  validated_by: string | null;
  sent_at: string | null;
  followup_count: number;
  last_email_at: string | null;
  /** Fin de validité du lien (30 jours après l'envoi ou la remise papier). */
  expires_at: string | null;
  /** Remise en main propre de la version imprimée. */
  paper_given_at: string | null;
  opened_at: string | null;
  adjusted: ProspectAdjusted | null;
  adjusted_at: string | null;
  booking_clicked_at: string | null;
  callback_requested_at: string | null;
  callback_phone: string | null;
  deposit_at: string | null;
  /** Le patron a téléchargé son analyse en PDF contre son e-mail : un pas plus léger que le dépôt du Z. */
  pdf_requested_at: string | null;
  pdf_email: string | null;
  replied_at: string | null;
  unsubscribed_at: string | null;
  /** L'équipe a traité la demande (rappel fait, premier jet lancé). */
  handled_at: string | null;
  handled_by: string | null;
  lead_id: string | null;
  notes: string | null;
}

/** Durée de validité d'un lien d'analyse, en jours. */
export const LINK_DAYS = 30;

/** Jeton d'une page d'analyse : même forme que les liens de dépôt. */
export const PROSPECT_TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

export function isExpired(p: Pick<ProspectRow, "expires_at">, now: Date = new Date()): boolean {
  return !!p.expires_at && new Date(p.expires_at).getTime() < now.getTime();
}

// ---------------------------------------------------------------------------------------------------------
// Hypothèses et chiffres du patron
// ---------------------------------------------------------------------------------------------------------

const BOUNDS: Record<keyof ProspectAdjusted, { min: number; max: number; label: string }> = {
  covers: { min: 1, max: 3000, label: "couverts par jour" },
  ticket: { min: 0.5, max: 100000, label: "ticket moyen" },
  rent: { min: 0, max: 100000000, label: "loyer" },
  staff: { min: 0, max: 100000000, label: "salaires" },
};

/**
 * Nettoie les chiffres saisis par le patron. Un champ vide est ignoré ; un champ hors bornes fait refuser
 * l'ensemble, avec le nom du champ, plutôt que d'enregistrer un chiffre absurde.
 */
export function cleanAdjusted(input: unknown): { ok: true; value: ProspectAdjusted } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "Aucun chiffre reçu." };
  const value: ProspectAdjusted = {};
  for (const key of ADJUSTABLE_KEYS) {
    const raw = (input as Record<string, unknown>)[key];
    if (raw === undefined || raw === null || raw === "") continue;
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/\s/g, "").replace(",", "."));
    const b = BOUNDS[key];
    if (!Number.isFinite(n) || n < b.min || n > b.max) return { ok: false, error: `Chiffre à revoir : ${b.label}.` };
    value[key] = key === "covers" ? Math.round(n) : Math.round(n * 100) / 100;
  }
  if (Object.keys(value).length === 0) return { ok: false, error: "Aucun chiffre reçu." };
  return { ok: true, value };
}

/** Hypothèses de départ, remplacées par les chiffres du patron là où il en a donné. */
export function effectiveHypotheses(
  p: Pick<ProspectRow, "hypotheses" | "sources" | "adjusted">,
  override?: ProspectAdjusted | null,
): { hypotheses: ProspectHypotheses; sources: Partial<Record<HypothesisKey, HypothesisSource>>; calc: ProspectSources } {
  const adj = { ...(p.adjusted ?? {}), ...(override ?? {}) };
  const hypotheses: ProspectHypotheses = { ...p.hypotheses };
  const sources: Partial<Record<HypothesisKey, HypothesisSource>> = { ...(p.sources ?? {}) };
  if (adj.ticket !== undefined) {
    hypotheses.ticket = adj.ticket;
    sources.ticket = { kind: "declare" };
  }
  if (adj.rent !== undefined) {
    hypotheses.rent = adj.rent;
    sources.rent = { kind: "declare" };
  }
  if (adj.staff !== undefined) {
    hypotheses.staff = adj.staff;
    sources.staff = { kind: "declare" };
  }
  hypotheses.covers = adj.covers ?? null;
  return {
    hypotheses,
    sources,
    calc: { staff: sources.staff?.kind ?? "suppose", rent: sources.rent?.kind ?? "suppose" },
  };
}

/** L'analyse d'une fiche, chiffres du patron compris. */
export function analysisOf(
  p: Pick<ProspectRow, "hypotheses" | "sources" | "adjusted">,
  override?: ProspectAdjusted | null,
): ProspectAnalysisResult {
  const e = effectiveHypotheses(p, override);
  return analyseProspect(e.hypotheses, e.calc);
}

// ---------------------------------------------------------------------------------------------------------
// Ce que voit la page publique
// ---------------------------------------------------------------------------------------------------------

/** Réponse de l'action `info` de la fonction publique : jamais d'e-mail, de téléphone ni de note interne. */
export interface PublicProspect {
  restaurant: string;
  city: string;
  market: ProspectMarket;
  language: "fr" | "en";
  firstName: string | null;
  facts: ProspectFact[];
  hypotheses: ProspectHypotheses;
  sources: Partial<Record<HypothesisKey, HypothesisSource>>;
  adjusted: ProspectAdjusted | null;
  /** Jour de fin de validité du lien, ou null tant qu'il n'a pas été envoyé. */
  expiresAt: string | null;
  callbackRequested: boolean;
  deposited: boolean;
  /** Vrai quand il a déjà laissé son e-mail pour télécharger son analyse : on ne le lui redemande pas. */
  pdfRequested: boolean;
  /** Vrai quand on a une adresse où lui écrire (sinon le dépôt de Z demande où envoyer le premier jet). */
  reachable: boolean;
}

export function toPublic(p: ProspectRow): PublicProspect {
  return {
    restaurant: p.restaurant,
    city: p.city,
    market: p.market,
    language: p.language,
    firstName: p.owner_first_name,
    facts: p.facts ?? [],
    hypotheses: p.hypotheses,
    sources: p.sources ?? {},
    adjusted: p.adjusted,
    expiresAt: p.expires_at,
    callbackRequested: !!p.callback_requested_at,
    deposited: !!p.deposit_at,
    pdfRequested: !!p.pdf_requested_at,
    reachable: !!(p.email && p.email.trim()),
  };
}

/** Site public : les liens écrits dans un e-mail ou un QR code y mènent toujours, d'où que l'équipe travaille. */
export const PUBLIC_SITE_URL = "https://www.daftime-advisory-platform.com";

/** Adresse publique de l'analyse d'un prospect. */
export function analysisUrl(base: string, token: string): string {
  return `${base.replace(/\/+$/, "")}/analyse/${token}`;
}

// ---------------------------------------------------------------------------------------------------------
// Vues de l'onglet Prospection
// ---------------------------------------------------------------------------------------------------------

export type ProspectView = "a_valider" | "en_cours" | "a_traiter" | "clos";

/** Dans quelle vue de l'onglet la fiche apparaît. */
export function prospectView(p: ProspectRow): ProspectView {
  if (p.status === "ecarte" || p.status === "stop") return "clos";
  if ((p.callback_requested_at || p.deposit_at) && !p.handled_at) return "a_traiter";
  if (p.status === "a_valider") return "a_valider";
  if (p.status === "archive") return "clos";
  return "en_cours";
}

export type ProspectStep =
  | "a_valider"
  | "pret"
  | "envoye"
  | "ouvert"
  | "ajuste"
  | "pdf"
  | "rdv"
  | "rappel"
  | "depot"
  | "clos";

export const PROSPECT_STEP_LABEL: Record<ProspectStep, string> = {
  a_valider: "À valider",
  pret: "Validé, prêt à partir",
  envoye: "Envoyé",
  ouvert: "Analyse ouverte",
  ajuste: "Chiffres ajustés",
  pdf: "Analyse téléchargée",
  rdv: "A cliqué sur le rendez-vous",
  rappel: "Rappel demandé",
  depot: "Z déposé",
  clos: "Clos",
};

/** L'étape la plus avancée atteinte par le prospect. */
export function prospectStep(p: ProspectRow): ProspectStep {
  if (p.status === "ecarte" || p.status === "stop" || p.status === "archive") return "clos";
  if (p.deposit_at) return "depot";
  if (p.callback_requested_at) return "rappel";
  if (p.booking_clicked_at) return "rdv";
  if (p.pdf_requested_at) return "pdf";
  if (p.adjusted_at) return "ajuste";
  if (p.opened_at) return "ouvert";
  if (p.sent_at || p.paper_given_at) return "envoye";
  if (p.status === "valide") return "pret";
  return "a_valider";
}

export interface ProspectStats {
  batch: string;
  total: number;
  aValider: number;
  envoyes: number;
  ouverts: number;
  ajustes: number;
  pdfs: number;
  rdv: number;
  rappels: number;
  depots: number;
  stops: number;
}

/** Compteurs par lot, pour la vue Résultats. Un prospect qui a ajusté est aussi compté comme ouvert. */
export function prospectStats(rows: ProspectRow[]): ProspectStats[] {
  const byBatch = new Map<string, ProspectStats>();
  for (const p of rows) {
    const s =
      byBatch.get(p.batch) ??
      { batch: p.batch, total: 0, aValider: 0, envoyes: 0, ouverts: 0, ajustes: 0, pdfs: 0, rdv: 0, rappels: 0, depots: 0, stops: 0 };
    s.total += 1;
    if (p.status === "a_valider") s.aValider += 1;
    if (p.sent_at || p.paper_given_at) s.envoyes += 1;
    if (p.opened_at || p.adjusted_at || p.pdf_requested_at) s.ouverts += 1;
    if (p.adjusted_at) s.ajustes += 1;
    if (p.pdf_requested_at) s.pdfs += 1;
    if (p.booking_clicked_at) s.rdv += 1;
    if (p.callback_requested_at) s.rappels += 1;
    if (p.deposit_at) s.depots += 1;
    if (p.status === "stop") s.stops += 1;
    byBatch.set(p.batch, s);
  }
  return [...byBatch.values()].sort((a, b) => a.batch.localeCompare(b.batch));
}

// ---------------------------------------------------------------------------------------------------------
// E-mail préparé
// ---------------------------------------------------------------------------------------------------------

/** Montant arrondi à l'unité, milliers séparés par une espace, unité après (« 50 700 € », « 340 000 HKD »). */
export function money(n: number, currency: string): string {
  const rounded = Math.round(n);
  const digits = Math.abs(rounded).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const unit = currency === "EUR" ? "€" : currency;
  return `${rounded < 0 ? "-" : ""}${digits} ${unit}`;
}

export interface EmailDraft {
  subject: string;
  body: string;
}

/**
 * Premier e-mail, signé de Fabio (cofondateur). Vouvoiement : c'est un premier contact à froid, à la différence
 * du reste de la plateforme qui tutoie. Fourchette plutôt qu'un chiffre sec, aucun chiffre d'affaires estimé,
 * un mot pour ne plus rien recevoir. Le texte reste modifiable dans la fiche avant validation.
 */
export function emailDraft(
  p: Pick<ProspectRow, "restaurant" | "owner_first_name" | "hypotheses" | "sources" | "adjusted">,
  url: string,
): EmailDraft | null {
  const a = analysisOf({ ...p, adjusted: null });
  if (!a.ok) return null;
  const first = (p.owner_first_name ?? "").trim();
  const phrase = breakEvenPhrase(a);
  const range = a.range.exact ? `${a.range.low}` : `${a.range.low} à ${a.range.high}`;
  const h = p.hypotheses;
  const daysPerWeek = Math.round(h.openDays / 4.33);
  const body = [
    first ? `Bonjour ${first},` : "Bonjour,",
    "",
    `J'ai préparé une analyse pour ${p.restaurant} sans vous demander votre avis, alors je vous la montre : ${url}`,
    "",
    `Votre carte donne un ticket moyen autour de ${money(h.ticket, h.currency)}. Vous ouvrez ${daysPerWeek} jours sur 7. ` +
      `Avec le loyer et l'équipe que je vous suppose, il vous faut ${phrase} pour couvrir vos charges.`,
    "",
    "Le loyer et les salaires, je les ai supposés : le chiffre est donc approximatif. Sur la page, vous remplacez " +
      "mes hypothèses par vos chiffres en 30 secondes et les quatre pages se recalculent : ce qu'il vous reste " +
      "selon votre fréquentation, ce que valent un ticket moyen un peu plus haut ou cinq couverts de plus.",
    "",
    "Fabio Vieira, cofondateur, Daftime Advisory",
    "",
    "Pour ne plus recevoir de message de ma part, répondez « stop ».",
  ].join("\n");
  return { subject: `${p.restaurant} : ${range} couverts par jour ?`, body };
}
