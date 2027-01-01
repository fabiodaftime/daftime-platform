/**
 * Pré-diagnostic d'un restaurant prospecté (tunnel « Prospection ») : point mort en couverts par jour,
 * résultat selon la fréquentation, leviers chiffrés.
 *
 * Le calcul est celui de la doctrine restauration (docs/Doctrine_Pilotage_Restauration_Daftime.md, §2 et §3) :
 *   - coûts variables = matières (les commissions et frais de paiement ne se voient pas de l'extérieur) ;
 *   - charges fixes = personnel + loyer + autres charges (le personnel est compté fixe sur le mois) ;
 *   - point mort (CA) = charges fixes ÷ (1 − coûts variables ÷ CA) ;
 *   - cascade : CA net → après matières → après personnel → avant loyer → résultat d'exploitation.
 *
 * Ici le CA n'est pas connu : il se reconstruit par couverts × ticket moyen × jours d'ouverture. Tant que le
 * loyer ou le personnel sont supposés, le point mort se donne en fourchette ; dès que le patron les a saisis,
 * il se donne en un seul chiffre.
 *
 * Module pur (aucun accès réseau ni base) : il sert à la page publique, à l'onglet d'équipe et à l'e-mail.
 */

/** D'où vient un chiffre : lu sur une source publique, supposé par nous, repère du secteur, saisi par le patron. */
export type Provenance = "vu" | "suppose" | "repere" | "declare";

export interface ProspectHypotheses {
  /** Devise d'affichage (EUR, AED, HKD…). */
  currency: string;
  /** Ticket moyen hors taxes. */
  ticket: number;
  /** Jours d'ouverture par mois. */
  openDays: number;
  /** Matières en % du CA (repère de la doctrine : 28 à 32 %). */
  foodCostPct: number;
  /** Personnel chargé, par mois. */
  staff: number;
  /** Loyer et charges locatives, par mois. */
  rent: number;
  /** Énergie, marketing et autres charges, par mois. */
  otherFixed: number;
  /** Couverts par jour, quand le patron les a donnés. */
  covers?: number | null;
}

/** Ce qui est encore supposé : la fourchette ne se referme que quand loyer et personnel viennent du patron. */
export interface ProspectSources {
  staff: Provenance;
  rent: Provenance;
}

export interface ScenarioLine {
  /** Couverts par jour de ce scénario. */
  covers: number;
  revenue: number;
  materials: number;
  afterMaterials: number;
  afterStaff: number;
  beforeRent: number;
  /** Résultat d'exploitation du mois (après loyer). */
  result: number;
  /** Vrai pour le scénario « de référence » (les couverts du patron, ou le point mort à défaut). */
  reference: boolean;
}

export interface ProspectAnalysis {
  ok: true;
  currency: string;
  /** Ce que laisse un couvert une fois les matières payées. */
  marginPerCover: number;
  fixedCosts: number;
  /** Point mort en CA mensuel. */
  breakEvenRevenue: number;
  /** Point mort en couverts par jour (non arrondi). */
  breakEvenCovers: number;
  /** Fourchette affichée ; low = high quand plus rien n'est supposé. */
  range: { low: number; high: number; exact: boolean };
  /** Ce que chaque charge fixe demande en couverts par jour (la somme fait le point mort). */
  coversFor: { staff: number; rent: number; other: number };
  /** Couverts de référence pour les pages 2 et 3 : ceux du patron, sinon le point mort arrondi. */
  referenceCovers: number;
  /** Vrai quand les couverts de référence viennent du patron. */
  coversDeclared: boolean;
  scenarios: ScenarioLine[];
  /** Où part le ticket d'un couvert, aux couverts de référence. */
  perCover: { ticket: number; materials: number; staff: number; other: number; rent: number; rest: number };
  /** Ratios en % du CA, aux couverts de référence. */
  ratios: { materials: number; staff: number; primeCost: number; rent: number; result: number };
  /** (CA − point mort) ÷ CA, seulement quand le patron a donné ses couverts. */
  safetyMargin: number | null;
  levers: {
    /** Pas de prix utilisé pour le levier « ticket moyen » (1 €, 5 AED, 10 HKD…). */
    ticketStep: number;
    /** Gain mensuel d'un ticket moyen relevé de `ticketStep`, à coût matières inchangé. */
    ticket: number;
    /** Gain mensuel d'un point de matières en moins. */
    materialsPoint: number;
    /** Gain mensuel de cinq couverts de plus par jour. */
    fiveCovers: number;
  };
}

export type ProspectAnalysisResult = ProspectAnalysis | { ok: false; reason: string };

/** Repères de la doctrine restauration (§2.4), en % du CA net. */
export const REPERES_RESTAURATION = {
  materials: { low: 28, high: 32, alert: 36 },
  staff: { low: 28, high: 33, alert: 38 },
  primeCost: { high: 65 },
  rent: { low: 8, high: 12, alert: 20 },
  result: { low: 10, high: 15, alert: 5 },
} as const;

/** Part d'incertitude appliquée aux charges fixes tant que loyer ou personnel sont supposés. */
export const INCERTITUDE_CHARGES = 0.15;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const nearest = (n: number, step: number) => Math.round(n / step) * step;

/** Pas d'arrondi d'un nombre de couverts : 5 au-delà de 40 couverts, 1 en dessous. */
function coverStep(n: number): number {
  return n >= 40 ? 5 : 1;
}

