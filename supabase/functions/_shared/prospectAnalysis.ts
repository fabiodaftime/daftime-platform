/**
 * Pré-diagnostic d'un restaurant prospecté (tunnel « Prospection ») : point mort en couverts par jour,
 * résultat selon la fréquentation, leviers chiffrés.
 *
 * Le calcul est celui de la doctrine restauration (docs/Doctrine_Pilotage_Restauration_Daftime.md, §2 et §3) :
 *   - coûts variables = matières + frais de carte (les commissions de livraison ne se voient pas de l'extérieur) ;
 *   - charges fixes = personnel + loyer + énergie + marketing + autres charges (le personnel est compté fixe
 *     sur le mois) ;
 *   - point mort (CA) = charges fixes ÷ (1 − coûts variables ÷ CA) ;
 *   - cascade : CA net → après matières → après personnel → avant loyer → résultat d'exploitation.
 *
 * Ici le CA n'est pas connu : il se reconstruit par couverts × ticket moyen × jours d'ouverture. Tant que le
 * loyer ou le personnel sont supposés, le point mort se donne en fourchette ; dès que le patron les a saisis,
 * il se donne en un seul chiffre.
 *
 * Trois choses rendent ce point mort plus solide qu'un simple « salaires + loyer » :
 *   - les autres charges sont détaillées ligne à ligne (énergie, assurance et comptable, entretien, marketing),
 *     chacune posée sur un repère publié (`prospectBenchmarks.ts`) ; les fiches plus anciennes, qui n'ont qu'un
 *     total, se calculent comme avant ;
 *   - le point mort se confronte à la salle : combien de fois il faut remplir les places pour l'atteindre ;
 *   - un second seuil dit combien de couverts il faut pour que le patron se verse aussi une rémunération.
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
  /** Autres charges fixes du mois, en un total. Dès qu'une ligne de détail est remplie, c'est leur somme qui compte. */
  otherFixed: number;
  /** Détail des autres charges fixes, par mois : énergie et eau. */
  energy?: number | null;
  /** Assurance, comptable, licences et logiciels. */
  admin?: number | null;
  /** Entretien, réparations, nettoyage. */
  upkeep?: number | null;
  /** Marketing et publicité. */
  marketing?: number | null;
  /** Frais de carte en % du CA : un coût variable, comme les matières (doctrine §3). */
  paymentPct?: number | null;
  /** Places assises, quand on les connaît : le point mort se lit alors en remplissages de la salle. */
  seats?: number | null;
  /** Ce que le patron veut se verser par mois, en plus de l'équipe comptée : donne le second seuil. */
  ownerPay?: number | null;
  /** Couverts par jour, quand le patron les a donnés. */
  covers?: number | null;
}

/** Ce qui est encore supposé : la fourchette ne se referme que quand loyer et personnel viennent du patron. */
export interface ProspectSources {
  staff: Provenance;
  rent: Provenance;
}

/** Les quatre lignes du détail des autres charges fixes. */
export const OTHER_DETAIL_KEYS = ["energy", "admin", "upkeep", "marketing"] as const;
export type OtherDetailKey = (typeof OTHER_DETAIL_KEYS)[number];

const amount = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null);

/** Le détail des autres charges fixes, ou null quand la fiche n'a qu'un total. */
export function otherDetailOf(h: ProspectHypotheses): { key: OtherDetailKey; amount: number }[] | null {
  const lines = OTHER_DETAIL_KEYS.map((key) => ({ key, amount: amount(h[key]) })).filter(
    (l): l is { key: OtherDetailKey; amount: number } => l.amount !== null,
  );
  return lines.length ? lines : null;
}

/** Autres charges fixes du mois : la somme du détail quand il existe, sinon le total de la fiche. */
export function otherFixedOf(h: ProspectHypotheses): number {
  const detail = otherDetailOf(h);
  return detail ? detail.reduce((s, l) => s + l.amount, 0) : h.otherFixed;
}

