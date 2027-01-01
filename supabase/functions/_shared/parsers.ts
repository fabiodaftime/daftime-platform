// Parsers DÉTERMINISTES par source à format stable (Stripe, Wio, Ebury, 3S Money, Whop).
// Objectif : sortir des chiffres EXACTS sans appel LLM (fiabilité + vitesse), et ne laisser
// l'IA que sur ce qui est vraiment ambigu (PDF/scan/format inconnu).
// Chaque parser convertit déjà dans la devise de reporting via le facteur fourni.
//
// Convention de retour : valeurs ADDITIVES par poste (l'orchestrateur somme entre fichiers),
// les doubles comptages connus sont exclus ICI (Whop≈Stripe, payouts/Network International internes).

import { isSaftPt, parseSaft } from "./saftPt.ts";
import { convert } from "./fx.ts";
import type { SourceType } from "./reconcile.ts";
import { isOutOfTreasury, type TreasuryPerimeter } from "./flowRules.ts";
import { isOwnTransfer, isPaymentFee, MYPOS, SUMUP, VIVA } from "./paymentAccounts.ts";
import { signedStatement } from "./bankRows.ts";

export interface ParseCtx {
  reporting: string; factor: Record<string, number>; period: string;
  activity?: string;                                  // slug d'activité (mappe les charges vers les bons postes)
  categoryRules?: { match: string; category: string; amount?: number }[]; // règles par client (ex. "paypal" -> "ads" ; avec amount : débit de ce montant exact)
  // Soldes bancaires de référence (onboarding) : un solde connu à une date permet de reconstituer
  // la trésorerie de fin de mois à partir d'un relevé SANS colonne de solde (ex. Pennylane).
  bankAnchors?: { account: string; date: string; balance: number; currency?: string | null }[];
  // Carte des flux publiée : comptes HORS trésorerie (ex. compte perso qui paie des dépenses du shop) — leurs dépenses
  // restent dans le résultat, mais ni leur solde ni leurs flux ne comptent dans la trésorerie du shop.
  treasuryPerimeter?: TreasuryPerimeter;
  // Banque lue par un connecteur (Xero, Zoho Books, Lean, Finverse…) avec le lecteur des exports Pennylane :
  // nom de la source réelle, pour que la provenance ne dise pas « Pennylane » à tort.
  bankLabel?: string;
  // Devise de la BOUTIQUE quand elle n'est pas celle du dossier (clients.shop_currency) : les exports Shopify, qui
  // n'indiquent pas leur devise, sont alors lus dans celle-ci puis convertis vers `reporting`.
  shopCurrency?: string | null;
}
// Rôle COMPTABLE du document — déterminé par le type de source, jamais deviné :
//  revenue  = ce qui est FACTURÉ (= le CA). Une seule source fait foi (ex. Quaderno).
//  payment  = réception d'un encaissement par un moyen de paiement (Stripe/Whop) → PAS du CA.
//  bank     = relevé bancaire → trésorerie (soldes) + charges (sorties).
//  internal = mouvement interne (payout, virement entre comptes) → ignoré.
export type DocRole = "revenue" | "payment" | "bank" | "internal" | "analytics" | "ads" | "expense";
export interface BreakdownColumn { key: string; label: string; unit?: "CUR" | "%" | "x" | "j" | ""; align?: "left" | "right"; emphasis?: boolean; sort?: boolean }
export interface Breakdown { label: string; rows: { label: string; value: number; values?: Record<string, number>; unit?: string }[]; columns?: BreakdownColumn[]; total_row?: boolean }
export interface ParsedExtract {
  parser: string;
  file?: string;               // nom du fichier source (renseigné par l'orchestrateur après parseFile)
  role: DocRole;
  source_type: SourceType;
  currency: string;            // = reporting (déjà converti)
  values: Record<string, number>;
  revenueCandidate?: number;   // montant qui devient le CA SI le rôle effectif du doc = "revenue"
  sources: Record<string, string>;
  note?: string;
  dedupGroup?: string;         // doublons potentiels (ex. Stripe multi-mois, Ebury -EUR vs -all_currencies)
  count?: number;              // nb de lignes du mois utilisées (sert au dédoublonnage : on garde le plus complet)
  breakdowns?: Record<string, Breakdown>; // données dimensionnelles (ventes par pays, top produits…)
  // EXCLUSIF : les valeurs sont le MÊME fait vu par plusieurs rapports (ex. « Total sales over time »
  // et « Gross sales over time » donnent tous deux le CA brut d'août) → jamais additionnées entre
  // fichiers : on garde la source de plus haute `priority`, les autres servent de contrôle.
  // Non exclusif (défaut) = contributions additives (ex. plusieurs factures logistiques du mois).
  exclusive?: boolean;
  priority?: number;
  aux?: Record<string, unknown>;  // données annexes pour l'orchestrateur (ex. lignes de vente sans coût)
}
/** Mouvement bancaire du mois gardé pour le programme d'audit (restauration) : date, montant signé dans la devise
 *  du dossier, libellé, compte. */
export type BankMove = [date: string, amount: number, label: string, account: string];
const MOVES_CAP = 4000;
/** Ce qu'un relevé dit d'un compte sur le mois (montants dans la devise du dossier) : soldes calculés (start, end) et
 *  affichés (opening, closing), entrées et sorties, lignes où le solde ne suit plus les mouvements, point bas. */
export type StatementFacts = { account: string; start?: number; end?: number; opening?: number; closing?: number; inflow: number; outflow: number; n: number;
  breaks: number; breakAt?: string; low?: number; lowAt?: string };
const keepMoves = (ctx: { activity?: string | null }) => /^restau/.test(ctx.activity ?? "");

const topN = (m: Record<string, number>, n = 8): { label: string; value: number }[] =>
  Object.entries(m).filter(([k]) => k).sort((a, b) => b[1] - a[1]).slice(0, n).map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 }));

// Date → "YYYY-MM-DD". Gère ISO (YYYY-MM-DD[Thh…]) et FR (JJ/MM/AAAA, zéros optionnels : "27/5/2026").
export const isoOf = (dateStr: string | undefined): string | null => {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
};
// Vrai si la date tombe dans le mois de la période (YYYY-MM-01).
const inMonth = (dateStr: string | undefined, period: string): boolean => (isoOf(dateStr) ?? "").slice(0, 7) === period.slice(0, 7);
const r2 = (x: number) => Math.round(x * 100) / 100;
const fmtE = (x: number) => Math.round(x).toLocaleString("fr-FR");
const lastDayOf = (period: string): string => {
  const [y, mo] = period.slice(0, 7).split("-").map(Number);
  return `${period.slice(0, 7)}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`;
};
const prevPeriod = (period: string): string => {
  const [y, mo] = period.slice(0, 7).split("-").map(Number);
  const d = new Date(Date.UTC(y, mo - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
};

// Période couverte, lue dans le nom de fichier ("… - 2026-01-01 - 2026-08-31.csv", "orders_20260101-20260831.csv").
// Un rapport CUMULÉ (sans colonne de date) ne vaut que pour le mois de FIN : on ne rattache jamais un
// total multi-mois à un seul mois.
// Séparateur : tiret (nom d'origine des exports Shopify et Bigblue) ou tiret bas (fichier renommé avant dépôt,
// « Total_sales_2026-01-01_2026-12-29.csv »). Sans le tiret bas, un cumul annuel renommé passait pour le rapport du
// mois lu. Les deux dates doivent exister et se suivre : une suite de chiffres quelconque n'est pas une plage.
const RANGE_SEP = "\\s*[-_–]\\s*";
const RANGE_ISO = new RegExp(`(\\d{4}-\\d{2}-\\d{2})${RANGE_SEP}(\\d{4}-\\d{2}-\\d{2})`);
const RANGE_COMPACT = new RegExp(`(?:^|\\D)(\\d{4})(\\d{2})(\\d{2})${RANGE_SEP}(\\d{4})(\\d{2})(\\d{2})(?!\\d)`);
/** Suite « - AAAA-MM-JJ - AAAA-MM-JJ… » ou « _AAAA-MM-JJ_AAAA-MM-JJ… » d'un nom de rapport (à retirer d'un libellé). */
export const RANGE_TAIL = /\s*[-_–]\s*\d{4}-\d{2}-\d{2}.*$/;
const realDate = (d: string): boolean => {
  const [y, m, j] = d.split("-").map(Number);
  return y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && j >= 1 && j <= new Date(Date.UTC(y, m, 0)).getUTCDate();
};
export function filenameRange(name: string): { from: string; to: string } | null {
  const range = (from: string, to: string) => (realDate(from) && realDate(to) && from <= to ? { from, to } : null);
  let m = name.match(RANGE_ISO);
  if (m) return range(m[1], m[2]);
  m = name.match(RANGE_COMPACT);
  if (m) return range(`${m[1]}-${m[2]}-${m[3]}`, `${m[4]}-${m[5]}-${m[6]}`);
  return null;
}

// ---- utilitaires CSV ----------------------------------------------------------

// Parse un CSV en respectant les guillemets (champs avec virgules/retours ligne).
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else {
      if (c === '"') q = true;
      else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(cur); cur = "";
        if (row.some((x) => x !== "")) rows.push(row);
        row = [];
      } else cur += c;
    }
  }
  if (cur !== "" || row.length) { row.push(cur); if (row.some((x) => x !== "")) rows.push(row); }
  return rows;
}

// Variante ÉCONOME pour les exports très larges (ex. commandes Bigblue : ~150 colonnes, 16 000 lignes
// → 140 Mo en mémoire avec parseCsv) : l'en-tête est complet, mais pour les lignes on ne construit
// QUE les colonnes utiles (les autres valent "", sans allocation). Mêmes index de colonnes.
export function parseCsvKeep(text: string, keep: Set<number>): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cur = "", q = false, col = 0, header = true, k = true;
  const push = () => { row.push(k ? cur : ""); cur = ""; col++; k = header || keep.has(col); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { if (k) cur += '"'; i++; } else q = false; }
      else if (k) cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") push();
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      push(); if (row.some((x) => x !== "")) rows.push(row);
      row = []; col = 0; header = false; k = keep.has(0);
    } else if (k) cur += c;
  }
  if (cur !== "" || row.length) { push(); if (row.some((x) => x !== "")) rows.push(row); }
  return rows;
}

