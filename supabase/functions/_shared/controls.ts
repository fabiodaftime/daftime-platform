// CONTRÔLES CROISÉS du mois (onglet Audit) + INDICE DE FIABILITÉ /100. Module PUR.
// Chaque contrôle est : OK · en écart (montants, explication, action) · non contrôlable (pièce manquante
// NOMMÉE). L'indice = complétude des sources × contrôles × part des débits classée — il sert à repérer
// les dossiers à risque AVANT l'envoi au client (cible ≥ 90).

import type { ParsedExtract } from "./parsers.ts";
import { sectorOf } from "./sector.ts";
import { isNotMonthlyCost, type PnlAccount } from "./accountingPnl.ts";
import { materialsControl, type MaterialMeasures } from "./materialsCross.ts";
import type { AuditCycle, CheckNature, CheckSource, Gesture } from "./auditPlan.ts";
import type { AssertionKey, AuditReview } from "./audit.ts";
import type { Materiality } from "./materiality.ts";
import { gradeControls, scoreOf } from "./verdict.ts";

export type ControlStatus = "ok" | "ecart" | "non_controlable";
/** cycle, assertions : rangement dans le programme d'audit (auditPlan.ts). gap : écart en montant, quand le contrôle
 *  compare deux montants : l'audit approfondi le mesure au seuil de signification du mois. gap_parts : les montants
 *  qui le composent quand il y en a plusieurs, pour qu'une erreur vue par deux tests ne soit cumulée qu'une fois. */
export interface Control { id: string; label: string; status: ControlStatus; detail: string; action?: string;
  cycle?: AuditCycle; assertions?: AssertionKey[]; gap?: number; gap_parts?: number[];
  /** Variation ou vraisemblance (à expliquer), pas deux montants qui devraient être égaux : jamais cumulé dans les
   *  écarts. Les contrôles historiques du moteur le disent par leur identifiant (ENGINE_VARIATIONS). */
  soft?: boolean;
  /** Recoupements des chiffres du mois (rowChecks.ts) : ce qui était attendu, ce qui est lu, dans quelle unité, et le
   *  chiffre du mois que le recoupement vérifie. */
  measure?: "amount" | "ratio"; expected?: number | null; actual?: number | null; unit?: string; row?: string;
  /** Règle (b), rangée par le moteur (controlOrigin.ts) : ce que le contrôle prouve, les pièces qu'il lit, les chiffres
   *  du mois qu'il met en jeu, et le geste attendu s'il n'est pas juste. */
  nature?: CheckNature; sources?: CheckSource[]; rows?: { id: string; label: string }[]; gesture?: Gesture;
  /** Pièces dont un repère lu par l'IA nourrit le contrôle (modes de paiement, composantes du loyer, stock, coût
   *  théorique) : à confirmer avant de s'appuyer sur le résultat. */
  ai_read?: string[] }
/** score : le verdict unique (verdict.ts), null quand aucun contrôle n'a pu tourner. completeness et missing : la
 *  complétude des pièces, dite à part (elle ne baisse plus le score). base et pct : la base du seuil du dossier. */
export interface Reliability { score: number | null; completeness: number; controls: number | null; classified: number; missing: string[];
  tested?: number; base?: { ca: number | null; costs: number }; pct?: number }

type V = Record<string, number | undefined>;
const num = (x: unknown): number | null => (typeof x === "number" && isFinite(x) ? x : null);
const auxOf = (kept: ParsedExtract[], k: string): number | null => {
  // Flux net, encaissements, débits : un relevé par compte (courant, épargne…) → ils s'additionnent, comme les soldes.
  // Sans cela le résultat dépendrait de l'ordre des relevés (un compte d'épargne sans sortie lu en premier).
  if (k === "netFlow" || k === "inflow" || k === "totalDebits" || k === "unqualifiedTotal") { const xs = kept.map((e) => num(e.aux?.[k])).filter((x): x is number => x != null); return xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100 : null; }
  for (const e of kept) { const v = num(e.aux?.[k]); if (v != null) return v; }
  return null;
};

export function runControls(v: V, prev: V | null, kept: ParsedExtract[], currency = "EUR", extra: { cogsMissing?: number; activity?: string } & CrossOpts = {}): Control[] {
  return [...runSectorControls(v, prev, kept, currency, extra), ...crossSourceControls(v, kept, currency, extra)];
}

// CROISEMENT DES SOURCES : un même chiffre vu par plusieurs sources (caisse ou boutique, comptabilité, banque) est
// posé côte à côte, écart compris. Une source ne dispense jamais de lire les autres : c'est l'écart qui renseigne.
export type CaSource = { label: string; value: number; retained: boolean; accounting?: boolean };
/** costsFromAccounting : part des charges retenues qui vient de la comptabilité elle-même (aucune autre source).
 *  materials : ce que la caisse, l'inventaire, les achats, la comptabilité et la banque disent des matières (restauration). */
export type CrossOpts = { costKeys?: string[]; revenueDocs?: ParsedExtract[]; caSources?: CaSource[]; costsFromAccounting?: number; materials?: MaterialMeasures | null };

