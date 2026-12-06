// FOURCHETTE D'UN MONTANT ESTIMÉ — module PUR. Un chiffre estimé par le moteur garde dans sa trace la part qui
// vient d'une pièce et la part calculée par hypothèse (tarif standard, coût de revient, rythme observé). La part
// justifiée ne bouge pas ; la part estimée est prise à plus ou moins ESTIMATE_MARGIN. Le chiffre du rapport reste
// la valeur centrale : la fourchette dit seulement de combien il peut bouger.
//
// Les marqueurs lus ici sont écrits par le moteur (standardizeCore.ts : « (estimation) », « (hypothèse) »,
// « estimation du … », « hypothèse : … ») ; un test les tient ensemble.

import type { Row } from "./audit.ts";

/** Marge prise sur la part estimée d'un montant (convention du cabinet). */
export const ESTIMATE_MARGIN = 0.25;

export interface EstimateRange {
  low: number;
  high: number;
  /** Part du montant calculée par hypothèse. */
  estimated: number;
  /** Lignes vendues sans aucun coût, ajoutées à la borne haute au coût moyen des lignes chiffrées (COGS). */
  gap?: { lines: number; value: number };
}

const EST_SRC = /\((?:estimation|hypothèse)\)|^\s*estimation du\b|^\s*hypothèse\s*:/i;
const int = (s: string | undefined): number => Number(String(s ?? "").replace(/[^\d]/g, "")) || 0;
const linesIn = (src: string): number => int(/(\d[\d \u00a0\u202f]*)\s*ligne\(s\)/.exec(src)?.[1]);

/** Fourchette d'un montant estimé. `null` si le chiffre n'est pas estimé ou si sa trace ne dit pas quelle part l'est. */
export function estimateRange(r: Row | undefined, flags?: { id?: string; label?: string }[] | null): EstimateRange | null {
  const value = typeof r?.value === "number" && isFinite(r.value) ? r.value : null;
  if (!r || value == null || value <= 0 || r.confidence !== "estimated") return null;
  const parts = (r.trace ?? []).filter((t) => typeof t.value === "number" && t.value > 0);
  const est = parts.filter((t) => EST_SRC.test(String(t.src ?? "")));
  const estimated = Math.min(value, est.reduce((s, t) => s + (t.value as number), 0));
  if (!(estimated > 0)) return null;
  const known = value - estimated;
  let high = known + estimated * (1 + ESTIMATE_MARGIN);
  let gap: EstimateRange["gap"];
  if (r.id === "cogs") {
    // Lignes vendues sans coût nulle part : absentes du montant, comptées dans la borne haute au coût moyen d'une ligne chiffrée.
    const gapLines = linesIn(String((flags ?? []).find((f) => f.id === "_cogs_gap")?.label ?? ""));
    const total = int(/(\d[\d \u00a0\u202f]*)\s*ligne\(s\) de vente/.exec(String(parts.find((t) => !est.includes(t))?.src ?? ""))?.[1]);
    const costed = total - gapLines - est.reduce((s, t) => s + linesIn(String(t.src ?? "")), 0);
    if (gapLines > 0 && costed > 0 && known > 0) { gap = { lines: gapLines, value: Math.round(gapLines * known / costed) }; high += gap.value; }
  }
  return { low: Math.round(known + estimated * (1 - ESTIMATE_MARGIN)), high: Math.round(high), estimated: Math.round(estimated), ...(gap ? { gap } : {}) };
}

/** Écart le plus grand entre le montant et sa fourchette, en % du chiffre d'affaires. `null` sans chiffre d'affaires. */
export function rangeSwingPct(value: number, range: { low: number; high: number }, revenue: number | null | undefined): number | null {
  if (!revenue || !(revenue > 0)) return null;
  return Math.max(value - range.low, range.high - value) / revenue * 100;
}