export function toNum(s: string | undefined): number | null {
  if (s == null) return null;
  // Symboles et codes de devise retirés avant lecture : « HK$1,234.00 », « 1 234,56 € », « AED 1,234 », « 1,234 HKD ».
  let t = String(s).trim().replace(/\s/g, "").replace(/(?:HK|US|SG|NT|AU|CA|NZ)?\$|[€£¥]/gi, "")
    .replace(/^([-+(]?)(?:EUR|USD|GBP|CHF|AED|HKD|SGD|SAR|QAR|CNY|JPY|MOP)(?=[-+\d.,])/i, "$1").replace(/(\d)(?:EUR|USD|GBP|CHF|AED|HKD|SGD|SAR|QAR|CNY|JPY|MOP)$/i, "$1");
  if (!t) return null;
  // gère "1 234,56" (fr) et "1,234.56" (en)
  if (t.includes(",") && t.includes(".")) t = t.lastIndexOf(",") > t.lastIndexOf(".") ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  else if (t.includes(",")) t = /,\d{1,2}$/.test(t) ? t.replace(",", ".") : t.replace(/,/g, "");
  const n = parseFloat(t);
  return isFinite(n) ? n : null;
}

const idx = (headers: string[], ...names: string[]) => {
  const low = headers.map((h) => h.trim().toLowerCase());
  for (const n of names) { const i = low.indexOf(n.toLowerCase()); if (i >= 0) return i; }
  return -1;
};
const has = (headers: string[], name: string) => headers.some((h) => h.trim().toLowerCase() === name.toLowerCase());

// ---- catégorisation des dépenses bancaires (règles, pas LLM) ------------------

const ADS = /facebk|facebook|meta\b|tiktok|google ads|linkedin|snapchat|taboola/i;
const FX_FEE = /foreign exchange transaction fee|currency conversion fee/i;
const SALARY = /salary|payroll|prestation|salaire/i;
const INTERNAL_IN = /network international|stripe|payout/i; // entrées = règlements Stripe (exclus du CA)
const SAAS = /shopify|paytabs|openai|anthropic|claude|gworkspace|workspace|vercel|supabase|zoom|slack|notion|close crm|canva|calendly|adobe|dropbox|webflow|make\.com|www make|zapier|manychat|heygen|elevenlabs|hyros|asana|miro|loom|respond io|lemlist|typeform|quaderno|submagic|clickfunnels|webinarjam|hotmart|skool|higgsfield|arcads|artlist|fathom|whoscale|turboscribe|onoff|ionos|hetzner|ovhcloud|wistia|foreplay|buffer|chatgpt|monday|airtable|figma/i;

// Catégorie CANONIQUE de dépense, traduite ensuite vers les postes du catalogue selon l'activité.
type Canon = "cogs" | "ads" | "payroll" | "tools" | "fin" | "other";
function categorize(desc: string, rules?: { match: string; category: string }[]): Canon {
  const d = desc.toLowerCase();
  for (const r of rules ?? []) if (r.match && d.includes(r.match.toLowerCase())) return r.category as Canon; // règles du dossier en priorité
  if (ADS.test(d)) return "ads";
  if (FX_FEE.test(d)) return "fin";
  if (SALARY.test(d)) return "payroll";
  if (SAAS.test(d)) return "tools";
  return "other";
}
// Traduction canonique -> id(s) de poste, par activité (un poste pub différent en e-com vs coach…).
const EXPENSE_MAP: Record<string, Record<Canon, string[]>> = {
  ecommerce: { cogs: ["cogs"], ads: ["ads_total"], payroll: ["payroll"], tools: ["platform_fees"], fin: ["financial_result"], other: ["other_opex"] },
  coach: { cogs: ["other_opex"], ads: ["marketing", "ad_spend"], payroll: ["payroll"], tools: ["platform_fees"], fin: ["fin_result"], other: ["other_opex"] },
  default: { cogs: ["cogs"], ads: ["marketing", "ad_spend"], payroll: ["payroll"], tools: ["platform_fees"], fin: ["fin_result"], other: ["other_opex"] },
  // Restaurant : les achats fournisseurs sont des matières ; outils et frais de change vont aux autres charges
  // (le catalogue n'a ni poste « outils » ni résultat financier). Loyer, énergie et commissions de livraison se
  // classent par les règles du dossier (contreparties) : aucun libellé de banque n'est supposé ici.
  restaurant: { cogs: ["food_cost"], ads: ["marketing"], payroll: ["payroll"], tools: ["other_opex"], fin: ["other_opex"], other: ["other_opex"] },
};

// ---- parsers par source -------------------------------------------------------

function add(v: Record<string, number>, k: string, amt: number) { v[k] = (v[k] ?? 0) + amt; }

// Stripe — export de paiements (unified_payments) : RÉCEPTION (moyen de paiement), PAS le CA.
// Le CA est facturé via Quaderno ; ici on mesure l'encaissement Stripe + nb de nouveaux abonnements.
function stripePayments(rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iAmt = idx(h, "Amount"), iCur = idx(h, "Currency"), iStatus = idx(h, "Status"),
        iCap = idx(h, "Captured"), iDesc = idx(h, "Description"), iDate = idx(h, "Created date (UTC)", "Created (UTC)", "Paid at");
  const v: Record<string, number> = {};
  let n = 0, used = 0, received = 0;
  for (const r of rows.slice(1)) {
    if (!inMonth(r[iDate], ctx.period)) continue; // un export peut couvrir plusieurs mois
    const paid = (r[iStatus] ?? "").toLowerCase() === "paid" || (r[iCap] ?? "").toLowerCase() === "true";
    if (!paid) continue;
    const cur = (r[iCur] ?? ctx.reporting).toUpperCase();
    const amt = toNum(r[iAmt]); if (amt == null) continue;
    received += convert(amt, cur, ctx.factor); used++;
    if (iDesc >= 0 && /subscription creation/i.test(r[iDesc] ?? "")) n++;
  }
  if (n) v["new_subs"] = n;
  return { parser: "stripe_payments", role: "payment", source_type: "sales_export", currency: ctx.reporting, values: v,
    revenueCandidate: Math.round(received * 100) / 100,
    sources: { new_subs: `décompte des lignes «Description» = "subscription creation" · ${n} ligne(s)`, ca: `Σ colonne «Amount» (converti en ${ctx.reporting}) · filtre statut=Paid & mois ${ctx.period} · ${used} paiement(s)` }, dedupGroup: "stripe_recv", count: used,
    note: `Réception Stripe : ${Math.round(received).toLocaleString("fr-FR")} ${ctx.reporting} (${used} paiements) — réception, hors CA par défaut (passe le doc en rôle « CA » pour le compter).` };
}

// Stripe — payouts (virements vers la banque) : MOUVEMENT INTERNE.
function stripePayouts(_rows: string[][], ctx: ParseCtx): ParsedExtract {
  return { parser: "stripe_payouts", role: "internal", source_type: "other", currency: ctx.reporting, values: {}, sources: {},
    note: "payouts Stripe → virements internes vers la banque (ni CA ni charge)" };
}

// Quaderno — export de factures (invoices-*.csv) : la SOURCE DE VÉRITÉ DU CA (ce qui est facturé).
// Donne aussi la répartition de la réception par moyen de paiement.
function quaderno(rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iCur = idx(h, "original_currency"), iAmt = idx(h, "original_amount", "net_amount"),
        iStatus = idx(h, "status"), iDate = idx(h, "payment_date", "date"),
        iType = idx(h, "document_type"), iMethod = idx(h, "payment_method");
  let total = 0, used = 0;
  const byMethod: Record<string, number> = {};
  for (const r of rows.slice(1)) {
    if (iType >= 0 && /credit.?note|avoir|refund/i.test(r[iType] ?? "")) continue; // pas les avoirs
    if (!inMonth(r[iDate], ctx.period)) continue;
    if (iStatus >= 0 && (r[iStatus] ?? "").toLowerCase() !== "paid") continue;
    const amt = toNum(r[iAmt]); if (amt == null) continue;
    const c = convert(amt, (r[iCur] ?? ctx.reporting).toUpperCase(), ctx.factor);
    total += c; used++;
    const m = (iMethod >= 0 ? r[iMethod] : "") || "autre";
    byMethod[m] = (byMethod[m] ?? 0) + c;
  }
  const recap = Object.entries(byMethod).map(([m, x]) => `${m} ${Math.round(x).toLocaleString("fr-FR")}`).join(", ");
  return { parser: "quaderno", role: "revenue", source_type: "invoice", currency: ctx.reporting, values: {},
    revenueCandidate: Math.round(total * 100) / 100,
    sources: { ca: `Σ colonne «original_amount» (converti en ${ctx.reporting}) · filtre status=paid, hors avoirs, mois ${ctx.period} · ${used} facture(s)` }, dedupGroup: "quaderno_ca", count: used,
    note: recap ? `CA facturé par moyen de paiement : ${recap}.` : undefined };
}

// Whop — export de paiements (exprt) : RÉCEPTION (moyen de paiement), PAS le CA (déjà facturé Quaderno).
function whopExport(rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iCur = idx(h, "Payment Currency"), iAmt = idx(h, "Payment Amount"),
        iStatus = idx(h, "Status"), iDate = idx(h, "Paid at");
  let used = 0, received = 0;
  for (const r of rows.slice(1)) {
    if ((r[iStatus] ?? "").toLowerCase() !== "paid") continue;
    if (!inMonth(r[iDate], ctx.period)) continue;
    const amt = toNum(r[iAmt]); if (amt == null) continue;
    received += convert(amt, (r[iCur] ?? ctx.reporting).toUpperCase(), ctx.factor); used++;
  }
  return { parser: "whop_export", role: "payment", source_type: "sales_export", currency: ctx.reporting, values: {},
    revenueCandidate: Math.round(received * 100) / 100,
    sources: { ca: `Σ colonne «Payment Amount» (converti en ${ctx.reporting}) · filtre Status=paid & mois ${ctx.period} · ${used} paiement(s)` }, dedupGroup: "whop_recv", count: used,
    note: `Réception Whop : ${Math.round(received).toLocaleString("fr-FR")} ${ctx.reporting} (${used} paiements) — réception, hors CA par défaut (passe le doc en rôle « CA » pour le compter).` };
}

// Ebury — comptes multi-devises : encaissements clients directs = CA ; salaires/prestations = prestataires.
function ebury(rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iDesc = idx(h, "Description"), iCur = idx(h, "Currency"), iAmt = idx(h, "Amount"),
        iBal = idx(h, "Balance"), iDate = idx(h, "Timestamp");
  const v: Record<string, number> = {};
  const balByCur: Record<string, number> = {}; // 1ère ligne du mois par devise = solde le plus récent (anti-chrono)
  let used = 0;
  for (const r of rows.slice(1)) {
    const desc = r[iDesc] ?? ""; const cur = (r[iCur] ?? ctx.reporting).toUpperCase();
    const amt = toNum(r[iAmt]); const bal = toNum(r[iBal]);
    if (!inMonth(r[iDate], ctx.period)) continue;
    if (bal != null && balByCur[cur] == null && !/opening balance/i.test(desc)) balByCur[cur] = bal;
    if (amt == null) continue;
    used++;
    const conv = convert(amt, cur, ctx.factor);
    // Entrées "Funds" = encaissements clients = TRÉSORERIE (déjà reflétée dans le solde), pas du CA additionnel
    // (le CA vient des factures Whop + Stripe ; compter aussi les encaissements doublerait).
    if (amt < 0 && SALARY.test(desc)) add(v, "contractors", -conv);
    else if (amt < 0) add(v, "other_opex", -conv);
  }
  let cash = 0; for (const [cur, b] of Object.entries(balByCur)) cash += convert(b, cur, ctx.factor);
  if (Object.keys(balByCur).length) add(v, "cash_end", cash);
  for (const k of Object.keys(v)) v[k] = Math.round(v[k] * 100) / 100;
  return { parser: "ebury", role: "bank", source_type: "bank_statement", currency: ctx.reporting, values: v,
    sources: {
      contractors: `Σ débits «Amount» où Description = Salary/Payroll (converti en ${ctx.reporting}) · mois ${ctx.period}`,
      other_opex: `Σ autres débits «Amount» (hors salaires, converti en ${ctx.reporting}) · mois ${ctx.period}`,
      cash_end: `solde «Balance» le plus récent du mois, sommé par devise (converti en ${ctx.reporting})`,
    },
    dedupGroup: "ebury", count: used };
}

// Relevé bancaire générique signé (Wio, Revolut, Wise) : catégorise les dépenses DU MOIS, somme les soldes par compte.
function bankSigned(rows: string[][], ctx: ParseCtx, name: string): ParsedExtract {
  const h = rows[0];
  const iAmt = idx(h, "Amount", "Transaction amount"), iCur = idx(h, "Account currency", "Currency"),
        iDesc = idx(h, "Description", "Reference", "Narrative"), iBal = idx(h, "Balance"),
        iAcc = idx(h, "Account IBAN", "Account number", "MCV", "Account name"),
        iDate = idx(h, "Date"), iNotes = idx(h, "Notes"), iRef = idx(h, "Reference"), iAdd = idx(h, "Additional Information");
  const v: Record<string, number> = {};
  const lastBal: Record<string, { bal: number; cur: string }> = {};
  let used = 0;
  for (const r of rows.slice(1)) {
    if (iDate >= 0 && !inMonth(r[iDate], ctx.period)) continue;
    // libellé enrichi : certains relevés mettent l'info clé (ex. "Salary") en Notes, pas en Description
    const desc = [r[iDesc], iRef >= 0 ? r[iRef] : "", iNotes >= 0 ? r[iNotes] : "", iAdd >= 0 ? r[iAdd] : ""].filter(Boolean).join(" ");
    const cur = (iCur >= 0 ? r[iCur] : ctx.reporting).toUpperCase();
    const amt = toNum(r[iAmt]); const bal = iBal >= 0 ? toNum(r[iBal]) : null;
    const acc = iAcc >= 0 ? (r[iAcc] || "main") : "main";
    if (bal != null) lastBal[acc] = { bal, cur }; // fichier chrono croissant → dernière du mois = plus récente
    if (amt == null) continue;
    used++;
    const conv = convert(amt, cur, ctx.factor);
    if (amt > 0) continue; // entrées : règlements Stripe / virements — pas de CA ici
    const exp = -conv; const cat = categorize(desc, ctx.categoryRules);
    const map = EXPENSE_MAP[ctx.activity ?? ""] ?? EXPENSE_MAP.default;
    for (const id of (map[cat] ?? ["other_opex"])) add(v, id, /^fin(ancial)?_result$/.test(id) ? -exp : exp); // résultat financier en négatif
  }
  let cash = 0, nAcc = 0;
  for (const { bal, cur } of Object.values(lastBal)) { cash += convert(bal, cur, ctx.factor); nAcc++; }
  if (nAcc) add(v, "cash_end", Math.round(cash * 100) / 100);
  for (const k of Object.keys(v)) v[k] = Math.round(v[k] * 100) / 100;
  const src = (cat: string) => `Σ débits «${h[iAmt] ?? 'Amount'}» classés « ${cat} » (converti en ${ctx.reporting}) · mois ${ctx.period}`;
  void name;
  return { parser: "bank_signed", role: "bank", source_type: "bank_statement", currency: ctx.reporting, values: v, count: used,
    sources: { cogs: src("achats fournisseurs"), ads_total: src("publicité"), marketing: src("publicité"), ad_spend: src("publicité"), payroll: src("salaires"),
      platform_fees: src("outils/SaaS"), financial_result: src("frais de change"), fin_result: src("frais de change"),
      other_opex: src("autres dépenses"),
      cash_end: `dernier solde «Balance» du mois par compte, sommé (converti en ${ctx.reporting}) · ${nAcc} compte(s)` } };
}

// ---- Shopify (exports analytics) ----------------------------------------------
// Devise de la boutique ≠ devise du dossier (shop en dollars suivi en euros) : un export Shopify n'a pas de colonne de
// devise, ses montants sont dans celle de la boutique. Ils sont convertis ici, une fois le rapport lu : postes en
// devise, coûts observés, ventilations en montants. Les nombres (commandes, unités, sessions, clients) ne bougent pas.
const SHOPIFY_MONEY = new Set(["ca", "gross_sales", "refunds", "shipping_billed", "cogs", "inventory_value"]);
const SHOPIFY_MONEY_AUX = ["shopifyPaymentsGross", "salesTTC", "taxesCollected"];
const SHOPIFY_MONEY_BREAKDOWNS = new Set(["top_products", "products_catalog", "daily_sales", "top_products_period", "product_margin_period", "sales_by_country", "payments_by_method"]);
/** Devise dans laquelle un export Shopify est écrit : celle de la boutique si elle est réglée, sinon celle du dossier. */
const shopCur = (ctx: ParseCtx): string => (ctx.shopCurrency || ctx.reporting).toUpperCase();
export function fromShopCurrency(p: ParsedExtract, ctx: ParseCtx): ParsedExtract {
  const shop = shopCur(ctx), rep = ctx.reporting.toUpperCase();
  if (shop === rep) return p;
  const known = typeof ctx.factor[shop] === "number"; // sans cours, convert() laisse le montant tel quel et le mois le dit
  const c = (x: number) => r2(convert(x, shop, ctx.factor));
  const values = { ...p.values }, sources = { ...p.sources };
  for (const id of Object.keys(values)) {
    if (!SHOPIFY_MONEY.has(id)) continue;
    values[id] = c(values[id]);
    if (known && sources[id]) sources[id] = `${sources[id]} · converti de ${shop} en ${rep}`;
  }
  const out: ParsedExtract = { ...p, values, sources };
  if (p.revenueCandidate != null) out.revenueCandidate = c(p.revenueCandidate);
  if (p.aux) {
    const aux: Record<string, unknown> = { ...p.aux };
    for (const k of SHOPIFY_MONEY_AUX) if (typeof aux[k] === "number") aux[k] = c(aux[k] as number);
    if (aux.cogsObserved) aux.cogsObserved = Object.fromEntries(Object.entries(aux.cogsObserved as Record<string, number>).map(([k, x]) => [k, c(x)]));
    if (aux.stockByProduct) aux.stockByProduct = Object.fromEntries(Object.entries(aux.stockByProduct as Record<string, { units: number; value: number }>).map(([k, x]) => [k, { ...x, value: c(x.value) }]));
    out.aux = aux;
  }
  if (p.breakdowns) {
    out.breakdowns = Object.fromEntries(Object.entries(p.breakdowns).map(([key, b]) => {
      if (!SHOPIFY_MONEY_BREAKDOWNS.has(key)) return [key, b];
      const money = new Set((b.columns ?? []).filter((col) => col.unit === "CUR").map((col) => col.key));
      return [key, { ...b, rows: b.rows.map((r) => ({ ...r, value: c(r.value),
        ...(r.values ? { values: Object.fromEntries(Object.entries(r.values).map(([k, x]) => [k, money.has(k) ? c(x) : x])) } : {}) })) }];
    }));
  }
  return out;
}
function shopify(name: string, rows: string[][], ctx: ParseCtx): ParsedExtract | null {
  const p = shopifyReport(name, rows, ctx);
  return p ? fromShopCurrency(p, ctx) : p;
}
// Chaque rapport Shopify a son propre schéma : on mappe vers les indicateurs e-commerce.
function shopifyReport(name: string, rows: string[][], ctx: ParseCtx): ParsedExtract | null {
  const h = rows[0]; const data = rows.slice(1);
  const cur = shopCur(ctx); // devise des montants cités tels quels dans les notes
  const sumCol = (col: number, iDate: number) => {
    let s = 0; for (const r of data) { if (iDate >= 0 && !inMonth(r[iDate], ctx.period)) continue; const n = toNum(r[col]); if (n != null) s += n; }
    return Math.round(s * 100) / 100;
  };
  const mk = (role: DocRole, values: Record<string, number>, sources: Record<string, string>, extra: Partial<ParsedExtract> = {}): ParsedExtract =>
    ({ parser: "shopify", role, source_type: "sales_export", currency: ctx.reporting, values, sources, ...extra });
  const ym = ctx.period.slice(0, 7);
  const short = name.replace(/\.[a-z0-9]+$/i, "").replace(RANGE_TAIL, "").trim();
  const col = (label: string) => h.findIndex((x) => x.trim().toLowerCase() === label.toLowerCase()); // exact → exclut les colonnes « (previous_year) »

  // ---- SÉRIES MENSUELLES (colonne « Month ») : on prend la/les ligne(s) du mois ciblé. -----------
  // Avant : ces rapports étaient soit ignorés (« info uniquement »), soit ADDITIONNÉS sur tous les mois.
  const iMonth = idx(h, "Month");
  if (iMonth >= 0) {
    const rowsM = data.filter((r) => (isoOf(r[iMonth]) ?? "").slice(0, 7) === ym);
    const pick = (label: string): number | undefined => {
      const i = col(label); if (i < 0) return undefined;
      let s = 0, any = false; for (const r of rowsM) { const n = toNum(r[i]); if (n != null) { s += n; any = true; } }
      return any ? r2(s) : undefined;
    };
    const src = (label: string) => `colonne «${label}», ligne Month=${ym} · rapport Shopify « ${short} »`;
    if (!rowsM.length) return mk("analytics", {}, {}, { exclusive: true, priority: 0, note: `Rapport Shopify « ${short} » : aucune ligne pour ${ym}.` });

    // Nouveaux vs récurrents : une ligne par type et par mois.
    if (has(h, "New or returning customer") && has(h, "Customers")) {
      const iType = idx(h, "New or returning customer"), iCust = col("Customers");
      let nw = 0, ret = 0;
      for (const r of rowsM) { const n = toNum(r[iCust]); if (n == null) continue; if (/new/i.test(r[iType] ?? "")) nw += n; else if (/return/i.test(r[iType] ?? "")) ret += n; }
      return mk("analytics", { new_customers: nw, returning_customers: ret, total_customers: nw + ret },
        { new_customers: `Σ «Customers» où type=New · Month=${ym}`, returning_customers: `Σ «Customers» où type=Returning · Month=${ym}`, total_customers: `nouveaux + récurrents · Month=${ym}` },
        { exclusive: true, priority: 100 });
    }
    // Coût des marchandises vendues PAR COMMANDE (coût par article Shopify) → COGS exact du mois.
    if (has(h, "Cost of goods sold") && (has(h, "Order name") || has(h, "Sale ID"))) {
      const iC = col("Cost of goods sold"), iT = idx(h, "Product title at time of sale"), iV = idx(h, "Product variant title at time of sale");
      let cogs = 0, lines = 0; const zero: Record<string, number> = {}, zeroVar: Record<string, number> = {}, soldBy: Record<string, number> = {};
      const vKey = (r: string[]) => `${(r[iT] ?? "").trim()}§${iV >= 0 ? (r[iV] ?? "").trim() : ""}`;
      for (const r of rowsM) {
        const c = toNum(r[iC]); if (c == null) continue; cogs += c; lines++;
        if (c >= 0 && iT >= 0) { const pk = productKey(r[iT] ?? ""); if (pk) soldBy[pk] = (soldBy[pk] ?? 0) + 1; } // ventes (hors lignes de retour, coût négatif)
        if (c === 0 && iT >= 0) { const t = (r[iT] ?? "").trim(); if (t) { zero[t] = (zero[t] ?? 0) + 1; zeroVar[vKey(r)] = (zeroVar[vKey(r)] ?? 0) + 1; } }
      }
      // COÛT OBSERVÉ des produits concernés : médiane du coût par ligne sur leurs AUTRES ventes avec coût (tout le
      // fichier), par variante et par produit — le coût manque souvent sur une variante ou avant sa saisie.
      const obsL: Record<string, number[]> = {};
      if (Object.keys(zero).length) for (const r of data) {
        const c = toNum(r[iC]); const t = (r[iT] ?? "").trim(); if (c == null || !(c > 0) || !zero[t]) continue;
        (obsL[t] ??= []).push(c); (obsL[vKey(r)] ??= []).push(c);
      }
      const med = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const k = Math.floor(s.length / 2); return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
      const observed = Object.fromEntries(Object.entries(obsL).map(([k, xs]) => [k, r2(med(xs))]));
      const nZero = Object.values(zero).reduce((a, x) => a + x, 0);
      return mk("analytics", { cogs: r2(cogs) }, { cogs: `Σ «Cost of goods sold» (coût par article Shopify) · Month=${ym} · ${lines} ligne(s) de vente` },
        { exclusive: true, priority: 100, aux: { cogsZeroLines: zero, cogsZeroVariants: zeroVar, cogsObserved: observed, cogsLines: lines, soldByProduct: soldBy },
          note: nZero ? `COGS Shopify : ${nZero} ligne(s) de vente sur ${lines} sans coût renseigné en ${ym} — complétées par tes coûts SKU (onboarding) quand ils existent.` : undefined });
    }
    // Shopify Payments : réception, PAS le CA.
    if (has(h, "Gross payments")) {
      const g = pick("Gross payments"), t = pick("Transactions");
      return mk("payment", {}, {}, { exclusive: true, priority: 0, ...(g != null && g > 0 ? { aux: { shopifyPaymentsGross: g, shopifyPaymentsTx: t ?? 0 } } : {}),
        note: g != null ? `Shopify Payments (réception, pas le CA) : ${fmtE(g)} ${cur} · ${t ?? "?"} transaction(s) en ${ym}.` : undefined });
    }
    // Séries ventes / trafic : mapping par NOM DE COLONNE exact.
    const v: Record<string, number> = {}; const s: Record<string, string> = {};
    const set = (id: string, label: string, val: number | undefined, tf: (x: number) => number = (x) => x) => { if (val != null) { v[id] = r2(tf(val)); s[id] = src(label); } };
    set("ca", "Net sales", pick("Net sales"));
    set("gross_sales", "Gross sales", pick("Gross sales"));
    const rev = pick("Sales reversals"); set("refunds", rev != null ? "Sales reversals" : "Returns", rev ?? pick("Returns"), Math.abs);
    set("orders", "Orders", pick("Orders"));
    set("shipping_billed", "Shipping charges", pick("Shipping charges")); // recette de livraison → déduite de la logistique
    set("sessions", "Sessions", pick("Sessions"));
    set("add_to_carts", "Sessions with cart additions", pick("Sessions with cart additions"));
    if (!Object.keys(v).length) return mk("analytics", {}, {}, { exclusive: true, priority: 0 }); // ratio dérivé (panier moyen, qté/commande…) : recalculé par le moteur
    // Plusieurs rapports donnent le même fait : Total sales > AOV > Gross sales ; Sessions > Conversion.
    const priority = has(h, "Net sales") ? 100 : has(h, "Average order value") ? 60
      : has(h, "Online store visitors") ? 100 : has(h, "Sessions with cart additions") ? 90 : 50;
    const extras: string[] = [];
    const disc = pick("Discounts"), ship = pick("Shipping charges"), tax = pick("Taxes"), vis = pick("Online store visitors");
    if (disc != null) extras.push(`remises ${fmtE(Math.abs(disc))}`);
    if (ship != null) extras.push(`frais de port facturés ${fmtE(ship)} (hors CA net, déduits de la logistique)`);
    if (tax != null) extras.push(`taxes ${fmtE(tax)}`);
    if (vis != null) extras.push(`${fmtE(vis)} visiteurs`);
    const isRevenue = v.ca != null;
    const totalTTC = pick("Total sales");
    return mk(isRevenue ? "revenue" : "analytics", v, s, {
      exclusive: true, priority, ...(isRevenue ? { revenueCandidate: v.ca } : {}),
      // Contrôles croisés (encaissements, TVA) : ventes TTC encaissables et taxes collectées du mois.
      ...(priority >= 100 && (totalTTC != null || tax != null) ? { aux: { ...(totalTTC != null ? { salesTTC: totalTTC } : {}), ...(tax != null ? { taxesCollected: tax } : {}) } } : {}),
      // Note uniquement sur le rapport de référence (évite les doublons « remises » d'un rapport secondaire).
      note: extras.length && priority >= 100 ? `Shopify ${ym} (« ${short} ») : ${extras.join(" · ")} ${cur}.` : undefined,
    });
  }

  // ---- Rapports CUMULÉS sur une plage (pas de colonne de date) -----------------------------------
  // Un cumul janv.→août ne s'attribue JAMAIS à août : il ne vaut que pour le mois de FIN, et seulement
  // pour ce qui est un état « à date » (stock) ou une répartition explicitement libellée « cumul ».
  const range = filenameRange(name);
  const hasDateCol = has(h, "Day") || has(h, "Month") || has(h, "Date");
  if (range && !hasDateCol) {
    const multi = range.from.slice(0, 7) !== range.to.slice(0, 7);
    const isEnd = range.to.slice(0, 7) === ym;
    const lab = `cumul du ${range.from.split("-").reverse().join("/")} au ${range.to.split("-").reverse().join("/")}`;
    if (!isEnd) return mk("analytics", {}, {}, { exclusive: true, priority: 0, note: `« ${short} » couvre une autre période (${lab}) : non rattaché à ${ym}.` });
    // Stock valorisé : état à date (fin de plage) → valable pour le mois de fin.
    if (has(h, "Ending inventory value")) {
      const i = col("Ending inventory value"), iU = col("Ending inventory units"), iT = col("Product title"); let tot = 0;
      const byP: Record<string, { units: number; value: number }> = {};
      for (const r of data) {
        const n = toNum(r[i]); if (n != null) tot += n;
        const pk = iT >= 0 ? productKey(r[iT] ?? "") : ""; if (!pk) continue;
        const x = (byP[pk] ??= { units: 0, value: 0 }); x.units += Math.max(0, toNum(r[iU]) ?? 0); x.value += Math.max(0, n ?? 0);
      }
      return mk("analytics", { inventory_value: r2(tot) }, { inventory_value: `Σ «Ending inventory value» au ${range.to} · ${data.length} variante(s)` },
        { exclusive: true, priority: 100, aux: { stockByProduct: byP } });
    }
    if (multi) {
      const iT = col("Product title"), iNs = col("Net sales"), iCg = col("Cost of goods sold");
      // Marge par produit (cumul) → matrice produit libellée « cumul ».
      if (iT >= 0 && iNs >= 0 && !has(h, "Product variant title")) {
        const rowsP = data.map((r) => ({ t: (r[iT] ?? "").trim(), ns: toNum(r[iNs]) ?? 0, cg: iCg >= 0 ? (toNum(r[iCg]) ?? 0) : null }))
          .filter((x) => x.t && x.ns > 0).sort((a, b) => b.ns - a.ns).slice(0, 15);
        if (rowsP.length) {
          const withCogs = iCg >= 0;
          const bk: Breakdown = withCogs ? {
            label: `Marge par produit — ${lab}`, total_row: true,
            columns: [
              { key: "net_sales", label: "Ventes nettes", unit: "CUR", align: "right", sort: true },
              { key: "cogs", label: "COGS", unit: "CUR", align: "right" },
              { key: "gross_profit", label: "Marge brute", unit: "CUR", align: "right", emphasis: true },
              { key: "margin", label: "Taux de marge", unit: "%", align: "right" },
            ],
            rows: rowsP.map((x) => ({ label: x.t, value: r2(x.ns), values: { net_sales: r2(x.ns), cogs: r2(x.cg ?? 0), gross_profit: r2(x.ns - (x.cg ?? 0)), margin: x.ns ? Math.round(((x.ns - (x.cg ?? 0)) / x.ns) * 1000) / 10 : 0 } })),
          } : { label: `Top produits (ventes nettes) — ${lab}`, rows: rowsP.map((x) => ({ label: x.t, value: r2(x.ns) })) };
          return mk("analytics", {}, {}, { exclusive: true, priority: withCogs ? 60 : 40, breakdowns: { [withCogs ? "product_margin_period" : "top_products_period"]: bk },
            note: `« ${short} » (${lab}) → répartition par produit ; aucune valeur mensuelle tirée de ce cumul.` });
        }
      }
      // Synthèse de marge : sert à mesurer la couverture des coûts dans Shopify.
      if (has(h, "Net sales without cost recorded")) {
        const n = toNum(data[0]?.[col("Net sales")]), w = toNum(data[0]?.[col("Net sales without cost recorded")]);
        return mk("analytics", {}, {}, { exclusive: true, priority: 0,
          note: n && w != null ? `Sur la période (${lab}), ${Math.round((w / n) * 1000) / 10} % des ventes nettes n'ont pas de coût renseigné dans Shopify (${fmtE(w)} ${cur}).` : undefined });
      }
      return mk("analytics", {}, {}, { exclusive: true, priority: 0 }); // détail par variante d'un cumul : non repris
    }
  }

  // Ventes : "Net sales by order" / "Discounts by order" → CA, commandes, brut, retours, articles.
  if (has(h, "Net sales") && has(h, "Order name")) {
    const iNet = idx(h, "Net sales"), iDate = idx(h, "Day"), iOrder = idx(h, "Order name"),
          iGross = idx(h, "Gross sales"), iRet = idx(h, "Returns"), iProd = idx(h, "Product title at time of sale");
    const orders = new Set<string>(); let ca = 0, gross = 0, ret = 0, units = 0; const prod: Record<string, number> = {}; const daily: Record<string, number> = {};
    for (const r of data) {
      if (!inMonth(r[iDate], ctx.period)) continue;
      const net = toNum(r[iNet]);
      if (net != null) {
        ca += net;
        const day = (r[iDate] ?? "").trim().slice(0, 10); if (day) daily[day] = (daily[day] ?? 0) + net;
        if (net > 0 && r[iOrder]) { orders.add(r[iOrder]); if (iProd >= 0 && (r[iProd] ?? "").trim()) { units++; prod[(r[iProd] ?? "").trim()] = (prod[(r[iProd] ?? "").trim()] ?? 0) + net; } }
      }
      if (iGross >= 0) { const g = toNum(r[iGross]); if (g != null) gross += g; }
      if (iRet >= 0) { const rr = toNum(r[iRet]); if (rr != null) ret += rr; }
    }
    const v: Record<string, number> = { ca: Math.round(ca * 100) / 100, orders: orders.size };
    if (units) v.units = units;
    if (iGross >= 0) v.gross_sales = Math.round(gross * 100) / 100;
    if (iRet >= 0) v.refunds = Math.round(-ret * 100) / 100; // Returns négatifs → remboursements positifs
    const breakdowns: Record<string, { label: string; rows: { label: string; value: number }[] }> = {};
    if (Object.keys(prod).length) {
      breakdowns.top_products = { label: "Top produits (CA net)", rows: topN(prod) };
      // Catalogue COMPLET (jusqu'à 300 SKU) — sert au pré-remplissage de l'onboarding (coûts par SKU).
      breakdowns.products_catalog = { label: "Catalogue produits (ventes du mois)",
        rows: Object.entries(prod).sort((a, b) => b[1] - a[1]).slice(0, 300).map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 })) };
    }
    if (Object.keys(daily).length) breakdowns.daily_sales = { label: "Ventes par jour", rows: Object.entries(daily).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 })) };
    // le fichier riche (avec Gross sales) prime au dédoublonnage
    return mk("revenue", v, {
      ca: `Σ colonne «Net sales» · mois ${ctx.period} · ${orders.size} commande(s)`,
      orders: `décompte des «Order name» distincts (Net sales>0) · mois ${ctx.period}`,
      ...(iGross >= 0 ? { gross_sales: `Σ colonne «Gross sales» · mois ${ctx.period}` } : {}),
      ...(iRet >= 0 ? { refunds: `−Σ colonne «Returns» · mois ${ctx.period}` } : {}),
      ...(units ? { units: `décompte des lignes avec «Product title…» · mois ${ctx.period}` } : {}),
    }, { revenueCandidate: v.ca, exclusive: true, priority: iGross >= 0 ? 95 : 90, breakdowns });
  }
  // Sessions par PAYS ("Sessions by location") → breakdown (et PAS de valeur sessions pour éviter le double-comptage).
  if (has(h, "Session country")) {
    const iC = idx(h, "Session country"), iR = idx(h, "Session region"), iCity = idx(h, "Session city"), iS = idx(h, "Sessions");
    const tot: Record<string, number> = {};
    for (const r of data) {
      if ((r[iR] ?? "") !== "" || (r[iCity] ?? "") !== "") continue; // ne garder que les lignes "total pays"
      const c = (r[iC] ?? "").trim(); const s = toNum(r[iS]); if (c && s != null) tot[c] = (tot[c] ?? 0) + s;
    }
    return mk("analytics", {}, {}, { breakdowns: { sessions_by_country: { label: "Sessions par pays", rows: topN(tot) } } });
  }
  // Sessions / visiteurs (et fichiers de conversion qui portent aussi Sessions)
  if (has(h, "Sessions") && (has(h, "Online store visitors") || has(h, "Conversion rate"))) {
    const iDate = idx(h, "Day"), iSess = idx(h, "Sessions");
    // add_to_carts vient UNIQUEMENT du rapport "Customer behavior" (évite tout double comptage).
    if (iDate < 0) return mk("analytics", {}, {}, { exclusive: true, priority: 0, note: `« ${short} » : pas de colonne de date — sessions non attribuables à ${ym}.` });
    return mk("analytics", { sessions: sumCol(iSess, iDate) }, { sessions: `Σ colonne «Sessions» · mois ${ctx.period}` }, { exclusive: true, priority: has(h, "Online store visitors") ? 100 : 90 });
  }
  // Comportement (totaux mensuels du funnel : une seule ligne)
  if (has(h, "Sessions with cart additions") && has(h, "Sessions that completed checkout") && !has(h, "Day")) {
    const iCart = idx(h, "Sessions with cart additions"); const c = toNum((data[0] ?? [])[iCart]);
    const v: Record<string, number> = {}; if (c != null) v.add_to_carts = c;
    return mk("analytics", v, { add_to_carts: `colonne «Sessions with cart additions» (total mensuel)` }, { exclusive: true, priority: 100 });
  }
  // Nouveaux vs récurrents (tableau de synthèse, pas la série temporelle)
  if (has(h, "New or returning customer") && has(h, "Customers") && !has(h, "Day")) {
    const iType = idx(h, "New or returning customer"), iCust = idx(h, "Customers");
    let nw = 0, ret = 0;
    for (const r of data) { const n = toNum(r[iCust]); if (n == null) continue; if (/new/i.test(r[iType] ?? "")) nw += n; else if (/return/i.test(r[iType] ?? "")) ret += n; }
    return mk("analytics", { new_customers: nw, returning_customers: ret, total_customers: nw + ret },
      { new_customers: `Σ «Customers» où type=New · mois ${ctx.period}`, returning_customers: `Σ «Customers» où type=Returning · mois ${ctx.period}`, total_customers: `nouveaux + récurrents · mois ${ctx.period}` }, { exclusive: true, priority: 90 });
  }
  // Paiements (PSP) : "Net payments by gateway/method" → réception, PAS le CA (+ ventes par pays si dispo).
  if ((has(h, "Payment gateway") || has(h, "Payment method")) && has(h, "Net payments")) {
    const iNet = idx(h, "Net payments"), iCtry = idx(h, "Billing country"), iMethod = idx(h, "Payment method", "Payment gateway");
    let s = 0; const byCtry: Record<string, number> = {}; const byMethod: Record<string, number> = {};
    for (const r of data) {
      const n = toNum(r[iNet]); if (n == null) continue; s += n;
      if (iCtry >= 0) { const c = (r[iCtry] ?? "").trim(); if (c) byCtry[c] = (byCtry[c] ?? 0) + n; }
      if (iMethod >= 0) { const mth = (r[iMethod] ?? "").trim(); if (mth) byMethod[mth] = (byMethod[mth] ?? 0) + n; }
    }
    const breakdowns: Record<string, Breakdown> = {};
    if (Object.keys(byCtry).length) breakdowns.sales_by_country = { label: "Encaissements par pays", rows: topN(byCtry) };
    if (Object.keys(byMethod).length) breakdowns.payments_by_method = { label: "Encaissements par méthode", rows: topN(byMethod) };
    return mk("payment", {}, {}, { note: `Réception PSP (Shopify Payments) : ${Math.round(s).toLocaleString("fr-FR")} ${cur} — réception, pas le CA.`, breakdowns: Object.keys(breakdowns).length ? breakdowns : undefined });
  }
  // FALLBACK ENRICHI : tout export « dimension → total » (recherches, remises, canaux, appareils…)
  // devient un BREAKDOWN exploitable. On EXCLUT les taux/% et les séries temporelles (une somme y serait fausse).
  {
    const lname = name.toLowerCase();
    const isRateOrTime = /\brate\b|conversion|over time|par jour|per day|%/.test(lname) || h.some((x) => /rate|%/.test(x.toLowerCase()));
    const firstIsDate = data.length > 0 && /^\s*(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4})/.test(data[0]?.[0] ?? "");
    if (!isRateOrTime && !firstIsDate && h.length >= 2 && data.length >= 2) {
      // Colonne valeur = dernière colonne majoritairement numérique ; dimension = 1re colonne (texte).
      let iVal = -1;
      for (let c = h.length - 1; c >= 1; c--) {
        if (/previous_year|%|rate|change/i.test(h[c] ?? "")) continue; // jamais une colonne N-1 ou une variation
        const sample = data.slice(0, 6);
        if (sample.filter((r) => toNum(r[c]) != null).length >= Math.min(2, sample.length)) { iVal = c; break; }
      }
      if (iVal > 0) {
        const agg: Record<string, number> = {};
        for (const r of data) { const k = (r[0] ?? "").trim(); const n = toNum(r[iVal]); if (k && n != null && n !== 0) agg[k] = (agg[k] ?? 0) + n; }
        if (Object.keys(agg).length >= 2) {
          const label = (name.replace(/\.[a-z0-9]+$/i, "").replace(/\s*-\s*\d{4}.*$/, "").trim() || "Répartition").slice(0, 60);
          const slug = "shopify_" + (label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "analytics");
          return mk("analytics", {}, {}, {
            breakdowns: { [slug]: { label, rows: topN(agg, 10) } },
            note: `Export « ${label} » → répartition auto (${Object.keys(agg).length} lignes).`,
          });
        }
      }
    }
  }
  return mk("analytics", {}, {}, { note: `Export Shopify analytique (${name}) — non agrégé (info uniquement).` });
}

