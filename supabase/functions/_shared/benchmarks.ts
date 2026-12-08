// Référentiels SECTORIELS — transforme une valeur brute en VERDICT (bon / moyen / alerte) + repère.
// C'est la couche de JUGEMENT qui manquait : comme « GOP 31,6 % → fourchette luxe 30-38 % » sur un
// dashboard hôtelier, on dit ici si un ROAS, une conversion, une marge… est saine ou non POUR LE SECTEUR.

export type Verdict = { level: "good" | "warn" | "bad"; note: string };

type B = { dir: "high" | "low"; good: number; warn: number; ref: string };

// E-commerce : les KPIs qui ont un repère de marché clair.
const ECOM: Record<string, B> = {
  conversion_rate:    { dir: "high", good: 2.5, warn: 1.5, ref: "repère 2-3 %" },
  add_to_cart_rate:   { dir: "high", good: 10,  warn: 6,   ref: "repère ~10 %" },
  // Doctrine : la pub se juge contre le POINT MORT DU SHOP (1 / CM2), jamais contre une norme externe.
  // → pas de repère fixe sur le ROAS ; le verdict porte sur la marge de sécurité vs ce point mort.
  ads_headroom:       { dir: "high", good: 30,  warn: 0,   ref: "vs point mort 1/CM2" },
  cm1_rate:           { dir: "high", good: 50,  warn: 40,  ref: "repère DTC 50-70 %" },
  cm2_rate:           { dir: "high", good: 35,  warn: 25,  ref: "repère 3PL 35-55 %" },
  cm3_rate:           { dir: "high", good: 15,  warn: 10,  ref: "repère 15-30 %" },
  refund_rate:        { dir: "low",  good: 3,   warn: 6,   ref: "sain < 3 %" },
  repeat_rate:        { dir: "high", good: 25,  warn: 12,  ref: "fidélisation > 25 %" },
  new_customer_share: { dir: "low",  good: 65,  warn: 85,  ref: "trop de nouveaux = pas de réachat" },
  purchase_frequency: { dir: "high", good: 1.5, warn: 1.1, ref: "réachat > 1,5" },
  taux_marge_brute:   { dir: "high", good: 45,  warn: 30,  ref: "e-commerce 40-60 %" },
  marge_ebitda:       { dir: "high", good: 10,  warn: 0,   ref: "viser > 10 %" },
  marge_nette:        { dir: "high", good: 8,   warn: 0,   ref: "viser > 8 %" },
  psp_fee_rate:       { dir: "low",  good: 2.5, warn: 3.5, ref: "frais PSP ~2-3 %" },
  bfr_days:           { dir: "low",  good: 30,  warn: 60,  ref: "BFR < 30 j de CA" },
  stock_days:         { dir: "low",  good: 60,  warn: 90,  ref: "rotation stock" },
};

// Repères génériques (toute activité) — surtout les marges.
const DEFAULT: Record<string, B> = {
  taux_marge_brute: { dir: "high", good: 40, warn: 25, ref: "cible > 40 %" },
  marge_ebitda:     { dir: "high", good: 10, warn: 0,  ref: "viser > 10 %" },
  marge_nette:      { dir: "high", good: 8,  warn: 0,  ref: "viser > 8 %" },
  gop_margin:       { dir: "high", good: 30, warn: 18, ref: "hôtellerie 30-38 %" },
  tresorerie_nette: { dir: "high", good: 0,  warn: 0,  ref: "viser > 0" },
};

// Restauration : des REPÈRES, pas des verdicts — ils dépendent du concept (bistrot, gastronomique, bar), de la ville
// et du bail. Le loyer surtout : 8-12 % est le repère classique, mais 15-20 % est courant dans les centres chers
// (Hong Kong, Dubaï) et se compense par un prime cost plus serré. Ajustables par client (surcharges).
// Doctrine : docs/Doctrine_Pilotage_Restauration_Daftime.md.
const RESTO: Record<string, B> = {
  food_cost_rate:     { dir: "low",  good: 32, warn: 36, ref: "repère 28-32 %" },
  kitchen_cost_rate:  { dir: "low",  good: 32, warn: 36, ref: "repère cuisine 28-32 %" },
  beverage_cost_rate: { dir: "low",  good: 25, warn: 30, ref: "repère boissons 20-25 %" },
  payroll_rate:       { dir: "low",  good: 33, warn: 38, ref: "repère 28-33 %" },
  prime_cost_rate:    { dir: "low",  good: 60, warn: 65, ref: "repère ≤ 60-65 %" },
  rent_rate:          { dir: "low",  good: 12, warn: 20, ref: "repère 8-12 % · jusqu'à 15-20 % en centre cher" },
  taux_marge_brute:   { dir: "high", good: 68, warn: 64, ref: "repère 68-72 %" },
  marge_ebitda:       { dir: "high", good: 10, warn: 5,  ref: "viser 10-15 %" },
  delivery_fee_rate:  { dir: "low",  good: 25, warn: 32, ref: "plateformes 20-30 %" },
  discount_rate:      { dir: "low",  good: 3,  warn: 6,  ref: "remises et offerts < 3 %" },
  safety_margin:      { dir: "high", good: 20, warn: 10, ref: "vs ton point mort" },
};

