// Reconnaissance d'un fichier DÈS LE DÉPÔT (dans le navigateur) : quelle source, quelle famille de
// données, quelle période couverte. Module PUR (réutilise le routeur des parsers).
// Sert à : (1) afficher tout de suite « Shopify · Total sales over time · janv.→août 2026 » ou
// « non reconnu → lu par l'IA » ; (2) la grille de COUVERTURE des sources (mois × famille) qui dit
// ce qui manque avant même de standardiser.

import { filenameRange, isoOf, parseCsv, parseFile, RANGE_TAIL } from "./parsers.ts";
import { saftHeader, SAFT_PARSER } from "./saftPt.ts";
import { guessKind, isDocKind, KIND_FAMILY, KIND_LABELS, lineSources, type DocKind } from "./docKinds.ts";
import { monthColumnsRange } from "./monthColumns.ts";
import { monthsOfColumn } from "./bigCsv.ts";

export type SourceFamily = "sales" | "cogs" | "orders" | "logistics" | "bank" | "payments" | "ads" | "inventory" | "traffic" | "other";
export const FAMILY_LABELS: Record<SourceFamily, string> = {
  sales: "Ventes (CA)", cogs: "Coût des ventes", orders: "Commandes 3PL", logistics: "Factures logistique",
  bank: "Banque", payments: "Encaissements (PSP)", ads: "Publicité", inventory: "Stock", traffic: "Trafic", other: "Autre",
};
// Familles attendues pour un e-commerce (lignes de la grille de couverture), dans l'ordre de la cascade.
export const EXPECTED_FAMILIES: Record<string, SourceFamily[]> = {
  ecommerce: ["sales", "cogs", "logistics", "ads", "bank"],
  // Restauration : la caisse (ventes), ses encaissements (cartes, plateformes) et la banque.
  restaurant: ["sales", "payments", "bank"],
  restauration: ["sales", "payments", "bank"],
};

export interface DetectedSource {
  recognized: boolean;       // un parser déterministe le lit (sinon : IA de secours)
  parser?: string;
  role?: string;
  family: SourceFamily;
  label: string;             // ex. « Shopify · Total sales over time »
  from?: string;             // plage couverte (ISO), si déterminable
  to?: string;
  by_month?: boolean;        // ventilé mois par mois (colonne « Mois », ou un mois par colonne) : lisible pour chaque mois couvert
  // NATURE du document (docKinds) : pilote la lecture ciblée et le choix de la source qui fait foi.
  kind?: DocKind;
  kind_by?: "nom" | "contenu" | "ia" | "manuel";
  kind_note?: string;        // ce que l'IA a vu pour classer (bouton « Classer les fichiers »)
}

/** Reporte une nature déjà décidée (à la main ou par l'IA) sur une nouvelle détection : le dépôt ne l'écrase pas. */
export function keepKind(next: DetectedSource, prev?: DetectedSource | null): DetectedSource {
  if (!prev || !isDocKind(prev.kind) || (prev.kind_by !== "manuel" && prev.kind_by !== "ia")) return next;
  return withKind(next, prev.kind, prev.kind_by, prev.kind_note);
}
/** Applique une nature à une détection : famille de couverture et libellé suivent. */
export function withKind(d: DetectedSource, kind: DocKind, by: DetectedSource["kind_by"], note?: string): DetectedSource {
  const out: DetectedSource = { ...d, kind, kind_by: by, family: d.recognized ? d.family : KIND_FAMILY[kind] };
  if (note) out.kind_note = note; else delete out.kind_note;
  if (!d.recognized) out.label = kind === "reference" ? "Document de référence" : kind === "other" ? "Non reconnu → lu par l'IA" : `${KIND_LABELS[kind]} → lu par l'IA`;
  return out;
}