// ---- Bigblue (3PL) --------------------------------------------------------------
// Détail de facture (FA-XXXX-details) : chaque ligne = une prestation DATÉE (préparation, transport,
// retours, stockage…). Logistique en ENGAGEMENT = Σ des prestations datées du mois (pas la date de facture).
function bigblueInvoice(name: string, rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iD = idx(h, "Date"), iP = idx(h, "Price"), iS = idx(h, "Service"), iCur = idx(h, "Currency");
  let tot = 0, used = 0, undated = 0, undatedAmt = 0, lastDate = ""; const bySvc: Record<string, number> = {};
  for (const r of rows.slice(1)) {
    const p = toNum(r[iP]); if (p == null) continue;
    if (!isoOf(r[iD])) { undated++; undatedAmt += p; continue; }
    if (!inMonth(r[iD], ctx.period)) continue;
    const d = isoOf(r[iD])!; if (d > lastDate) lastDate = d;
    const c = convert(p, (iCur >= 0 ? r[iCur] : "") || ctx.reporting, ctx.factor);
    tot += c; used++; const svc = (r[iS] ?? "").trim() || "Autre"; bySvc[svc] = (bySvc[svc] ?? 0) + c;
  }
  const inv = (name.match(/FA-[A-Z0-9]+?\d{3,}/i) ?? [])[0]?.toUpperCase();
  return { parser: "bigblue_invoice", role: "expense", source_type: "invoice", currency: ctx.reporting,
    values: used ? { shipping_cost: r2(tot) } : {},
    sources: { shipping_cost: `Σ «Price» des prestations Bigblue datées de ${ctx.period.slice(0, 7)}${inv ? ` · facture ${inv}` : ""} · ${used} ligne(s)` },
    breakdowns: used ? { logistics_by_service: { label: "Logistique par prestation (Bigblue)", rows: topN(bySvc, 12) } } : undefined,
    // Plusieurs exports de la MÊME facture (re-téléchargement) → on n'en garde qu'un.
    dedupGroup: inv ? `bigblue_${inv}` : undefined, count: rows.length,
    // coveredTo : dernier jour facturé du mois → un mois facturé à moitié n'est pas sous-compté en silence.
    aux: (undated || lastDate) ? { ...(undated ? { undatedCredits: { n: undated, amount: r2(undatedAmt) } } : {}), ...(lastDate ? { coveredTo: lastDate } : {}) } : undefined };
}

