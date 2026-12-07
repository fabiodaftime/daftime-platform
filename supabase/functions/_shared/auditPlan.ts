// PROGRAMME D'AUDIT PAR CYCLE (restauration). Module PUR.
// L'audit approfondi (audit.ts) porte déjà le seuil de signification, les assertions par poste, la revue analytique
// et l'avis. Ce module range les CONTRÔLES DU MOTEUR (ceux qui lisent les pièces) par cycle d'audit : ventes, achats,
// personnel, charges, trésorerie, revue d'ensemble, et tient la liste des tests qui n'ont pas pu tourner.
//
// Règle de souplesse : un test ne tourne que si ses pièces sont là. Quand une pièce manque, le test est listé
// « non couvert » avec la pièce qui le permettrait : jamais un écart, jamais une pénalité, jamais un blocage.

import type { Control } from "./controls.ts";
import type { AssertionKey } from "./audit.ts";

export type AuditCycle = "ventes" | "achats" | "personnel" | "charges" | "tresorerie" | "ensemble";
export const CYCLE_ORDER: AuditCycle[] = ["ventes", "achats", "personnel", "charges", "tresorerie", "ensemble"];
export const CYCLE_LABELS: Record<AuditCycle, string> = {
  ventes: "Ventes et encaissements", achats: "Achats, fournisseurs et stock", personnel: "Personnel",
  charges: "Charges fixes et frais généraux", tresorerie: "Trésorerie et banque", ensemble: "Revue d'ensemble",
};

// Contrôles historiques du moteur, rattachés à leur cycle et aux assertions qu'ils testent.
const TAGS: Record<string, { cycle: AuditCycle; assertions: AssertionKey[] }> = {
  ca_sources: { cycle: "ventes", assertions: ["exhaustivite", "exactitude"] },
  cash_in: { cycle: "ventes", assertions: ["existence"] },
  ticket: { cycle: "ventes", assertions: ["exactitude"] },
  food_cost: { cycle: "achats", assertions: ["exhaustivite"] },
  materials_cross: { cycle: "achats", assertions: ["exactitude", "periode"] },
  payroll: { cycle: "personnel", assertions: ["exhaustivite"] },
  rent: { cycle: "charges", assertions: ["exhaustivite", "periode"] },
  cash: { cycle: "tresorerie", assertions: ["exactitude", "exhaustivite"] },
  debits: { cycle: "tresorerie", assertions: ["classement"] },
  carte_flux: { cycle: "tresorerie", assertions: ["classement"] },
  acc_costs: { cycle: "ensemble", assertions: ["exhaustivite"] },
  history: { cycle: "ensemble", assertions: ["exactitude"] },
};

/** Rattache chaque contrôle à son cycle et à ses assertions (ceux qui les portent déjà ne sont pas touchés). */
export function tagControls(controls: Control[]): Control[] {
  return controls.map((c) => (c.cycle || !TAGS[c.id] ? c : { ...c, ...TAGS[c.id] }));
}

/** Seuils du mois, alignés sur l'audit approfondi : seuil de signification = 1 % du CA, écart négligeable = 5 % du
 *  seuil. null sans CA : chaque test garde alors sa seule tolérance relative. */
export type Thresholds = { overall: number; trivial: number };
export function thresholdsOf(ca: number | null | undefined): Thresholds | null {
  if (typeof ca !== "number" || !isFinite(ca) || ca <= 0) return null;
  return { overall: ca * 0.01, trivial: ca * 0.0005 };
}
/** Deux montants concordent-ils ? Oui sous la tolérance relative du test, ou sous l'écart négligeable du mois. */
export function agrees(a: number, b: number, tol: number, t?: Thresholds | null): boolean {
  const gap = Math.abs(a - b);
  return gap <= Math.max(Math.abs(b) * tol, 1) || (!!t && gap <= t.trivial);
}

/** Ce qu'un mois laisse au suivant pour que les tests se suivent d'un mois sur l'autre : encaissements partis mais pas
 *  encore arrivés en banque, espèces à déposer, dettes par fournisseur, stock de fin et coûts unitaires, paie et cotisations à payer. */
export type AuditCarry = {
  period: string;
  pspTransit?: number; deliveryTransit?: Record<string, number>; cashOnHand?: number;
  payables?: Record<string, number>; stockClose?: number; unitCosts?: Record<string, number>;
  /** Paie : net restant à payer, cotisations restant à verser, salariés présents au registre et leur brut total. */
  netPayDue?: number; contribDue?: number; staffIds?: string[]; staffGross?: number;
  /** Charges : loyer dû moins loyer payé (négatif = payé d'avance), énergie facturée restant à payer, et les charges
   *  habituelles (clé → [montant, nombre de mois de suite]) : fournisseurs de frais généraux, prélèvements fixes. */
  rentBalance?: number; energyDue?: number; overheads?: Record<string, [number, number]>; fixedDebits?: Record<string, [number, number]>;
  /** Trésorerie : solde de fin de chaque compte (clé = numéro du compte). */
  bankClose?: Record<string, number>;
};
/** Le report n'est repris que s'il vient bien du mois précédent. */
export function carryFor(period: string, carry: AuditCarry | null | undefined): AuditCarry | null {
  const [y, m] = period.slice(0, 7).split("-").map(Number), prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  return carry && carry.period.slice(0, 7) === prev ? carry : null;
}
// Outils d'écriture communs aux cycles.
export const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export const sum2 = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;
/** Une même erreur se voit souvent sous plusieurs angles (la ligne, le total, le report du mois précédent) : les
 *  montants égaux, au signe près, ne sont gardés qu'une fois. */
