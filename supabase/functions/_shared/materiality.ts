// SEUIL DE SIGNIFICATION — une seule source pour tout le dossier (audit de production C29, choix n° 5 de Fabio du
// 8 déc. 2026). Module PUR.
//
// Un seul seuil par dossier : un pourcentage du CA du mois (1 % par défaut), réglable par l'équipe dans l'audit
// approfondi et rangé dans clients.cost_params.materiality.pct. Il sert partout : tolérance des tests des cycles,
// verdict du Contrôle qualité, conclusion rangée avec le mois, audit approfondi, marques du rapport.
//
// Pays et devises (chantier P7) : le seuil est un pourcentage, il ne se convertit pas. Ce qui est en unités de devise
// ici, ce sont seulement l'arrondi d'affichage (nice) et le plancher de 1 unité sous lequel un écart ne compte jamais
// (FLOOR). C'est ici, et seulement ici, qu'il faut les adapter à une devise.

export const DEFAULT_MATERIALITY_PCT = 1;
/** Bornes acceptées pour le réglage de l'équipe (en % du CA). */
export const MATERIALITY_PCT_MIN = 0.1;
export const MATERIALITY_PCT_MAX = 5;
/** Seuil de travail (montant au-dessus duquel un chiffre se vérifie à la main) et écart négligeable, en part du seuil. */
const PERFORMANCE_SHARE = 0.75;
const TRIVIAL_SHARE = 0.05;
/** Un écart d'une unité de devise ou moins ne compte jamais (arrondis). C'est une tolérance d'ARRONDI (les pièces
 *  arrondissent au centime, les totaux à l'unité), pas un montant qui pèse : elle vaut pour toutes les devises, et
 *  tous les tests des cycles la lisent ici (audit de production C35). Ce qui pèse se rapporte au seuil du dossier. */
export const FLOOR = 1;
/** Dérive du pont d'écarts assez lourde pour devenir un des 3 points du mois : la moitié du seuil du dossier (0,5 %
 *  du CA au réglage par défaut). Jamais un plancher fixe en devise (C35). */
export const pointThreshold = (ca: number | null | undefined, pct: number = DEFAULT_MATERIALITY_PCT): number =>
  Math.max(FLOOR, (Math.abs(ca ?? 0) * (okPct(pct) ? pct : DEFAULT_MATERIALITY_PCT)) / 100 / 2);
/** Tolérance d'une comparaison au montant : une part du montant, jamais moins que l'arrondi (FLOOR). */
export const roundingTol = (amount: number, share = 0): number => Math.max(FLOOR, Math.abs(amount) * share);

export interface Materiality {
  overall: number; performance: number; trivial: number;
  /** D'où vient le seuil, en clair. */
  basis: string;
  /** Réglé par l'équipe pour ce dossier (pas le 1 % par défaut). */
  custom: boolean;
  /** Pourcentage appliqué. */
  pct: number;
  /** Base : le CA du mois, ou à défaut les charges (CA non lu). */
  on: "ca" | "charges";
}

const okPct = (x: unknown): x is number => typeof x === "number" && isFinite(x) && x >= MATERIALITY_PCT_MIN && x <= MATERIALITY_PCT_MAX;

/** Le pourcentage du dossier, lu dans clients.cost_params.materiality.pct ; 1 % sans réglage (ou réglage hors bornes). */
export function materialityPct(costParams: unknown): number {
  const raw = (costParams as { materiality?: { pct?: unknown } | null } | null | undefined)?.materiality?.pct;
  const x = typeof raw === "string" ? Number(raw) : raw;
  return okPct(x) ? x : DEFAULT_MATERIALITY_PCT;
}
/** Le réglage tel que l'équipe le saisit : un nombre entre 0,1 et 5, sinon null (retour au défaut). */
export function parsePct(x: unknown): number | null {
  const n = typeof x === "string" ? Number(x.replace(",", ".").replace(/\s|%/g, "")) : x;
  return okPct(n) ? Math.round(n * 100) / 100 : null;
}

/** Arrondi d'affichage : à la centaine au-dessus de 1 000, à l'unité au-dessus de 10. */
export const nice = (x: number) => (x >= 1000 ? Math.round(x / 100) * 100 : x >= 10 ? Math.round(x) : Math.round(x * 100) / 100);
const pctFr = (p: number) => `${p.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} %`;

/** Seuils du mois : seuil de signification (pct du CA net, à défaut des charges), seuil de travail (75 %) et écart
 *  négligeable (5 %). null quand ni le CA ni les charges ne sont lus. */
export function materiality(base: { ca?: number | null; costs?: number | null }, pct: number = DEFAULT_MATERIALITY_PCT): Materiality | null {
  const p = okPct(pct) ? pct : DEFAULT_MATERIALITY_PCT;
  const custom = p !== DEFAULT_MATERIALITY_PCT;
  const ca = typeof base.ca === "number" && isFinite(base.ca) && base.ca > 0 ? base.ca : null;
  const costs = typeof base.costs === "number" && isFinite(base.costs) && base.costs > 0 ? base.costs : null;
  const amount = ca ?? costs;
  if (amount == null) return null;
  const overall = nice((amount * p) / 100);
  const basis = ca != null
    ? `${pctFr(p)} du CA net${custom ? ", réglé par l'équipe pour ce dossier" : " (réglage par défaut du dossier)"}`
    : `${pctFr(p)} des charges du mois (CA non lu)`;
  return { overall, performance: nice(overall * PERFORMANCE_SHARE), trivial: nice(overall * TRIVIAL_SHARE), basis, custom, pct: p, on: ca != null ? "ca" : "charges" };
}

type MRow = { id: string; value: unknown; unit?: string; derived?: boolean };
const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
/** Base du seuil depuis les chiffres du mois : le CA net, et les charges lues (hors ventes et trésorerie). */
export function materialityBase(rows: MRow[], currency: string): { ca: number | null; costs: number } {
  const ca = num(rows.find((r) => r.id === "ca")?.value);
  const costs = rows.filter((r) => !r.derived && r.unit === currency && r.id !== "ca" && !/^cash|sales$|^gross|^discounts$|^comps$|^service_charge$/.test(r.id))
    .reduce((s, r) => s + Math.abs(num(r.value) ?? 0), 0);
  return { ca, costs };
}
/** Seuils du mois depuis ses chiffres. */
export const materialityOfRows = (rows: MRow[], currency: string, pct?: number): Materiality | null => materiality(materialityBase(rows, currency), pct);
