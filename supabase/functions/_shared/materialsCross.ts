// MATIÈRES : la marge théorique de la caisse croisée avec les achats et les stocks (restauration). Module PUR.
// Quatre mesures indépendantes d'un même poste, posées côte à côte :
//   · le coût THÉORIQUE des articles vendus (détail des ventes × coût de la fiche technique) ;
//   · les matières CONSOMMÉES de l'inventaire (stock de début + achats − stock de fin) ;
//   · les ACHATS du mois (grand livre, ou réceptions reprises dans la fiche d'inventaire) ;
//   · la COMPTABILITÉ, avec les paiements aux fournisseurs en banque en repère.
// L'écart entre le théorique et le consommé est ce que le restaurant perd (portions, casse, offerts, vols) ; l'écart
// entre les achats et le consommé est la variation de stock. Aucune de ces mesures ne dispense de lire les autres.
//
// Les valeurs de repère (stock, coût théorique, pertes) ne sont pas des postes du catalogue : elles sont lues à part
// (identifiants « _… »), retirées des pièces avant l'arbitrage, et ne servent qu'au contrôle.

import type { CatalogLine } from "./templates.ts";
import type { DocKind } from "./docKinds.ts";
import type { FileExtract } from "./reconcile.ts";
import { convert } from "./fx.ts";
import { detailText } from "./auditPlan.ts";

const aux = (id: string, label: string, hint: string): CatalogLine => ({ id, label, section: "aux", hint });
const THEORETICAL = aux("_theoretical_cost", "Coût THÉORIQUE des articles vendus dans le mois (quantités vendues × coût de revient de l'article)",
  "repère de contrôle : seulement si le document donne un coût par article ou un total « coût des ventes » ; jamais un prix de vente, jamais un pourcentage ; sinon null");
const INVENTORY_AUX = [
  aux("_stock_open", "Valeur du stock en DÉBUT de mois, nourriture et boissons", "repère de contrôle : valeur totale du stock d'ouverture ; null si le document ne la donne pas"),
  aux("_stock_close", "Valeur du stock en FIN de mois, nourriture et boissons", "repère de contrôle : valeur totale du stock de clôture ; null si le document ne la donne pas"),
  aux("_purchases_inv", "Achats de matières du mois repris dans la fiche d'inventaire", "repère de contrôle : réceptions du mois, avoirs déduits, nourriture et boissons ; null si le document ne les donne pas"),
  aux("_wastage", "Pertes et casse enregistrées dans le mois", "repère de contrôle : seulement si le document les chiffre ; sinon null"),
  aux("_staff_meals", "Repas du personnel du mois", "repère de contrôle : seulement si le document les chiffre ; sinon null"),
];
const AUX_BY_KIND: Partial<Record<DocKind, CatalogLine[]>> = { pos: [THEORETICAL], pos_detail: [THEORETICAL], inventory: INVENTORY_AUX };
const ALL_AUX = [THEORETICAL, ...INVENTORY_AUX];
const AUX_IDS = new Set(ALL_AUX.map((l) => l.id).concat("_theoretical_sales"));

/** Repères à demander en plus des postes du catalogue, selon la nature du document. Nature inconnue : tous, la
 *  lecture classe le document dans le même appel et seuls les repères de la nature reconnue sont gardés ensuite. */
export function materialAuxLines(kind: DocKind | null | undefined): CatalogLine[] {
  return !kind || kind === "other" ? ALL_AUX : AUX_BY_KIND[kind] ?? [];
}
/** Le document porte-t-il le coût des articles vendus ? (détail des ventes ou rapport de caisse) */
export const carriesItemCosts = (kind: DocKind | null | undefined): boolean => kind === "pos" || kind === "pos_detail";

/** ai : repères lus par l'IA (PDF, photo), à confirmer ; lus par le code ou un connecteur, ils ne le sont pas. */
export type MaterialAux = { file: string; kind?: DocKind | null; currency?: string; values: Record<string, number>; sources: Record<string, string>; ai?: boolean };

/** Sépare les repères (« _… ») des postes du catalogue : les pièces repartent sans eux vers l'arbitrage. Un repère
 *  qui ne correspond pas à la nature finalement reconnue du document est écarté (nature inconnue : aucun gardé). */