export function distinctGaps(gaps: number[], tol = 1): number[] {
  const out: number[] = [];
  for (const g of gaps) if (Math.abs(g) >= 0.01 && !out.some((x) => Math.abs(Math.abs(x) - Math.abs(g)) <= tol)) out.push(Math.round(g * 100) / 100);
  return out;
}
/** Montant d'écart d'un test. Un tableau liste les vérifications qui ont décroché : par défaut ce sont des vues de la
 *  même erreur (un montant égal n'est compté qu'une fois) ; `same` à false quand chaque montant est une erreur à part. */
export function gapFields(issues: string[], gap: number | number[] | undefined, same = true): { gap?: number; gap_parts?: number[] } {
  if (!issues.length || gap == null) return {};
  const parts = Array.isArray(gap) ? (same ? distinctGaps(gap) : gap.filter((g) => Math.abs(g) >= 0.01).map((g) => Math.round(g * 100) / 100)) : [Math.round(gap * 100) / 100];
  const total = sum2(parts);
  if (Math.abs(total) < 0.01) return {};
  return { gap: total, ...(parts.length > 1 ? { gap_parts: [...parts].sort((a, b) => Math.abs(b) - Math.abs(a)).slice(0, 20) } : {}) };
}
/** Cumul d'écarts : un même montant relevé par deux tests du même cycle, ou par la revue des sorties de banque (qui
 *  recoupe tous les paiements), est la même erreur vue deux fois. Il n'entre qu'une fois dans le cumul. Deux montants
 *  égaux dans des cycles différents restent deux erreurs. */
export function cumulGaps(items: { id: string; cycle?: string | null; gap: number; gap_parts?: number[] | null }[]): { total: number; twice: number } {
  const kept: { id: string; cycle?: string | null; x: number }[] = []; let twice = 0;
  for (const c of items) for (const x of (c.gap_parts?.length ? c.gap_parts : [c.gap]).map(Math.abs)) {
    const same = kept.some((k) => k.id !== c.id && Math.abs(k.x - x) <= 0.01 && ((!!c.cycle && k.cycle === c.cycle) || k.id === "bank_unusual" || c.id === "bank_unusual"));
    if (same) twice++; else kept.push({ id: c.id, cycle: c.cycle, x });
  }
  return { total: sum2(kept.map((k) => k.x)), twice };
}
/** Texte d'un test : ce qui a été vérifié, puis les écarts, puis les remarques. Une phrase qui finit par une
 *  abréviation (« le 5 nov. ») ne reçoit pas un second point. */
export const detailText = (parts: string[], issues: string[] = [], notes: string[] = []) =>
  `${[parts.join(" · "), ...issues, ...notes].filter(Boolean).map((s) => s.replace(/\.+$/, "")).join(". ")}.`;
export const pctText = (x: number, d = 1) => `${(x * 100).toLocaleString("fr-FR", { maximumFractionDigits: d })} %`;
export const dayText = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });

/** Test qui n'a pas pu tourner faute de pièce : nommé, jamais compté comme un écart. */
export type NotCovered = { cycle: AuditCycle; test: string; missing: string };

/** Conclusion du mois (revue d'ensemble) : écarts additionnés face au seuil, variations, étendue des tests. */
export type AuditConclusion = {
  level: "sans_ecart" | "ecarts_mineurs" | "ecarts_significatifs" | "a_trancher";
  title: string; text: string;
  /** Seuil de signification du mois (null sans CA) et cumul des écarts chiffrés. */
  threshold: number | null; total: number;
  gaps: { id: string; label: string; cycle?: AuditCycle; gap: number | null }[];
  variations: string[];
  tests: { done: number; not_covered: number };
  /** Charges du mois : appuyées par un test passé, par un test en écart, ou sans test (pièce manquante). */
  charges?: { total: number; tested: number; ecart: number; untested: number; untested_labels: string[] };
};

export type AuditCoverage = {
  cycles: { cycle: AuditCycle; label: string; ok: number; ecart: number; non_controlable: number; not_covered: number }[];
  not_covered: NotCovered[];
  conclusion?: AuditConclusion;
};

/** Poste du rapport qu'un test en écart rend incertain (le lecteur du rapport en est averti). Les tests de paiement
 *  (banque, délais) ne changent pas le chiffre du mois : ils n'y figurent pas. */
export const CONTROL_ROW: Record<string, string> = {
  sales_daily: "ca", sales_tenders: "ca", ca_sources: "ca", sales_delivery: "delivery_sales",
  purch_ledger: "food_cost", materials_cross: "food_cost", stock_count: "food_cost",
  pay_register: "payroll", pay_total: "payroll", rent_notice: "rent", energy_bills: "energy", overheads: "other_opex",
  bank_roll: "cash_end", cash: "cash_end",
};

/** Couverture du mois par cycle : tests passés, en écart, non contrôlables, et tests non réalisés faute de pièce. */
export function auditCoverage(controls: Control[], notCovered: NotCovered[] = [], conclusion?: AuditConclusion | null): AuditCoverage {
  const cycles = CYCLE_ORDER.map((cycle) => {
    const cs = controls.filter((c) => c.cycle === cycle);
    return { cycle, label: CYCLE_LABELS[cycle], ok: cs.filter((c) => c.status === "ok").length, ecart: cs.filter((c) => c.status === "ecart").length,
      non_controlable: cs.filter((c) => c.status === "non_controlable").length, not_covered: notCovered.filter((n) => n.cycle === cycle).length };
  }).filter((c) => c.ok + c.ecart + c.non_controlable + c.not_covered > 0);
  return { cycles, not_covered: notCovered, ...(conclusion ? { conclusion } : {}) };
}
