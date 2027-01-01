// Cœur PUR de la standardisation (sans I/O) : fusion des extractions par fichier, branchement des
// paramètres d'onboarding, réconciliation avec l'IA de secours, calcul et tri des absences.
// Séparé de l'edge function pour être rejoué à l'identique sur un banc de test (fichiers réels).

import type { Breakdown, ParsedExtract } from "./parsers.ts";
import { reconcile, type FileExtract, type ReadBy } from "./reconcile.ts";
import { buildStandardized, EXPECTED_BREAKDOWNS, inputLines, type Catalog } from "./templates.ts";
import { classifyGap } from "./conceptSources.ts";
import { KIND_LABELS, lineSources, type DocKind } from "./docKinds.ts";
import { SAFT_PARSER } from "./saftPt.ts";
import { conversionsOf, fxSummary } from "./fx.ts";

export interface SkuCost { sku: string; name?: string; product_cost?: number; packaging?: number; inbound_transport?: number; duties?: number }
export interface CostParams {
  sku_costs?: SkuCost[];
  fulfillment?: { pick_pack_per_order?: number; shipping_cost_model?: string };
  bank_anchors?: { account: string; date: string; balance: number; currency?: string | null }[];
  psp_rates?: Record<string, PspRate>; // tarifs réels par prestataire (contrats), saisis par le conseiller
  restaurant?: EstablishmentParams;    // paramètres stables de l'établissement (restauration)
}
/** Paramètres STABLES d'un restaurant, donnés une fois à l'onboarding : ils complètent un mois où le document manque. */
export interface EstablishmentParams {
  seats?: number;              // places assises
  headcount?: number;          // effectif habituel (équivalent temps plein)
  rent?: number;               // loyer et charges locatives du bail, par mois, dans la devise du dossier
  open_days_per_week?: number; // contexte (jamais converti en jours d'ouverture du mois : ce serait une estimation)
  service_hours_per_day?: number; // heures d'ouverture au public par jour d'ouverture (ex. 12-15 h + 18-22 h = 7)
  services?: string;           // « déjeuner + dîner », « dîner seul »…
  service_charge_pct?: number; // service charge facturé au client (ex. 10 % à Hong Kong)
  concept?: string;
  custom?: { label: string; value: string; unit?: string }[]; // champs libres propres à l'établissement (contexte de lecture et d'analyse)
}
const ESTABLISHMENT_IDS = ["seats", "headcount", "rent"] as const;
export const ESTABLISHMENT_SOURCE = "paramètres de l'établissement (saisis à l'onboarding)";
const positive = (x: unknown): x is number => typeof x === "number" && isFinite(x) && x > 0;
/** Valeurs de l'établissement à utiliser quand AUCUN document du mois ne les donne (un document prime toujours).
 *  Heures de service : jours d'ouverture RÉELS du mois (lus dans la caisse) × heures de service par jour de la fiche
 *  de l'établissement. C'est une estimation (un jour à horaires réduits n'est pas vu), affichée comme telle. */
export function establishmentFallbacks(values: Record<string, number | undefined>, p?: EstablishmentParams | null): { id: string; value: number; source?: string; estimated?: boolean }[] {
  if (!p) return [];
  const out: { id: string; value: number; source?: string; estimated?: boolean }[] =
    ESTABLISHMENT_IDS.filter((id) => values[id] == null && positive(p[id])).map((id) => ({ id, value: p[id]! }));
  if (values.service_hours == null && positive(values.open_days) && positive(p.service_hours_per_day)) {
    const h = p.service_hours_per_day;
    out.push({ id: "service_hours", value: r2(values.open_days * h), estimated: true,
      source: `jours d'ouverture du mois (${values.open_days}) × ${String(h).replace(".", ",")} h de service par jour (${ESTABLISHMENT_SOURCE})` });
  }
  return out;
}
/** Tarif d'un prestataire de paiement : pourcentage du montant payé + part fixe par transaction. */
export interface PspRate { pct: number; fixed?: number }
// Tarifs STANDARDS approximatifs (Europe, paiements domestiques) — HYPOTHÈSE affichée comme telle, à remplacer
// par les tarifs du contrat (cost_params.psp_rates) dès que le client les donne.
export const PSP_DEFAULT_RATES: Record<string, PspRate> = {
  "Shopify Payments": { pct: 1.8, fixed: 0.25 }, Stripe: { pct: 1.5, fixed: 0.25 }, PayPal: { pct: 2.9, fixed: 0.35 },
  Klarna: { pct: 3.3, fixed: 0.35 }, Scalapay: { pct: 5 }, Alma: { pct: 4 }, Oney: { pct: 4 }, Floa: { pct: 4 },
  Adyen: { pct: 1.4, fixed: 0.12 }, Mollie: { pct: 1.8, fixed: 0.25 }, "Checkout.com": { pct: 1.5, fixed: 0.2 },
  SumUp: { pct: 1.7 }, PayPlug: { pct: 1.8, fixed: 0.25 }, "Amazon Pay": { pct: 2.7, fixed: 0.35 },
};
export type Flag = { id: string; severity: "info" | "warn" | "error"; label: string };
type Trace = { src: string; value: number };

// Rôle comptable canonique (le triage manuel prime sur la détection automatique).
const CANON: Record<string, string> = {
  shopify: "revenue", site: "revenue", invoicing: "revenue", quaderno: "revenue", revenue: "revenue",
  psp: "payment", payment: "payment", bank: "bank", banque: "bank", ads: "ads", publicite: "ads",
  accounting: "pnl", comptable: "pnl", pnl: "pnl", expense: "expense", internal: "internal", ignore: "ignore",
};
const CAT_FR: Record<string, string> = { ads: "pub", stock: "stock", internal: "virement interne", loan: "emprunt", payroll: "rémunération",
  tools: "logiciel", logistics: "logistique", tax: "impôt", vat: "TVA", bankfees: "frais bancaires", other: "autre charge", ignore: "à exclure" };
const r2 = (x: number) => Math.round(x * 100) / 100;
const fmt = (x: number) => Math.round(x).toLocaleString("fr-FR");
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export interface Merged {
  values: Record<string, number>;
  sources: Record<string, string>;
  traces: Record<string, Trace[]>;
  confidence: Record<string, string>;
  flags: Flag[];
  breakdowns: Record<string, Breakdown>;
  kept: ParsedExtract[];
  revenueDocs: ParsedExtract[];
  effRoleOf: (e: ParsedExtract) => string;
  replaced?: Record<string, { value: number; source: string }>; // valeur lue AVANT une correction du conseiller (candidate dans l'Audit)
  questions: string[]; // questions ciblées ajoutées aux « pièces manquantes » (réponses → règles)
  cogsMissing?: number; // lignes vendues toujours sans coût après complément SKU (contrôle de couverture)
  cogsMissingProducts?: { title: string; lines: number }[]; // produits concernés (saisie structurée)
  confirmed?: Record<string, { value: number; by?: string; at?: string }>; // estimations confirmées par le conseiller (completeMerged)
}

// 1) FUSION des extractions déterministes.
//  - additives (factures, relevés) : sommées ;
//  - EXCLUSIVES (rapports d'analytics qui décrivent le même fait) : la plus prioritaire fait foi,
//    les autres servent de contrôle croisé (jamais additionnées → plus de double comptage) ;
//  - CA : uniquement depuis les documents au rôle « revenue ».
/** Origine d'un poste additionné sur plusieurs pièces : chaque pièce et sa part, puis comment elles ont été lues
 *  (dit une fois si c'est la même lecture partout, pièce par pièce jusqu'à trois pièces, sinon laissé au détail). */
export function summedSource(parts: { file: string; value: number; how?: string }[]): string {
  const hows = [...new Set(parts.map((p) => p.how).filter((h): h is string => !!h))];
  const each = parts.length <= 3 && hows.length > 1;
  const shown = parts.slice(0, 4).map((p) => `${p.file} ${fmt(p.value)}${each && p.how ? ` (${p.how})` : ""}`).join(" + ");
  return `somme de ${parts.length} pièces : ${shown}${parts.length > 4 ? ` + ${parts.length - 4} autre(s)` : ""}${hows.length === 1 ? ` · ${hows[0]}` : ""}`;
}

