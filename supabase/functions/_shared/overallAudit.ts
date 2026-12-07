// REVUE D'ENSEMBLE (restauration) : ce qu'un auditeur fait une fois les cycles testés. Module PUR.
//   1. Du résultat à la trésorerie : le résultat du mois, corrigé des décalages (encaissements en attente, dettes
//      fournisseurs, stock, paie à verser) et des flux hors exploitation (emprunt, investissement, impôt, associés),
//      doit redonner la variation de trésorerie. Ce qui reste est ce que les pièces n'expliquent pas.
//   2. État des écarts : tous les écarts des cycles, additionnés et posés face au seuil de signification du mois.
//   3. Couverture en montant : la part des charges du mois appuyée par un test réalisé.
// La conclusion est un texte pour l'équipe : elle ne bloque rien. Un test qui n'a pas ses pièces est dit, jamais compté.

import type { Control } from "./controls.ts";
import type { PieceFacts } from "./pieceFacts.ts";
import type { BankMove } from "./parsers.ts";
import type { BankFlows } from "./cashAudit.ts";
import type { AuditReview } from "./audit.ts";
import { labelWords, supplierKey } from "./purchasesAudit.ts";
import { carryFor, detailText, pctText, sum2, type AuditCarry, type AuditConclusion, type FailedCycle, type NotCovered, type Thresholds } from "./auditPlan.ts";
import { DEFAULT_MATERIALITY_PCT, type Materiality } from "./materiality.ts";
import { conclusionOf, gradeControls } from "./verdict.ts";

type V = Record<string, number | undefined>;
export type OverallAuditInput = {
  v: V; period: string;
  pieces: { file: string; facts: PieceFacts }[];
  moves: BankMove[]; hasBank: boolean;
  /** Flux hors exploitation relevés en banque par le cycle trésorerie. */
  flows?: BankFlows | null;
  /** Report du mois précédent, et report que les cycles viennent de produire pour ce mois. */
  carry?: AuditCarry | null; now: Partial<AuditCarry>;
  money: (x: number) => string; t?: Thresholds | null;
};

