// DÉTECTEUR UNIQUE DES VARIATIONS (audit de production C34). Module PUR, partagé par le moteur et l'écran.
//
// Une seule règle dit qu'un chiffre « bouge » d'un mois sur l'autre. Elle sert à trois endroits, qui disent donc la
// même chose :
//  - le contrôle « Mois vs mois précédent » (history), rangé avec le mois par rowChecks : les chiffres lus (montants et
//    comptages) ; les montants calculés s'expliquent par le pont d'écarts du mois ;
//  - la revue des ratios de l'audit approfondi : les ratios et indicateurs unitaires ;
//  - le bloc « Variations à regarder » du Contrôle qualité : tout.
//
// Base : la moyenne des mois précédents lus (jusqu'à 3 ; avec un seul mois, c'est le mois précédent).
// Seuils :
//  - montant : ±40 % ET un écart au moins égal au seuil du dossier (materiality.ts, 1 % du CA par défaut), ou un signe
//    qui s'inverse ; si la base est sous le seuil (proche de zéro), l'écart en montant, signalé à 5 fois le seuil ;
//  - pourcentage (marge, taux) : 3 points ;
//  - indicateur unitaire (ticket moyen, coût par couvert, panier moyen, multiple) : ±15 % ;
//  - comptage lu (couverts, commandes, heures) : ±40 %.
// Un poste lu le mois précédent et absent ce mois est signalé (« plus lu »).
// Sans seuil du dossier (mois sans CA ni charges), le plancher se rapporte au mois lui-même : 2 % du CA, à défaut du
// plus gros montant lu du mois (5 % près de zéro). Jamais un plancher fixe en devise : 500 dirhams ne valent pas
// 500 euros (audit de production C35).

import { FLOOR } from "./materiality.ts";

/** Variation d'un poste par rapport aux mois précédents, jugée inhabituelle. */
export interface Drift {
  id: string; label: string; unit?: string;
  /** Valeur du mois (null : plus lue). prev : la base (moyenne des mois précédents). months : nombre de mois de la base. */
  cur: number | null; prev: number; months: number;
  delta: number | null; pct: number | null;
  gone?: boolean;
  /** Écart à lire en montant : la base était trop proche de zéro pour un pourcentage. */
  abs?: boolean;
  /** Ratio ou indicateur unitaire (expliqué dans la revue des ratios), sinon montant ou comptage (contrôle « history »). */
  ratio?: boolean;
}

const NON_MONEY_UNITS = new Set(["%", "x", "u", "nb", "ratio", "pts", "j", "jours", "mois", "q", "score", "h", "couverts", "places"]);
/** Indicateurs par unité (par couvert, par commande, par heure) : en devise, mais jugés comme des ratios. */
export const UNIT_KPIS = new Set(["ticket_moyen", "food_cost_per_cover", "payroll_per_cover", "ca_par_heure", "seat_turnover", "covers_per_day", "revpash", "aov"]);
export const DRIFT_RULES = { amountPct: 40, ratioPts: 3, unitPct: 15, countPct: 40 } as const;

type CurRow = { id: string; label: string; unit?: string; value: unknown; derived?: boolean };
type PrevRow = { id: string; value: unknown };
const numOf = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);

/** Les postes qui bougent nettement par rapport aux mois précédents. prev : un mois (lignes) ou plusieurs (du plus
 *  récent au plus ancien ; les 3 premiers comptent). threshold : le seuil du dossier pour le mois. Les plus fortes
 *  variations d'abord. */