// Export commandes Bigblue : articles expédiés et ventes par pays (TTC). Le CA reste celui de Shopify.
// COHORTES DE RÉACHAT (doctrine §4.3) depuis l'export commandes du 3PL : mois de 1re commande, puis réachat à 60 et
// 90 jours. Un « réachat » juste après une 1re commande RETOURNÉE (≤ 30 j, seule commande suivante) est un échange
// de taille, pas un réachat. Le premier mois du fichier est écarté (historique antérieur inconnu). L'e-mail ne sert
// qu'à regrouper les commandes d'un même client dans cette fonction : il n'est ni stocké ni renvoyé.
export interface CohortRow { month: string; customers: number; n60: number; repeat60: number; orders60: number; n90: number; repeat90: number }
export function repeatCohorts(orders: { key: string; date: string; returned: boolean }[], end: string): CohortRow[] {
  const add = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const by = new Map<string, { date: string; returned: boolean }[]>();
  for (const o of orders) if (o.key && o.date) (by.get(o.key) ?? by.set(o.key, []).get(o.key)!).push(o);
  const first = [...orders].map((o) => o.date).filter(Boolean).sort()[0]?.slice(0, 7);
  const acc: Record<string, { c: number; n60: number; r60: number; o60: number; n90: number; r90: number }> = {};
  for (const os of by.values()) {
    os.sort((a, b) => (a.date < b.date ? -1 : 1));
    const f0 = os[0], m = f0.date.slice(0, 7);
    if (m === first) continue;
    const x = (acc[m] ??= { c: 0, n60: 0, r60: 0, o60: 0, n90: 0, r90: 0 }); x.c++;
    const after = (days: number) => os.slice(1).filter((o) => o.date > f0.date && o.date <= add(f0.date, days));
    const isExchange = (next: { date: string }[]) => f0.returned && next.length === 1 && next[0].date <= add(f0.date, 30);
    if (add(f0.date, 60) <= end) { const nx = after(60); x.n60++; const real = isExchange(nx) ? 0 : nx.length; if (real) x.r60++; x.o60 += 1 + real; }
    if (add(f0.date, 90) <= end) { const nx = after(90); x.n90++; if (nx.length && !isExchange(nx)) x.r90++; }
  }
  const pc = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);
  return Object.entries(acc).sort().map(([month, x]) => ({ month, customers: x.c, n60: x.n60, repeat60: pc(x.r60, x.n60), orders60: x.n60 ? Math.round((x.o60 / x.n60) * 100) / 100 : 0, n90: x.n90, repeat90: pc(x.r90, x.n90) }));
}

