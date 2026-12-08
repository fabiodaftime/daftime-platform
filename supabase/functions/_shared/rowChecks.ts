// RECOUPEMENTS DES CHIFFRES DU MOIS — module PUR (audit de production C28, verdict unique).
// Ce que l'audit approfondi calculait seul dans le navigateur : pont du CA, ventes par famille, trésorerie d'ouverture,
// loyer face à l'échéance du dossier ou au mois précédent, ratios de vraisemblance, coût horaire. Le moteur les range
// désormais avec les autres contrôles du mois (standardize-data) : le Contrôle qualité, la conclusion et l'audit
// approfondi lisent la même liste, notée par le même verdict (verdict.ts).
//
// Statuts : « ok » quand l'écart est négligeable (seuil du dossier) ou le ratio dans les bornes usuelles ; « ecart »
// sinon. Un ratio hors bornes, un coût horaire qui bouge, un loyer qui change d'un mois à l'autre sont des variations
// à expliquer (soft) : jamais cumulées dans les écarts. Un recoupement qui n'a pas ses chiffres ne sort pas.

import type { Control } from "./controls.ts";
import { FLOOR } from "./materiality.ts";
import type { AuditCycle, Thresholds } from "./auditPlan.ts";
import { spreadShares, type CashEvent } from "./cashEvents.ts";
import { baseText, driftText, monthDrift } from "./variations.ts";

type Row = { id: string; value: unknown; derived?: boolean; label?: string; unit?: string };
export interface RowChecksInput {
  rows: Row[];
  period: string;
  /** Chiffres des mois précédents, du plus récent au plus ancien (3 au plus). */
  prev: Row[][];
  currency: string;
  /** Échéances notées au dossier (loyer payé d'avance, étalé). */
  cashEvents?: CashEvent[];
  /** Seuil du dossier pour le mois : sous l'écart négligeable, deux montants concordent. */
  t?: Thresholds | null;
  /** Contrôles déjà faits par les cycles : un recoupement qu'un test des cycles fait déjà n'est pas refait. */
  engine?: { id: string; status: string }[];
}

/** Recoupement repris par un test des cycles quand celui-ci a tourné (la même vérification, faite sur les pièces). */
const DONE_BY: Record<string, string[]> = { rent_stable: ["rent", "rent_notice"], cash_continuity: ["bank_roll"] };

/** Cycle d'audit de chaque recoupement. */
export const ROW_CHECK_CYCLE: Record<string, AuditCycle> = {
  ca_bridge: "ventes", sales_mix: "ventes", open_days: "ventes", capacity: "ventes", psp_rate: "ventes", delivery_rate: "ventes", service_rate: "ventes",
  cash_continuity: "tresorerie", rent_lease: "charges", rent_stable: "charges", hourly_cost: "personnel", cost_per_fte: "personnel",
  history: "ensemble",
};
/** Les chiffres du mois que chaque recoupement met en jeu, et ce qu'il compare quand ce n'est pas déduit des pièces. */
export const ROW_CHECK_ORIGIN: Record<string, { rows: string[]; nature?: "croise" | "interne" | "historique" | "plausibilite"; extra?: "prev" | "dossier" }> = {
  ca_bridge: { rows: ["gross_sales", "discounts", "comps", "refunds", "service_charge", "ca"] },
  sales_mix: { rows: ["food_sales", "beverage_sales", "service_charge", "ca"] },
  cash_continuity: { rows: ["cash_start"], nature: "historique", extra: "prev" },
  rent_lease: { rows: ["rent"], nature: "croise", extra: "dossier" },
  rent_stable: { rows: ["rent"], nature: "historique", extra: "prev" },
  open_days: { rows: ["open_days"], nature: "plausibilite" },
  capacity: { rows: ["covers", "seats", "open_days"], nature: "plausibilite" },
  psp_rate: { rows: ["payment_fees", "ca", "delivery_sales"], nature: "plausibilite" },
  delivery_rate: { rows: ["delivery_fees", "delivery_sales"], nature: "plausibilite" },
  service_rate: { rows: ["service_charge", "gross_sales", "discounts", "comps"], nature: "plausibilite" },
  hourly_cost: { rows: ["payroll", "labor_hours"], nature: "historique", extra: "prev" },
  cost_per_fte: { rows: ["payroll", "headcount"], nature: "historique", extra: "prev" },
  // Les chiffres qui bougent sont posés par le contrôle lui-même (rows), selon le mois.
  history: { rows: [], nature: "historique", extra: "prev" },
};