/** Sources du CA d'un secteur sans table : les pièces de facturation s'additionnent (retenues) et les rapports
 *  servent de contrôle ; sinon le rapport le plus prioritaire est retenu et les autres le recoupent. */
function caSourcesOf(docs: ParsedExtract[]): CaSource[] {
  const short = (e: ParsedExtract) => String(e.file ?? e.parser).split(" · ")[0];
  const add = docs.filter((e) => !e.exclusive), ex = docs.filter((e) => e.exclusive).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  const mk = (e: ParsedExtract, retained: boolean): CaSource => ({ label: short(e), value: e.revenueCandidate ?? 0, retained, accounting: !!e.aux?.accounting });
  return add.length ? [...add.map((e) => mk(e, true)), ...ex.map((e) => mk(e, false))] : ex.map((e, i) => mk(e, i === 0));
}

// Lignes du catalogue qui ne sont pas des charges d'exploitation du mois : produits, amortissements, résultat
// financier, impôt, variation de stock (déjà dans le coût des ventes de la comptabilité).
const NOT_AN_OPERATING_COST = new Set(["ca", "gross_sales", "gross_billings", "media_buying", "dividends", "management_fees", "other_revenue",
  "da", "financial_result", "fin_result", "taxes", "stock_variation"]);
/** Postes de charges du secteur, à comparer au compte de résultat de la comptabilité. Restauration : la section
 *  « coûts ». Ailleurs : les lignes saisies du compte de résultat, hors produits et hors postes sous l'exploitation. */
export function costKeysOf(lines: { id: string; label?: string; section: string; formula?: string }[]): string[] {
  const input = lines.filter((l) => !l.formula && !/^dont\b/i.test(l.label ?? ""));
  const couts = input.filter((l) => l.section === "couts");
  return (couts.length ? couts : input.filter((l) => l.section === "pnl" && !NOT_AN_OPERATING_COST.has(l.id))).map((l) => l.id);
}