export function splitMaterialAux(extracts: FileExtract[]): { docs: FileExtract[]; aux: MaterialAux[] } {
  const docs: FileExtract[] = [], out: MaterialAux[] = [];
  for (const e of extracts) {
    const ids = Object.keys(e.values ?? {}).filter((k) => AUX_IDS.has(k));
    if (!ids.length) { docs.push(e); continue; }
    const allowed = new Set((e.kind ? AUX_BY_KIND[e.kind] ?? [] : []).map((l) => l.id).concat(carriesItemCosts(e.kind) ? ["_theoretical_sales"] : []));
    const values: Record<string, number> = {}, sources: Record<string, string> = {};
    const keep: Record<string, number> = {}, keepSrc: Record<string, string> = {};
    for (const [k, v] of Object.entries(e.values)) {
      if (!AUX_IDS.has(k)) { keep[k] = v; if (e.sources?.[k]) keepSrc[k] = e.sources[k]; }
      else if (allowed.has(k) && typeof v === "number" && isFinite(v) && v >= 0) { values[k] = v; if (e.sources?.[k]) sources[k] = e.sources[k]; }
    }
    docs.push({ ...e, values: keep, sources: keepSrc });
    if (Object.keys(values).length) out.push({ file: e.file, kind: e.kind, currency: e.currency, values, sources, ...((e.by ?? "ia") === "ia" ? { ai: true } : {}) });
  }
  return { docs, aux: out };
}

// ── Mesures du mois ───────────────────────────────────────────────────────────────────────────────────────────────
/** ai : repère lu par l'IA (modes de calcul de la caisse, stock, pertes), à confirmer. */
export type Measure = { value: number; file: string; note?: string; ai?: boolean };
export type MaterialMeasures = {
  theoretical?: Measure & { sales?: number };
  consumed?: Measure; purchases?: Measure; purchasesInv?: Measure; accounting?: Measure; bank?: Measure;
  stockOpen?: Measure; stockClose?: Measure; wastage?: Measure; staffMeals?: Measure;
};
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Rassemble ce que chaque nature de document dit des matières (poste « food_cost » = nourriture ET boissons), dans
 *  la devise du dossier. Les grands livres d'achats s'additionnent (valeurs identiques comptées une fois). */
export function materialMeasures(docs: FileExtract[], auxReads: MaterialAux[], factor: Record<string, number>,
  bank?: Measure | null): MaterialMeasures {
  const conv = (v: number, cur?: string) => r2(convert(v, cur, factor));
  const of = (kind: DocKind) => docs.filter((d) => d.kind === kind && typeof d.values?.food_cost === "number" && isFinite(d.values.food_cost));
  const m: MaterialMeasures = {};
  const inv = of("inventory")[0], acc = of("accounting")[0], pur = of("purchases");
  if (inv) m.consumed = { value: conv(inv.values.food_cost, inv.currency), file: inv.file };
  if (acc) m.accounting = { value: conv(acc.values.food_cost, acc.currency), file: acc.file };
  if (pur.length) {
    const seen = new Set<number>(); let sum = 0;
    for (const d of pur) { const v = conv(d.values.food_cost, d.currency); if (!seen.has(v)) { seen.add(v); sum += v; } }
    m.purchases = { value: r2(sum), file: [...new Set(pur.map((d) => d.file))].join(" + ") };
  }
  if (bank && bank.value > 0) m.bank = bank;
  const first = (id: string, kinds: DocKind[]): Measure | undefined => {
    for (const k of kinds) for (const a of auxReads) if (a.kind === k) {
      const v = a.values[id]; if (typeof v === "number") return { value: conv(v, a.currency), file: a.file, ...(a.sources[id] ? { note: a.sources[id] } : {}), ...(a.ai ? { ai: true } : {}) };
    }
    return undefined;
  };
  // Le détail des ventes par article passe avant le rapport de caisse : c'est lui qui porte les coûts ligne à ligne.
  const theo = first("_theoretical_cost", ["pos_detail", "pos"]);
  if (theo && theo.value > 0) {
    const src = auxReads.find((a) => a.file === theo.file);
    const sales = src?.values._theoretical_sales;
    m.theoretical = { ...theo, ...(typeof sales === "number" && sales > 0 ? { sales: conv(sales, src?.currency) } : {}) };
  }
  const put = (key: "stockOpen" | "stockClose" | "purchasesInv" | "wastage" | "staffMeals", id: string) => { const x = first(id, ["inventory"]); if (x) m[key] = x; };
  put("stockOpen", "_stock_open"); put("stockClose", "_stock_close"); put("purchasesInv", "_purchases_inv");
  put("wastage", "_wastage"); put("staffMeals", "_staff_meals");
  return m;
}