const num = (x: unknown): x is number => typeof x === "number" && isFinite(x);
const cut = (xs: string[], max = 3) => `${xs.slice(0, max).join(", ")}${xs.length > max ? ` et ${xs.length - max} autre${xs.length - max > 1 ? "s" : ""}` : ""}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

// Ce qui décale le résultat et la trésorerie d'un mois sur l'autre. sign : effet sur la trésorerie d'une hausse du
// poste (+1 : une dette qui monte garde l'argent en banque ; −1 : une créance ou un stock qui monte l'immobilise).
type Shift = { key: "pspTransit" | "deliveryTransit" | "cashOnHand" | "payables" | "stockClose" | "netPayDue" | "contribDue" | "energyDue" | "rentBalance"; label: string; sign: 1 | -1; group: string };
const SHIFTS: Shift[] = [
  { key: "pspTransit", label: "encaissements carte en attente", sign: -1, group: "ventes" },
  { key: "deliveryTransit", label: "versements des plateformes en attente", sign: -1, group: "ventes" },
  { key: "cashOnHand", label: "espèces à déposer", sign: -1, group: "ventes" },
  { key: "payables", label: "dettes fournisseurs", sign: 1, group: "achats" },
  { key: "stockClose", label: "stock", sign: -1, group: "stock" },
  { key: "netPayDue", label: "salaires à verser", sign: 1, group: "paie" },
  { key: "contribDue", label: "cotisations à verser", sign: 1, group: "paie" },
  { key: "energyDue", label: "énergie à payer", sign: 1, group: "charges" },
  { key: "rentBalance", label: "loyer dû ou payé d'avance", sign: 1, group: "charges" },
];
// Sans ces quatre familles, le reste du passage ne dit rien : il n'est alors qu'une note.
const CORE: Record<string, { what: string; piece: string }> = {
  ventes: { what: "les encaissements en attente", piece: "les relevés du terminal de paiement ou des plateformes, sur deux mois de suite" },
  achats: { what: "les dettes fournisseurs", piece: "le grand livre des achats avec les dates de paiement, sur deux mois de suite" },
  stock: { what: "la variation de stock", piece: "l'inventaire de fin de mois, sur deux mois de suite" },
  paie: { what: "la paie à verser", piece: "le registre de paie, sur deux mois de suite" },
};
const stockOf = (c: Partial<AuditCarry> | null | undefined, k: Shift["key"]): number | undefined => {
  const x = c?.[k];
  return x == null ? undefined : typeof x === "number" ? x : sum2(Object.values(x));
};

/** Revue d'ensemble : le passage du résultat à la variation de trésorerie. */
export function overallAudit(inp: OverallAuditInput): { controls: Control[]; notCovered: NotCovered[] } {
  const { v, money, t } = inp;
  const ym = inp.period.slice(0, 7);
  const signed = (x: number) => `${x >= 0 ? "+" : "−"}${money(Math.abs(x))}`;
  const controls: Control[] = [], notCovered: NotCovered[] = [];
  const TEST = "Passage du résultat à la variation de trésorerie";
  const miss = (missing: string, test = TEST) => notCovered.push({ cycle: "ensemble", test, missing });

  const result = v.ebitda;
  const dCash = num(v.cash_end) && num(v.cash_start) ? sum2([v.cash_end, -v.cash_start]) : num(v.cash_variation) ? v.cash_variation : null;
  if (!num(result)) { if (dCash != null) miss("le résultat du mois (ventes et charges lues)"); return { controls, notCovered }; }
  if (dCash == null) { miss("la trésorerie de début et de fin de mois (relevés bancaires)"); return { controls, notCovered }; }
  const prev = carryFor(inp.period, inp.carry);
  if (!prev) { miss("le mois précédent lu avec ses pièces : encaissements en attente, dettes fournisseurs, stock, paie à verser"); return { controls, notCovered }; }

  // Décalages : chaque poste suivi par les cycles, quand il est connu à la fin des deux mois.
  const lines: { label: string; amount: number }[] = [], unknown: string[] = [], known = new Set<string>(), oneSided: Shift[] = [];
  for (const s of SHIFTS) {
    const a = stockOf(inp.now, s.key), b = stockOf(prev, s.key);
    if (a == null && b == null) continue;
    if (a == null || b == null) { oneSided.push(s); continue; }
    known.add(s.group);
    const d = sum2([a, -b]) * s.sign;
    if (Math.abs(d) >= 1) lines.push({ label: s.label, amount: d });
  }
  for (const [g, c] of Object.entries(CORE)) if (!known.has(g)) { unknown.push(c.what); miss(c.piece, `${TEST} : ${c.what}`); }
  // Un poste connu un seul des deux mois : dit, sauf si sa famille entière est déjà dite non chiffrée.
  for (const s of oneSided) if (known.has(s.group) || !CORE[s.group]) unknown.push(`le poste « ${s.label} »`);

  // Flux hors exploitation : investissements payés (pièces), puis ce que la banque montre.
  const assets = inp.pieces.flatMap((p) => p.facts.assets ?? []);
  const debits = inp.moves.filter((m) => m[0].slice(0, 7) === ym && m[1] < 0).map((m) => ({ amount: -m[1], words: labelWords(m[2]) }));
  const capex = sum2(assets.filter((a) => (a.paidOn ? a.paidOn.slice(0, 7) === ym
    : debits.some((d) => Math.abs(d.amount - a.amount) <= 1 && supplierKey(a.supplier).length >= 3 && d.words.includes(` ${supplierKey(a.supplier)} `)))).map((a) => a.amount));
  const outside: { label: string; amount: number }[] = [];
  if (capex >= 1) outside.push({ label: "investissements payés", amount: -capex });
  const f = inp.flows;
  if (f) {
    if (f.loans >= 1) outside.push({ label: "remboursement d'emprunt", amount: -f.loans });
    if (f.tax >= 1) outside.push({ label: "impôts payés", amount: -f.tax });
    if (f.owners >= 1) outside.push({ label: "versements aux associés", amount: -f.owners });
    if (f.funding >= 1) outside.push({ label: "apports et emprunts reçus", amount: f.funding });
    if (f.interest >= 1) outside.push({ label: "intérêts reçus", amount: f.interest });
    if (Math.abs(f.internal) >= 1) outside.push({ label: "virements avec un compte hors dossier", amount: f.internal });
  } else unknown.push("les flux hors exploitation (emprunt, impôt, associés)");
  lines.push(...outside);

  const explained = sum2([result, ...lines.map((l) => l.amount)]), rest = sum2([dCash, -explained]);
  const parts = [`Résultat du mois ${money(result)}, trésorerie ${signed(dCash)}`];
  if (lines.length) parts.push(`entre les deux : ${lines.map((l) => `${l.label} ${signed(l.amount)}`).join(", ")}`);
  const issues: string[] = [], actions: string[] = [], notes: string[] = [];
  const share = num(v.ca) && v.ca > 0 ? ` (${pctText(Math.abs(rest) / v.ca)} du CA)` : "";
  const side = rest > 0 ? "de plus" : "de moins";
  if (Math.abs(rest) <= Math.max(t?.trivial ?? 0, 1)) parts.push("la variation de trésorerie s'explique entièrement");
  else if (!t || Math.abs(rest) <= t.overall) parts.push(`la variation de trésorerie s'explique à ${money(Math.abs(rest))} près${share}`);
  else if (unknown.length) notes.push(`Il reste ${money(Math.abs(rest))} de trésorerie ${side} que ce qui est expliqué${share}, sans conclusion possible : il manque ce mois ${cut(unknown, 4)}`);
  else {
    // Un flux hors exploitation retrouvé tel quel dans le reste : il est sans doute aussi compté dans les charges.
    const twice = outside.find((o) => o.amount < 0 && Math.abs(rest + o.amount) <= Math.max(t.trivial, 1));
    if (twice) {
      issues.push(`Il reste ${money(Math.abs(rest))} de trésorerie ${side} que ce qui est expliqué${share} : c'est le montant de « ${twice.label} », sans doute compté aussi dans les charges du mois`);
      actions.push("Un remboursement d'emprunt, un investissement, un impôt ou un versement aux associés n'est pas une charge d'exploitation : sors-le des charges du mois.");
    } else {
      issues.push(`Il reste ${money(Math.abs(rest))} de trésorerie ${side} que ce que le résultat et les décalages expliquent${share}`);
      actions.push(rest > 0
        ? "Cherche l'argent entré sans vente (apport, prêt, remboursement) ou la charge comptée ce mois mais pas encore payée et suivie nulle part (facture non saisie au grand livre)."
        : "Cherche l'argent sorti sans charge : dépense hors exploitation, facture payée mais non saisie, dépôt de garantie, charge payée d'avance, ou vente comptée mais jamais encaissée.");
    }
  }
  if (unknown.length && !notes.length && Math.abs(rest) > Math.max(t?.trivial ?? 0, 1)) notes.push(`Il manque ce mois ${cut(unknown, 4)}`);
  // Pas de montant d'écart porté par ce contrôle : le reste est la conséquence d'autres écarts, il ne s'y ajoute pas.
  controls.push({ id: "cash_bridge", label: "Du résultat à la trésorerie", cycle: "ensemble", assertions: ["exhaustivite", "periode"], status: issues.length ? "ecart" : "ok",
    detail: detailText(parts, issues, notes),
    ...(actions.length ? { action: actions.join(" ") } : {}) });
  return { controls, notCovered };
}

// --- État des écarts et conclusion du mois ---------------------------------------------------------------------------
// La conclusion se calcule avec le verdict unique (verdict.ts) : mêmes notes, même seuil, mêmes notes de l'équipe.

/** Conclusion du mois depuis des seuils de cycle (tests) : voir conclusionOf (verdict.ts). */
export function auditConclusion(controls: Control[], notCovered: NotCovered[], v: V, t: Thresholds | null | undefined, money: (x: number) => string,
  failed: FailedCycle[] = [], review?: AuditReview | null): AuditConclusion {
  const m: Materiality | null = t ? { overall: t.overall, performance: t.overall * 0.75, trivial: t.trivial, basis: "", custom: false, pct: DEFAULT_MATERIALITY_PCT, on: "ca" } : null;
  return conclusionOf(gradeControls(controls, m, review), notCovered, v, m, money, failed);
}