export function monthDrift(cur: CurRow[], prev: PrevRow[] | PrevRow[][], opts: { ca?: number | null; threshold?: number | null } = {}): Drift[] {
  const months = (prev.length && Array.isArray(prev[0]) ? (prev as PrevRow[][]) : [prev as PrevRow[]]).slice(0, 3).filter((m) => m.length);
  if (!months.length) return [];
  const maps = months.map((m) => new Map(m.map((r) => [r.id, numOf(r.value)])));
  const T = opts.threshold && opts.threshold > 0 ? opts.threshold : null;
  const scale = T ? 0 : Math.abs(opts.ca ?? 0) || Math.max(0, ...cur
    .filter((r) => !NON_MONEY_UNITS.has((r.unit ?? "").trim()) && !UNIT_KPIS.has(r.id)).map((r) => Math.abs(numOf(r.value) ?? 0)));
  const floor = T ?? Math.max(FLOOR, scale * 0.02);
  const near = T ? T * 5 : Math.max(FLOOR, scale * 0.05);
  const out: Drift[] = [];
  for (const r of cur) {
    const past = maps.map((m) => m.get(r.id)).filter((x): x is number => x != null);
    if (!past.length) continue;
    const base = past.reduce((s, x) => s + x, 0) / past.length;
    const unit = (r.unit ?? "").trim();
    const a = numOf(r.value);
    const pts = unit === "%" || unit === "pts";
    const perUnit = UNIT_KPIS.has(r.id) || (!!r.derived && NON_MONEY_UNITS.has(unit) && !pts);
    const ratio = pts || perUnit;
    const d0 = { id: r.id, label: r.label, unit, prev: base, months: past.length, ...(ratio ? { ratio: true } : {}) };
    if (a == null) {
      const last = maps[0].get(r.id);
      if (!r.derived && last != null && Math.abs(last) > 0) out.push({ ...d0, prev: last, months: 1, cur: null, delta: null, pct: null, gone: true });
      continue;
    }
    const delta = a - base;
    if (pts) { if (Math.abs(delta) >= DRIFT_RULES.ratioPts) out.push({ ...d0, cur: a, delta, pct: null }); continue; }
    if (perUnit) {
      if (base !== 0 && Math.abs(delta / base) * 100 >= DRIFT_RULES.unitPct) out.push({ ...d0, cur: a, delta, pct: (delta / Math.abs(base)) * 100 });
      continue;
    }
    const money = !NON_MONEY_UNITS.has(unit);
    if (money && Math.abs(base) < floor) {
      if (Math.abs(delta) >= near) out.push({ ...d0, cur: a, delta, pct: null, abs: true });
      continue;
    }
    if (base === 0) continue;
    const pct = (delta / Math.abs(base)) * 100;
    const material = money ? Math.abs(delta) >= floor : Math.abs(delta) >= 1;
    const flip = money && Math.sign(a) !== Math.sign(base) && a !== 0;
    if (material && (Math.abs(pct) >= (money ? DRIFT_RULES.amountPct : DRIFT_RULES.countPct) || flip)) out.push({ ...d0, cur: a, delta, pct });
  }
  // Écart en montant (base proche de zéro) : classé comme une variation de 100 % par seuil franchi, plafonné.
  const weight = (d: Drift) => (d.gone ? 1e9 : d.pct != null ? Math.abs(d.pct) : d.abs ? Math.min(500, (Math.abs(d.delta ?? 0) / floor) * 20) : Math.abs(d.delta ?? 0) * 4);
  return out.sort((x, y) => weight(y) - weight(x));
}

/** La base en mots : « octobre » n'est pas connu ici, d'où « le mois précédent » ou « la moyenne des N mois précédents ». */
export const baseText = (d: Pick<Drift, "months">) => (d.months > 1 ? `la moyenne des ${d.months} mois précédents` : "le mois précédent");

/** Une variation en une phrase courte, pour le contrôle et la revue des ratios. */
export function driftText(d: Drift, fmt: (x: number, unit?: string) => string): string {
  const nf = (x: number, dec = 0) => x.toLocaleString("fr-FR", { maximumFractionDigits: dec });
  if (d.gone) return `${d.label} : lu le mois précédent (${fmt(d.prev, d.unit)}), plus lu ce mois`;
  const sign = (x: number) => (x > 0 ? "+" : "−");
  const move = d.pct != null ? `${sign(d.pct)}${nf(Math.abs(d.pct))} %`
    : d.unit === "%" || d.unit === "pts" ? `${sign(d.delta ?? 0)}${nf(Math.abs(d.delta ?? 0), 1)} pts`
    : `${sign(d.delta ?? 0)}${fmt(Math.abs(d.delta ?? 0), d.unit)}`;
  return `${d.label} ${move} (${fmt(d.prev, d.unit)} → ${fmt(d.cur ?? 0, d.unit)})`;
}