export function crossSourceControls(v: V, kept: ParsedExtract[], currency: string, opts: CrossOpts = {}): Control[] {
  const money = (x: number) => { try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(x); } catch { return `${Math.round(x).toLocaleString("fr-FR")} ${currency}`; } };
  const gapPct = (x: number, ref: number) => { const d = (x / ref - 1) * 100; return `${d >= 0 ? "+" : "−"}${Math.abs(d).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %`; };
  const out: Control[] = [];

  // 1) Chiffre d'affaires : dès que la comptabilité le donne en plus d'une autre source, tout est posé côte à côte ;
  //    les encaissements en banque servent de repère (décalés de quelques jours, taxes comprises : jamais le CA).
  //    Deux rapports d'une même boutique ou d'une même caisse sont déjà comparés par la fusion et par « Ventes vs
  //    encaissements » : ce contrôle ne les répète pas.
  const ca = num(v.ca);
  const srcs = opts.caSources ?? caSourcesOf(opts.revenueDocs ?? kept.filter((e) => typeof e.revenueCandidate === "number" && e.role === "revenue"));
  const others = srcs.filter((x) => !x.retained), retained = srcs.filter((x) => x.retained);
  if (ca != null && ca > 0 && others.length && srcs.some((x) => x.accounting)) {
    const inflow = auxOf(kept, "inflow");
    const bank = inflow != null ? ` · encaissements en banque ${money(inflow)} (${Math.round((inflow / ca) * 100)} % du CA, décalés et taxes comprises)` : "";
    const tol = 0.02; // dates de coupure et régularisations : un écart sous 2 % avec la comptabilité est normal
    const ok = others.every((x) => Math.abs(x.value / ca - 1) <= tol);
    const head = retained.length === 1 ? retained[0].label : retained.length > 1 ? `${retained.length} pièces additionnées` : "CA";
    out.push({ id: "ca_sources", label: "Chiffre d'affaires : sources croisées", status: ok ? "ok" : "ecart",
      detail: `${head} ${money(ca)} (retenu) · ${others.map((x) => `${x.label} ${money(x.value)} (${gapPct(x.value, ca)})`).join(" · ")}${bank}.`,
      ...(ok ? {} : { gap: others.map((x) => x.value - ca).sort((a, b) => Math.abs(b) - Math.abs(a))[0], action: "Les sources ne donnent pas le même CA : ventes non saisies ou saisies en retard dans la comptabilité, taxes ou service charge comptés d'un côté seulement, remises, journée manquante en caisse. Tranche dans Données, vue Vérifier." }) });
  }

  // 2) Charges du mois : ce que la lecture a retenu (pièces, banque classée) face au compte de résultat de la
  //    comptabilité, avec les décaissements en banque en repère. Tous secteurs : dès qu'une comptabilité est connectée.
  const costKeys = opts.costKeys ?? [];
  const accCogs = auxOf(kept, "accCogs"), accOpex = auxOf(kept, "accOpex");
  if (costKeys.length && (accCogs != null || accOpex != null)) {
    // Amortissements, provisions et change : dans la comptabilité, jamais dans les charges lues. Retirés du total comparé.
    const accounts = (kept.find((e) => e.aux?.accounting && Array.isArray(e.aux?.accounts))?.aux?.accounts ?? []) as PnlAccount[];
    const aside = accounts.filter((a) => (a.section === "cogs" || a.section === "opex") && isNotMonthlyCost(a.name)).reduce((t, a) => t + a.amount, 0);
    const acc = (accCogs ?? 0) + (accOpex ?? 0) - aside;
    const asideTxt = aside > 0 ? ` hors amortissements et provisions (${money(aside)})` : "";
    const read = costKeys.map((k) => num(v[k])).filter((x): x is number => x != null);
    const total = read.reduce((a, b) => a + b, 0);
    // Banque : tout ce qui est sorti du compte ce mois, toutes natures confondues (taxes, stock, emprunts compris) :
    // un repère, jamais un total de charges. La part encore à qualifier dit d'où peut venir un écart.
    const debits = auxOf(kept, "totalDebits"), unq = auxOf(kept, "unqualifiedTotal") ?? 0;
    const bank = debits != null && debits > 0 ? ` · décaissements en banque ${money(debits)}, toutes natures confondues${unq > 0 ? ` (dont ${money(unq)} à qualifier)` : ""}` : "";
    const classify = unq > 0 ? `${money(unq)} de débits bancaires ne sont pas encore classés : classe-les (Contreparties)` : "";
    if (!read.length || acc <= 0) out.push({ id: "acc_costs", label: "Charges : lecture vs comptabilité", status: "non_controlable",
      detail: acc <= 0 ? `La comptabilité n'a aucune charge ce mois${bank}.` : `La comptabilité compte ${money(acc)} de charges${asideTxt} ; aucune charge lue dans le mois${bank}.`,
      action: acc <= 0 ? "Vérifie que la comptabilité du mois est tenue." : classify ? `${classify} ou dépose les factures fournisseurs.` : "Classe les débits bancaires du mois (Contreparties) ou dépose les factures fournisseurs." });
    // Charges reprises de la comptabilité faute d'autre source : les comparer à la comptabilité ne prouve rien.
    else if ((opts.costsFromAccounting ?? 0) >= total * 0.95) out.push({ id: "acc_costs", label: "Charges : lecture vs comptabilité", status: "non_controlable",
      detail: `Les charges retenues (${money(total)}) viennent de la comptabilité elle-même : aucune autre source ne les recoupe ce mois${bank}.`,
      action: "Classe les débits bancaires du mois (Contreparties) ou dépose le journal de paie et les factures fournisseurs : la comptabilité sera alors comparée à une source indépendante." });
    else {
      const ok = Math.abs(total / acc - 1) <= 0.1;
      const part = opts.costsFromAccounting ? `, dont ${money(opts.costsFromAccounting)} repris de la comptabilité faute d'autre source` : "";
      const lower = "Des charges de la comptabilité ne sont pas dans la lecture : débits non classés, factures non déposées, charges payées un autre mois.";
      out.push({ id: "acc_costs", label: "Charges : lecture vs comptabilité", status: ok ? "ok" : "ecart",
        detail: `Charges retenues ${money(total)}${part} vs ${money(acc)} dans la comptabilité${asideTxt} (${gapPct(total, acc)})${accCogs != null && accOpex != null ? ` : coût des ventes ${money(accCogs)}, charges d'exploitation ${money(accOpex)}` : ""}${bank}.`,
        ...(ok ? {} : { gap: total - acc, action: total < acc
          ? (classify ? `${classify}, ils couvrent ${unq >= (acc - total) * 0.8 ? "l'essentiel" : "une partie"} de l'écart (${money(acc - total)}). ${lower}` : lower)
          : "La lecture compte plus de charges que la comptabilité : écritures pas encore saisies, achat d'immobilisation ou remboursement d'emprunt classé en charge, pièce en double." }) });
    }
  }

  // 3) Matières (restauration) : coût théorique de la caisse, consommation de l'inventaire, achats, comptabilité et
  //    paiements en banque côte à côte, avec la variation de stock. Dès que deux de ces mesures existent.
  const mat = materialsControl(opts.materials, ca, num(v.food_cost), money);
  if (mat) out.push(mat);
  return out;
}