function bigblueOrders(_name: string, rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iD = idx(h, "Date"), iSt = idx(h, "Order Status"), iTp = idx(h, "Total Price"), iN = idx(h, "Number Items Ordered"), iCo = idx(h, "Country"), iE = idx(h, "Customer Email");
  let orders = 0, units = 0, ttc = 0, cancelled = 0, returned = 0; const byCo: Record<string, number> = {};
  // Cohortes : sur TOUT le fichier (pas seulement le mois), jusqu'à la fin du mois standardisé.
  const cohortOrders = iE >= 0 ? rows.slice(1).filter((r) => !/cancel/i.test(r[iSt] ?? "")).map((r) => ({ key: (r[iE] ?? "").trim().toLowerCase(), date: isoOf(r[iD]) ?? "", returned: /^return/i.test((r[iSt] ?? "").trim()) }))
    .filter((o) => o.date && o.date <= lastDayOf(ctx.period)) : [];
  const cohorts = cohortOrders.length ? repeatCohorts(cohortOrders, lastDayOf(ctx.period)) : [];
  for (const r of rows.slice(1)) {
    if (!inMonth(r[iD], ctx.period)) continue;
    if (/cancel/i.test(r[iSt] ?? "")) { cancelled++; continue; }
    if (/^return/i.test((r[iSt] ?? "").trim())) returned++;
    orders++; units += toNum(r[iN]) ?? 0; const p = toNum(r[iTp]) ?? 0; ttc += p;
    const co = (r[iCo] ?? "").trim(); if (co) byCo[co] = (byCo[co] ?? 0) + p;
  }
  return { parser: "bigblue_orders", role: "analytics", source_type: "sales_export", currency: ctx.reporting,
    values: orders ? { units } : {}, exclusive: true, priority: 100, ...(orders ? { aux: { shippedOrders: orders, returnedOrders: returned, ...(cohorts.length ? { cohorts } : {}) } } : {}),
    sources: { units: `Σ «Number Items Ordered» des commandes Bigblue de ${ctx.period.slice(0, 7)} (hors annulées) · ${orders} commande(s)` },
    breakdowns: orders ? { sales_by_country: { label: "Ventes expédiées par pays (TTC, Bigblue)", rows: topN(byCo, 10) } } : undefined,
    note: orders ? `Bigblue ${ctx.period.slice(0, 7)} : ${orders} commandes expédiées (${cancelled} annulée(s)), ${units} articles, ${fmtE(ttc)} ${ctx.reporting} TTC.` : undefined };
}

// Clé produit commune Shopify / 3PL : titre en capitales, sans la taille en suffixe (« BODY NOIR - M » → « BODY NOIR »).
export const productKey = (t: string) => t.toUpperCase().replace(/\s+/g, " ").trim()
  .replace(/\s*[-/]\s*(XXS|XS|S|M|L|XL|XXL|XXXL|TU|T\.?U\.?|ONE SIZE|\d{2})$/i, "")
  .replace(/\s+(XXS|XS|S|M|L|XL|XXL|XXXL|TU)$/, "").trim(); // taille collée au nom (« TOP COL ROULÉ NOIR S »)

// Export retours Bigblue : volume et motifs (le montant remboursé est déjà dans les « reversals » Shopify).
const RETURN_REASON: Record<string, string> = {
  ITEM_TOO_SMALL: "Trop petit", ITEM_TOO_BIG: "Trop grand", ITEM_DISLIKED: "Ne plaît pas", DAMAGED_ITEM: "Endommagé",
  WRONG_DESCRIPTION: "Description erronée", WRONG_ITEM_RECEIVED: "Mauvais article reçu", OTHER: "Autre",
};
function bigblueReturns(_name: string, rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iD = idx(h, "Return creation date"), iR = idx(h, "Return reason"), iF = idx(h, "Refund fee amount"), iP = idx(h, "Product Name");
  let n = 0, fees = 0; const byR: Record<string, number> = {}, byP: Record<string, number> = {};
  for (const r of rows.slice(1)) {
    if (!inMonth(r[iD], ctx.period)) continue;
    n++; fees += toNum(r[iF]) ?? 0;
    if (iP >= 0) { const pk = productKey(r[iP] ?? ""); if (pk) byP[pk] = (byP[pk] ?? 0) + 1; }
    const k = RETURN_REASON[(r[iR] ?? "").trim()] ?? ((r[iR] ?? "").trim() || "Non précisé"); byR[k] = (byR[k] ?? 0) + 1;
  }
  return { parser: "bigblue_returns", role: "analytics", source_type: "other", currency: ctx.reporting, values: {}, sources: {},
    ...(n ? { aux: { returnedItems: n, returnsByProduct: byP, returnsByReason: byR } } : {}),
    breakdowns: n ? { returns_by_reason: { label: "Retours par motif (Bigblue)", rows: topN(byR, 10) } } : undefined,
    note: n ? `Bigblue ${ctx.period.slice(0, 7)} : ${n} article(s) retourné(s)${fees ? `, frais de retour facturés aux clients ${r2(fees)} ${ctx.reporting}` : ""}.` : undefined };
}

