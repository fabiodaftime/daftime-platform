// PROGRAMME D'AUDIT PAR CYCLE (restauration). Module PUR.
// L'audit approfondi (audit.ts) porte déjà le seuil de signification, les assertions par poste, la revue analytique
// et l'avis. Ce module range les CONTRÔLES DU MOTEUR (ceux qui lisent les pièces) par cycle d'audit : ventes, achats,
// personnel, charges, trésorerie, revue d'ensemble, et tient la liste des tests qui n'ont pas pu tourner.
//
// Règle de souplesse : un test ne tourne que si ses pièces sont là. Quand une pièce manque, le test est listé
// « non couvert » avec la pièce qui le permettrait : jamais un écart, jamais une pénalité, jamais un blocage.

import type { Control } from "./controls.ts";
import type { AssertionKey } from "./audit.ts";
import { FLOOR, materiality } from "./materiality.ts";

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

/** Seuils du mois pour les tests des cycles : le seuil unique du dossier (materiality.ts), pris sur le CA. null sans
 *  CA : chaque test garde alors sa seule tolérance relative. */
export type Thresholds = { overall: number; trivial: number };
export function thresholdsOf(ca: number | null | undefined, pct?: number): Thresholds | null {
  if (typeof ca !== "number" || !isFinite(ca) || ca <= 0) return null;
  const m = materiality({ ca }, pct);
  return m ? { overall: m.overall, trivial: m.trivial } : null;
}
/** Contrôles du moteur qui signalent une variation d'un mois à l'autre (ou une couverture), pas deux montants qui
 *  devraient être égaux : à expliquer, jamais cumulés dans les écarts. */
export const ENGINE_VARIATIONS = new Set(["history", "returns", "ticket", "food_cost", "payroll", "rent", "logistics", "cogs_cov", "sales_reductions", "cost_family"]);
/** Deux montants concordent-ils ? Oui sous la tolérance relative du test, ou sous l'écart négligeable du mois. */
export function agrees(a: number, b: number, tol: number, t?: Thresholds | null): boolean {
  const gap = Math.abs(a - b);
  return gap <= Math.max(Math.abs(b) * tol, FLOOR) || (!!t && gap <= t.trivial);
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
/** Empreinte d'un report (ordre des clés indifférent, montants au centime). Rangée avec le mois qui l'a utilisé : si le
 *  mois précédent est relu et que son report change, le mois suivant le sait (audit de production, C27). */
export function carrySignature(carry: unknown): string {
  const norm = (v: unknown): unknown => typeof v === "number" ? Math.round(v * 100) / 100
    : Array.isArray(v) ? v.map(norm)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm((v as Record<string, unknown>)[k])]))
    : v ?? null;
  const s = JSON.stringify(norm(carry ?? null));
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return `${s.length}.${h.toString(36)}`;
}
/** Le report repris à la lecture d'un mois : de quel mois, de quelle version, et son empreinte. */
export type CarryUsed = { from: string; id: string | null; sig: string };
export const carryUsed = (from: string, prev: { id?: string | null; data?: unknown } | null): CarryUsed =>
  ({ from, id: prev?.id ?? null, sig: carrySignature((prev?.data as { audit_carry?: unknown } | null)?.audit_carry ?? null) });
/** Le report du mois précédent a-t-il changé depuis la lecture de ce mois ? null : on ne sait pas (mois lu avant le
 *  8 déc. 2026). Une relecture du mois précédent qui laisse son report identique ne compte pas. */