function runSectorControls(v: V, prev: V | null, kept: ParsedExtract[], currency: string, extra: { cogsMissing?: number; activity?: string }): Control[] {
  if (sectorOf(extra.activity) === "restaurant") return runRestaurantControls(v, prev, kept, currency);
  const eur = (x: number) => new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(x);
  const pct = (x: number) => `${Math.round(x)} %`;
  const eur2 = (x: number) => new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 2 }).format(x);
  const dec1 = (x: number) => x.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  const n = (k: string) => num(v[k]);
  const out: Control[] = [];

  // 1) Trésorerie déclarée / reconstituée vs flux net du relevé.
  const netFlow = auxOf(kept, "netFlow");
  if (n("cash_end") == null || n("cash_start") == null) out.push({ id: "cash", label: "Trésorerie vs flux bancaire", status: "non_controlable", detail: "Trésorerie de début et de fin de mois inconnues.", action: "Renseigne un solde de référence par compte (Paramètres shop) ou la trésorerie de fin de mois." });
  else if (netFlow == null) out.push({ id: "cash", label: "Trésorerie vs flux bancaire", status: "non_controlable", detail: "Pas de relevé bancaire complet du mois.", action: "Dépose le relevé bancaire (export Pennylane ou banque) du mois." });
  else {
    const variation = n("cash_end")! - n("cash_start")!, gap = variation - netFlow;
    const ok = Math.abs(gap) <= Math.max(500, Math.abs(n("cash_start")!) * 0.01);
    out.push({ id: "cash", label: "Trésorerie vs flux bancaire", status: ok ? "ok" : "ecart",
      detail: `Variation de trésorerie ${eur(variation)} vs flux net du relevé ${eur(netFlow)}${ok ? "." : ` : écart ${eur(gap)}.`}`,
      ...(ok ? {} : { action: "Un compte manque au relevé, ou un compte du relevé n'est pas dans la trésorerie (solde Shopify Payments, PayPal, carte)." }) });
  }

  // 2) Ventes vs encaissements (ventes TTC Shopify vs entrées sur le relevé, décalage PSP de 2 à 30 jours).
  const salesTTC = auxOf(kept, "salesTTC"), inflow = auxOf(kept, "inflow");
  if (salesTTC == null || inflow == null) out.push({ id: "cash_in", label: "Ventes vs encaissements", status: "non_controlable",
    detail: salesTTC == null ? "Ventes TTC du mois inconnues." : "Encaissements du mois inconnus.",
    action: salesTTC == null ? "Dépose l'export Shopify « Total sales over time »." : "Dépose le relevé bancaire complet du mois." });
  else {
    const ratio = salesTTC ? inflow / salesTTC : 0, ok = ratio >= 0.85 && ratio <= 1.15;
    out.push({ id: "cash_in", label: "Ventes vs encaissements", status: ok ? "ok" : "ecart",
      detail: `Encaissements ${eur(inflow)} pour ${eur(salesTTC)} de ventes TTC (${pct(ratio * 100)}).`,
      ...(ok ? {} : { action: ratio < 0.85
        ? "Ventes non encaissées sur le compte : prestataire de paiement non versé (solde PSP, PayPal, paiement fractionné), compte manquant, ou frais retenus à la source."
        : "Encaissements supérieurs aux ventes : apport, prêt, remboursement ou virement interne compté comme encaissement ?" }) });
  }

  // 3) Logistique : coût par commande vs mois précédent (dérive, facture manquante).
  if (n("shipping_cost") == null || !n("orders")) out.push({ id: "logistics", label: "Logistique vs commandes", status: "non_controlable", detail: "Coût logistique ou nombre de commandes inconnu.", action: "Dépose les factures du 3PL du mois (ou renseigne le coût pick & pack)." });
  else {
    const cpo = n("shipping_cost")! / n("orders")!;
    const pcpo = prev && num(prev.shipping_cost) != null && num(prev.orders) ? num(prev.shipping_cost)! / num(prev.orders)! : null;
    if (pcpo == null) out.push({ id: "logistics", label: "Logistique vs commandes", status: "non_controlable", detail: `${eur2(cpo)} par commande ; pas de mois précédent pour comparer.` });
    else {
      const d = (cpo / pcpo - 1) * 100, ok = Math.abs(d) <= 20;
      out.push({ id: "logistics", label: "Logistique vs commandes", status: ok ? "ok" : "ecart",
        detail: `${eur2(cpo)} par commande vs ${eur2(pcpo)} le mois précédent (${d >= 0 ? "+" : ""}${pct(d)}).`,
        ...(ok ? {} : { action: d > 0 ? "Hausse du coût par commande : tarif transporteur, poids, retours facturés, ou double facture ?" : "Baisse du coût par commande : facture du 3PL manquante ou mois partiellement facturé ?" }) });
    }
  }

  // 4) Couverture des coûts d'achat (lignes vendues sans coût → COGS sous-estimé).
  const lines = auxOf(kept, "cogsLines");
  const missing = extra.cogsMissing ?? null;
  if (lines == null) out.push({ id: "cogs_cov", label: "Couverture des coûts d'achat", status: "non_controlable", detail: "Pas de coût par ligne de vente.", action: "Dépose l'export Shopify « Cost of goods sold by order » ou les coûts de revient par SKU." });
  else {
    const share = lines ? ((missing ?? 0) / lines) * 100 : 0, ok = share < 2;
    out.push({ id: "cogs_cov", label: "Couverture des coûts d'achat", status: ok ? "ok" : "ecart",
      detail: `${missing ?? 0} ligne(s) vendue(s) sans coût sur ${lines} (${dec1(share)} %).`,
      ...(ok ? {} : { action: "Complète les coûts de revient par SKU (Paramètres shop) : la marge produit est surestimée d'autant." }) });
  }

  // 5) TVA collectée (Shopify) vs reversée (relevé) — souvent décalée d'un mois : écart = à expliquer, pas une erreur.
  const taxes = auxOf(kept, "taxesCollected"), vat = auxOf(kept, "vatPaid");
  if (taxes == null || vat == null) out.push({ id: "vat", label: "TVA collectée vs reversée", status: "non_controlable", detail: taxes == null ? "TVA collectée inconnue." : "Pas de relevé bancaire du mois.", action: taxes == null ? "Dépose l'export Shopify « Total sales over time »." : "Dépose le relevé bancaire du mois." });
  else {
    // La TVA reversée en M porte sur M-1 (collectée − déductible sur les achats) : cohérente si elle représente
    // 20 à 110 % de la TVA collectée le mois précédent (estimée au taux de TVA observé ce mois sur le CA de M-1).
    const rate = n("ca") ? taxes / n("ca")! : null;
    const prevCollected = prev && num(prev.ca) != null && rate != null ? num(prev.ca)! * rate : taxes;
    const ratio = prevCollected > 0 ? vat / prevCollected : 0, ok = ratio >= 0.2 && ratio <= 1.1;
    out.push({ id: "vat", label: "TVA collectée vs reversée", status: ok ? "ok" : "ecart",
      detail: `TVA reversée ce mois ${eur(vat)} pour ≈ ${eur(prevCollected)} collectée le mois précédent (${pct(ratio * 100)} ; le reste = TVA déductible sur les achats). Collectée ce mois : ${eur(taxes)}.`,
      ...(ok ? {} : { action: ratio < 0.2
        ? "Aucune TVA (ou très peu) reversée : déclaration trimestrielle, crédit de TVA, ou paiement classé ailleurs dans le relevé (vérifie la règle « DGFIP »)."
        : "TVA reversée supérieure à la collectée du mois précédent : régularisation, pénalités, ou paiement de plusieurs périodes — à vérifier sur la déclaration." }) });
  }

  // 6) Débits bancaires qualifiés.
  const debits = auxOf(kept, "totalDebits"), unq = auxOf(kept, "unqualifiedTotal") ?? 0;
  if (debits != null && debits > 0) {
    const share = (1 - unq / debits) * 100, ok = share >= 90;
    out.push({ id: "debits", label: "Débits bancaires qualifiés", status: ok ? "ok" : "ecart",
      detail: `${pct(share)} des débits classés (${eur(unq)} à qualifier).`,
      ...(ok ? {} : { action: "Valide les propositions dans « Contreparties » (onglet Données)." }) });
  }

  // 8) Commandes vendues (boutique) vs expédiées (3PL) — même mois de création.
  const shipped = auxOf(kept, "shippedOrders");
  if (shipped != null && n("orders")) {
    const d = (shipped / n("orders")! - 1) * 100, ok = Math.abs(d) <= 5;
    out.push({ id: "orders_3pl", label: "Commandes vendues vs expédiées", status: ok ? "ok" : "ecart",
      detail: `${Math.round(n("orders")!)} commandes vendues, ${Math.round(shipped)} au 3PL (${d >= 0 ? "+" : ""}${dec1(d)} %).`,
      ...(ok ? {} : { action: d < 0 ? "Commandes non transmises au 3PL (précommandes, dropshipping, autre entrepôt) ou export 3PL incomplet ?" : "Plus d'envois que de ventes : renvois, échanges, commandes manuelles ou export Shopify filtré ?" }) });
  }

  // 9) Versements du prestataire Shopify Payments retrouvés sur les relevés.
  const spGross = auxOf(kept, "shopifyPaymentsGross");
  if (spGross != null && spGross >= 1000) {
    const psp = kept.map((e) => e.aux?.pspInflows as Record<string, { net: number }> | undefined).find(Boolean);
    if (psp) {
      const paid = psp["Shopify Payments"]?.net ?? 0, ok = paid >= spGross * 0.8;
      out.push({ id: "psp_payouts", label: "Versements Shopify Payments sur les relevés", status: ok ? "ok" : "ecart",
        detail: `Shopify Payments : ${eur(spGross)} payés par les clients ce mois, ${eur(paid)} versés sur les comptes du relevé.`,
        ...(ok ? {} : { action: "Les versements arrivent sur un compte absent des relevés : dépose-le (ou son solde) — sinon trésorerie et encaissements sont incomplets." }) });
    }
  }

  // 10) Retours du mois : taux (boutique) vs mois précédent, recoupé avec le 3PL (commandes retournées, motif principal).
  if (n("refunds") != null && n("gross_sales")) {
    const rate = (n("refunds")! / n("gross_sales")!) * 100;
    const prate = prev && num(prev.refunds) != null && num(prev.gross_sales) ? (num(prev.refunds)! / num(prev.gross_sales)!) * 100 : null;
    const ret3 = auxOf(kept, "returnedOrders");
    const reasons = kept.map((e) => e.aux?.returnsByReason as Record<string, number> | undefined).find(Boolean);
    const top = reasons ? Object.entries(reasons).sort((a, b) => b[1] - a[1])[0] : undefined;
    const totR = reasons ? Object.values(reasons).reduce((s, x) => s + x, 0) : 0;
    const jump = prate != null && rate > prate * 1.5 && rate - prate >= 3;
    out.push({ id: "returns", label: "Retours du mois", status: jump ? "ecart" : "ok",
      detail: `Retours ${dec1(rate)} % du CA brut${prate != null ? ` (mois précédent ${dec1(prate)} %)` : ""}` +
        (shipped && ret3 != null ? ` · 3PL : ${Math.round(ret3)} commandes du mois retournées sur ${Math.round(shipped)} (${dec1((ret3 / shipped) * 100)} %)` : "") +
        (top && totR ? ` · motif principal : ${top[0]} (${pct((top[1] / totR) * 100)})` : "") + ".",
      ...(jump ? { action: "Hausse des retours : regarde les produits concernés (page « Produits & retours ») — guide des tailles, description, qualité." } : {}) });
  }

  // 7) Mois vs historique : poste qui bouge de plus de 40 % sans cause identifiée.
  if (prev) {
    const KEYS: [string, string][] = [["ca", "CA"], ["cogs", "coût des marchandises"], ["shipping_cost", "logistique"], ["ads_total", "pub"],
      ["payroll", "salaires"], ["other_opex", "autres charges"], ["platform_fees", "outils"]];
    const moves = KEYS.map(([k, l]) => { const a = n(k), b = num(prev[k]); return a != null && b != null && Math.abs(b) >= 500 ? { l, d: (a / b - 1) * 100, a, b } : null; })
      .filter((x): x is { l: string; d: number; a: number; b: number } => !!x && Math.abs(x.d) > 40);
    out.push({ id: "history", label: "Mois vs mois précédent", status: moves.length ? "ecart" : "ok",
      detail: moves.length ? moves.map((m) => `${m.l} ${m.d >= 0 ? "+" : ""}${pct(m.d)} (${eur(m.b)} → ${eur(m.a)})`).join(" · ") : "Aucun poste ne bouge de plus de 40 %.",
      ...(moves.length ? { action: "Vérifie la cause (saisonnalité, pièce manquante ou en double, nouvelle charge) et note-la en commentaire." } : {}) });
  } else out.push({ id: "history", label: "Mois vs mois précédent", status: "non_controlable", detail: "Pas de mois précédent standardisé.", action: "Standardise le mois précédent (bouton « Tous les mois »)." });

  return out;
}