export function mergeParsed(parsed: ParsedExtract[], manualByName: Map<string, { role?: string; note?: string }>, labelOf: (id: string) => string, reporting: string,
  proposals: { match: string; category: string; confidence: number }[] = []): Merged {
  const effRoleOf = (e: ParsedExtract) => { const raw = (manualByName.get(e.file ?? "")?.role || e.role) as string; return CANON[raw] ?? raw; };
  // Doublons connus (même facture ré-exportée, Stripe multi-mois…) : on garde le plus complet.
  const best = new Map<string, ParsedExtract>();
  for (const e of parsed) if (e.dedupGroup) { const c = best.get(e.dedupGroup); if (!c || (e.count ?? 0) > (c.count ?? 0)) best.set(e.dedupGroup, e); }
  const kept = parsed.filter((e) => !e.dedupGroup || best.get(e.dedupGroup) === e);
  const dropped = parsed.filter((e) => !kept.includes(e));

  const values: Record<string, number> = {}, sources: Record<string, string> = {}, confidence: Record<string, string> = {};
  const traces: Record<string, Trace[]> = {};
  const flags: Flag[] = [];
  const srcOf = (e: ParsedExtract, k: string) => (e.sources[k] ? `${e.file} — ${e.sources[k]}` : `${e.file} (${e.parser})`);

  // Additives
  const summed: Record<string, { e: ParsedExtract; v: number }[]> = {};
  for (const e of kept) if (!e.exclusive) for (const [k, val] of Object.entries(e.values)) {
    if (k === "ca") continue;
    values[k] = r2((values[k] ?? 0) + val);
    if (!sources[k]) sources[k] = e.sources[k] ?? e.parser;
    (traces[k] ??= []).push({ src: srcOf(e, k), value: r2(val) });
    (summed[k] ??= []).push({ e, v: val });
  }
  // Poste additionné sur plusieurs pièces : l'origine les nomme toutes, chacune avec sa part. Avant, elle reprenait la
  // seule description de la première (« relevé Wise : Meta 99 517 » affiché pour 1,7 M lus sur deux relevés).
  for (const [k, list] of Object.entries(summed)) if (list.length > 1) sources[k] = summedSource(list.map(({ e, v }) => ({ file: String(e.file ?? e.parser), value: v, how: e.sources[k] })));
  // Exclusives : meilleure priorité par poste.
  const cand: Record<string, { v: number; e: ParsedExtract }[]> = {};
  for (const e of kept) if (e.exclusive) for (const [k, val] of Object.entries(e.values)) if (k !== "ca") (cand[k] ??= []).push({ v: val, e });
  for (const [k, list] of Object.entries(cand)) {
    list.sort((a, b) => (b.e.priority ?? 0) - (a.e.priority ?? 0));
    const top = list[0];
    // Deux rapports Shopify n'ont pas toujours exactement la même définition (ex. brut « AOV over time »
    // vs « Total sales over time » : ~0,6 %) → corroboré jusqu'à 1 %, alerte seulement au-delà de 5 %.
    const tol = Math.max(Math.abs(top.v) * 0.01, 1);
    const others = list.slice(1);
    const divergent = others.filter((o) => Math.abs(o.v - top.v) > tol);
    const major = divergent.some((o) => Math.abs(o.v - top.v) > Math.abs(top.v) * 0.05);
    if (values[k] != null) { // un additif existe aussi : l'agrégat de référence prime, l'additif sert de contrôle
      if (Math.abs(values[k] - top.v) > tol) flags.push({ id: `_xcheck_${k}`, severity: "info", label: `Contrôle « ${labelOf(k)} » : ${fmt(top.v)} ${reporting} (rapport) vs ${fmt(values[k])} ${reporting} (somme des pièces) — le rapport est retenu.` });
    }
    values[k] = r2(top.v); sources[k] = top.e.sources[k] ?? top.e.parser;
    traces[k] = [{ src: srcOf(top.e, k), value: r2(top.v) }, ...others.map((o) => ({ src: `${srcOf(o.e, k)} (contrôle)`, value: r2(o.v) }))];
    confidence[k] = major ? "conflict" : others.length ? "corroborated" : "parsed";
    if (divergent.length) flags.push({ id: `_conflict_${k}`, severity: major ? "warn" : "info", label: `Écart sur « ${labelOf(k)} » : ${fmt(top.v)} (${top.e.file}) vs ${divergent.map((d) => `${fmt(d.v)} (${d.e.file})`).join(", ")} — ${fmt(top.v)} retenu (rapport de référence).` });
  }
  // Trésorerie : un solde n'a de sens que sur TOUS les comptes. Si un relevé du mois n'a pas pu donner le solde de
  // ses comptes, celui des autres relevés n'est pas présenté comme la trésorerie du dossier : il est dit, avec ce qui manque.
  const noBalance = kept.filter((e) => Array.isArray(e.aux?.cashMissing) && (e.aux!.cashMissing as string[]).length && (e.count ?? 0) > 0);
  if (noBalance.length && traces.cash_end?.length && !kept.some((e) => e.exclusive && e.values.cash_end != null)) {
    const known = traces.cash_end.map((t) => `${fmt(t.value)} ${reporting} (${t.src.split(" — ")[0]})`).join(" + ");
    const lacking = [...new Set(noBalance.flatMap((e) => e.aux!.cashMissing as string[]))];
    flags.push({ id: "_cash_partial", severity: "warn", label: `Trésorerie de fin de mois connue sur une partie des comptes seulement : ${known}. Il manque le solde de ${lacking.length} compte(s) : ${lacking.slice(0, 8).join(", ")}${lacking.length > 8 ? "…" : ""}. La trésorerie du mois n'est donc pas chiffrée : donne un solde de référence pour ces comptes (Paramètres shop → Trésorerie), ou mets hors trésorerie ceux qui n'en sont pas (carte de crédit).` });
    for (const k of ["cash_end", "cash_start"]) { delete values[k]; delete sources[k]; delete traces[k]; }
  }
  for (const k of Object.keys(values)) if (!confidence[k]) confidence[k] = "parsed";

  // CA = documents au rôle « revenue ». Pièces additives (facturation type Quaderno) prioritaires ;
  // sinon le meilleur rapport exclusif (Shopify « Total sales over time », « Net sales by order »…).
  const revenueDocs = kept.filter((e) => effRoleOf(e) === "revenue" && typeof e.revenueCandidate === "number");
  const addRev = revenueDocs.filter((e) => !e.exclusive), exRev = revenueDocs.filter((e) => e.exclusive).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  if (addRev.length) {
    values.ca = r2(addRev.reduce((s, e) => s + (e.revenueCandidate ?? 0), 0));
    sources.ca = addRev.map((e) => e.sources.ca ?? e.parser).join(" + ");
    traces.ca = addRev.map((e) => ({ src: srcOf(e, "ca"), value: r2(e.revenueCandidate ?? 0) }));
    confidence.ca = "parsed";
    if (addRev.length > 1) flags.push({ id: "_multi_revenue", severity: "warn", label: `${addRev.length} sources de CA cumulées (${addRev.map((e) => e.parser).join(", ")}) — risque de double comptage. Mets en « réception » celles qui ne sont pas le CA facturé.` });
    if (exRev.length && Math.abs(exRev[0].revenueCandidate! - values.ca) > Math.max(values.ca * 0.02, 1))
      flags.push({ id: "_xcheck_ca", severity: "info", label: `Contrôle CA : ${fmt(values.ca)} (facturation) vs ${fmt(exRev[0].revenueCandidate!)} (${exRev[0].file}).` });
  } else if (exRev.length) {
    const top = exRev[0];
    values.ca = r2(top.revenueCandidate!); sources.ca = top.sources.ca ?? top.parser;
    traces.ca = [{ src: srcOf(top, "ca"), value: values.ca }, ...exRev.slice(1).map((e) => ({ src: `${srcOf(e, "ca")} (contrôle)`, value: r2(e.revenueCandidate!) }))];
    // Deux rapports de la même boutique concordent au demi-pour-cent. Une comptabilité, elle, se compare à 2 % :
    // dates de coupure et écritures de régularisation créent un écart normal avec la caisse ou la boutique.
    const tolOf = (e: ParsedExtract) => (e.aux?.accounting || top.aux?.accounting ? 0.02 : 0.005);
    const div = exRev.slice(1).filter((e) => Math.abs(e.revenueCandidate! - values.ca) > Math.max(Math.abs(values.ca) * tolOf(e), 1));
    confidence.ca = div.length ? "conflict" : exRev.length > 1 ? "corroborated" : "parsed";
    if (div.length) flags.push({ id: "_conflict_ca", severity: "warn", label: `Écart sur le CA : ${fmt(values.ca)} (${top.file}) vs ${div.map((e) => `${fmt(e.revenueCandidate!)} (${e.file})`).join(", ")} — ${fmt(values.ca)} retenu.` });
  }

  // Répartitions : additives → sommées par libellé ; exclusives → la plus prioritaire.
  const breakdowns: Record<string, Breakdown> = {};
  const bkPrio: Record<string, number> = {};
  for (const e of kept) for (const [k, b] of Object.entries(e.breakdowns ?? {})) {
    const cur = breakdowns[k];
    if (!cur) { breakdowns[k] = JSON.parse(JSON.stringify(b)); bkPrio[k] = e.exclusive ? (e.priority ?? 0) : -1; continue; }
    if (!e.exclusive && bkPrio[k] === -1 && !b.columns && !cur.columns) {
      const m: Record<string, number> = {}; for (const r of [...cur.rows, ...b.rows]) m[r.label] = (m[r.label] ?? 0) + r.value;
      cur.rows = Object.entries(m).sort((a, c) => c[1] - a[1]).slice(0, 12).map(([label, value]) => ({ label, value: r2(value) }));
    } else if (e.exclusive && (e.priority ?? 0) > bkPrio[k]) { breakdowns[k] = JSON.parse(JSON.stringify(b)); bkPrio[k] = e.priority ?? 0; }
  }

  // Notes des parsers (une par fichier) + doublons écartés.
  kept.forEach((e, i) => { if (e.note) flags.push({ id: `_note_${e.parser}_${i}`, severity: "info", label: e.note }); });
  if (dropped.length) flags.push({ id: "_dups", severity: "info", label: `Doublon(s) écarté(s) : ${dropped.map((e) => e.file).join(", ")} (même pièce déjà lue).` });
  const und = kept.map((e) => e.aux?.undatedCredits as { n: number; amount: number } | undefined).filter((x): x is { n: number; amount: number } => !!x);
  if (und.length) flags.push({ id: "_undated", severity: "info", label: `${und.reduce((s, x) => s + x.n, 0)} ligne(s) d'avoir logistique sans date (${r2(und.reduce((s, x) => s + x.amount, 0))} ${reporting}) non rattachées à un mois — négligeable.` });
  const questions: string[] = [];

  // Débits bancaires non qualifiés : on NE les range PAS d'office en charges (achats de stock, virements
  // au dirigeant, remboursements d'emprunt… fausseraient le P&L) → on les liste avec la marche à suivre.
  for (const e of kept) {
    const u = e.aux?.unqualifiedDebits as { label: string; value: number }[] | undefined;
    const tot = e.aux?.unqualifiedTotal as number | undefined;
    if (u?.length && tot) {
      const pp = u.find((x) => /paypal/i.test(x.label));
      flags.push({ id: `_unqualified_${e.parser}`, severity: "warn",
        label: `Débits bancaires à qualifier : ${fmt(tot)} ${reporting} non classés — hors charges tant qu'ils ne sont pas qualifiés, donc le résultat peut être SURESTIMÉ. Principaux : ${u.slice(0, 6).map((x) => `${x.label} ${fmt(x.value)}`).join(" · ")}.${pp ? " Les prélèvements PayPal servent souvent à payer Meta/TikTok Ads." : ""}` });
      // Proposition IA (< 90 %, non appliquée) affichée à côté : le conseiller confirme d'un mot.
      const sugg = (label: string) => {
        const l = label.toLowerCase().replace(/\s+/g, " ");
        const p = proposals.find((x) => x.match && x.confidence >= 0.3 && l.includes(x.match));
        return p ? ` (IA : ${CAT_FR[p.category] ?? p.category} ? ${Math.round(p.confidence * 100)} %)` : "";
      };
      const hasSugg = u.slice(0, 8).some((x) => sugg(x.label));
      questions.push(`Débits bancaires à qualifier (${fmt(tot)} ${reporting}) : ${u.slice(0, 8).map((x) => `${x.label} ${fmt(x.value)}${sugg(x.label)}`).join(", ")}. ${hasSugg ? "Valide ou corrige les propositions dans « Contreparties », ou d" : "D"}is ce que c'est, en une phrase (ex. « PayPal = pub Meta, Hanayaka = achats de stock, BP Rives de Paris = emprunt, Zaoui = rémunération dirigeant ») — ce sera mémorisé comme règle pour tous les mois.`);
    }
  }
  return { values, sources, traces, confidence, flags, breakdowns, kept, revenueDocs, effRoleOf, questions };
}