export interface ScenarioLine {
  /** Couverts par jour de ce scénario. */
  covers: number;
  revenue: number;
  materials: number;
  afterMaterials: number;
  afterStaff: number;
  /** Frais de carte du mois (nuls quand la fiche n'en compte pas). */
  payment: number;
  /** Autres charges du mois, frais de carte compris : ce qui sépare « après équipe » de « avant loyer ». */
  other: number;
  beforeRent: number;
  /** Résultat d'exploitation du mois (après loyer). */
  result: number;
  /** Vrai pour le scénario « de référence » (les couverts du patron, ou le point mort à défaut). */
  reference: boolean;
}

export interface ProspectAnalysis {
  ok: true;
  currency: string;
  /** Ce que laisse un couvert une fois les matières et les frais de carte payés. */
  marginPerCover: number;
  fixedCosts: number;
  /** Autres charges fixes du mois prises dans le calcul, et leur détail quand la fiche en a un. */
  otherFixed: number;
  otherDetail: { key: OtherDetailKey; amount: number }[] | null;
  /** Frais de carte en % du CA (0 quand la fiche n'en compte pas). */
  paymentPct: number;
  /** Point mort en CA mensuel. */
  breakEvenRevenue: number;
  /** Point mort en couverts par jour (non arrondi). */
  breakEvenCovers: number;
  /** Fourchette affichée ; low = high quand plus rien n'est supposé. */
  range: { low: number; high: number; exact: boolean };
  /** Ce que chaque charge fixe demande en couverts par jour (la somme fait le point mort). */
  coversFor: { staff: number; rent: number; other: number };
  /**
   * Le point mort face à la salle : combien de fois il faut remplir les places dans la journée. `low` et `high`
   * suivent la fourchette affichée. Null quand on ne connaît pas les places.
   */
  room: { seats: number; low: number; high: number } | null;
  /** Second seuil : les couverts qu'il faut pour que le patron se verse aussi `pay` par mois. Null sans montant. */
  ownerPay: { pay: number; covers: number; range: { low: number; high: number; exact: boolean }; room: { low: number; high: number } | null } | null;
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
    /** Gain mensuel d'un ticket moyen relevé de `ticketStep`, à coût matières inchangé (frais de carte déduits). */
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
  const payment = revenue * ((amount(h.paymentPct) ?? 0) / 100);
  const other = otherFixedOf(h) + payment;
  const beforeRent = afterStaff - other;
  const result = beforeRent - h.rent;
  return { covers, revenue, materials, afterMaterials, afterStaff, payment, other, beforeRent, result, reference };
}