// CONTRÔLES D'UN RESTAURANT : ce qu'un directeur financier du secteur vérifie avant d'envoyer un rapport —
// trésorerie recoupée au relevé, ventes recoupées aux encaissements, ratios matières et personnel plausibles,
// ticket moyen cohérent, loyer stable, postes qui bougent sans raison.
function runRestaurantControls(v: V, prev: V | null, kept: ParsedExtract[], currency: string): Control[] {
  const money = (x: number) => { try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(x); } catch { return `${Math.round(x).toLocaleString("fr-FR")} ${currency}`; } };
  const pct = (x: number) => `${Math.round(x)} %`;
  const dec1 = (x: number) => x.toLocaleString("fr-FR", { maximumFractionDigits: 1 });
  const n = (k: string) => num(v[k]);
  const pv = (k: string) => (prev ? num(prev[k]) : null);
  const out: Control[] = [];

  // 1) Trésorerie vs flux net du relevé.
  const netFlow = auxOf(kept, "netFlow");
  if (n("cash_end") == null || n("cash_start") == null) out.push({ id: "cash", label: "Trésorerie vs flux bancaire", status: "non_controlable", detail: "Trésorerie de début et de fin de mois inconnues.", action: "Dépose les relevés bancaires du mois avec le solde de chaque compte." });
  else if (netFlow == null) out.push({ id: "cash", label: "Trésorerie vs flux bancaire", status: "non_controlable", detail: "Pas de relevé bancaire complet du mois.", action: "Dépose le relevé bancaire complet du mois, pour chaque compte." });
  else {
    const variation = n("cash_end")! - n("cash_start")!, gap = variation - netFlow;
    const ok = Math.abs(gap) <= Math.max(500, Math.abs(n("cash_start")!) * 0.01);
    out.push({ id: "cash", label: "Trésorerie vs flux bancaire", status: ok ? "ok" : "ecart",
      detail: `Variation de trésorerie ${money(variation)} vs flux net du relevé ${money(netFlow)}${ok ? "." : ` : écart ${money(gap)}.`}`,
      ...(ok ? {} : { gap: Math.round(gap * 100) / 100, action: "Un compte manque au relevé (compte du terminal de paiement, compte des plateformes de livraison, caisse espèces) ou un compte du relevé n'est pas dans la trésorerie." }) });
  }

  // 2) Ventes vs encaissements : cartes versées à J+1 ou J+2, plateformes de livraison à la semaine, espèces déposées ou non.
  const inflow = auxOf(kept, "inflow"), ca = n("ca");
  if (ca == null || inflow == null) out.push({ id: "cash_in", label: "Ventes vs encaissements", status: "non_controlable",
    detail: ca == null ? "CA du mois inconnu." : "Encaissements du mois inconnus.",
    action: ca == null ? "Dépose le rapport de caisse du mois." : "Dépose le relevé bancaire complet du mois." });
  else {
    const net = ca - (n("delivery_fees") ?? 0) - (n("payment_fees") ?? 0);
    const ratio = net > 0 ? inflow / net : 0, ok = ratio >= 0.85 && ratio <= 1.2;
    out.push({ id: "cash_in", label: "Ventes vs encaissements", status: ok ? "ok" : "ecart",
      detail: `Encaissements ${money(inflow)} pour ${money(net)} de CA net de commissions (${pct(ratio * 100)}).`,
      ...(ok ? {} : { action: ratio < 0.85
        ? "Ventes non retrouvées en banque : espèces non déposées, reversement d'une plateforme de livraison en attente, compte du terminal de paiement absent des relevés."
        : "Encaissements supérieurs aux ventes : taxes et service charge compris dans les encaissements, apport, prêt ou virement interne compté comme encaissement ?" }) });
  }

  // 3) Ratio matières plausible (15 à 50 % du CA).
  const fc = n("food_cost");
  if (fc == null || !ca) out.push({ id: "food_cost", label: "Matières vs CA", status: "non_controlable", detail: "Coût des matières inconnu.", action: "Dépose les factures fournisseurs matières du mois (ou les relevés bancaires pour reconstituer les achats)." });
  else {
    const r = (fc / ca) * 100, ok = r >= 15 && r <= 50;
    out.push({ id: "food_cost", label: "Matières vs CA", status: ok ? "ok" : "ecart", detail: `Matières ${money(fc)} pour ${money(ca)} de CA (${dec1(r)} %).`,
      ...(ok ? {} : { action: r < 15 ? "Ratio très bas : des factures fournisseurs manquent probablement, ou des achats sont classés ailleurs." : "Ratio très élevé : achat groupé pour plusieurs mois, stock constitué, facture en double, ou CA incomplet ?" }) });
  }

  // 4) Ratio personnel plausible (15 à 50 % du CA).
  const pay = n("payroll");
  if (pay == null || !ca) out.push({ id: "payroll", label: "Personnel vs CA", status: "non_controlable", detail: "Coût du personnel inconnu.", action: "Dépose le journal de paie ou le récapitulatif des salaires du mois (charges et MPF compris)." });
  else {
    const r = (pay / ca) * 100, ok = r >= 15 && r <= 50;
    out.push({ id: "payroll", label: "Personnel vs CA", status: ok ? "ok" : "ecart", detail: `Personnel ${money(pay)} pour ${money(ca)} de CA (${dec1(r)} %).`,
      ...(ok ? {} : { action: r < 15 ? "Ratio très bas : charges patronales, extras ou une partie de l'équipe manquent probablement." : "Ratio très élevé : prime, solde de tout compte, double paie, ou CA incomplet ?" }) });
  }

  // 5) Ticket moyen cohérent d'un mois à l'autre (un saut signale un nombre de couverts ou un CA mal lu).
  const cov = n("covers");
  if (cov == null || !ca || cov <= 0) out.push({ id: "ticket", label: "Couverts et ticket moyen", status: "non_controlable", detail: "Nombre de couverts inconnu.", action: "Dépose le rapport de caisse avec le nombre de couverts du mois." });
  else {
    const tk = (ca - (n("delivery_sales") ?? 0)) / cov;
    const pc = pv("covers"), pca = pv("ca");
    const ptk = pc && pc > 0 && pca != null ? (pca - (pv("delivery_sales") ?? 0)) / pc : null;
    if (ptk == null || ptk <= 0) out.push({ id: "ticket", label: "Couverts et ticket moyen", status: "non_controlable", detail: `${Math.round(cov).toLocaleString("fr-FR")} couverts, ticket moyen ${money(tk)} ; pas de mois précédent pour comparer.` });
    else {
      const d = (tk / ptk - 1) * 100, ok = Math.abs(d) <= 25;
      out.push({ id: "ticket", label: "Couverts et ticket moyen", status: ok ? "ok" : "ecart",
        detail: `Ticket moyen ${money(tk)} vs ${money(ptk)} le mois précédent (${d >= 0 ? "+" : ""}${pct(d)}).`,
        ...(ok ? {} : { action: "Saut du ticket moyen : couverts comptés autrement (tables au lieu de couverts, livraison incluse), changement de carte, ou CA partiel ?" }) });
    }
  }

  // 6) Loyer stable (une échéance manquante ou payée d'avance fausse le résultat du mois).
  const rent = n("rent"), prent = pv("rent");
  if (rent == null) out.push({ id: "rent", label: "Loyer du mois", status: "non_controlable", detail: "Loyer inconnu.", action: "Dépose le bail ou le dernier avis de loyer (loyer, charges, part variable)." });
  else if (prent == null || prent <= 0) out.push({ id: "rent", label: "Loyer du mois", status: "non_controlable", detail: `${money(rent)} ce mois ; pas de mois précédent pour comparer.` });
  else {
    const d = (rent / prent - 1) * 100, ok = Math.abs(d) <= 10;
    out.push({ id: "rent", label: "Loyer du mois", status: ok ? "ok" : "ecart", detail: `${money(rent)} vs ${money(prent)} le mois précédent (${d >= 0 ? "+" : ""}${pct(d)}).`,
      ...(ok ? {} : { action: d > 0 ? "Hausse : trimestre payé d'avance, régularisation de charges, part variable sur le CA, ou échéance comptée deux fois ?" : "Baisse : échéance non payée ou non lue ce mois, franchise de loyer ?" }) });
  }

  // 7) Débits bancaires qualifiés.
  const debits = auxOf(kept, "totalDebits"), unq = auxOf(kept, "unqualifiedTotal") ?? 0;
  if (debits != null && debits > 0) {
    const share = (1 - unq / debits) * 100, ok = share >= 90;
    out.push({ id: "debits", label: "Débits bancaires qualifiés", status: ok ? "ok" : "ecart",
      detail: `${pct(share)} des débits classés (${money(unq)} à qualifier).`,
      ...(ok ? {} : { action: "Valide les propositions dans « Contreparties » (onglet Données)." }) });
  }

  // 8) Mois vs mois précédent : poste qui bouge de plus de 40 %.
  if (prev) {
    const KEYS: [string, string][] = [["ca", "CA"], ["food_cost", "matières"], ["payroll", "personnel"], ["energy", "énergie"], ["delivery_fees", "commissions de livraison"], ["other_opex", "autres charges"], ["covers", "couverts"]];
    const moves = KEYS.map(([k, l]) => { const a = n(k), b = num(prev[k]); return a != null && b != null && Math.abs(b) >= 500 ? { k, l, d: (a / b - 1) * 100, a, b } : null; })
      .filter((x): x is { k: string; l: string; d: number; a: number; b: number } => !!x && Math.abs(x.d) > 40);
    const show = (m: { k: string; a: number; b: number }) => m.k === "covers" ? `${Math.round(m.b).toLocaleString("fr-FR")} → ${Math.round(m.a).toLocaleString("fr-FR")}` : `${money(m.b)} → ${money(m.a)}`;
    out.push({ id: "history", label: "Mois vs mois précédent", status: moves.length ? "ecart" : "ok",
      detail: moves.length ? moves.map((m) => `${m.l} ${m.d >= 0 ? "+" : ""}${pct(m.d)} (${show(m)})`).join(" · ") : "Aucun poste ne bouge de plus de 40 %.",
      ...(moves.length ? { action: "Vérifie la cause (saison, fermeture, pièce manquante ou en double, nouvelle charge) et note-la en commentaire." } : {}) });
  } else out.push({ id: "history", label: "Mois vs mois précédent", status: "non_controlable", detail: "Pas de mois précédent standardisé.", action: "Standardise le mois précédent (bouton « Tous les mois »)." });

  return out;
}