export function carryOutdated(used: CarryUsed | null | undefined, prevCurrent: { data?: unknown } | null): boolean | null {
  if (!used?.sig) return null;
  return carrySignature((prevCurrent?.data as { audit_carry?: unknown } | null)?.audit_carry ?? null) !== used.sig;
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
/** Cycle d'audit qui n'a pas tourné à cause d'une erreur du moteur (pas faute de pièce) : dit, jamais passé sous silence. */
export type FailedCycle = { cycle: AuditCycle; error: string };

/** Conclusion du mois (revue d'ensemble) : écarts additionnés face au seuil, variations, étendue des tests. */
export type AuditConclusion = {
  level: "sans_ecart" | "ecarts_mineurs" | "ecarts_significatifs" | "a_trancher";
  title: string; text: string;
  /** Seuil de signification du mois (null sans CA) et cumul des écarts chiffrés. */
  threshold: number | null; total: number;
  gaps: { id: string; label: string; cycle?: AuditCycle; gap: number | null; explained?: boolean }[];
  /** Variations encore à expliquer. */
  variations: string[];
  tests: { done: number; not_covered: number };
  /** Écarts expliqués par l'équipe (hors du cumul face au seuil) : combien, et leur cumul. */
  explained?: { count: number; total: number };
  /** Cycles qui n'ont pas tourné (erreur du moteur) : la conclusion ne les couvre pas. */
  failed?: AuditCycle[];
  /** Charges du mois : appuyées par un test passé, par un test en écart, ou sans test (pièce manquante). */
  charges?: { total: number; tested: number; ecart: number; untested: number; untested_labels: string[] };
};

export type AuditCoverage = {
  cycles: { cycle: AuditCycle; label: string; ok: number; ecart: number; non_controlable: number; not_covered: number; failed?: string }[];
  not_covered: NotCovered[];
  conclusion?: AuditConclusion;
  /** Cycles qui n'ont pas tourné, avec le message de l'erreur (C30). */
  failed?: FailedCycle[];
};

/** Poste du rapport qu'un test en écart rend incertain (le lecteur du rapport en est averti). Les tests de paiement
 *  (banque, délais) ne changent pas le chiffre du mois : ils n'y figurent pas. */
export const CONTROL_ROW: Record<string, string> = {
  sales_daily: "ca", sales_tenders: "ca", ca_sources: "ca", sales_delivery: "delivery_sales",
  purch_ledger: "food_cost", materials_cross: "food_cost", stock_count: "food_cost",
  pay_register: "payroll", pay_total: "payroll", rent_notice: "rent", energy_bills: "energy", overheads: "other_opex",
  bank_roll: "cash_end", cash: "cash_end",
};

/** Nature d'un recoupement : ce qu'il prouve vraiment.
 *  croise : des sources indépendantes disent la même chose. interne : calcul refait à l'intérieur d'une même source
 *  (la pièce se tient, mais rien d'autre ne la confirme). historique : face aux mois précédents. plausibilite : face
 *  à une borne usuelle du métier, sans pièce en face. */
export type CheckNature = "croise" | "interne" | "historique" | "plausibilite";
/** Une pièce à l'origine d'un contrôle. rowId : le chiffre du mois qui la porte (pour l'ouvrir à côté de lui). kind : type
 *  de pièce, ou « historique » / « dossier » hors pièce. */
export interface CheckSource { file: string; kind?: string | null; rowId?: string }
/** Le geste attendu sur un contrôle qui n'est pas juste (règle (b)) : demander la pièce qui manque, trancher entre deux
 *  sources (ouvrir le chiffre à côté de sa pièce), ou expliquer une variation. */
export type Gesture = "piece" | "trancher" | "expliquer";
export const GESTURE_LABELS: Record<Gesture, string> = { piece: "Demander la pièce", trancher: "Trancher", expliquer: "Expliquer" };
/** what : ce que le contrôle compare. proves : ce qu'une concordance prouve, et ce qu'elle ne prouve pas. */
export const NATURE_LABELS: Record<CheckNature, { label: string; hint: string; what: string; proves: string }> = {
  croise: { label: "entre sources", hint: "Des sources indépendantes doivent dire la même chose : c'est le contrôle le plus fort.",
    what: "Compare des sources indépendantes entre elles.", proves: "Des sources indépendantes disent la même chose." },
  interne: { label: "cohérence d'une source", hint: "Calcul refait à l'intérieur d'une même source : il prouve qu'elle se tient, pas qu'une autre source la confirme.",
    what: "Refait le calcul à l'intérieur d'une même source.", proves: "La source se tient ; aucune autre source ne la confirme." },
  historique: { label: "face aux mois précédents", hint: "Comparé à ce qui a été lu les mois précédents : une variation s'explique, elle ne se corrige pas forcément.",
    what: "Compare aux mois déjà lus.", proves: "Dans la lignée des mois précédents ; ce n'est pas une preuve par pièce." },
  plausibilite: { label: "vraisemblance", hint: "Comparé à une borne usuelle du métier : aucune pièce en face, seulement un ordre de grandeur.",
    what: "Compare à une borne usuelle du métier.", proves: "Ordre de grandeur plausible ; ce n'est pas une preuve par pièce." },
};
/** D'où vient chaque contrôle du moteur : sa nature, les familles de pièces qu'il lit (celles du mois sont retrouvées
 *  par leur type) et les chiffres du mois qu'il met en jeu (à ouvrir pour agir sur un écart). */
export const CONTROL_ORIGIN: Record<string, { nature: CheckNature; kinds: string[]; rows: string[] }> = {
  // Ventes et encaissements
  cash_in: { nature: "croise", kinds: ["pos", "bank"], rows: ["ca"] },
  ca_sources: { nature: "croise", kinds: ["pos", "accounting", "bank"], rows: ["ca"] },
  ticket: { nature: "historique", kinds: ["pos"], rows: ["covers", "ca"] },
  sales_daily: { nature: "interne", kinds: ["pos", "pos_detail"], rows: ["ca", "gross_sales", "discounts", "comps", "service_charge"] },
  sales_tenders: { nature: "interne", kinds: ["pos", "pos_detail"], rows: ["ca"] },
  sales_cards: { nature: "croise", kinds: ["pos", "psp", "bank"], rows: ["payment_fees", "ca"] },
  sales_cash: { nature: "croise", kinds: ["pos", "bank"], rows: ["ca"] },
  sales_delivery: { nature: "croise", kinds: ["pos", "delivery", "bank"], rows: ["delivery_sales", "delivery_fees"] },
  sales_reductions: { nature: "historique", kinds: ["pos"], rows: ["discounts", "comps"] },
  pos_tickets: { nature: "interne", kinds: ["pos"], rows: ["ca"] },
  psp_payouts: { nature: "croise", kinds: ["psp", "bank"], rows: ["payment_fees"] },
  returns: { nature: "historique", kinds: [], rows: ["refunds", "gross_sales"] },
  orders_3pl: { nature: "croise", kinds: [], rows: ["orders", "shipping_cost"] },
  logistics: { nature: "croise", kinds: [], rows: ["shipping_cost", "orders"] },
  vat: { nature: "croise", kinds: ["bank"], rows: ["ca"] },
  // Achats, fournisseurs, stock
  food_cost: { nature: "plausibilite", kinds: ["inventory", "purchases"], rows: ["food_cost", "ca"] },
  materials_cross: { nature: "croise", kinds: ["pos_detail", "inventory", "purchases"], rows: ["food_cost"] },
  purch_ledger: { nature: "interne", kinds: ["purchases"], rows: ["food_cost"] },
  purch_bank: { nature: "croise", kinds: ["purchases", "bank"], rows: ["food_cost"] },
  stock_count: { nature: "interne", kinds: ["inventory"], rows: ["food_cost"] },
  // Coût matières par famille face aux bornes du métier et au mois précédent : un ordre de grandeur, pas deux sources.
  cost_family: { nature: "plausibilite", kinds: ["inventory", "purchases", "pos_detail"], rows: ["food_cost", "food_sales", "beverage_sales"] },
  cogs_cov: { nature: "interne", kinds: [], rows: ["cogs"] },
  // Personnel
  payroll: { nature: "plausibilite", kinds: ["payroll"], rows: ["payroll", "ca"] },
  pay_register: { nature: "interne", kinds: ["payroll"], rows: ["payroll"] },
  pay_bank: { nature: "croise", kinds: ["payroll", "bank"], rows: ["payroll"] },
  pay_total: { nature: "interne", kinds: ["payroll"], rows: ["payroll", "labor_hours"] },
  // Charges fixes et frais généraux
  rent: { nature: "historique", kinds: ["rent"], rows: ["rent"] },
  rent_notice: { nature: "croise", kinds: ["rent", "bank"], rows: ["rent"] },
  energy_bills: { nature: "croise", kinds: ["utilities", "bank"], rows: ["energy"] },
  overheads: { nature: "interne", kinds: ["purchases"], rows: ["other_opex", "marketing"] },
  // Charges retenues (pièces du mois) face à la comptabilité : deux sources.
  acc_costs: { nature: "croise", kinds: ["accounting", "purchases", "payroll", "rent", "utilities"], rows: ["food_cost", "payroll", "rent", "energy", "other_opex", "marketing"] },
  // Immobilisations : un test de classement (dépense durable tenue hors des charges du mois) ; le paiement en banque
  // n'est qu'un appoint. On ne prétend pas plus que ce que le test prouve.
  capex: { nature: "interne", kinds: ["purchases", "bank"], rows: ["other_opex"] },
  fixed_debits: { nature: "historique", kinds: ["bank"], rows: [] },
  // Trésorerie et banque
  cash: { nature: "interne", kinds: ["bank"], rows: ["cash_start", "cash_end"] },
  debits: { nature: "interne", kinds: ["bank"], rows: [] },
  carte_flux: { nature: "interne", kinds: ["bank"], rows: [] },
  bank_roll: { nature: "interne", kinds: ["bank"], rows: ["cash_start", "cash_end"] },
  bank_transfers: { nature: "interne", kinds: ["bank"], rows: [] },
  bank_receipts: { nature: "croise", kinds: ["bank", "pos"], rows: ["ca"] },
  bank_unusual: { nature: "croise", kinds: ["bank", "purchases"], rows: [] },
  // Revue d'ensemble
  history: { nature: "historique", kinds: [], rows: [] },
  cash_bridge: { nature: "croise", kinds: ["bank", "pos", "psp", "delivery", "purchases", "payroll"], rows: ["cash_end", "cash_start"] },
};

/** Couverture du mois par cycle : tests passés, en écart, non contrôlables, tests non réalisés faute de pièce, et
 *  cycles qui n'ont pas tourné (erreur du moteur, un par cycle). */
export function auditCoverage(controls: Control[], notCovered: NotCovered[] = [], conclusion?: AuditConclusion | null, failed: FailedCycle[] = []): AuditCoverage {
  const fails = failed.filter((f, i) => failed.findIndex((x) => x.cycle === f.cycle) === i);
  const cycles = CYCLE_ORDER.map((cycle) => {
    const cs = controls.filter((c) => c.cycle === cycle);
    const error = fails.find((f) => f.cycle === cycle)?.error;
    return { cycle, label: CYCLE_LABELS[cycle], ok: cs.filter((c) => c.status === "ok").length, ecart: cs.filter((c) => c.status === "ecart").length,
      non_controlable: cs.filter((c) => c.status === "non_controlable").length, not_covered: notCovered.filter((n) => n.cycle === cycle).length,
      ...(error != null ? { failed: error } : {}) };
  }).filter((c) => c.ok + c.ecart + c.non_controlable + c.not_covered > 0 || c.failed != null);
  return { cycles, not_covered: notCovered, ...(conclusion ? { conclusion } : {}), ...(fails.length ? { failed: fails } : {}) };
}