/** Fourchette affichée d'un nombre de couverts : un seul chiffre quand plus rien n'est supposé. */
function coverRange(covers: number, exact: boolean): { low: number; high: number; exact: boolean } {
  // Arrondi au plus proche, comme le scénario de référence et la décomposition par charge (58 + 14 + 15 = 87).
  const point = Math.max(1, Math.round(covers));
  if (exact) return { low: point, high: point, exact: true };
  const step = coverStep(covers);
  return {
    low: Math.max(1, nearest(covers * (1 - INCERTITUDE_CHARGES), step)),
    high: Math.max(1, nearest(covers * (1 + INCERTITUDE_CHARGES), step)),
    exact: false,
  };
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
    otherFixed: otherFixedOf(h),
  })) {
    if (!finite(value) || value < 0) return { ok: false, reason: `hypothèse manquante ou négative : ${key}` };
  }
  if (h.paymentPct != null && amount(h.paymentPct) === null) return { ok: false, reason: "hypothèse manquante ou négative : paymentPct" };
  if (h.ticket <= 0) return { ok: false, reason: "ticket moyen nul" };
  if (h.openDays <= 0 || h.openDays > 31) return { ok: false, reason: "jours d'ouverture hors de 1 à 31" };
  const paymentPct = amount(h.paymentPct) ?? 0;
  const variablePct = h.foodCostPct + paymentPct;
  if (h.foodCostPct >= 100) return { ok: false, reason: "matières à 100 % du ticket ou plus" };
  if (variablePct >= 100) return { ok: false, reason: "matières et frais de carte à 100 % du ticket ou plus" };

  const otherFixed = otherFixedOf(h);
  const marginPerCover = h.ticket * (1 - variablePct / 100);
  const fixedCosts = h.staff + h.rent + otherFixed;
  if (fixedCosts <= 0) return { ok: false, reason: "aucune charge fixe" };

  const perDay = marginPerCover * h.openDays;
  const breakEvenCovers = fixedCosts / perDay;
  const breakEvenRevenue = fixedCosts / (1 - variablePct / 100);

  const exact = sources.staff === "declare" && sources.rent === "declare";
  const range = coverRange(breakEvenCovers, exact);

  // La salle : le point mort en remplissages des places, sur la même fourchette que celle affichée.
  const seats = finite(h.seats) && h.seats >= 1 ? Math.round(h.seats) : null;
  const turns = (r: { low: number; high: number }) => (seats ? { low: r.low / seats, high: r.high / seats } : null);
  const roomTurns = turns(range);

  // Second seuil : ce qu'il faut de couverts pour que le patron se verse aussi une rémunération.
  const pay = finite(h.ownerPay) && h.ownerPay > 0 ? h.ownerPay : null;
  const payCovers = pay === null ? null : (fixedCosts + pay) / perDay;
  const payRange = payCovers === null ? null : coverRange(payCovers, exact);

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
    other: ref.other / monthlyCovers,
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
    otherFixed,
    otherDetail: otherDetailOf(h),
    paymentPct,
    breakEvenRevenue,
    breakEvenCovers,
    range,
    coversFor: { staff: h.staff / perDay, rent: h.rent / perDay, other: otherFixed / perDay },
    room: seats && roomTurns ? { seats, ...roomTurns } : null,
    ownerPay: pay !== null && payCovers !== null && payRange ? { pay, covers: payCovers, range: payRange, room: turns(payRange) } : null,
    referenceCovers,
    coversDeclared,
    scenarios,
    perCover,
    ratios,
    safetyMargin: coversDeclared && ref.revenue > 0 ? (ref.revenue - breakEvenRevenue) / ref.revenue : null,
    levers: {
      ticketStep,
      ticket: monthlyCovers * ticketStep * (1 - paymentPct / 100),
      materialsPoint: ref.revenue * 0.01,
      fiveCovers: 5 * perDay,
    },
  };
}

/** « entre 75 et 100 couverts par jour » ou « 87 couverts par jour » : la phrase du point mort. */
export function breakEvenPhrase(a: ProspectAnalysis): string {
  return coversPhrase(a.range);
}

/** La même phrase pour n'importe quel seuil en couverts (le point mort, ou le seuil avec la paie du patron). */
export function coversPhrase(r: { low: number; high: number; exact: boolean }): string {
  return r.exact || r.low === r.high ? `${r.low} couverts par jour` : `entre ${r.low} et ${r.high} couverts par jour`;
}

const oneDecimal = (n: number) => (Math.round(n * 10) / 10).toLocaleString("fr-FR", { maximumFractionDigits: 1 });

/**
 * Le seuil face à la salle, en une proposition : « votre salle de 24 places remplie 1,1 à 1,5 fois par jour »,
 * ou « 60 % de votre salle de 40 places, une fois par jour » quand un seul service à moitié plein suffit.
 */
export function roomPhrase(seats: number, turns: { low: number; high: number }): string {
  const same = oneDecimal(turns.low) === oneDecimal(turns.high);
  // Jusqu'à une salle pleine, on parle en part de la salle : « 0,8 à 1 fois » se lit mal.
  if (turns.high <= 1.04) {
    const pct = (n: number) => Math.min(100, Math.round(n * 100));
    const share = pct(turns.low) === pct(turns.high) ? `${pct(turns.high)} %` : `${pct(turns.low)} à ${pct(turns.high)} %`;
    return `${share} de votre salle de ${seats} places, une fois par jour`;
  }
  const times = same ? `${oneDecimal(turns.high)} fois` : `${oneDecimal(turns.low)} à ${oneDecimal(turns.high)} fois`;
  return `votre salle de ${seats} places remplie ${times} par jour`;
}