// 2) BRANCHEMENT de l'onboarding (Paramètres shop) — ce que les exports ne contiennent pas.
export function applyCostParams(m: Merged, cp: CostParams | null | undefined, reporting: string): void {
  // COGS : lignes de vente sans coût Shopify → complétées par le coût de revient SKU (1 unité / ligne).
  const cogsEx = m.kept.find((e) => e.aux?.cogsZeroLines);
  const zero = (cogsEx?.aux?.cogsZeroLines ?? {}) as Record<string, number>;
  if (cogsEx) {
    m.cogsMissing = Object.values(zero).reduce((s, x) => s + x, 0);
    m.cogsMissingProducts = Object.entries(zero).map(([title, lines]) => ({ title, lines })).sort((a, b) => b.lines - a.lines);
  }
  if (cogsEx && m.values.cogs != null && Object.keys(zero).length) {
    let remaining: Record<string, number> = { ...zero };
    // 1) Coût de revient SKU saisi par l'équipe (onboarding) — prime.
    if (cp?.sku_costs?.length) {
      const costByName = new Map<string, number>();
      for (const s of cp.sku_costs) { const n = norm(s.name ?? s.sku ?? ""); if (n && typeof s.product_cost === "number" && s.product_cost > 0 && !costByName.has(n)) costByName.set(n, s.product_cost); }
      let add = 0, lines = 0; const left: Record<string, number> = {};
      for (const [title, count] of Object.entries(remaining)) {
        const c = costByName.get(norm(title));
        if (c != null) { add += c * count; lines += count; } else left[title] = count;
      }
      remaining = left;
      if (add > 0) {
        m.values.cogs = r2(m.values.cogs + add);
        (m.traces.cogs ??= []).push({ src: `complément coûts SKU (onboarding) : ${lines} ligne(s) sans coût Shopify × coût de revient, 1 unité par ligne (estimation)`, value: r2(add) });
        m.sources.cogs = `${m.sources.cogs ?? ""} + complément coûts SKU onboarding (${lines} ligne(s))`;
        m.confidence.cogs = "estimated";
      }
    }
    // 2) Coût OBSERVÉ du même produit sur ses autres ventes (variante, sinon produit) — estimation signalée.
    const obs = (cogsEx.aux?.cogsObserved ?? {}) as Record<string, number>;
    const zv = (cogsEx.aux?.cogsZeroVariants ?? {}) as Record<string, number>;
    let addO = 0, linesO = 0; const byTitle: { title: string; value: number }[] = [];
    const left: Record<string, number> = {};
    for (const [title, count] of Object.entries(remaining)) {
      let n = count, v = 0;
      const vars = Object.entries(zv).filter(([k]) => k.slice(0, k.lastIndexOf("§")) === title);
      for (const [k, c] of vars) { const u = obs[k] ?? obs[title]; if (u > 0) { v += u * c; n -= c; } }
      if (!vars.length && obs[title] > 0) { v += obs[title] * count; n = 0; }
      if (v > 0) { addO += v; linesO += count - n; byTitle.push({ title, value: v }); }
      if (n > 0) left[title] = n;
    }
    remaining = left;
    if (addO > 0) {
      m.values.cogs = r2(m.values.cogs + addO);
      (m.traces.cogs ??= []).push({ src: `coût observé du même produit (médiane de ses autres ventes avec coût, par variante sinon par produit) : ${linesO} ligne(s) sans coût Shopify, 1 unité par ligne (estimation)`, value: r2(addO) });
      m.sources.cogs = `${m.sources.cogs ?? ""} + coût observé du même produit (${linesO} ligne(s))`;
      m.confidence.cogs = "estimated";
      const top = byTitle.sort((a, b) => b.value - a.value).slice(0, 5).map((x) => x.title).join(", ");
      m.flags.push({ id: "_cogs_observed", severity: "warn", label: `COGS : ${linesO} ligne(s) vendues sans coût dans Shopify, complétées par le coût du même produit sur ses autres ventes (+${fmt(addO)} ${reporting}, estimation). Renseigne le coût dans Shopify pour : ${top}${byTitle.length > 5 ? "…" : ""}.` });
    }
    // Réponse structurée (A2) : produits vendus encore sans coût → saisie directe dans le cockpit.
    m.cogsMissingProducts = Object.entries(remaining).map(([title, lines]) => ({ title, lines })).sort((a, b) => b.lines - a.lines);
    m.cogsMissing = Object.values(remaining).reduce((s, x) => s + x, 0);
    if (m.cogsMissing) m.flags.push({ id: "_cogs_gap", severity: "warn", label: `COGS : ${m.cogsMissing} ligne(s) de vente sans coût ni dans Shopify, ni dans tes coûts SKU, ni sur d'autres ventes du produit — COGS encore sous-estimé. Complète « Coûts de revient par SKU » (Paramètres shop).` });
  }
  if (!cp) return;
  // Logistique : facture 3PL = fait ; sinon paramètre pick & pack × commandes = hypothèse.
  const pp = cp.fulfillment?.pick_pack_per_order;
  if (typeof pp === "number" && pp > 0 && m.values.orders) {
    if (m.values.shipping_cost == null) {
      m.values.shipping_cost = r2(pp * m.values.orders);
      m.sources.shipping_cost = `hypothèse : ${pp} ${reporting}/commande (onboarding) × ${m.values.orders} commandes`;
      m.traces.shipping_cost = [{ src: m.sources.shipping_cost, value: m.values.shipping_cost }];
      m.confidence.shipping_cost = "estimated";
      m.flags.push({ id: "_shipping_param", severity: "info", label: `Logistique estimée depuis ton paramètre onboarding (${pp} ${reporting}/commande) — ajoute les factures du 3PL pour le montant réel.` });
    } else {
      const real = m.values.shipping_cost / m.values.orders;
      m.flags.push({ id: "_shipping_check", severity: Math.abs(real - pp) / pp > 0.2 ? "warn" : "info",
        label: `Logistique réelle : ${real.toFixed(2)} ${reporting}/commande (factures) vs ${pp} ${reporting}/commande (paramètre onboarding)${Math.abs(real - pp) / pp > 0.2 ? " — écart > 20 %, mets à jour le paramètre" : ""}.` });
    }
  }
}