// ── Contrôle ─────────────────────────────────────────────────────────────────────────────────────────────────────
export type MaterialsControl = { id: string; label: string; status: "ok" | "ecart"; detail: string; action?: string; ai_read?: string[] };
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= Math.max(Math.abs(b) * tol, 1);

/** Contrôle « Matières : caisse, inventaire, achats ». Émis seulement quand au moins deux mesures indépendantes
 *  existent (théorique, inventaire, achats, comptabilité) : la banque seule ne recoupe rien. */
export function materialsControl(m: MaterialMeasures | null | undefined, ca: number | null, retained: number | null,
  money: (x: number) => string): MaterialsControl | null {
  if (!m) return null;
  const purchases = m.purchases ?? m.purchasesInv;
  if ([m.theoretical, m.consumed, purchases, m.accounting].filter(Boolean).length < 2) return null;
  const pct = (x: number, base: number | null | undefined) => (base && base > 0 ? ` (${(x / base * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % ${base === ca ? "du CA" : "des ventes de la pièce"})` : "");
  const pts = (x: number) => `${Math.abs(x / (ca as number) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} point${Math.abs(x / (ca as number) * 100) >= 2 ? "s" : ""} de CA`;
  const signed = (x: number) => `${x >= 0 ? "+" : "−"}${money(Math.abs(x))}`;
  const parts: string[] = [], issues: string[] = [], actions: string[] = [];
  if (retained != null) parts.push(`Matières retenues ${money(retained)}${pct(retained, ca)}`);
  if (m.theoretical) parts.push(`coût théorique de la caisse ${money(m.theoretical.value)}${pct(m.theoretical.value, m.theoretical.sales ?? ca)}`);
  if (m.consumed) parts.push(`consommées selon l'inventaire ${money(m.consumed.value)}${pct(m.consumed.value, ca)}`);
  if (m.purchases) parts.push(`achats du mois ${money(m.purchases.value)}`);
  if (m.purchasesInv && (!m.purchases || !near(m.purchases.value, m.purchasesInv.value, 0.005))) parts.push(`achats repris dans l'inventaire ${money(m.purchasesInv.value)}`);
  if (m.accounting) parts.push(`comptabilité ${money(m.accounting.value)}`);
  if (m.bank) parts.push(`payé aux fournisseurs en banque ${money(m.bank.value)} (décalé des délais de paiement)`);
  const dStock = m.stockOpen && m.stockClose ? m.stockClose.value - m.stockOpen.value : null;
  if (m.stockOpen && m.stockClose) {
    const days = m.consumed && m.consumed.value > 0 ? `, soit environ ${Math.round(m.stockClose.value / (m.consumed.value / 30))} jours de consommation en stock` : "";
    parts.push(`stock ${money(m.stockOpen.value)} → ${money(m.stockClose.value)} (${signed(dStock as number)}${days})`);
  } else if (m.stockClose) parts.push(`stock de fin ${money(m.stockClose.value)}`);

  // 1) L'inventaire boucle-t-il ? stock de début + achats − stock de fin = matières consommées.
  if (m.consumed && m.stockOpen && m.stockClose && purchases) {
    const calc = m.stockOpen.value + purchases.value - m.stockClose.value;
    if (!near(calc, m.consumed.value, 0.02)) {
      issues.push(`L'inventaire ne boucle pas : stock de début + achats − stock de fin = ${money(calc)}, la fiche annonce ${money(m.consumed.value)} de matières consommées (${signed(m.consumed.value - calc)})`);
      actions.push("Reprends la fiche d'inventaire : une valeur de stock ou les achats repris ne correspondent pas à la consommation annoncée.");
    }
  }
  // 2) Les achats du grand livre et ceux repris dans l'inventaire sont les mêmes factures.
  if (m.purchases && m.purchasesInv && !near(m.purchases.value, m.purchasesInv.value, 0.05)) {
    issues.push(`Le grand livre d'achats compte ${money(m.purchases.value)}, l'inventaire en reprend ${money(m.purchasesInv.value)} (${signed(m.purchases.value - m.purchasesInv.value)})`);
    actions.push("Une facture ou un avoir manque d'un côté : rapproche le grand livre d'achats des réceptions notées dans l'inventaire.");
  }
  // 3) Variation de stock : connue (inventaires) ou déduite (achats − consommation). Au-delà d'un quart de la
  //    consommation du mois, c'est une valeur de stock à revoir avant d'être un fait de gestion.
  if (m.consumed && m.consumed.value > 0) {
    const implied = dStock ?? (purchases ? purchases.value - m.consumed.value : null);
    if (implied != null) {
      if (dStock == null) parts.push(`variation de stock déduite ${signed(implied)} (achats − consommation)`);
      if (Math.abs(implied) > m.consumed.value * 0.25) {
        issues.push(`Le stock ${implied > 0 ? "monte" : "baisse"} de ${money(Math.abs(implied))} en un mois, soit ${Math.round(Math.abs(implied) / m.consumed.value * 100)} % des matières consommées`);
        actions.push(implied > 0 ? "Stock constitué (achat groupé, ouverture, fêtes) ou stock de fin surévalué : vérifie le comptage et les prix unitaires."
          : "Déstockage réel, ou stock de fin sous-évalué (comptage incomplet) : vérifie la fiche d'inventaire.");
      }
    }
  }
  // 4) La comptabilité suit les achats, ou la consommation si elle passe la variation de stock.
  if (m.accounting && (purchases || m.consumed)) {
    const refs = [purchases?.value, m.consumed?.value].filter((x): x is number => x != null);
    if (!refs.some((x) => near(m.accounting!.value, x, 0.05))) {
      const ref = purchases ? `${money(purchases.value)} d'achats` : `${money(m.consumed!.value)} de matières consommées`;
      issues.push(`La comptabilité porte ${money(m.accounting.value)} de matières pour ${ref} (${signed(m.accounting.value - (purchases?.value ?? m.consumed!.value))})`);
      actions.push(m.accounting.value < (purchases?.value ?? m.consumed!.value) ? "Des factures fournisseurs ne sont pas encore saisies en comptabilité, ou sont classées dans un autre compte."
        : "La comptabilité compte plus de matières que les pièces : facture d'un autre mois, pièce non déposée, ou autre charge classée en matières.");
    }
  }
  // 5) Théorique vs réel : ce que les ventes auraient dû consommer face à ce qui a été consommé. Sans inventaire,
  //    les achats servent de réel, avec une tolérance plus large (la variation de stock est dedans).
  if (m.theoretical && ca && ca > 0) {
    const real = m.consumed ?? purchases ?? m.accounting;
    if (real) {
      const exact = !!m.consumed, gap = real.value - m.theoretical.value;
      const known = exact ? (m.wastage?.value ?? 0) + (m.staffMeals?.value ?? 0) : 0;
      const what = exact ? "Les matières consommées" : real === m.accounting ? "Les matières de la comptabilité" : "Les achats du mois";
      const explained = known > 0 ? `, dont ${money(known)} de pertes et de repas du personnel enregistrés et ${money(Math.max(gap - known, 0))} sans explication` : "";
      if (gap > 0) parts.push(`écart sur le théorique ${signed(gap)} (${pts(gap)})${explained}`);
      const over = (gap - known) / ca, under = -gap / ca;
      if (over > (exact ? 0.02 : 0.04)) {
        issues.push(`${what} dépassent le coût théorique de ${money(gap)} (${pts(gap)})${explained}`);
        actions.push(exact ? "Écart à expliquer avec le restaurant : portions, casse et offerts non saisis en caisse, fiches techniques pas à jour (prix d'achat), vols. Compare famille par famille."
          : "Sans inventaire, cet écart mêle les pertes et la variation de stock : demande l'inventaire de fin de mois pour les séparer.");
      } else if (under > (exact ? 0.01 : 0.03)) {
        issues.push(`${what} sont inférieur${exact || real === m.accounting ? "e" : ""}s au coût théorique de ${money(-gap)} (${pts(gap)})`);
        actions.push(exact ? "Consommer moins que le théorique n'arrive pas : stock de fin surévalué, achats non enregistrés, ou coûts des fiches techniques trop hauts."
          : "Sans inventaire, le restaurant a pu vendre sur son stock : demande l'inventaire de fin de mois. Sinon des achats manquent.");
      }
    }
  }
  if (!m.theoretical) parts.push("coût théorique non lu (aucun détail des ventes ne donne le coût par article)");
  const detail = detailText(parts, issues);
  // Repères lus par l'IA (coût théorique, stock, pertes, repas du personnel) : le croisement le dit, ils sont à confirmer (C33).
  const ai = [...new Set([m.theoretical, m.stockOpen, m.stockClose, m.purchasesInv, m.wastage, m.staffMeals].filter((x) => x?.ai).map((x) => x!.file))];
  return { id: "materials_cross", label: "Matières : caisse, inventaire, achats", status: issues.length ? "ecart" : "ok", detail,
    ...(issues.length ? { action: actions.join(" ") } : {}), ...(ai.length ? { ai_read: ai } : {}) };
}