const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const nf = (n: number, d = 0) => n.toLocaleString("fr-FR", { maximumFractionDigits: d });

export function rowChecks(inp: RowChecksInput): Control[] {
  const { period, currency } = inp;
  const by = new Map(inp.rows.map((r) => [r.id, r]));
  const prevBy = inp.prev.slice(0, 3).map((rs) => new Map(rs.map((r) => [r.id, r])));
  const v = (id: string) => num(by.get(id)?.value);
  const ran = new Set((inp.engine ?? []).filter((c) => c.status !== "non_controlable").map((c) => c.id));
  const trivial = Math.max(inp.t?.trivial ?? 0, FLOOR);
  const out: Control[] = [];
  const push = (c: Omit<Control, "cycle">) => { if (!(DONE_BY[c.id] ?? []).some((x) => ran.has(x))) out.push({ ...c, cycle: ROW_CHECK_CYCLE[c.id] }); };
  const fmtM = (x: number) => `${nf(x)} ${currency}`;
  const gapTxt = (g: number) => `Écart de ${g > 0 ? "+" : "−"}${fmtM(Math.abs(g))}`;
  const same = (g: number) => Math.abs(g) < FLOOR;
  /** Deux montants qui doivent être égaux : écart négligeable → concorde. */
  const amount = (id: string, label: string, expected: number | null, actual: number | null, detail: (gap: number) => string, row: string, action?: string, soft = false) => {
    if (expected == null || actual == null) return;
    const gap = Math.round((actual - expected) * 100) / 100, off = Math.abs(gap) > trivial;
    push({ id, label, status: off ? "ecart" : "ok", detail: detail(gap), measure: "amount", expected, actual, unit: currency, row,
      ...(off ? { gap, ...(action ? { action } : {}) } : {}), ...(soft ? { soft } : {}) });
  };
  /** Ratio de vraisemblance : dans les bornes usuelles, ou en limite, il concorde ; au-delà, il est à expliquer. */
  const ratio = (id: string, label: string, actual: number | null, lo: number, hi: number, unit: string, detail: (x: number) => string, row: string, loNear = lo, hiNear = hi, action?: string) => {
    if (actual == null || !isFinite(actual)) return;
    const inside = actual >= lo && actual <= hi, near = actual >= loNear && actual <= hiNear;
    push({ id, label, status: near ? "ok" : "ecart", soft: true, measure: "ratio", actual, unit, row,
      detail: `${detail(actual)}${!inside && near ? " En limite des bornes usuelles." : ""}`, ...(!near && action ? { action } : {}) });
  };

  // Pont du CA. Restauration : brut − remises − offerts + service charge. E-commerce : brut − remises − retours.
  // Sans poste « remises » ni « offerts », le pont ne se vérifie pas au montant près : on mesure ce qui sépare le brut
  // du net (les remises implicites) et on vérifie que c'est plausible.
  if (v("gross_sales") != null && v("ca") != null) {
    const hasCuts = v("discounts") != null || v("comps") != null;
    const parts = ["brut", v("discounts") != null ? "− remises" : "", v("comps") != null ? "− offerts" : "", v("refunds") != null ? "− retours" : "", v("service_charge") != null ? "+ service" : ""].filter(Boolean).join(" ");
    const base = v("gross_sales")! - (v("discounts") ?? 0) - (v("comps") ?? 0) - (v("refunds") ?? 0) + (v("service_charge") ?? 0);
    if (hasCuts) {
      amount("ca_bridge", `Pont du CA : ${parts} = CA net`, base, v("ca"), (g) => (same(g) ? "Le CA net se reconstitue exactement depuis les ventes brutes." : `${gapTxt(g)} entre le CA net et sa reconstitution : remise, offert, retour ou service charge mal lu ?`), "ca",
        "Ouvre le rapport de ventes du mois à côté du CA dans Données, vue Vérifier : une ligne (remise, offert, retour, service charge) est mal lue ou manque.");
    } else {
      const implied = base - v("ca")!;
      const rate = v("gross_sales")! > 0 ? (implied / v("gross_sales")!) * 100 : null;
      if (implied < -trivial) {
        push({ id: "ca_bridge", label: `Pont du CA : ${parts} − remises = CA net`, status: "ecart", measure: "amount", expected: base, actual: v("ca"), unit: currency, row: "ca", gap: Math.round(-implied * 100) / 100,
          detail: `Le CA net dépasse ${parts} de ${fmtM(Math.abs(implied))} : impossible, un des chiffres est mal lu.`,
          action: "Ouvre les ventes brutes et le CA net à côté de leur pièce dans Données, vue Vérifier : l'un des deux est mal lu." });
      } else if (rate != null) {
        ratio("ca_bridge", `Pont du CA : ${parts} − remises = CA net`, rate, 0, 30, "%",
          (x) => `${parts} − CA net = ${fmtM(Math.max(0, implied))} de remises implicites (${nf(x, 1)} % du brut). Les remises ne sont pas lues comme un poste : à rapprocher de la colonne des remises de la boutique.`,
          "ca", 0, 45, "Des remises aussi fortes : promotion du mois, ou ventes brutes mal lues ? Note l'explication.");
      }
    }
  }
  // Ventes par famille.
  if (v("food_sales") != null && v("beverage_sales") != null && v("ca") != null)
    amount("sales_mix", "Ventes par famille (nourriture + boissons + service) = CA net", v("food_sales")! + v("beverage_sales")! + (v("service_charge") ?? 0), v("ca"),
      (g) => (same(g) ? "Les ventes par famille redonnent exactement le CA net." : `${gapTxt(g)} : livraison comptée à part, ou famille manquante au détail ?`), "food_sales",
      "Une famille d'articles (livraison, boutique, divers) manque au détail des ventes, ou le CA la compte à part.");
  // Continuité de la trésorerie.
  const prevEnd = num(prevBy[0]?.get("cash_end")?.value);
  if (v("cash_start") != null && prevEnd != null)
    amount("cash_continuity", "Trésorerie d'ouverture = clôture du mois précédent", prevEnd, v("cash_start"),
      (g) => (same(g) ? "Le solde d'ouverture reprend la clôture du mois précédent." : `${gapTxt(g)} : compte oublié, relevé incomplet ou opération reclassée ?`), "cash_start",
      "Compare compte par compte avec la clôture du mois précédent : un compte manque, ou un relevé ne couvre pas tout le mois.");
  // Loyer face à l'échéance notée au dossier (loyer payé d'avance, étalé).
  const rentEvents = spreadShares(inp.cashEvents ?? [], `${period.slice(0, 7)}-01`).filter((s) => /loyer|rent|bail|lease/i.test(s.event.label));
  if (v("rent") != null && rentEvents.length) {
    const exp = rentEvents.reduce((s, x) => s + x.share, 0);
    amount("rent_lease", "Loyer du mois = part mensuelle de l'échéance notée au dossier", exp, v("rent"),
      (g) => `${same(g) ? "Le loyer du mois correspond à la part mensuelle de l'échéance" : `${gapTxt(g)} face à l'échéance`} (${rentEvents.map((x) => x.event.label).join(", ")}).`, "rent",
      "Vérifie l'échéance notée au dossier (montant, période couverte) et le loyer lu dans la pièce.");
  }
  // Loyer : charge fixe, stable d'un mois à l'autre (une variation s'explique).
  const rentPrev = num(prevBy[0]?.get("rent")?.value);
  if (v("rent") != null && rentPrev != null && !rentEvents.length)
    amount("rent_stable", "Loyer stable d'un mois à l'autre (charge fixe)", rentPrev, v("rent"),
      (g) => (Math.abs(g) < FLOOR ? "Même montant que le mois précédent." : `${gapTxt(g)} : indexation, régularisation de charges ou loyer variable ?`), "rent",
      "Note la cause (indexation, régularisation, part variable) ou corrige le loyer lu.", true);

  // Indicateurs de vraisemblance.
  const daysInMonth = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate();
  if (v("open_days") != null)
    ratio("open_days", "Jours d'ouverture ≤ jours du mois", v("open_days"), 1, daysInMonth, "j", (x) => `${nf(x)} jours d'ouverture pour ${daysInMonth} jours dans le mois.`, "open_days",
      1, daysInMonth, "Le nombre de jours d'ouverture est impossible : corrige-le dans Données.");
  if (v("covers") != null && v("seats") && v("open_days"))
    ratio("capacity", "Capacité : couverts par place et par jour", v("covers")! / (v("seats")! * v("open_days")!), 0.3, 4, "x",
      (x) => `${nf(x, 2)} couverts par place et par jour (plausible jusqu'à 3 à 4 en service continu ; au-delà, couverts ou places à revoir).`, "covers", 0.15, 5,
      "Couverts, places ou jours d'ouverture mal lus : vérifie les trois dans Données.");
  // Coût horaire et coût par salarié face aux mois précédents.
  const perUnit = (id: string, label: string, numId: string, denId: string, unitTxt: string, row: string) => {
    const cur = v(numId) != null && v(denId) ? v(numId)! / v(denId)! : null;
    const past = prevBy.map((mp) => { const a = num(mp.get(numId)?.value), b = num(mp.get(denId)?.value); return a != null && b ? a / b : null; }).filter((x): x is number => x != null);
    if (cur == null || !past.length) return;
    const avg = past.reduce((s, x) => s + x, 0) / past.length;
    const dev = avg ? ((cur - avg) / avg) * 100 : 0;
    push({ id, label, status: Math.abs(dev) <= 20 ? "ok" : "ecart", soft: true, measure: "ratio", expected: avg, actual: cur, unit: unitTxt, row,
      detail: `${nf(cur, 2)} ${unitTxt} contre ${nf(avg, 2)} en moyenne sur ${past.length} mois (${dev >= 0 ? "+" : "−"}${nf(Math.abs(dev), 1)} %).${Math.abs(dev) > 10 && Math.abs(dev) <= 20 ? " En limite." : ""}`,
      ...(Math.abs(dev) > 20 ? { action: "Primes, heures supplémentaires, embauches ou départs : note la cause, ou vérifie la paie et les heures lues." } : {}) });
  };
  perUnit("hourly_cost", "Coût horaire du personnel stable", "payroll", "labor_hours", `${currency}/h`, "payroll");
  perUnit("cost_per_fte", "Coût par salarié stable", "payroll", "headcount", `${currency}/ETP`, "payroll");
  if (v("payment_fees") != null && v("ca")) {
    const base = v("ca")! - (v("delivery_sales") ?? 0);
    const online = v("delivery_sales") == null && v("covers") == null;
    if (base > 0) ratio("psp_rate", online ? "Frais de paiement / CA net" : "Frais de paiement / ventes encaissées en salle", (v("payment_fees")! / base) * 100, 0.5, 3.5, "%",
      (x) => (online
        ? `${nf(x, 2)} % (vente en ligne : 1,5 à 3 % par carte, 3 à 5 % en paiement fractionné).`
        : `${nf(x, 2)} % (contrats usuels 1 à 3 % des paiements carte ; plus bas si beaucoup d'espèces).`), "payment_fees", 0.2, 4.5,
      "Compare au contrat du prestataire de paiement, ou vérifie les frais lus.");
  }
  if (v("delivery_fees") != null && v("delivery_sales"))
    ratio("delivery_rate", "Commissions / ventes en livraison", (v("delivery_fees")! / v("delivery_sales")!) * 100, 15, 35, "%",
      (x) => `${nf(x, 1)} % (contrats plateformes usuels : 20 à 30 %).`, "delivery_fees", 10, 40, "Compare au contrat de chaque plateforme, ou vérifie les commissions lues.");
  if (v("service_charge") != null && v("gross_sales")) {
    const base = v("gross_sales")! - (v("discounts") ?? 0) - (v("comps") ?? 0);
    if (base > 0) ratio("service_rate", "Service charge / ventes nettes", (v("service_charge")! / base) * 100, 5, 12, "%",
      (x) => `${nf(x, 1)} % (10 % usuel sur les additions en salle, la livraison n'en porte pas).`, "service_charge", 2, 15, "Vérifie le taux appliqué et ce qui est reversé au personnel.");
  }

  // Variations d'un mois sur l'autre : le détecteur unique (variations.ts, C34), avec le seuil du dossier. Ici les
  // chiffres LUS (montants et comptages) ; les ratios et indicateurs unitaires se lisent dans la revue des ratios de
  // l'audit approfondi ; les montants calculés (résultat, variation de trésorerie) s'expliquent par le pont d'écarts du
  // mois (doctrine restauration § 7) et la trésorerie à 13 semaines. Le Contrôle qualité montre le tout. Un mois rangé
  // avant le 8 déc. 2026 garde son ancien contrôle.
  if (!(inp.engine ?? []).some((c) => c.id === "history")) {
    const months = inp.prev.filter((m) => m.length).slice(0, 3);
    if (!months.length) push({ id: "history", label: "Mois vs mois précédent", status: "non_controlable", detail: "Pas de mois précédent lu : la comparaison sera possible le mois prochain." });
    else {
      const drifts = monthDrift(inp.rows.map((r) => ({ id: r.id, label: r.label ?? r.id, unit: r.unit, value: r.value, derived: r.derived })), months,
        { threshold: inp.t?.overall ?? null, ca: v("ca") }).filter((d) => !d.ratio && !by.get(d.id)?.derived);
      const fmt = (x: number, unit?: string) => (!unit || unit === currency ? fmtM(x) : `${nf(x, 1)} ${unit}`);
      const shown = drifts.slice(0, 6).map((d) => driftText(d, fmt));
      const vs = months.length > 1 ? `à ${baseText({ months: months.length })}` : "au mois précédent";
      push({ id: "history", label: "Mois vs mois précédent", status: drifts.length ? "ecart" : "ok", soft: true,
        ...(drifts.length ? { rows: drifts.map((d) => ({ id: d.id, label: d.label })) } : {}),
        detail: drifts.length
          ? `Face ${vs} : ${shown.join(" · ")}${drifts.length > 6 ? ` · et ${drifts.length - 6} autre${drifts.length - 6 > 1 ? "s" : ""}` : ""}.`
          : `Aucun montant ni comptage ne bouge nettement face ${vs}.`,
        ...(drifts.length ? { action: "Note la cause (saison, fermeture, nouvelle charge, prix) avec « Expliquer », ou corrige le chiffre s'il est mal lu (pièce manquante ou en double)." } : {}) });
    }
  }
  return out;
}

/** Les recoupements sont-ils déjà rangés avec le mois ? Sinon (mois lu avant le 8 déc. 2026), les écrans les
 *  calculent à l'ouverture, avec la même fonction. */
export const hasRowChecks = (data: unknown): boolean => !!(data as { meta?: { row_checks?: unknown } } | null)?.meta?.row_checks;