// 2b) MOIS INCOMPLET côté logistique : les factures 3PL arrivent par quinzaine ; si la dernière facture
// fournie s'arrête avant la fin du mois, le reste est ESTIMÉ au rythme observé (hypothèse signalée),
// au lieu d'un sous-comptage silencieux. La facture suivante remplace l'estimation.
export function completeLogistics(m: Merged, period: string, reporting: string): void {
  const inv = m.kept.filter((e) => e.parser === "bigblue_invoice" && typeof e.aux?.coveredTo === "string");
  if (!inv.length || m.values.shipping_cost == null || m.confidence.shipping_cost === "estimated" || m.confidence.shipping_cost === "manual") return;
  const to = inv.map((e) => e.aux!.coveredTo as string).sort().pop()!;
  if (to.slice(0, 7) !== period.slice(0, 7)) return;
  const [y, mo] = period.slice(0, 7).split("-").map(Number);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate(), covered = Number(to.slice(8, 10));
  if (covered >= days - 3 || covered < 5) return;
  const real = m.values.shipping_cost, add = r2(real / covered * (days - covered));
  m.values.shipping_cost = r2(real + add);
  (m.traces.shipping_cost ??= []).push({ src: `estimation du ${covered + 1} au ${days} : rythme des factures reçues (${fmt(real / covered)} ${reporting}/jour) — pas encore de facture`, value: add });
  m.sources.shipping_cost = `${m.sources.shipping_cost ?? ""} + estimation fin de mois`;
  m.confidence.shipping_cost = "estimated";
  m.flags.push({ id: "_logistics_partial", severity: "warn", label: `Logistique : les factures reçues s'arrêtent au ${to.slice(8, 10)}/${to.slice(5, 7)} — le reste du mois est estimé (+${fmt(add)} ${reporting}, au rythme observé). Ajoute la facture suivante du 3PL pour le montant réel.` });
}