/** Pas de prix du levier « ticket moyen », à peu près un euro dans la devise du restaurant. */
export function ticketStepFor(currency: string): number {
  switch ((currency || "").toUpperCase()) {
    case "AED":
    case "SAR":
    case "QAR":
      return 5;
    case "HKD":
    case "CNY":
      return 10;
    default:
      return 1;
  }
}

function line(h: ProspectHypotheses, covers: number, reference: boolean): ScenarioLine {
  const revenue = covers * h.openDays * h.ticket;
  const materials = revenue * (h.foodCostPct / 100);
  const afterMaterials = revenue - materials;
  const afterStaff = afterMaterials - h.staff;
  const beforeRent = afterStaff - h.otherFixed;
  const result = beforeRent - h.rent;
  return { covers, revenue, materials, afterMaterials, afterStaff, beforeRent, result, reference };
}

/**
 * Analyse complète à partir des hypothèses. Refuse de calculer (ok: false) plutôt que de rendre un chiffre
 * faux quand une hypothèse rend le point mort impossible (ticket nul, matières à 100 %, aucun jour ouvert).
 */
export function analyseProspect(
  h: ProspectHypotheses,
  sources: ProspectSources = { staff: "suppose", rent: "suppose" },
): ProspectAnalysisResult {
  for (const [key, value] of Object.entries({
    ticket: h.ticket,
    openDays: h.openDays,
    foodCostPct: h.foodCostPct,
    staff: h.staff,
    rent: h.rent,
    otherFixed: h.otherFixed,
  })) {
    if (!finite(value) || value < 0) return { ok: false, reason: `hypothèse manquante ou négative : ${key}` };
  }
  if (h.ticket <= 0) return { ok: false, reason: "ticket moyen nul" };
  if (h.openDays <= 0 || h.openDays > 31) return { ok: false, reason: "jours d'ouverture hors de 1 à 31" };
  if (h.foodCostPct >= 100) return { ok: false, reason: "matières à 100 % du ticket ou plus" };

  const marginPerCover = h.ticket * (1 - h.foodCostPct / 100);
  const fixedCosts = h.staff + h.rent + h.otherFixed;
  if (fixedCosts <= 0) return { ok: false, reason: "aucune charge fixe" };

  const perDay = marginPerCover * h.openDays;
  const breakEvenCovers = fixedCosts / perDay;
  const breakEvenRevenue = fixedCosts / (1 - h.foodCostPct / 100);

  const exact = sources.staff === "declare" && sources.rent === "declare";
  const step = coverStep(breakEvenCovers);
  // Arrondi au plus proche, comme le scénario de référence et la décomposition par charge (58 + 14 + 15 = 87).
  const point = Math.max(1, Math.round(breakEvenCovers));
  const range = exact
    ? { low: point, high: point, exact: true }
    : {
        low: Math.max(1, nearest(breakEvenCovers * (1 - INCERTITUDE_CHARGES), step)),
        high: Math.max(1, nearest(breakEvenCovers * (1 + INCERTITUDE_CHARGES), step)),
        exact: false,
      };

  const coversDeclared = finite(h.covers) && h.covers > 0;
  const referenceCovers = coversDeclared ? Math.round(h.covers as number) : Math.round(breakEvenCovers);

  // Trois niveaux de fréquentation autour de la référence : un mois creux, la référence, un bon mois.
  const refStep = coverStep(referenceCovers);
  const lowCovers = Math.max(1, nearest(referenceCovers * 0.8, refStep));
  const highCovers = Math.max(referenceCovers + 1, nearest(referenceCovers * 1.25, refStep));
  const scenarios = [
    line(h, lowCovers, false),
    line(h, referenceCovers, true),
    line(h, highCovers, false),
  ];

  const ref = scenarios[1];
  const monthlyCovers = referenceCovers * h.openDays;
  const perCover = {
    ticket: h.ticket,
    materials: h.ticket * (h.foodCostPct / 100),
    staff: h.staff / monthlyCovers,
    other: h.otherFixed / monthlyCovers,
    rent: h.rent / monthlyCovers,
    rest: ref.result / monthlyCovers,
  };
  const pct = (n: number) => (ref.revenue > 0 ? (n / ref.revenue) * 100 : 0);
  const ratios = {
    materials: h.foodCostPct,
    staff: pct(h.staff),
    primeCost: h.foodCostPct + pct(h.staff),
    rent: pct(h.rent),
    result: pct(ref.result),
  };

  const ticketStep = ticketStepFor(h.currency);
  return {
    ok: true,
    currency: h.currency,
    marginPerCover,
    fixedCosts,
    breakEvenRevenue,
    breakEvenCovers,
    range,
    coversFor: { staff: h.staff / perDay, rent: h.rent / perDay, other: h.otherFixed / perDay },
    referenceCovers,
    coversDeclared,
    scenarios,
    perCover,
    ratios,
    safetyMargin: coversDeclared && ref.revenue > 0 ? (ref.revenue - breakEvenRevenue) / ref.revenue : null,
    levers: {
      ticketStep,
      ticket: monthlyCovers * ticketStep,
      materialsPoint: ref.revenue * 0.01,
      fiveCovers: 5 * perDay,
    },
  };
}

/** « entre 75 et 100 couverts par jour » ou « 87 couverts par jour » : la phrase du point mort. */
export function breakEvenPhrase(a: ProspectAnalysis): string {
  return a.range.exact
    ? `${a.range.low} couverts par jour`
    : `entre ${a.range.low} et ${a.range.high} couverts par jour`;
}