// Réceptions fournisseurs Bigblue : information de réassort (pas une charge du mois).
function bigblueInbound(_name: string, rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iD = idx(h, "Arrival Date", "Creation Date"), iQ = idx(h, "Accepted Quantity"), iSup = idx(h, "Supplier");
  let q = 0; const sup = new Set<string>();
  for (const r of rows.slice(1)) { if (!inMonth(r[iD], ctx.period)) continue; q += toNum(r[iQ]) ?? 0; if ((r[iSup] ?? "").trim()) sup.add(r[iSup].trim()); }
  return { parser: "bigblue_inbound", role: "analytics", source_type: "other", currency: ctx.reporting, values: {}, sources: {},
    note: q ? `Réceptions ${ctx.period.slice(0, 7)} : ${fmtE(q)} unité(s) entrées en stock (${[...sup].join(", ") || "fournisseur non précisé"}).` : undefined };
}

// ---- Pennylane (export « transaction banking ») ---------------------------------
// Pas de colonne de solde, plusieurs comptes, catégories Pennylane PEU FIABLES (encaissements Shopify
// classés « Logiciels », virements fournisseur en « Frais bancaires ») → classement par CONTREPARTIE.
// Base DÉCAISSEMENTS : sert aux charges hors-exports (pub, outils, frais) et à la trésorerie.
type DebitCat = "refund" | "ads" | "logistics" | "tools" | "bankfees" | "fx" | "vat" | "social" | "tax" | "payroll" | "stock" | "internal" | "loan" | "ignore" | "other" | "unknown";
const RESTO_DEBIT: Partial<Record<DebitCat, string>> = { stock: "food_cost", ads: "marketing", payroll: "payroll", social: "payroll",
  tools: "other_opex", bankfees: "other_opex", fx: "other_opex", logistics: "other_opex", other: "other_opex", tax: "taxes" };