// FRAIS DE PAIEMENT (CM2, doctrine) quand AUCUNE source ne les donne : estimés depuis les encaissements du mois
// par prestataire (relevé bancaire, périmètre de trésorerie). Journal brut (Stripe/Shopify Payments) : brut × taux
// + part fixe × transactions. Versements NETS (Klarna, Scalapay, PayPal…) : brut reconstitué = net / (1 − taux −
// part fixe / panier moyen). Tarif du contrat si le conseiller l'a donné, sinon tarif standard (hypothèse signalée).
export function estimatePaymentFees(m: Merged, reporting: string, custom?: Record<string, PspRate> | null): void {
  if (m.values.payment_fees != null) return;
  const inflows: Record<string, { gross: number; net: number; n: number }> = {};
  for (const e of m.kept) for (const [k, x] of Object.entries((e.aux?.pspInflows ?? {}) as Record<string, { gross: number; net: number; n: number }>)) {
    const t = (inflows[k] ??= { gross: 0, net: 0, n: 0 }); t.gross += x.gross; t.net += x.net; t.n += x.n;
  }
  // Shopify Payments : le rapport Shopify donne le volume BRUT et le nombre de transactions → base plus sûre que ses
  // versements (qui peuvent arriver sur un compte absent des relevés).
  const spx = m.kept.find((e) => typeof e.aux?.shopifyPaymentsGross === "number");
  if (spx) inflows["Shopify Payments"] = { gross: spx.aux!.shopifyPaymentsGross as number, net: 0, n: Number(spx.aux!.shopifyPaymentsTx) || 0 };
  if (!Object.keys(inflows).length) return;
  const ca = m.values.ca, orders = m.values.orders;
  const aov = ca && orders && ca > 0 && orders > 0 ? ca / orders : null;
  const lc = new Map(Object.entries(custom ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const rows: { label: string; value: number }[] = []; const traces: Trace[] = [];
  const std: string[] = [], unknownPsp: string[] = [];
  let total = 0;
  for (const [psp, x] of Object.entries(inflows).sort((a, b) => (b[1].gross + b[1].net) - (a[1].gross + a[1].net))) {
    const own = lc.get(psp.toLowerCase());
    const rate = own ?? PSP_DEFAULT_RATES[psp];
    if (!rate || !(rate.pct >= 0)) { unknownPsp.push(psp); continue; }
    if (!own) std.push(psp);
    const p = rate.pct / 100, f = rate.fixed ?? 0;
    let fee = x.gross * p + f * (x.gross > 0 ? x.n : 0);
    if (x.net > 0) { const denom = 1 - p - (aov ? f / aov : 0); if (denom > 0.5) fee += x.net / denom - x.net; }
    fee = r2(fee); if (!(fee > 0)) continue;
    total += fee; rows.push({ label: psp, value: fee });
    const basis = [x.gross > 0 ? `${fmt(x.gross)} ${reporting} payés (brut, ${x.n} transactions)` : "", x.net > 0 ? `${fmt(x.net)} ${reporting} versés (net)` : ""].filter(Boolean).join(" + ");
    traces.push({ src: `${psp} : ${basis} × ${rate.pct.toLocaleString("fr-FR")} %${f ? ` + ${f.toLocaleString("fr-FR")} ${reporting}/transaction` : ""} — ${own ? "tarif du contrat" : "tarif standard (hypothèse)"}`, value: fee });
  }
  if (!(total > 0)) {
    // Viva.com, myPOS : tarifs négociés, aucun tarif standard à supposer. Le dire, plutôt que des frais absents sans un mot.
    if (unknownPsp.length) m.flags.push({ id: "_psp_fees", severity: "warn", label: `Frais de paiement non comptés : aucun tarif connu pour ${unknownPsp.join(", ")}. Dépose le relevé du terminal, ou donne le tarif du contrat dans le chat du dossier.` });
    return;
  }
  m.values.payment_fees = r2(total);
  m.traces.payment_fees = traces;
  m.sources.payment_fees = `encaissements du mois par prestataire × ${std.length ? "tarifs standards (hypothèse)" : "tarifs du contrat"}`;
  if (std.length) m.confidence.payment_fees = "estimated";
  m.breakdowns.payment_fees_by_psp = { label: "Frais de paiement par prestataire (estimés)", rows: rows.sort((a, b) => b.value - a.value) };
  const pctCa = ca && ca > 0 ? ` (${(total / ca * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % du CA)` : "";
  m.flags.push({ id: "_psp_fees", severity: std.length ? "warn" : "info",
    label: `Frais de paiement ${std.length ? "estimés" : "calculés"} : ${fmt(total)} ${reporting}${pctCa} — ${rows.map((r) => `${r.label} ${fmt(r.value)}`).join(" · ")}.` +
      (std.length ? ` Aucun relevé des prestataires : tarifs standards utilisés pour ${std.join(", ")}. Donne les tarifs réels de tes contrats dans le chat du dossier pour un chiffre exact.` : "") +
      (unknownPsp.length ? ` Prestataire(s) sans tarif connu, non comptés : ${unknownPsp.join(", ")}.` : "") });
  if (std.length) m.questions.push(`Quels sont tes tarifs réels par prestataire de paiement (${std.join(", ")}) ? Ex. « Klarna 3,29 % + 0,35 € ».`);
}

// RETOURS PAR PRODUIT : articles retournés (3PL) face aux lignes vendues du mois (Shopify) → où se concentrent les
// retours (taille, qualité, description). Répartition pour la page « Produits & retours ».
export function returnsByProduct(m: Merged): void {
  const ret = m.kept.find((e) => e.aux?.returnsByProduct)?.aux?.returnsByProduct as Record<string, number> | undefined;
  const sold = m.kept.find((e) => e.aux?.soldByProduct)?.aux?.soldByProduct as Record<string, number> | undefined;
  if (!ret || !Object.keys(ret).length) return;
  const rows = Object.entries(ret).map(([label, r]) => {
    const s = sold?.[label] ?? 0;
    return { label, value: r, values: { returned: r, ...(s ? { sold: s, rate: r2(Math.min(100, (r / s) * 100)) } : {}) } };
  }).sort((a, b) => b.value - a.value).slice(0, 12);
  m.breakdowns.returns_by_product = { label: "Retours par produit (3PL) face aux ventes du mois", rows,
    columns: [{ key: "sold", label: "Vendus", unit: "" }, { key: "returned", label: "Retournés", unit: "", sort: true }, { key: "rate", label: "Taux de retour", unit: "%", emphasis: true }] };
}

// STOCK PAR PRODUIT (doctrine §7) : « combien de jours de vente devant moi ? » produit par produit, au rythme du mois
// (stock de fin de mois Shopify ÷ ventes du mois) — jamais un montant global. Alertes : rupture proche sur un
// best-seller (budget pub brûlé si les campagnes tournent) ; stock dormant (cash gelé).
export function stockByProduct(m: Merged, period: string, reporting: string): void {
  const stock = m.kept.find((e) => e.aux?.stockByProduct)?.aux?.stockByProduct as Record<string, { units: number; value: number }> | undefined;
  const sold = m.kept.find((e) => e.aux?.soldByProduct)?.aux?.soldByProduct as Record<string, number> | undefined;
  if (!stock || !sold || !Object.keys(stock).length) return;
  const [y, mo] = period.slice(0, 7).split("-").map(Number);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  const rows = Object.entries(stock).filter(([, s]) => s.units > 0).map(([label, s]) => {
    const v = sold[label] ?? 0, d = v > 0 ? Math.round(s.units / (v / days)) : null;
    return { label, value: r2(s.value), values: { stock_units: s.units, sold: v, ...(d != null ? { days: d } : {}), stock_value: r2(s.value) } };
  }).filter((r) => r.values.stock_units > 0).sort((a, b) => b.value - a.value);
  if (!rows.length) return;
  m.breakdowns.stock_days_by_product = { label: "Jours de vente devant toi, par produit (au rythme du mois)", rows: rows.slice(0, 15),
    columns: [{ key: "stock_units", label: "En stock", unit: "" }, { key: "sold", label: "Vendus ce mois", unit: "" }, { key: "days", label: "Jours de stock", unit: "j", emphasis: true }, { key: "stock_value", label: "Valeur", unit: "CUR", sort: true }] };
  // Best-sellers = les 5 produits les plus vendus du mois.
  const best = Object.entries(sold).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);
  const tight = best.map((k) => ({ k, d: stock[k] ? Math.round(stock[k].units / ((sold[k] || 1) / days)) : 0 })).filter((x) => x.d < 14);
  if (tight.length) m.flags.push({ id: "_stock_rupture", severity: "warn",
    label: `Rupture proche sur ${tight.length > 1 ? "des best-sellers" : "un best-seller"} : ${tight.map((x) => `${x.k} (${x.d} j de vente en stock)`).join(", ")} — réappro à lancer, ou pub à freiner sur ces produits pour ne pas payer des clics sans stock.` });
  const dormant = rows.filter((r) => !r.values.sold && r.value > 0);
  const dVal = dormant.reduce((s, r) => s + r.value, 0);
  if (dVal >= 1000) m.flags.push({ id: "_stock_dormant", severity: "info",
    label: `Stock dormant : ${fmt(dVal)} ${reporting} sur ${dormant.length} produit(s) sans aucune vente ce mois (${dormant.slice(0, 3).map((r) => r.label).join(", ")}${dormant.length > 3 ? "…" : ""}) — cash gelé : déstockage, bundle ou mise en avant.` });
}

// COHORTES → réachat et marge à 60 jours (doctrine §4.3–4.5) : dernière cohorte dont la fenêtre de 60 jours est
// complète (≥ 100 clients). Répartition « cohortes » pour la page Acquisition ; lignes du catalogue pour les points.
export function cohortMetrics(m: Merged): void {
  const rows = m.kept.find((e) => Array.isArray(e.aux?.cohorts))?.aux?.cohorts as { month: string; customers: number; n60: number; repeat60: number; orders60: number; n90: number; repeat90: number }[] | undefined;
  if (!rows?.length) return;
  const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const lab = (ym: string) => `${MOIS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
  m.breakdowns.cohorts = { label: "Cohortes : réachat des clients acquis chaque mois (hors échanges de taille)",
    rows: rows.map((r) => ({ label: lab(r.month), value: r.repeat60, values: { customers: r.customers, ...(r.n60 >= 50 && r.n60 >= r.customers * 0.9 ? { repeat60: r.repeat60, orders60: r.orders60 } : {}), ...(r.n90 >= 50 && r.n90 >= r.customers * 0.9 ? { repeat90: r.repeat90 } : {}) } })), // fenêtre complète seulement
    columns: [{ key: "customers", label: "Nouveaux clients", unit: "" }, { key: "repeat60", label: "Réachat à 60 j", unit: "%", emphasis: true }, { key: "orders60", label: "Commandes / client à 60 j", unit: "" }, { key: "repeat90", label: "Réachat à 90 j", unit: "%" }] };
  const last = [...rows].reverse().find((r) => r.n60 >= 100 && r.n60 >= r.customers * 0.9);
  if (!last) return;
  m.values.repeat_60d = last.repeat60; m.values.orders_60d = last.orders60;
  m.sources.repeat_60d = m.sources.orders_60d = `cohorte de ${lab(last.month)} (${last.n60} nouveaux clients), commandes du 3PL, hors échanges de taille`;
}

// PUB EN ENGAGEMENT (doctrine) : la dépense des plateformes du mois (Triple Whale, gestionnaires de pub) remplace
// les PAIEMENTS vus en banque (paliers, recharges PayPal, décalages). Les paiements restent la base de la trésorerie.
// cv : valeur attribuée par plateforme (outil d'attribution) — sert à la marge par canal, jamais au CA.
export interface AdsSpend { platforms: Record<string, number>; source: string; cv?: Record<string, number> }
export function applyAdsSpend(m: Merged, spend: AdsSpend | null | undefined, reporting: string): void {
  const entries = Object.entries(spend?.platforms ?? {}).filter(([, v]) => typeof v === "number" && isFinite(v) && v >= 0);
  if (!spend || !entries.length) return;
  const total = r2(entries.reduce((s, [, v]) => s + v, 0));
  const paid = m.values.ads_total;
  const plat = (re: RegExp) => entries.filter(([k]) => re.test(k)).reduce((s, [, v]) => s + v, 0);
  m.values.ads_total = total;
  m.sources.ads_total = `dépense des plateformes du mois (${spend.source}) : ${entries.map(([k, v]) => `${k} ${fmt(v)}`).join(" + ")}`;
  m.traces.ads_total = [{ src: m.sources.ads_total, value: total }, ...(paid != null ? [{ src: `paiements vus en banque (remplacés : base trésorerie)`, value: paid }] : [])];
  delete m.confidence.ads_total;
  const meta = plat(/meta|facebook|instagram/i), google = plat(/google/i);
  if (meta > 0) { m.values.ads_meta = r2(meta); m.sources.ads_meta = `dépense Meta du mois (${spend.source})`; }
  if (google > 0) { m.values.ads_google = r2(google); m.sources.ads_google = `dépense Google du mois (${spend.source})`; }
  m.breakdowns.ads_by_platform = { label: `Dépense pub par plateforme (${spend.source})`, rows: entries.map(([label, value]) => ({ label, value: r2(value) })).sort((a, b) => b.value - a.value) };
  m.flags.push({ id: "_ads_engagement", severity: "info", label: `Pub en engagement : ${fmt(total)} ${reporting} dépensés sur les plateformes (${spend.source})` +
    (paid != null ? ` vs ${fmt(paid)} ${reporting} payés en banque ce mois (écart ${paid - total >= 0 ? "+" : ""}${fmt(paid - total)} : paliers de facturation, recharges, solde PayPal).` : ".") });
}

// MARGE PAR CANAL (doctrine §8.2) : un blended correct peut cacher un canal qui perd. Les outils d'attribution
// comptent une même vente sur plusieurs plateformes (Σ valeur attribuée > ventes réelles) → le CA NET du mois est
// réparti au prorata de la valeur attribuée (hypothèse affichée), × taux de CM2 du shop, − dépense du canal.
// La somme des canaux retombe sur la CM3 du mois.
export function channelMargin(m: Merged, spend: AdsSpend | null | undefined, reporting: string): void {
  const cv = Object.entries(spend?.cv ?? {}).filter(([, v]) => typeof v === "number" && v > 0);
  const v = m.values;
  if (!spend || !cv.length || v.ca == null || v.cogs == null || v.shipping_cost == null) return;
  const cm2Rate = (v.ca - v.cogs - v.shipping_cost - (v.payment_fees ?? 0)) / v.ca;
  const totCv = cv.reduce((s, [, x]) => s + x, 0);
  const names = [...new Set([...cv.map(([k]) => k), ...Object.keys(spend.platforms ?? {})])];
  const rows = names.map((label) => {
    const c = spend.cv?.[label] ?? 0, sp = spend.platforms?.[label] ?? 0;
    const rev = v.ca! * (c / totCv), margin = rev * cm2Rate - sp;
    return { label, value: r2(margin), values: { spend: r2(sp), share: r2((c / totCv) * 100), revenue: r2(rev), margin: r2(margin), ...(sp > 0 ? { roas_tool: r2(c / sp) } : {}) } };
  }).sort((a, b) => a.value - b.value);
  m.breakdowns.channel_margin = { label: `Marge après pub par canal (CA net réparti au prorata de la valeur attribuée — ${spend.source})`, rows,
    columns: [{ key: "spend", label: "Dépense", unit: "CUR" }, { key: "share", label: "Part des ventes attribuées", unit: "%" }, { key: "revenue", label: "CA net réparti", unit: "CUR" },
      { key: "margin", label: "Marge après pub", unit: "CUR", emphasis: true, sort: true }, { key: "roas_tool", label: "ROAS de l'outil", unit: "x" }] };
  const losing = rows.filter((r) => r.value < 0 && r.values.spend > 0);
  m.flags.push({ id: "_channel_margin", severity: losing.length ? "warn" : "info",
    label: losing.length
      ? `Canal qui perd de l'argent ce mois : ${losing.map((r) => `${r.label} ${fmt(r.value)} ${reporting} après pub (dépense ${fmt(r.values.spend)}, ${r.values.share.toLocaleString("fr-FR")} % des ventes attribuées)`).join(" · ")} — le blended le masque. Hypothèse : CA net réparti au prorata de la valeur attribuée par ${spend.source} (qui compte une vente plusieurs fois).`
      : `Tous les canaux payés dégagent de la marge après pub ce mois (répartition au prorata de la valeur attribuée par ${spend.source}).` });
}