const PARSER_LABEL: Record<string, string> = {
  bigblue_invoice: "Bigblue · facture", bigblue_orders: "Bigblue · commandes", bigblue_returns: "Bigblue · retours",
  bigblue_inbound: "Bigblue · réceptions", pennylane_bank: "Pennylane · relevé bancaire", stripe_payments: "Stripe · paiements",
  stripe_payouts: "Stripe · virements", quaderno: "Quaderno · factures", whop_export: "Whop · ventes", ebury: "Ebury · relevé",
  bank_signed: "Relevé bancaire", bank_debit_credit: "Relevé bancaire (retraits / dépôts)",
};
const PARSER_FAMILY: Record<string, SourceFamily> = {
  bigblue_invoice: "logistics", bigblue_orders: "orders", bigblue_returns: "orders", bigblue_inbound: "inventory",
  pennylane_bank: "bank", stripe_payments: "payments", stripe_payouts: "payments", quaderno: "sales", whop_export: "sales",
  ebury: "bank", bank_signed: "bank", bank_debit_credit: "bank", bank_rows: "bank",
};

const lastDay = (ym: string) => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

// Plage de dates : nom du fichier d'abord (exports Shopify / Bigblue), sinon min/max de la 1re colonne de date.
function coverage(name: string, text: string): { from?: string; to?: string; by_month?: boolean } {
  const fr = filenameRange(name);
  if (fr) return fr;
  const rows = parseCsv(text.length > 6_000_000 ? text.slice(0, 6_000_000) : text);
  const h = rows[0] ?? [];
  const i = h.findIndex((c) => /^(date|month|day|mois|jour|created|transaction date|order date|date d'opération|date operation|arrival date)/i.test(c.trim()));
  // Pas de colonne de dates : un compte de résultat annuel porte ses mois en en-têtes de colonnes.
  if (i < 0) { const mc = text ? monthColumnsRange(name, text) : null; return mc ? { ...mc, by_month: true } : {}; }
  const isMonth = /^(month|mois)/i.test(h[i].trim());
  // Mois marginaux (< 5 % des lignes datées : avoirs tardifs, régularisations) ignorés pour la plage.
  // Fichier plus long que la partie découpée en cellules : la colonne de dates est relue seule sur tout le fichier,
  // sinon la plage s'arrêtait là où la découpe s'arrête (un export annuel de 28 Mo passait pour mai à septembre).
  const perMonth = new Map<string, { n: number; min: string; max: string }>();
  if (text.length > 6_000_000) for (const [m, e] of monthsOfColumn(text, i)) perMonth.set(m, e);
  else for (const r of rows.slice(1)) {
    const d = isoOf(r[i]); if (!d) continue;
    const m = d.slice(0, 7), e = perMonth.get(m);
    if (!e) perMonth.set(m, { n: 1, min: d, max: d }); else { e.n++; if (d < e.min) e.min = d; if (d > e.max) e.max = d; }
  }
  let total = 0; for (const e of perMonth.values()) total += e.n;
  if (!total) return {};
  let from = "", to = "";
  for (const e of perMonth.values()) { if (e.n < total * 0.05) continue; if (!from || e.min < from) from = e.min; if (!to || e.max > to) to = e.max; }
  if (!from) return {};
  return isMonth ? { from, to: lastDay(to.slice(0, 7)), by_month: true } : { from, to };
}

function shopifyFamily(report: string): SourceFamily {
  const r = report.toLowerCase();
  if (/cost of goods|(^|[^a-z])cogs([^a-z]|$)|gross profit|margin/.test(r)) return "cogs";
  if (/inventory|stock/.test(r)) return "inventory";
  if (/session|visitor|conversion|search/.test(r)) return "traffic";
  if (/payment/.test(r)) return "payments";
  return "sales";
}

export function detectSource(name: string, text: string, activity = "ecommerce"): DetectedSource {
  const saft = detectSaft(text, activity);
  if (saft) return saft;
  const d = detectBase(name, text, activity);
  // Secteurs dotés d'une table « poste → sources » (restauration) : la nature du document est devinée dès le dépôt.
  if (!lineSources(activity)) return d;
  const g = d.parser && /bank|ebury/.test(d.parser) ? { kind: "bank" as DocKind, by: "contenu" as const } : guessKind(name, text);
  return g ? withKind(d, g.kind, g.by) : d;
}

// SAF-T (PT) : l'en-tête dit tout (logiciel, période couverte, ventes ou comptabilité), sans lire les ventes.
function detectSaft(text: string, activity: string): DetectedSource | null {
  const h = saftHeader(text);
  if (!h) return null;
  const sales = !["C", "R", "T", "S"].includes(h.basis) || /<(?:[\w-]+:)?SalesInvoices>/.test(text);
  const d: DetectedSource = { recognized: true, parser: SAFT_PARSER, role: "revenue", family: sales ? "sales" : "other",
    label: `SAF-T (PT) · ${sales ? "ventes" : "sans ventes"}${h.software ? ` · ${h.software}` : ""}`, ...(h.from && h.to ? { from: h.from, to: h.to } : {}) };
  return lineSources(activity) ? withKind(d, sales ? "pos" : "accounting", "contenu") : d;
}

function detectBase(name: string, text: string, activity: string): DetectedSource {
  const cov = coverage(name, text);
  const ym = (cov.to ?? new Date().toISOString()).slice(0, 7);
  let p = null;
  try { p = parseFile(name, text, { reporting: "EUR", factor: { EUR: 1 }, period: `${ym}-01`, activity }); } catch { p = null; }
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  if (p) {
    if (p.parser === "shopify") {
      const report = base.replace(RANGE_TAIL, "").trim() || "rapport";
      return { recognized: true, parser: p.parser, role: p.role, family: shopifyFamily(report), label: `Shopify · ${report}`, ...cov };
    }
    // Relevé à montant signé : la banque est nommée quand ses colonnes la font reconnaître (Wise, Slash…).
    if (p.parser === "bank_rows") return { recognized: true, parser: p.parser, role: p.role, family: "bank", label: `Relevé bancaire${p.aux?.bankName ? ` · ${p.aux.bankName}` : ""}`, ...cov };
    return { recognized: true, parser: p.parser, role: p.role, family: PARSER_FAMILY[p.parser] ?? "other", label: PARSER_LABEL[p.parser] ?? p.parser, ...cov };
  }
  // Non reconnu : la famille reste devinable par le nom (exports des régies pub, etc.) → lu par l'IA.
  const n = name.toLowerCase();
  const family: SourceFamily = /meta|facebook|google.?ads|tiktok|snap|pinterest|campaign|campagne|ads?[_\s-]/.test(n) ? "ads"
    : /relev|bank|banque|statement|qonto|revolut/.test(n) ? "bank"
    : /factur|invoice/.test(n) ? "other" : "other";
  return { recognized: false, family, label: "Non reconnu → lu par l'IA", ...cov };
}

// Mois (YYYY-MM-01) couverts par une plage.
export function monthsOf(from?: string, to?: string, max = 36): string[] {
  if (!from || !to) return [];
  const out: string[] = []; let [y, m] = from.slice(0, 7).split("-").map(Number);
  const [ty, tm] = to.slice(0, 7).split("-").map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < max) { out.push(`${y}-${String(m).padStart(2, "0")}-01`); m++; if (m > 12) { m = 1; y++; } }
  return out;
}

// Grille de couverture : pour chaque famille, les mois couverts par au moins un fichier.
// Un fichier sans date (ex. PDF, capture) couvre le mois où il est déposé.
export function coverageGrid(files: { period: string | null; detected?: DetectedSource | null }[]): Record<SourceFamily, Set<string>> {
  const g = Object.fromEntries(Object.keys(FAMILY_LABELS).map((k) => [k, new Set<string>()])) as Record<SourceFamily, Set<string>>;
  for (const f of files) {
    const d = f.detected; if (!d) continue;
    const ms = monthsOf(d.from, d.to);
    for (const m of ms.length ? ms : f.period ? [f.period] : []) g[d.family].add(m);
  }
  return g;
}