// BORNES PLAUSIBLES du métier — pas des repères de jugement : un ratio en dehors signale d'abord un chiffre mal lu ou
// incomplet (facture en double, CA partiel, achats classés ailleurs). Lues par les contrôles et les cycles d'audit ;
// le repère de jugement, lui, reste dans RESTO ci-dessus (un seul endroit chacun : audit de production C35).
export const PLAUSIBLE: Record<string, { lo: number; hi: number }> = {
  food_cost_rate:     { lo: 15, hi: 50 }, // matières sur le CA, cuisine et boissons ensemble
  kitchen_cost_rate:  { lo: 20, hi: 42 }, // matières cuisine sur les ventes cuisine
  beverage_cost_rate: { lo: 12, hi: 38 }, // matières boissons sur les ventes boissons
  payroll_rate:       { lo: 15, hi: 50 }, // personnel sur le CA
};
/** Saut du ticket moyen d'un mois à l'autre au-delà duquel les couverts ou le CA sont probablement mal lus (en %). */
export const TICKET_JUMP_PCT = 25;
/** « 15 à 50 % » : les bornes plausibles d'un ratio, en clair. */
export const plausibleText = (id: string): string => { const b = PLAUSIBLE[id]; return b ? `${b.lo} à ${b.hi} %` : ""; };

const TABLES: Record<string, Record<string, B>> = { ecommerce: ECOM, ecommerce_marketplace: ECOM, restaurant: RESTO, restauration: RESTO, default: DEFAULT };

const VERB: Record<"high" | "low", Record<Verdict["level"], string>> = {
  high: { good: "sain", warn: "à surveiller", bad: "sous le seuil" },
  low: { good: "maîtrisé", warn: "à surveiller", bad: "trop élevé" },
};

// Surcharge par client : ajuste/désactive/ajoute un repère pour un indicateur.
export type BenchOverride = { good?: number; warn?: number; dir?: "high" | "low"; ref?: string; off?: boolean };

/** Repère EFFECTIF (défaut secteur fusionné avec la surcharge client), ou null si inexistant/désactivé. */
export function effectiveBench(id: string, activity?: string, overrides?: Record<string, BenchOverride>): B | null {
  const o = overrides?.[id];
  if (o?.off) return null;
  const base = (TABLES[activity ?? ""] ?? {})[id] ?? DEFAULT[id] ?? null;
  if (!base && !(o && o.good != null && o.warn != null)) return null; // ni défaut ni surcharge complète
  const merged: B = {
    dir: o?.dir ?? base?.dir ?? "high",
    good: o?.good ?? base?.good ?? 0,
    warn: o?.warn ?? base?.warn ?? 0,
    ref: o?.ref ?? base?.ref ?? "",
  };
  return merged;
}

/** Verdict d'un indicateur (avec surcharges client), ou null s'il n'a pas de repère. */
export function assess(id: string, value: number | null | undefined, activity?: string, overrides?: Record<string, BenchOverride>): Verdict | null {
  if (value == null || !isFinite(value)) return null;
  const b = effectiveBench(id, activity, overrides);
  if (!b) return null;
  const ok = b.dir === "high" ? value >= b.good : value <= b.good;
  const mid = b.dir === "high" ? value >= b.warn : value <= b.warn;
  const level: Verdict["level"] = ok ? "good" : mid ? "warn" : "bad";
  return { level, note: b.ref ? `${VERB[b.dir][level]} · ${b.ref}` : VERB[b.dir][level] };
}

/** Pour l'UI : les ids qui ont un repère par défaut pour cette activité (afin de pré-remplir l'éditeur). */
export function defaultBenchIds(activity?: string): string[] {
  return Array.from(new Set([...Object.keys(TABLES[activity ?? ""] ?? {}), ...Object.keys(DEFAULT)]));
}