// COMPOSANTES ≤ TOTAL : une valeur lue par l'IA qui dépasse le total du même mois vient d'une autre période
// (cumul, capture non datée) → écartée et signalée. Le total fait foi quand il vient d'une source déterministe.
const COMPONENTS: [string, string, string][] = [["ads_meta", "ads_total", "pub Meta"], ["ads_google", "ads_total", "pub Google"],
  ["new_customers", "orders", "nouveaux clients"], ["refunds", "gross_sales", "retours"]];
export function guardComponents(llm: { file: string; values: Record<string, number> }[], values: Record<string, number>, flags: Flag[], reporting: string): void {
  for (const x of llm) for (const [part, total, label] of COMPONENTS) {
    const v = x.values[part], t = values[total] ?? x.values[total];
    if (typeof v !== "number" || typeof t !== "number" || !(t > 0) || v <= t * 1.05) continue;
    delete x.values[part];
    flags.push({ id: "_llm_period", severity: "warn", label: `« ${x.file} » : ${label} ${fmt(v)} ignoré(e) — supérieur(e) au total du mois (${fmt(t)}${total === "orders" ? " commandes" : ` ${reporting}`}) : la pièce couvre sans doute une autre période (cumul, capture sans date).` });
  }
  // Un indicateur de trafic lu dans une pièce qui a été écartée pour cette raison n'est pas plus fiable.
  for (const x of llm) if (flags.some((f) => f.id === "_llm_period" && f.label.startsWith(`« ${x.file} »`))) for (const k of ["sessions", "add_to_carts"]) delete x.values[k];
}

// PORT FACTURÉ AUX CLIENTS : c'est la recette de la livraison. Le CA reste les ventes nettes Shopify (validé
// au centime) ; le port facturé vient donc en DÉDUCTION du coût logistique (CM2) — sinon la livraison est
// comptée en coût sans sa recette et la marge est sous-estimée. Appliqué APRÈS l'estimation de fin de mois
// (le port facturé couvre déjà le mois entier).
export function netShippingBilled(m: Merged, reporting: string): void {
  const billed = m.values.shipping_billed;
  delete m.values.shipping_billed; delete m.sources.shipping_billed; delete m.traces.shipping_billed; delete m.confidence.shipping_billed;
  if (billed == null || !(billed > 0) || m.values.shipping_cost == null) return;
  const gross = m.values.shipping_cost;
  m.values.shipping_cost = r2(gross - billed);
  (m.traces.shipping_cost ??= [{ src: m.sources.shipping_cost ?? "logistique", value: gross }]).push({ src: "port facturé aux clients (Shopify « Shipping charges ») — déduit", value: -r2(billed) });
  m.sources.shipping_cost = `${m.sources.shipping_cost ?? ""} − port facturé aux clients ${fmt(billed)} ${reporting}`;
  m.flags.push({ id: "_shipping_billed", severity: "info", label: `Logistique nette du port facturé aux clients : ${fmt(gross)} − ${fmt(billed)} = ${fmt(m.values.shipping_cost)} ${reporting}.` });
}