const AD_PLATFORMS: [RegExp, string][] = [
  [/snap group|snapchat/i, "Snapchat"], [/google ireland|adwords|google\s*ads/i, "Google"],
  [/facebk|facebook|meta platforms/i, "Meta"], [/tiktok|bytedance/i, "TikTok"],
  [/pinterest/i, "Pinterest"], [/microsoft.{0,12}ads|bing ads/i, "Microsoft"],
];
const counterparty = (w: string): string => {
  // Libellé composé par un connecteur comptable (Xero, QuickBooks, Zoho Books) : « Contact · référence · mémo ».
  // La contrepartie est le contact seul : un numéro de facture en ferait une contrepartie différente par facture.
  const parts = w.split(" · "); if (parts.length > 1 && parts[0].trim()) w = parts[0];
  const s = w.replace(/\s+/g, " ");
  const m = s.match(/POUR:\s*([^0-9]{3,40}?)(?:\s+\d{2}\s+\d{2}|\s+BQ\b|\s+REF\b|\s+DATE\b|$)/i)
    ?? s.match(/\bDE:\s*([^0-9]{3,40}?)(?:\s+ID:|\s+MOTIF|\s+REF\b|$)/i)
    ?? s.match(/\b(?:to|from)\s+([^(]{3,40}?)(?:\s*\(|$)/i);
  return (m ? m[1] : s.slice(0, 32)).trim().replace(/\s{2,}/g, " ");
};
/** Une règle du conseiller nomme-t-elle cette contrepartie ? */
const matchesRule = (w: string, rules?: { match: string }[]) => { const d = w.toLowerCase().replace(/\s+/g, " "); return (rules ?? []).some((r) => !!r.match?.trim() && d.includes(r.match.toLowerCase().replace(/\s+/g, " ").trim())); };
function classifyDebit(w: string, rules?: { match: string; category: string; amount?: number }[], amount?: number): { cat: DebitCat; platform?: string } {
  const d = w.toLowerCase().replace(/\s+/g, " ");
  // Règle « au montant » (ex. PayPal 6 628 € = remboursement de prêt) avant les règles au libellé seul (PayPal = pub).
  const abs = amount == null ? null : Math.round(Math.abs(amount) * 100);
  const ordered = [...(rules ?? []).filter((r) => r.amount != null && abs != null && Math.round(Math.abs(r.amount) * 100) === abs), ...(rules ?? []).filter((r) => r.amount == null)];
  for (const r of ordered) if (r.match && d.includes(r.match.toLowerCase().replace(/\s+/g, " ").trim())) {
    const c = r.category.toLowerCase();
    const map: Record<string, DebitCat> = { ads: "ads", pub: "ads", publicite: "ads", tools: "tools", outils: "tools", payroll: "payroll", salaires: "payroll",
      cogs: "stock", stock: "stock", achats: "stock", internal: "internal", interne: "internal", ignore: "ignore", fin: "fx", other: "other", autre: "other",
      loan: "loan", emprunt: "loan", pret: "loan",
      logistics: "logistics", logistique: "logistics", tax: "tax", impots: "tax", vat: "vat", tva: "vat", bankfees: "bankfees", frais: "bankfees" };
    return { cat: map[c] ?? "other", platform: map[c] === "ads" ? r.match : undefined };
  }
  if (/^refund:|remboursement client/i.test(w)) return { cat: "refund" };
  for (const [re, p] of AD_PLATFORMS) if (re.test(w)) return { cat: "ads", platform: p };
  if (/bigblue|cubyn|sendcloud|boxtal|colissimo|chronopost|mondial relay|dhl|ups\b|gls\b/i.test(w)) return { cat: "logistics" };
  // Remboursement d'emprunt : le CAPITAL n'est pas une charge (financement) — hors résultat.
  if (/ech[eé]ance (de )?pr[eê]t|pr[eê]t n°|remboursement (d'|de |du )?(pr[eê]t|emprunt)/i.test(w)) return { cat: "loan" };
  // Frais bancaires AVANT la TVA : « cotisation mensuelle … TVA à 20 % » est un frais, pas un reversement.
  // (« débit mensuel carte » = total des achats carte du mois → à qualifier, ce n'est PAS un frais.)
  if (/tenue de compte|\bcions?\b|commission|frais bancaires|agios|cotisation mensuelle/i.test(w)) return { cat: "bankfees" };
  if (/\btva\b|\bvat\b/i.test(w)) return { cat: "vat" };
  if (/urssaf|retraite|prevoyance|mutuelle/i.test(w)) return { cat: "social" };
  if (/dgfip|impot|\bcfe\b|cotisation fonciere/i.test(w)) return { cat: "tax" };
  if (SALARY.test(w)) return { cat: "payroll" };
  if (FX_FEE.test(w)) return { cat: "fx" };
  if (SAAS.test(w) || /shopify international|klaviyo|gorgias|zapier|triple ?whale|judge\.me|recharge|loox|yotpo/i.test(w)) return { cat: "tools" };
  return { cat: "unknown" };
}
// REGISTRE : transactions BRUTES d'un relevé Pennylane, sans catégorie figée ni conversion. Le classement
// se fait à la LECTURE (règles du moment) → une nouvelle règle reclasse tout l'historique sans relire le fichier.
// Clé de dédoublonnage stable d'un export à l'autre (compte, date, montant, libellé, rang des doublons du jour).
export type { DebitCat };
export { classifyDebit, counterparty };
export interface BankTx { account: string; date: string; amount: number; currency: string | null; label: string; counterparty: string; dedup: string }
export function pennylaneTransactions(text: string, fileName = ""): BankTx[] | null {
  if (/^# Feuille: /m.test(text.slice(0, 300))) {
    for (const block of text.split(/^# Feuille: .*$/m)) { const t = pennylaneTransactions(block.trim(), fileName); if (t) return t; }
    return null;
  }
  let rows = parseCsv(text); let h = rows[0] ?? [];
  if (!(has(h, "Wording") && has(h, "Amount") && (has(h, "Bank account") || has(h, "Suivi de trésorerie") || has(h, "Justified")))) {
    // Relevé à montant signé (Wise, Slash…) : mêmes mouvements, ramenés à la forme de l'export Pennylane.
    const s = signedStatement(fileName, rows, { isoOf, toNum });
    if (!s) return null;
    rows = s.rows; h = rows[0];
  }
  const iD = idx(h, "Date"), iA = idx(h, "Amount"), iW = idx(h, "Wording", "Label", "Libellé"), iB = idx(h, "Bank account", "Account"),
        iT = idx(h, "Third"), iCm = idx(h, "Comments"), iCur = idx(h, "Currency");
  const seen = new Map<string, number>(); const out: BankTx[] = [];
  for (const r of rows.slice(1)) {
    const date = isoOf(r[iD]); const amount = toNum(r[iA]); if (!date || amount == null) continue;
    const account = ((iB >= 0 ? r[iB] : "") || "compte").trim();
    const wording = String(r[iW] ?? "").replace(/\s+/g, " ").trim();
    const label = [wording, iT >= 0 ? r[iT] : "", iCm >= 0 ? r[iCm] : ""].filter((x) => x && String(x).trim()).join(" ").replace(/\s+/g, " ").trim();
    const base = `${account}|${date}|${amount}|${wording.toLowerCase()}`;
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
    out.push({ account, date, amount, currency: iCur >= 0 && r[iCur] ? String(r[iCur]).trim().toUpperCase() : null, label, counterparty: counterparty(wording), dedup: `${base}#${n}` });
  }
  return out;
}

// PRESTATAIRES DE PAIEMENT reconnus dans les encaissements — base de l'estimation des frais de paiement quand
// aucun relevé de prestataire ne les donne. Ordre = priorité (« PayPal … MOTIF: Shopify » est un versement PayPal).
const PSP_PATTERNS: [RegExp, string][] = [
  [/klarna/i, "Klarna"], [/scalapay/i, "Scalapay"], [/\balma\b/i, "Alma"], [/\boney\b/i, "Oney"], [/\bfloa\b/i, "Floa"],
  [/paypal/i, "PayPal"], [/stripe/i, "Stripe"], [/adyen/i, "Adyen"], [/mollie/i, "Mollie"], [/checkout\.?com/i, "Checkout.com"],
  [SUMUP, "SumUp"], [VIVA, "Viva.com"], [MYPOS, "myPOS"], [/payplug/i, "PayPlug"], [/amazon pay/i, "Amazon Pay"], [/shopify/i, "Shopify Payments"],
];
// Journal d'un prestataire synchronisé comme un « compte » (ex. compte Stripe branché sur la boutique, dans Pennylane) :
// une ligne par paiement de commande, montant BRUT (les frais ne sont pas déduits ligne à ligne).
const PSP_LEDGER_CHARGE = /^charge:|gid:\/\/shopify\/payment/i;
export type PspInflows = Record<string, { gross: number; net: number; n: number }>;

function pennylaneBank(_name: string, rows: string[][], ctx: ParseCtx): ParsedExtract {
  const h = rows[0];
  const iD = idx(h, "Date"), iA = idx(h, "Amount"), iW = idx(h, "Wording", "Label", "Libellé"), iB = idx(h, "Bank account", "Account"),
        iT = idx(h, "Third"), iCm = idx(h, "Comments"), iCur = idx(h, "Currency");
  const ym = ctx.period.slice(0, 7);
  const v: Record<string, number> = {};
  const byPlat: Record<string, number> = {}; const excl: Record<string, number> = {}; const unk: Record<string, number> = {};
  const moves: BankMove[] = [];
  let inflow = 0, used = 0, debits = 0, vatPaid = 0;
  const flowsByAcc: Record<string, { d: string; a: number }[]> = {};
  const psp: PspInflows = {};
  for (const r of rows.slice(1)) {
    const d = isoOf(r[iD]); const amt = toNum(r[iA]); if (!d || amt == null) continue;
    const acc = (iB >= 0 ? r[iB] : "") || "compte";
    const a = convert(amt, iCur >= 0 ? r[iCur] : ctx.reporting, ctx.factor);
    (flowsByAcc[acc] ??= []).push({ d, a });
    if (d.slice(0, 7) !== ym) continue;
    used++;
    if (keepMoves(ctx) && a !== 0 && moves.length < MOVES_CAP) moves.push([d, r2(a), [r[iW], iT >= 0 ? r[iT] : "", iCm >= 0 ? r[iCm] : ""].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().slice(0, 140), acc]);
    // Virement du compte de paiement vers la banque du client : ni encaissement, ni dépense (les flux des comptes restent).
    if (isOwnTransfer(r[iW])) { if (a < 0) excl["virements internes"] = (excl["virements internes"] ?? 0) - a; continue; }
    if (a >= 0) { // encaissements (Shopify, Klarna, Scalapay, PayPal…) = RÉCEPTION, jamais du CA
      inflow += a;
      if (!isOutOfTreasury(acc, ctx.treasuryPerimeter)) {
        const w = [r[iW], iT >= 0 ? r[iT] : "", iCm >= 0 ? r[iCm] : ""].filter(Boolean).join(" ");
        if (PSP_LEDGER_CHARGE.test(w)) { const x = (psp["Stripe"] ??= { gross: 0, net: 0, n: 0 }); x.gross += a; x.n++; }
        else { const hit = PSP_PATTERNS.find(([re]) => re.test(w)); if (hit) { const x = (psp[hit[1]] ??= { gross: 0, net: 0, n: 0 }); x.net += a; x.n++; } }
      }
      continue;
    }
    const w = [r[iW], iT >= 0 ? r[iT] : "", iCm >= 0 ? r[iCm] : ""].filter(Boolean).join(" ");
    const { cat, platform } = classifyDebit(w, ctx.categoryRules, amt);
    const x = -a; debits += x; if (cat === "vat") vatPaid += x;
    // Commission prélevée sur un compte Viva.com, SumUp ou myPOS : frais de paiement, sauf règle du conseiller.
    if ((cat === "bankfees" || cat === "unknown") && isPaymentFee(acc, w) && !matchesRule(w, ctx.categoryRules)) { add(v, "payment_fees", x); continue; }
    // Restaurant : les achats fournisseurs SONT les matières du mois (pas d'export de coûts par article comme en
    // e-commerce) ; pub → marketing ; outils, frais bancaires, change et transport → autres charges.
    const restoId = /^restau/.test(ctx.activity ?? "") ? RESTO_DEBIT[cat] : undefined;
    if (restoId) { add(v, restoId, x); continue; }
    switch (cat) {
      case "ads": add(v, "ads_total", x); if (platform === "Meta") add(v, "ads_meta", x); if (platform === "Google") add(v, "ads_google", x); byPlat[platform ?? "Autre"] = (byPlat[platform ?? "Autre"] ?? 0) + x; break;
      case "tools": add(v, "platform_fees", x); break;
      case "payroll": case "social": add(v, "payroll", x); break;
      case "bankfees": case "other": add(v, "other_opex", x); break;
      case "fx": add(v, "financial_result", -x); break;
      case "tax": add(v, "taxes", x); break;
      case "unknown": { const cp = counterparty(String(r[iW] ?? "")); unk[cp] = (unk[cp] ?? 0) + x; break; }
      default: { const lab = { refund: "remboursements clients (déjà dans les retours Shopify)", logistics: "logistique réglée (comptée via les factures du 3PL)", vat: "TVA reversée", stock: "achats de stock", internal: "virements internes", loan: "remboursements d'emprunt (capital, hors résultat)", ignore: "ignorés (règle)" }[cat as string] ?? cat; excl[lab] = (excl[lab] ?? 0) + x; }
    }
  }
  for (const k of Object.keys(v)) v[k] = r2(v[k]);
  const sources: Record<string, string> = {};
  const via = ctx.bankLabel || "Pennylane";
  const baseSrc = `relevé bancaire (${via}), débits de ${ym} classés par contrepartie · base décaissements`;
  for (const k of Object.keys(v)) sources[k] = k === "ads_total" ? `${baseSrc} : ${Object.entries(byPlat).map(([p, x]) => `${p} ${fmtE(x)}`).join(" + ")}` : baseSrc;

  // Trésorerie : pas de solde dans l'export → reconstitution depuis un SOLDE DE RÉFÉRENCE par compte,
  // sur les seuls comptes du périmètre de trésorerie (carte des flux).
  const allAccounts = Object.keys(flowsByAcc);
  const outside = allAccounts.filter((a) => isOutOfTreasury(a, ctx.treasuryPerimeter));
  const accounts = allAccounts.filter((a) => !outside.includes(a));
  const anchors = ctx.bankAnchors ?? [];
  // Correspondance EXACTE du nom de compte (« Error Company » ≠ « ERROR COMPANY » : deux comptes distincts) ;
  // tolérance à la casse seulement si elle reste sans ambiguïté.
  const lc = (s: string) => s.trim().toLowerCase();
  const anchorOf = (acc: string) => anchors.find((x) => x.account.trim() === acc.trim())
    ?? (allAccounts.filter((a) => lc(a) === lc(acc)).length === 1 ? anchors.find((x) => lc(x.account) === lc(acc)) : undefined);
  const balAt = (acc: string, dateISO: string): number | null => {
    const an = anchorOf(acc);
    if (!an || !isoOf(an.date) || typeof an.balance !== "number" || !isFinite(an.balance)) return null;
    const ad = isoOf(an.date)!; let b = an.currency ? convert(an.balance, an.currency, ctx.factor) : an.balance; // compte en devise : converti comme ses mouvements
    for (const f of flowsByAcc[acc]) { if (dateISO >= ad) { if (f.d > ad && f.d <= dateISO) b += f.a; } else if (f.d > dateISO && f.d <= ad) b -= f.a; }
    return b;
  };
  const cashNotes: string[] = [];
  let cashMissing: string[] = [];   // comptes dont le solde de fin de mois reste inconnu (la trésorerie du mois est alors partielle)
  if (accounts.length) {
    const end = lastDayOf(ctx.period), prevEnd = lastDayOf(prevPeriod(ctx.period));
    const ends = accounts.map((acc) => ({ acc, e: balAt(acc, end), s: balAt(acc, prevEnd) }));
    const missing = ends.filter((x) => x.e == null).map((x) => x.acc);
    cashMissing = missing;
    if (!missing.length) {
      v.cash_end = r2(ends.reduce((s, x) => s + (x.e ?? 0), 0));
      v.cash_start = r2(ends.reduce((s, x) => s + (x.s ?? 0), 0));
      sources.cash_end = `solde de référence par compte (onboarding) ± mouvements ${via} jusqu'au ${end} · ${accounts.length} compte(s)`;
      sources.cash_start = `idem au ${prevEnd}`;
    } else {
      const net = accounts.reduce((s, acc) => s + flowsByAcc[acc].filter((f) => f.d.slice(0, 7) === ym).reduce((a, f) => a + f.a, 0), 0);
      cashNotes.push(`Flux net de trésorerie ${ym} : ${net >= 0 ? "+" : ""}${fmtE(net)} ${ctx.reporting} (${accounts.length} compte(s)). Solde de fin de mois non calculable : ${ctx.bankLabel ? `${via} ne donne pas le solde de ces comptes` : "l'export Pennylane n'a pas de colonne de solde"} — renseigne un solde de référence pour : ${missing.join(", ")}.`);
    }
  }
  const unkTop = Object.entries(unk).sort((a, b) => b[1] - a[1]);
  const unkTot = unkTop.reduce((s, [, x]) => s + x, 0);
  const outNet = outside.map((acc) => ({ acc, net: flowsByAcc[acc].filter((f) => f.d.slice(0, 7) === ym).reduce((a, f) => a + f.a, 0) }));
  const notes = [
    `Banque ${ym} : encaissements ${fmtE(inflow)} ${ctx.reporting} (réception clients/PSP, hors CA).`,
    outside.length ? `Hors trésorerie (carte des flux) : ${outNet.map((o) => `${o.acc} (flux net du mois ${o.net >= 0 ? "+" : ""}${fmtE(o.net)} ${ctx.reporting})`).join(", ")} — ses dépenses restent dans le résultat, son solde et ses flux ne comptent pas dans ta trésorerie.` : "",
    Object.keys(excl).length ? `Exclu des charges : ${Object.entries(excl).map(([k, x]) => `${k} ${fmtE(x)}`).join(" · ")}.` : "",
    ...cashNotes,
  ].filter(Boolean);
  return { parser: "pennylane_bank", role: "bank", source_type: "bank_statement", currency: ctx.reporting, values: v, sources, count: used,
    breakdowns: Object.keys(byPlat).length ? { ads_by_platform: { label: "Dépense pub par plateforme (banque)", rows: topN(byPlat, 8) } } : undefined,
    aux: { bankAccounts: allAccounts, ...(outside.length ? { outsideTreasury: outside } : {}), ...(cashMissing.length ? { cashMissing } : {}), ...(moves.length ? { moves } : {}), inflow: r2(inflow),
      ...(Object.keys(psp).length ? { pspInflows: Object.fromEntries(Object.entries(psp).map(([k, x]) => [k, { gross: r2(x.gross), net: r2(x.net), n: x.n }])) } : {}), totalDebits: r2(debits), vatPaid: r2(vatPaid),
      netFlow: r2(accounts.reduce((s, acc) => s + flowsByAcc[acc].filter((f) => f.d.slice(0, 7) === ym).reduce((a, f) => a + f.a, 0), 0)),
      ...(unkTot ? { unqualifiedDebits: unkTop.slice(0, 40).map(([label, value]) => ({ label, value: r2(value) })), unqualifiedTotal: r2(unkTot) } : {}) },
    note: notes.join(" ") };
}

// ---- relevé « retraits / dépôts / solde » (banques de Hong Kong, des Émirats…) ----------------------------
// Export CSV d'une banque de détail : quelques lignes d'en-tête (banque, titulaire, n° de compte, période, solde
// d'ouverture), puis une ligne par mouvement avec deux colonnes de montant (débit, crédit) et le solde. Lu EXACTEMENT
// pour la trésorerie (début, fin, flux net du mois) ; les charges ne sont PAS lues ici : un libellé bancaire ne dit
// pas la nature d'une dépense, ce sont les pièces (paie, factures, inventaire) qui la donnent.
const DC_DEBIT = /^(withdrawals?|debits?|débits?|money out|paid out|retraits?)\b/i;
const DC_CREDIT = /^(deposits?|credits?|crédits?|money in|paid in|dépôts?)\b/i;
const colOf = (h: string[], re: RegExp) => h.findIndex((c) => re.test(c.trim()));
// Virement entre comptes du client (courant ↔ épargne) : compté dans le flux net, pas dans les encaissements.
const DC_INTERNAL = /\b(transfer (from|to)\b.*\ba\/?c\b|internal transfer|own account|virement (interne|entre comptes))/i;
export function debitCreditStatement(text: string, ctx: ParseCtx): ParsedExtract | null {
  const rows = parseCsv(text);
  const hi = rows.slice(0, 25).findIndex((r) => colOf(r, /^(value |transaction |posting )?date\b/i) >= 0 && colOf(r, DC_DEBIT) >= 0 && colOf(r, DC_CREDIT) >= 0 && colOf(r, /^(running )?balance\b/i) >= 0);
  if (hi < 0) return null;
  const h = rows[hi];
  const iDate = colOf(h, /^(value |transaction |posting )?date\b/i), iDeb = colOf(h, DC_DEBIT), iCre = colOf(h, DC_CREDIT), iBal = colOf(h, /^(running )?balance\b/i);
  const iDesc = colOf(h, /^(transaction )?(details?|description|narrative|particulars|libellé)/i);
  const pre = rows.slice(0, hi);
  const preVal = (re: RegExp) => { const r = pre.find((x) => re.test((x[0] ?? "").trim())); return r ? (r.slice(1).find((c) => c.trim()) ?? "").trim() : ""; };
  const curOf = (s: string) => (s.match(/\(([A-Z]{3})\)/) ?? [])[1];
  const cur = (curOf(h[iBal] ?? "") ?? curOf(h[iDeb] ?? "") ?? curOf(preVal(/^account (number|no)/i)) ?? ctx.reporting).toUpperCase();
  const account = (preVal(/^account (number|no\.?)/i).replace(/\s*\(.*\)\s*$/, "") || preVal(/^account name/i) || "compte").trim();
  const openingRow = pre.find((x) => /^opening balance/i.test((x[0] ?? "").trim()));
  const opening = openingRow ? toNum(openingRow.slice(1).find((c) => toNum(c) != null)) : null;
  const ym = ctx.period.slice(0, 7);
  let first: { bal: number; amt: number } | null = null, last: number | null = null, inflow = 0, outflow = 0, net = 0, internal = 0, used = 0, before = false;
  const moves: BankMove[] = [];
  let closing: number | null = null, allIn = 0, allOut = 0, breaks = 0, breakAt: string | undefined, low: number | null = null, lowAt: string | undefined, prevBal: number | null = null;
  for (const r of rows.slice(hi + 1)) {
    const d = isoOf(r[iDate]);
    if (!d) {                               // solde de clôture, mentions de bas de page
      if (/^(closing|ending|final) balance|^solde (final|de cloture|de clôture|fin)/i.test((r[0] ?? "").trim())) closing = toNum(r.slice(1).find((c) => toNum(c) != null)) ?? closing;
      continue;
    }
    if (d.slice(0, 7) < ym) { before = true; const b = toNum(r[iBal]); if (b != null) { last = b; prevBal = b; } continue; }
    if (d.slice(0, 7) > ym) continue;
    const deb = Math.abs(toNum(r[iDeb]) ?? 0), cre = Math.abs(toNum(r[iCre]) ?? 0), bal = toNum(r[iBal]);
    const amt = cre - deb;
    // Suite des soldes : chaque ligne doit donner le solde précédent plus son mouvement (sinon une ligne manque).
    const from: number | null = prevBal ?? (!before && opening != null && !first ? opening : null);
    if (bal != null) { if (from != null && Math.abs(from + amt - bal) > 0.011) { breaks++; breakAt ??= d; } prevBal = bal; if (low == null || bal < low) { low = bal; lowAt = d; } }
    allIn += cre; allOut += deb;
    if (!first && bal != null) first = { bal, amt };
    if (bal != null) last = bal;
    net += amt; used++;
    if (keepMoves(ctx) && amt !== 0 && moves.length < MOVES_CAP) moves.push([d, r2(convert(amt, cur, ctx.factor)), String(iDesc >= 0 ? r[iDesc] ?? "" : "").replace(/\s+/g, " ").trim().slice(0, 140), account]);
    if (iDesc >= 0 && DC_INTERNAL.test(r[iDesc] ?? "")) { internal += cre + deb; continue; }
    inflow += cre; outflow += deb;
  }
  if (!used && last == null) return null;
  const conv = (x: number) => r2(convert(x, cur, ctx.factor));
  const v: Record<string, number> = {};
  const sources: Record<string, string> = {};
  // Début du mois : le solde d'ouverture si le relevé commence avec le mois, sinon le solde juste avant le 1er mouvement.
  const fromOpening = !before && opening != null;
  const start = fromOpening ? opening : first ? first.bal - first.amt : before ? last : null;
  if (start != null) { v.cash_start = conv(start); sources.cash_start = fromOpening ? `« Opening balance » du relevé (${account})` : `solde avant le premier mouvement du mois (${account})`; }
  if (last != null) { v.cash_end = conv(last); sources.cash_end = `dernier solde du mois, colonne « ${h[iBal]} » (${account})`; }
  const statement: StatementFacts = { account, ...(start != null ? { start: conv(start) } : {}), ...(last != null ? { end: conv(last) } : {}), ...(fromOpening ? { opening: conv(opening!) } : {}),
    ...(closing != null ? { closing: conv(closing) } : {}), inflow: conv(allIn), outflow: conv(allOut), n: used, breaks, ...(breakAt ? { breakAt } : {}), ...(low != null ? { low: conv(low), lowAt } : {}) };
  return { parser: "bank_debit_credit", role: "bank", source_type: "bank_statement", currency: ctx.reporting, values: v, sources, count: used,
    aux: { bankAccounts: [account], ...(moves.length ? { moves } : {}), ...(keepMoves(ctx) ? { statement } : {}), inflow: conv(inflow), totalDebits: conv(outflow), netFlow: conv(net) },
    note: `Relevé ${account} (${cur}) : ${used} mouvement(s) du mois, encaissements ${fmtE(conv(inflow))}, sorties ${fmtE(conv(outflow))}${internal ? `, virements entre comptes ${fmtE(conv(internal))} (hors encaissements)` : ""}. Les charges se lisent dans les pièces, pas dans les libellés bancaires.` };
}

// ---- relevé à montant signé (Wise, Slash, Revolut… : une ligne par mouvement) -------------------------------
// Reconnu à ses colonnes (bankRows.ts), puis lu comme un export Pennylane : débits classés par contrepartie (pub par
// régie, outils, salaires…), débits inconnus laissés à qualifier, virements entre comptes écartés. Trésorerie : la
// colonne de solde du relevé quand elle suit les mouvements ; sinon un solde de référence par compte, comme Pennylane.
export const BANK_ROWS = "bank_rows";
/** Relevé lu mouvement par mouvement : ses mouvements vont au registre, et une banque reliée par connecteur le remplace. */
export const isBankRows = (parser: string | null | undefined): boolean => parser === "pennylane_bank" || parser === BANK_ROWS;
function signedBank(name: string, rows: string[][], ctx: ParseCtx): ParsedExtract | null {
  const s = signedStatement(name, rows, { isoOf, toNum });
  if (!s) return null;
  const via = ctx.bankLabel || s.bank || "relevé déposé";
  const p = pennylaneBank(name, s.rows, { ...ctx, bankAnchors: [...s.anchors, ...(ctx.bankAnchors ?? [])], bankLabel: via });
  p.parser = BANK_ROWS;
  if (s.bank) p.aux = { ...(p.aux ?? {}), bankName: s.bank };
  const ym = ctx.period.slice(0, 7);
  const own = new Set(s.anchors.map((a) => a.account));
  const outside = new Set((p.aux?.outsideTreasury as string[] | undefined) ?? []);
  const counted = ((p.aux?.bankAccounts as string[] | undefined) ?? []).filter((a) => !outside.has(a));
  if (!p.count) {
    // Le relevé ne porte aucun mouvement de ce mois : son solde n'est pas celui du mois.
    delete p.values.cash_end; delete p.values.cash_start;
    if (p.aux) delete p.aux.cashMissing;
  } else if (p.values.cash_end != null && counted.length && counted.every((a) => own.has(a))) {
    p.sources.cash_end = `dernier solde du mois affiché par le relevé (${via}), colonne « ${s.balanceCol} » · ${counted.length} compte(s)`;
    p.sources.cash_start = `solde affiché par le relevé (${via}) au ${lastDayOf(prevPeriod(ctx.period))}, colonne « ${s.balanceCol} »`;
  }
  const m = s.byMonth[ym];
  p.note = [
    `Relevé ${via}${name ? ` « ${name} »` : ""} : mouvements du ${s.from} au ${s.to}, ${p.count ?? 0} en ${ym}${p.count ? "" : " (ce relevé ne couvre pas le mois)"}.`,
    p.count ? p.note : "",
    m?.skipped ? `${m.skipped} mouvement(s) refusé(s) ou annulé(s) laissé(s) de côté (${fmtE(m.skippedAmount)}).` : "",
    m?.pending ? `${m.pending} mouvement(s) encore en attente à la date de l'export, compté(s) (${fmtE(m.pendingAmount)}).` : "",
  ].filter(Boolean).join(" ");
  return p;
}

// ---- routeur ------------------------------------------------------------------

// Renvoie un ParsedExtract si un parser déterministe reconnaît le fichier, sinon null (→ IA).
export function parseFile(name: string, text: string, ctx: ParseCtx): ParsedExtract | null {
  if (!text || !text.trim()) return null;
  // SAF-T (PT) : fichier de ventes XML des caisses et logiciels de facturation portugais (toutes activités).
  if (isSaftPt(text)) return parseSaft(name, text, ctx);
  // Excel multi-feuilles (« # Feuille: X » en tête de chaque bloc) → on essaie chaque feuille.
  if (/^# Feuille: /m.test(text.slice(0, 300))) {
    for (const block of text.split(/^# Feuille: .*$/m)) { const p = parseFile(name, block.trim(), ctx); if (p) return p; }
    return null;
  }
  // Routage sur l'EN-TÊTE seul (bon marché), puis lecture économe des formats très larges.
  const nl = text.search(/\r?\n/);
  const head = parseCsv(nl > 0 ? text.slice(0, nl) : text)[0] ?? [];
  const lean = (names: string[]) => parseCsvKeep(text, new Set(names.map((n) => idx(head, n)).filter((i) => i >= 0)));
  // Restauration : les exports e-commerce (Shopify, Bigblue, Stripe, Quaderno, Whop) n'existent pas dans ce métier.
  // Un export de caisse a souvent les mêmes en-têtes (« Net sales », « Gross sales ») : il ne doit pas être lu
  // comme un rapport Shopify. Seuls les lecteurs de relevés bancaires restent actifs.
  const shop = !/^restau/.test(ctx.activity ?? "");
  if (shop && has(head, "External Order ID") && has(head, "Number Items Ordered"))
    return bigblueOrders(name, lean(["Date", "Order Status", "Total Price", "Number Items Ordered", "Country", "Customer Email"]), ctx); // e-mail : cohortes, jamais stocké
  if (shop && has(head, "Cost of goods sold") && has(head, "Month") && (has(head, "Order name") || has(head, "Sale ID")))
    return shopify(name, lean(["Month", "Order name", "Sale ID", "Product title at time of sale", "Product variant title at time of sale", "Cost of goods sold"]), ctx);

  const rows = parseCsv(text);
  if (rows.length < 2) return null;
  const h = rows[0];
  // Relevé « retraits / dépôts / solde » à en-tête décalé (banques HK, EAU) : avant les autres lecteurs bancaires.
  if (!has(h, "Wording")) { const dc = debitCreditStatement(text, ctx); if (dc) return dc; }

  // Bigblue (3PL) et Pennylane : formats stables, reconnus par leurs en-têtes.
  if (shop && has(h, "Service") && has(h, "UnitPrice") && has(h, "Price")) return bigblueInvoice(name, rows, ctx);
  if (shop && has(h, "Return reason") && has(h, "Return creation date")) return bigblueReturns(name, rows, ctx);
  if (shop && has(h, "Inbound Shipment ID")) return bigblueInbound(name, rows, ctx);
  if (has(h, "Wording") && has(h, "Amount") && (has(h, "Bank account") || has(h, "Suivi de trésorerie") || has(h, "Justified")))
    return pennylaneBank(name, rows, ctx);

  // Shopify : détecté par les en-têtes caractéristiques de ses rapports.
  const shopifyHit = shop && (has(h, "Net sales") || has(h, "Gross sales") || has(h, "Cost of goods sold") || has(h, "Gross payments") ||
    has(h, "Ending inventory value") || has(h, "Quantity ordered per order") || has(h, "Average order value") ||
    has(h, "Online store visitors") || has(h, "Sessions with cart additions") ||
    has(h, "New or returning customer") || has(h, "Search query") || has(h, "Customer first order date") ||
    has(h, "Checkout conversion rate") || has(h, "Sessions") || (has(h, "Day") && has(h, "Total sales")) ||
    ((has(h, "Payment gateway") || has(h, "Payment method")) && has(h, "Net payments")));
  if (shopifyHit) { const s = shopify(name, rows, ctx); if (s) return s; }

  if (shop && has(h, "Converted Amount") && has(h, "Captured")) return stripePayments(rows, ctx);
  if (shop && (has(h, "Arrival Date (UTC)") || (has(h, "Destination Name") && has(h, "Source Type")))) return stripePayouts(rows, ctx);
  if (shop && has(h, "document_type") && has(h, "accounting_currency")) return quaderno(rows, ctx);
  if (shop && has(h, "Payment Amount") && has(h, "Total Amount USD (Including Fees)")) return whopExport(rows, ctx);
  if (has(h, "Timestamp") && has(h, "Additional Information") && has(h, "Balance")) return ebury(rows, ctx);
  if (has(h, "Paid In") && has(h, "Paid Out")) return bankSigned(rows, ctx, "3S Money");
  if (has(h, "Account IBAN") && has(h, "Transaction type")) return bankSigned(rows, ctx, "Wio");
  if (has(h, "Balance") && (has(h, "Amount") || has(h, "Transaction amount")) && (has(h, "Currency") || has(h, "Account currency")))
    return bankSigned(rows, ctx, "Banque");
  // Relevé à montant signé que rien d'autre n'a reconnu (Wise, Slash…). Secteurs à table des sources (restauration,
  // hôtellerie) : inchangé, le relevé y reste lu selon sa nature.
  if (!/^(restau|hotel|h[ôo]tel)/i.test(ctx.activity ?? "")) return signedBank(name, rows, ctx);
  return null;
}
