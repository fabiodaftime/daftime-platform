// TYPES DU RENDU DU RAPPORT : contexte (chiffres validés du mois), plan (pages et blocs), bloc (widget).
// Ré-exportés par dashboardRender.ts, qui reste le point d'entrée.

import type { FxPair } from "./countryParams.ts";
import type { Theme } from "./dashboardTheme.ts";
import type { BenchOverride } from "./benchmarks.ts";
import type { Bridge } from "./marginBridge.ts";
import type { MonthPoint } from "./monthPoints.ts";
import type { CashOutlook } from "./cashOutlook.ts";
import type { PaymentLevers } from "./paymentLevers.ts";
import type { ForecastView } from "./forecast.ts";
import type { Reliability } from "./reliability.ts";

export interface Metric { value: number | null; label: string; unit: string; change_pct?: number | null }
// Colonne d'un breakdown MULTI-COLONNES (ex. perf par canal : CA, commission, marge…).
export interface BreakdownColumn { key: string; label: string; unit?: "CUR" | "%" | "x" | "j" | ""; align?: "left" | "right"; emphasis?: boolean; sort?: boolean }
// Ligne : `value` (scalaire, TOUJOURS renseigné → rétrocompat mono-métrique) + `values` optionnel (multi-colonnes).
export interface BreakdownRow { label: string; value: number; values?: Record<string, number>; unit?: string }
export interface Breakdown { label: string; rows: BreakdownRow[]; columns?: BreakdownColumn[]; total_row?: boolean }
export interface RenderCtx {
  client: string; period: string; currency: string;
  activity?: string; // slug d'activité (ex. "ecommerce") → repères sectoriels
  benchmarks?: Record<string, BenchOverride>; // surcharges des seuils par client
  brand?: Record<string, any> | null;
  theme?: Theme;
  metrics: Record<string, Metric>;
  history: { months: string[]; series: Record<string, (number | null)[]>; labels: Record<string, string> };
  breakdowns?: Record<string, Breakdown>;
  targets?: Record<string, number>;
  fxRate?: number; // unités de la devise locale (AED, HKD) pour 1 EUR (bascule devise) — injecté par renderDashboardWithFx ; repli constant sinon
  fxSource?: string; // source du taux de la bascule (« BCE » ou « repli ») : un taux de secours est dit « hypothèse » (audit C8)
  fxDay?: string;    // jour du cours BCE de la bascule
  /** Paire de la bascule de devise, d'après le pays du dossier (country_params, chantier P7 lot 4) ; null = pas de
   *  bascule ; absente = pays inconnu, la devise décide (AED ou HKD avec l'euro, rien pour un dossier en euros). */
  fxPair?: FxPair | null;
  bridge?: Bridge | null;      // pont d'écarts de marge (déterministe) — widget "bridge"
  cashForecast?: CashOutlook | null; // trésorerie à 13 semaines (relevés bancaires, ou comptabilité à défaut) — widget "cash_forecast"
  paymentLevers?: PaymentLevers | null; // argent avancé + leviers de décalage — widget "payment_levers"
  points?: MonthPoint[] | null; // les 3 points du mois — widget "points"
  forecast?: ForecastView | null; // prévisionnel du dossier (saisi à la main) — widgets "forecast_*"
  reliability?: Reliability | null; // montants fragiles du mois (estimés, déclarés, à justifier) : marque sur le chiffre + note de page
}
export interface Widget {
  type:
    | "kpi_row" | "line" | "bar" | "donut" | "waterfall" | "table" | "callout" | "funnel" | "ranking" | "map" | "gauge" | "stacked" | "flow" | "radar" | "treemap" | "calendar"
    // bibliothèque premium étendue (composée par l'IA quand ça s'y prête) :
    | "area" | "stacked_area" | "river" | "combo" | "slope" | "matrix"
    | "rose" | "polar" | "sunburst" | "pictorial" | "lollipop" | "share" | "histogram"
    | "bullet" | "rings" | "gauge_grid" | "diverging" | "comparison" | "trend_grid" | "scorecard"
    | "matrix_table" // tableau multi-colonnes trié (perf par canal/produit) — lit un breakdown à colonnes
    | "scatter" // nuage de points volume (CA) vs marge % — lit un breakdown à colonnes
    | "pnl"     // compte de résultat lisible : produits, charges, sous-totaux, % du CA, mois précédent, écart
    | "points"  // les 3 points du mois (doctrine) — lit ctx.points
    | "bridge" // pont d'écarts de marge vs M-1 — lit ctx.bridge
    | "cash_forecast" // trésorerie à 13 semaines (point bas) — lit ctx.cashForecast
    | "payment_levers" // argent avancé par poste + leviers de décalage — lit ctx.paymentLevers
    | "scheduled" // échéances fixes à venir (loyer, salaires, fournisseurs récurrents) — lit ctx.cashForecast.scheduled
    | "cash_cover" // ce que couvre la trésorerie : charges fixes du mois, mois d'avance, écart résultat / trésorerie
    // PRÉVISIONNEL du dossier (lit ctx.forecast ; vides sans prévisionnel) :
    | "forecast_kpis"  // écarts du mois et cumulés, atterrissage, point bas de trésorerie
    | "forecast_chart" // prévu / réalisé mois par mois ; metrics[0] = id du poste ("result" = palier de résultat)
    | "forecast_table" // prévu / réalisé / écart, poste par poste (mois + cumul)
    | "forecast_plan"  // l'exercice mois par mois : réalisé sur les mois clos, prévu ensuite
    | "forecast_cash"; // trésorerie réalisée puis projetée sur l'exercice
  title?: string; metrics?: string[]; items?: { metric: string }[]; breakdown?: string;
  width?: "full" | "half" | "third" | "two_thirds"; // largeur choisie par l'équipe (sinon automatique, selon le type)
  line?: string; // widget "combo" : id de la métrique tracée en courbe (2e axe)
  rows?: { label: string; value: number | null; unit?: string; type?: string; change_pct?: number | null }[];
  text?: string; tone?: "info" | "warn" | "good";
  // matrix_table :
  sort_by?: string; sort_dir?: "asc" | "desc"; highlight?: "best" | "worst" | "both"; total_row?: boolean;
  // pnl : `metrics` dans l'ordre du compte de résultat ; `totals` = sous-totaux (en gras) ; `details` = lignes « dont »
  // (en retrait, non signées). Toute autre ligne est une CHARGE, affichée en négatif.
  totals?: string[]; details?: string[];
}
export interface DashPlan { pages: { key?: string; title: string; widgets: Widget[] }[]; theme?: Theme }