// 3) FINALISATION : fusion IA (ne comble que les trous), calcul, flags, tri des absences.
export interface FinalizeInput {
  tpl: Catalog; activity: string; currency: string; period: string; entity: string | null;
  merged: Merged; llmExtracts: FileExtract[]; factor: Record<string, number>; fxSource: string;
  /** Jour du cours BCE retenu pour le mois (absent : taux de secours). */
  fxDay?: string;
  skipped: { name: string; reason: string }[];
  duplicates?: { file: string; same_as: string }[];
  expectedBreakdowns?: { key: string; label: string }[];
  establishment?: EstablishmentParams | null;
}
// Caisses et logiciel hôtelier connectés en direct : leurs chiffres sont ceux d'un rapport de ventes (nature « pos »).
const POS_CONNECTORS = /^(foodics|eats365|loyverse|vendus|invoicexpress|cloudbeds)_api$/;
export function finalize(inp: FinalizeInput): { data: Record<string, unknown>; missing: string[]; blocking: string[] } {
  const { tpl, currency, merged: m } = inp;
  const lines = inputLines(tpl);
  const labelOf = (id: string) => tpl.lines.find((l) => l.id === id)?.label ?? id;
  // Postes en devise : unité « CUR » (ou un code de devise). Une unité vide est un NOMBRE (commandes, unités, clients,
  // sessions, couverts) : il ne se convertit pas. Avant le 30 déc. 2026, une unité vide passait pour un montant, et les
  // commandes lues dans un compte de résultat en dollars étaient multipliées par le cours du dollar.
  const isMoneyUnit = (u: string | null | undefined) => u == null || u.trim() === "CUR" || /^[A-Z]{3}$/.test(u.trim());
  const monetaryIds = new Set(lines.filter((l) => isMoneyUnit(l.unit)).map((l) => l.id));
  // Secteur doté d'une table « poste → sources » (restauration) : ce que les lecteurs déterministes ont lu (relevés
  // bancaires) devient UNE source parmi les autres — la banque ne prime plus sur l'inventaire ou le journal de paie.
  // Une correction du conseiller (confiance « manual ») reste au-dessus de tout.
  const table = lineSources(inp.activity);
  const det: FileExtract[] = [];
  if (table) {
    // Une caisse connectée en direct est un RAPPORT DE CAISSE, pas un relevé bancaire : ses chiffres gardent leur
    // nature dans l'arbitrage (ils font foi pour les ventes, devant la comptabilité et la banque). Un SAF-T déposé
    // (fichier de ventes portugais, lu ligne à ligne) est de la même nature, après une caisse connectée.
    const isSaft = (e: ParsedExtract) => e.parser === SAFT_PARSER;
    const posConn = m.kept.filter((e) => isSaft(e) || (e.aux?.connector && !e.aux?.accounting && POS_CONNECTORS.test(e.parser)))
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    const posOf = (k: string, v: number) => posConn.find((e) => { const x = k === "ca" ? e.revenueCandidate : e.values[k]; return typeof x === "number" && Math.abs(x - v) <= 0.005; });
    const vals: Record<string, number> = {}, srcs: Record<string, string> = {};
    const pos = new Map<ParsedExtract, { values: Record<string, number>; sources: Record<string, string> }>();
    for (const [k, v] of Object.entries(m.values)) {
      if (!table[k]) continue;
      if (m.confidence[k] !== "manual") {
        const owner = posOf(k, v);
        const into = owner ? (pos.get(owner) ?? pos.set(owner, { values: {}, sources: {} }).get(owner)!) : { values: vals, sources: srcs };
        into.values[k] = v; if (m.sources[k]) into.sources[k] = m.sources[k];
      }
      else if (m.replaced?.[k]) { vals[k] = m.replaced[k].value; if (m.replaced[k].source) srcs[k] = m.replaced[k].source; }
    }
    for (const [e, x] of pos) det.push({ file: String(e.file ?? e.parser).split(" · ")[0], type: "sales_export", kind: "pos", currency, values: x.values, sources: x.sources, by: isSaft(e) ? "code" : "connecteur" });
    // SAF-T à côté d'une caisse connectée : ses montants restent visibles en contrôle dans l'Audit (même nature : une
    // lecture confirmée, pas un recoupement par une source indépendante).
    for (const e of posConn.filter((x) => isSaft(x) && typeof x.revenueCandidate === "number")) {
      const seen = pos.get(e)?.values ?? {}, all: Record<string, number> = { ...e.values, ca: e.revenueCandidate! };
      const rest = Object.entries(all).filter(([k]) => table[k] && seen[k] == null && [...pos.values()].some((x) => x.values[k] != null));
      if (rest.length) det.push({ file: String(e.file ?? e.parser), type: "sales_export", kind: "pos", currency, values: Object.fromEntries(rest), sources: Object.fromEntries(rest.map(([k]) => [k, e.sources[k] ?? ""])), by: "code" });
    }
    const bankDocs = m.kept.filter((e) => !posConn.includes(e));
    const bankFiles = [...new Set(bankDocs.map((e) => e.file).filter(Boolean))].join(" + ") || "relevé bancaire";
    if (Object.keys(vals).length) det.push({ file: bankFiles, type: "bank_statement", kind: "bank", currency, values: vals, sources: srcs,
      by: bankDocs.length && bankDocs.every((e) => e.aux?.connector) ? "connecteur" : "code" });
  }
  const recLLM = reconcile([...det, ...inp.llmExtracts], labelOf, { factor: inp.factor, monetaryIds, reporting: currency, activity: inp.activity });
  const multi = (k: string) => (recLLM.candidates[k]?.length ?? 0) >= 2; // poste vu par plusieurs documents
  const fromRec = (k: string) => !!table?.[k] && m.confidence[k] !== "manual" && multi(k);
  for (const ex of inp.llmExtracts) for (const [k, val] of Object.entries(ex.values)) {
    if (m.values[k] != null || multi(k)) continue;
    (m.traces[k] ??= []).push({ src: ex.sources?.[k] ? `${ex.file} — ${ex.sources[k]}` : `${ex.file} (IA)`, value: val });
  }
  // Postes vus par plusieurs documents : la trace liste chaque valeur candidate, retenue ou gardée en contrôle.
  for (const [k, list] of Object.entries(recLLM.candidates)) {
    if (!multi(k) && !(m.confidence[k] === "manual" && table?.[k])) continue;
    if (m.values[k] != null && !fromRec(k) && !(m.confidence[k] === "manual" && table?.[k])) continue;
    const tr = list.map((c) => ({ src: `${c.file}${c.loc ? ` — ${c.loc}` : ""}${c.retained ? (c.summed ? " (additionné)" : "") : " (contrôle)"}`, value: c.value }));
    m.traces[k] = m.confidence[k] === "manual" ? [...(m.traces[k] ?? []).filter((t) => !/\(remplacé\)$/.test(t.src)), ...tr.map((t) => ({ ...t, src: `${t.src.replace(/ \(contrôle\)$/, "")} (remplacé)` }))] : tr;
  }
  const values: Record<string, number> = { ...recLLM.values }, sources: Record<string, string> = { ...recLLM.sources };
  const confidence: Record<string, string> = { ...recLLM.confidence };
  // Qui a lu chaque chiffre (audit C33) : l'IA, le code, un connecteur, ou une saisie du conseiller.
  const origin: Record<string, ReadBy | "saisie"> = { ...recLLM.origin };
  const keptBy = (k: string): ReadBy => {
    const docs = m.kept.filter((e) => (k === "ca" ? m.revenueDocs.includes(e) : typeof e.values[k] === "number"));
    return docs.length && docs.every((e) => e.aux?.connector) ? "connecteur" : "code";
  };
  for (const k of Object.keys(m.values)) {
    if (fromRec(k)) continue; // arbitré par nature de document (la source déterministe y figure déjà comme candidate)
    values[k] = m.values[k]; if (m.sources[k]) sources[k] = m.sources[k]; if (m.confidence[k]) confidence[k] = m.confidence[k];
    origin[k] = m.confidence[k] === "manual" ? "saisie" : keptBy(k);
  }
  for (const k of Object.keys(values)) if (confidence[k] === "manual") origin[k] = "saisie";
  // Restauration : places, effectif et loyer du bail sont stables — repris de l'onboarding si le mois ne les documente pas.
  for (const f of establishmentFallbacks(values, inp.establishment)) {
    const src = f.source ?? ESTABLISHMENT_SOURCE;
    values[f.id] = f.value; sources[f.id] = src; confidence[f.id] = f.estimated ? "estimated" : "manual"; origin[f.id] = "saisie";
    (m.traces[f.id] ??= []).push({ src, value: f.value });
  }

  const built = buildStandardized(tpl, values, sources, currency, m.traces);
  const data = built.data as { sections: { rows: Record<string, unknown>[] }[]; flags: unknown[]; meta?: Record<string, unknown>; breakdowns?: unknown };
  for (const sec of data.sections) for (const row of sec.rows) {
    const id = row.id as string;
    const c = confidence[id]; if (c) row.confidence = c;
    const o = origin[id]; if (o && row.value != null) row.origin = o;
    // Lecture de l'IA confirmée par une autre pièce qui donne le même montant (même si elle est de même nature).
    if (o === "ia" && (recLLM.agree[id] ?? 0) > 0) row.read_twice = true;
    // Estimation confirmée par le conseiller : notée, tant que l'estimation donne toujours le même montant.
    const ok = m.confirmed?.[id];
    if (ok && c === "estimated" && typeof row.value === "number" && Math.abs(row.value - ok.value) <= Math.max(0.005, Math.abs(ok.value) * 1e-6))
      row.estimate_confirmed = { ...(ok.by ? { by: ok.by } : {}), ...(ok.at ? { at: ok.at } : {}) };
    // Audit : valeurs candidates, raison du choix, et valeur que le moteur retiendrait seul (si le conseiller a tranché).
    if (multi(id) || (c === "manual" && recLLM.candidates[id])) {
      row.candidates = recLLM.candidates[id]; row.why = recLLM.why[id];
      if (c === "manual" && typeof recLLM.values[id] === "number") row.auto = recLLM.values[id];
    }
  }

  const flags: Flag[] = [...(data.flags as Flag[] ?? [])];
  if (inp.skipped.length) {
    const byReason = new Map<string, string[]>();
    for (const d of inp.skipped) byReason.set(d.reason, [...(byReason.get(d.reason) ?? []), d.name]);
    flags.push({ id: "_skipped", severity: "warn", label: `Fichiers non lus (${inp.skipped.length}) — ${[...byReason.entries()].map(([r, ns]) => `${r} : ${ns.join(", ")}`).join(" · ")}.` });
  }
  if (inp.duplicates?.length) flags.push({ id: "_duplicates", severity: "info", label: `Pièces en double, même contenu sous un autre nom (${inp.duplicates.length}), lues une seule fois : ${inp.duplicates.map((d) => `${d.file} = ${d.same_as}`).join(" · ")}.` });
  // Conversions du mois : ce qui a vraiment été converti, au cours BCE de quel jour, ou à un taux de secours
  // (hypothèse, marquée dans le rapport) ; les devises sans taux sont dites (audit C8). Table suivie par trackConversions.
  const fx = fxSummary({ reporting: currency, source: inp.fxSource, day: inp.fxDay, factor: inp.factor, used: conversionsOf(inp.factor) });
  flags.push(...fx.flags);
  const uniq = (xs: string[]) => xs.filter((x, i, a) => a.indexOf(x) === i).join(", ") || "—";
  // Pièces nommées (4 au plus, puis le compte) : le nom interne du lecteur (« bank_rows ») ne dit rien au conseiller.
  const byRole = (role: string) => {
    const names = [...new Set(m.kept.filter((e) => m.effRoleOf(e) === role && role !== "revenue").map((e) => String(e.file ?? e.parser)))];
    return names.length ? `${names.slice(0, 4).join(", ")}${names.length > 4 ? ` et ${names.length - 4} autre(s)` : ""}` : "—";
  };
  if (table) {
    // Restauration : le classement se lit par NATURE de document (rapport de caisse, inventaire, paie…).
    const byKind = new Map<string, string[]>();
    for (const ex of inp.llmExtracts) { const k = ex.kind && ex.kind !== "other" ? KIND_LABELS[ex.kind as DocKind] : "Nature non déterminée"; byKind.set(k, [...(byKind.get(k) ?? []), ex.file]); }
    for (const e of m.kept) { const k = KIND_LABELS[e.parser === SAFT_PARSER ? "pos" : "bank"]; byKind.set(k, [...(byKind.get(k) ?? []), e.file ?? e.parser]); }
    flags.push({ id: "_classif", severity: "info", label: `Documents classés — ${[...byKind.entries()].map(([k, fs]) => `${k} : ${fs.join(", ")}`).join(" · ") || "aucun document lu"}.` });
  } else flags.push({ id: "_classif", severity: "info", label: `Documents classés — CA : ${uniq(m.revenueDocs.map((e) => `${e.file}`))} · Banque : ${byRole("bank")} · Charges : ${byRole("expense")}.` });
  if (!m.revenueDocs.length && !(table && values.ca != null)) flags.push({ id: "_no_revenue", severity: "warn", label: /^restau/.test(inp.activity)
    ? "Aucune source de CA (rôle « CA ») — dépose le rapport de caisse du mois (Z de clôture ou export de la caisse), connecte la caisse ou le logiciel comptable, ou classe un document en « CA »."
    : /^hotel/.test(inp.activity) ? "Aucune source de CA (rôle « CA ») — dépose le rapport de gestion du logiciel hôtelier du mois, connecte le logiciel hôtelier ou le logiciel comptable, ou classe un document en « CA »."
    : "Aucune source de CA (rôle « CA ») — dépose l'export Shopify « Total sales over time », connecte la boutique ou le logiciel comptable, ou classe un document en « CA »." });
  flags.push(...m.flags, ...(recLLM.conflicts.filter((c) => confidence[c.id] !== "manual") as Flag[]));

  // Tri des absences (doctrine) : seuls les vrais « bugs » bloquent.
  const gaps = lines.filter((l) => l.core && values[l.id] == null).map((l) => { const g = classifyGap(l.id, inp.activity); return { concept: l.id, label: l.label, statut: g.statut, ask: g.ask ?? null }; });
  const errorIssues = flags.filter((f) => f.severity === "error").map((f) => f.label);
  const blocking = [...gaps.filter((g) => g.statut === "missing_bug").map((g) => `Champ clé introuvable : ${g.label}${g.ask ? ` — ${g.ask}` : ""}`), ...errorIssues];
  if (blocking.length) flags.push({ id: "_invalid", severity: "error", label: `Bloquant (à corriger) : ${blocking.join(" · ")}.` });
  const paramGaps = gaps.filter((g) => g.statut === "missing_param");
  if (paramGaps.length) flags.push({ id: "_param_needed", severity: "warn", label: `À paramétrer (onboarding) : ${paramGaps.map((g) => g.label).join(", ")}. Le dashboard s'affiche en partiel en attendant.` });
  const askGaps = gaps.filter((g) => g.statut === "missing_obtainable");
  if (askGaps.length) flags.push({ id: "_ask_client", severity: "warn", label: `À fournir : ${askGaps.map((g) => `${g.label}${g.ask ? ` (${g.ask})` : ""}`).join(" · ")}.` });

  const breakdowns = m.breakdowns;
  if (Object.keys(breakdowns).length) data.breakdowns = breakdowns;
  const expected = inp.expectedBreakdowns ?? EXPECTED_BREAKDOWNS[inp.activity] ?? [];
  const completeness = expected.length ? { expected: expected.map((e) => e.key), present: expected.filter((e) => breakdowns[e.key]).map((e) => e.key), missing: expected.filter((e) => !breakdowns[e.key]).map((e) => e.key) } : undefined;
  if (completeness?.missing.length) flags.push({ id: "_completeness", severity: "info", label: `Vues sectorielles manquantes ce mois : ${expected.filter((e) => !breakdowns[e.key]).map((e) => e.label).join(", ")}.` });
  data.flags = flags;
  data.meta = { ...(data.meta ?? {}), fx: fx.meta,
    classification: m.kept.map((e) => ({ parser: e.parser, file: e.file, role: e.role, effRole: m.effRoleOf(e), revenueCandidate: e.revenueCandidate ?? null, note: e.note })),
    ...(table ? { documents: inp.llmExtracts.map((e) => ({ file: e.file, kind: e.kind ?? null, type: e.type, lines: Object.keys(e.values) })) } : {}),
    // Pièces du mois restées sans lecture (contenu absent, lecture par l'IA impossible…) : le mois le dit, pièce par pièce.
    ...(inp.skipped.length ? { unread: inp.skipped.map((d) => ({ file: d.name, reason: d.reason })) } : {}),
    ...(inp.duplicates?.length ? { duplicates: inp.duplicates.map((d) => ({ file: d.file, same_as: d.same_as })) } : {}),
    sources_count: m.kept.length + inp.llmExtracts.length, period: inp.period, currency, entity: inp.entity, gaps,
    validation: { ok: blocking.length === 0, blocking }, ...(completeness ? { completeness } : {}) };

  const missing = gaps.map((g) =>
    g.statut === "missing_param" ? `${g.label} — à paramétrer${g.ask ? ` : ${g.ask}` : ""}`
    : g.statut === "missing_obtainable" ? `${g.label} — à fournir${g.ask ? ` : ${g.ask}` : ""}`
    : g.statut === "needs_history" ? `${g.label} — nécessite de l'historique`
    : g.statut === "derived" ? `${g.label} — non calculé (dépend d'un input manquant)`
    : `${g.label} — introuvable dans les fichiers${g.ask ? ` : ${g.ask}` : ""}`);
  missing.push(...m.questions);
  return { data: data as Record<string, unknown>, missing, blocking };
}