const CORE: [string, string][] = [["ca", "CA"], ["cogs", "coût des marchandises"], ["shipping_cost", "logistique"], ["ads_total", "pub"], ["orders", "commandes"], ["cash_end", "trésorerie"]];
const CORE_RESTO: [string, string][] = [["ca", "CA"], ["food_cost", "matières"], ["payroll", "personnel"], ["rent", "loyer"], ["covers", "couverts"], ["cash_end", "trésorerie"]];

/** Fiabilité du mois : score du verdict unique (contrôles qui ont tourné × débits classés), et complétude à part.
 *  Décision de Fabio du 8 déc. 2026 (choix n° 5) : une pièce absente ne baisse plus le score. */
export function reliabilityIndex(v: V, controls: Control[], kept: ParsedExtract[], activity?: string,
  opts: { m?: Materiality | null; review?: AuditReview | null } = {}): Reliability {
  const core = sectorOf(activity) === "restaurant" ? CORE_RESTO : CORE;
  const missing = core.filter(([k]) => num(v[k]) == null).map(([, l]) => l);
  const completeness = (core.length - missing.length) / core.length;
  const debits = auxOf(kept, "totalDebits"), unq = auxOf(kept, "unqualifiedTotal") ?? 0;
  const classified = debits && debits > 0 ? Math.max(0, 1 - unq / debits) : 1;
  const r = (x: number) => Math.round(x * 100) / 100;
  const sc = scoreOf(gradeControls(controls, opts.m ?? null, opts.review), r(classified));
  return { score: sc.score, completeness: r(completeness), controls: sc.controls, classified: r(classified), missing, tested: sc.tested };
}
