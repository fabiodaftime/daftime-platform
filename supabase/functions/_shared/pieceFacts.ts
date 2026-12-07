// FAITS LUS LIGNE À LIGNE DANS LES PIÈCES EN TABLEAU (restauration). Module PUR.
// Le programme d'audit recoupe les pièces entre elles au jour près (caisse ↔ terminal ↔ banque, caisse ↔ plateformes
// de livraison) : il lui faut les lignes, pas seulement les totaux que l'IA remonte. Ces lecteurs sont exacts
// (aucune IA) et souples : colonnes reconnues en français et en anglais, dans n'importe quel ordre ; une colonne
// absente laisse simplement le champ vide, et un tableau non reconnu ne donne rien (le test correspondant est alors
// listé « non couvert »).

import type { DocKind } from "./docKinds.ts";
import { isoOf as isoBase, toNum } from "./parsers.ts";

export type DayFacts = { date: string; gross?: number; discounts?: number; comps?: number; net?: number; service?: number; total?: number;
  food?: number; beverage?: number; covers?: number; dinein?: number; takeaway?: number; delivery?: Record<string, number>; tenders?: Record<string, number> };
export type PspRow = { date: string; scheme: string; gross: number; fee: number; net: number; rate?: number; settle?: string };
export type DeliveryRow = { date: string; platform: string; gross: number; fee: number; net: number; rate?: number; payout?: string; orders?: number };
/** Facture d'un grand livre d'achats ou de frais généraux. status : « paid » / « open » si le document le dit. */
export type InvoiceRow = { date: string; supplier: string; ref?: string; cat?: string; desc?: string; amount: number; due?: string; status?: "paid" | "open"; paidOn?: string };
/** Achat immobilisé (équipement, travaux) : tenu hors des charges du mois par le document lui-même. */
export type AssetRow = { date: string; supplier: string; ref?: string; label?: string; amount: number; paidOn?: string };
/** Un tableau de factures (une feuille) : son titre, ses lignes et les totaux que le document affiche. */
export type InvoiceLedger = { title: string; rows: InvoiceRow[]; totals: { label: string; amount: number }[] };
export type StockItem = { cat?: string; item: string; unit?: string; qty: number; unitCost?: number; value?: number };
export type StockCount = { items: StockItem[]; totals: { label: string; amount: number }[] };
/** Ligne d'un registre de paie. ee / er : cotisations retenues au salarié / payées par l'employeur. */
export type StaffRow = { id?: string; name?: string; role?: string; basic?: number; overtime?: number; gross?: number; ee?: number; net?: number; er?: number; hours?: number };
export type PayrollFacts = {
  staff: StaffRow[]; totals?: StaffRow;
  /** Taux de cotisation affichés dans les en-têtes (« Employee MPF (5%) »), quand le document les donne. */
  rates?: { ee?: number; er?: number };
  /** Extras et temps partiels payés à part (une ligne par paiement). */
  casual?: { date: string; hours?: number; rate?: number; amount: number }[];
  /** Récapitulatif du coût du personnel (libellé, montant). */
  summary?: { label: string; amount: number }[];
};
export type PieceFacts = { days?: DayFacts[]; psp?: { rows: PspRow[]; otherFees: number }; delivery?: DeliveryRow[]; ledgers?: InvoiceLedger[]; assets?: AssetRow[]; stock?: StockCount; payroll?: PayrollFacts };

/** Version des lecteurs : la changer fait relire les pièces concernées (elle entre dans la clé du cache de lecture). */
export const FACTS_VERSION = 4;

const norm = (s: string | undefined) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\([^)]*\)/g, " ").replace(/[_\s]+/g, " ").trim();
// Séparateur du tableau : virgule (exports anglais, tableurs convertis), point-virgule (exports français) ou tabulation.
function delimiterOf(text: string): string {
  const lines = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 12), count = (d: string) => lines.reduce((a, l) => a + l.replace(/"[^"]*"/g, "").split(d).length - 1, 0);
  const semi = count(";"), tab = count("\t"), comma = count(",");
  return tab > semi && tab > comma ? "\t" : semi > comma * 0.6 && semi >= lines.length ? ";" : ",";
}
function table(text: string): string[][] {
  const d = delimiterOf(text), rows: string[][] = [];
  let row: string[] = [], cur = "", q = false;
  const end = () => { row.push(cur); cur = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === d) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; end(); }
    else cur += c;
  }
  if (cur !== "" || row.length) end();
  return rows;
}
const blocks = (text: string): string[][][] => (/^# Feuille: /m.test(text) ? text.split(/^# Feuille: .*$/m) : [text]).filter((b) => b.trim()).map(table);
// Dates : celles des relevés (aaaa-mm-jj, jj/mm/aaaa), plus jj.mm.aaaa, jj-mm-aaaa et « 3 Nov 2026 » / « 03-nov.-26 ».
const MONTHS: Record<string, number> = { jan: 1, janv: 1, feb: 2, fev: 2, fevr: 2, mar: 3, mars: 3, apr: 4, avr: 4, may: 5, mai: 5, jun: 6, juin: 6, jul: 7, juil: 7, aug: 8, aou: 8, aout: 8,
  sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
function isoOf(v: string | undefined): string | null {
  const base = isoBase(v); if (base) return base;
  const t = String(v ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const pad = (x: string | number) => String(x).padStart(2, "0"), year = (y: string) => (y.length === 2 ? `20${y}` : y);
  let m = t.match(/^(\d{1,2})[.-](\d{1,2})[.-](\d{4}|\d{2})\b/);
  if (m && +m[2] >= 1 && +m[2] <= 12) return `${year(m[3])}-${pad(m[2])}-${pad(m[1])}`;
  m = t.match(/^(?:[a-z]{2,4}\.?,? )?(\d{1,2})[ -]([a-z]{3,9})\.?[ -](\d{4}|\d{2})\b/);
  const mo = m ? MONTHS[m[2]] ?? MONTHS[m[2].slice(0, 4)] ?? MONTHS[m[2].slice(0, 3)] : undefined;
  return m && mo ? `${year(m[3])}-${pad(mo)}-${pad(m[1])}` : null;
}
const money = (s: string | undefined): number | null => toNum(String(s ?? "").replace(/%/g, ""));
const pctOf = (s: string | undefined): number | null => { const x = money(s); return x == null ? null : Math.round((/%/.test(String(s)) || x > 1 ? x / 100 : x) * 1e6) / 1e6; };
const TOTAL_ROW = /^(grand )?(sous[- ]?)?(sub ?)?total\b|^totaux\b|\b(total|totaux)$/;
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Ligne d'en-tête : la première (dans les 25 premières) où chaque motif exigé trouve une colonne. */
function header(rows: string[][], need: RegExp[]): { h: number; head: string[] } | null {
  const h = rows.slice(0, 25).findIndex((r) => { const hs = r.map(norm); return need.every((re) => hs.some((x) => re.test(x))); });
  return h < 0 ? null : { h, head: rows[h].map(norm) };
}
const col = (head: string[], re: RegExp, not?: RegExp) => head.findIndex((x) => re.test(x) && !(not && not.test(x)));

// ── Ventes par jour (détail de caisse) ────────────────────────────────────────────────────────────────────────────
const D_DATE = /^(date|jour|day)\b/, D_NET = /^(net sales|ventes nettes|ca net|ca ht|net|total net)$/, D_GROSS = /^(gross sales|ventes brutes|ca brut|brut|gross)$/;
function dailySales(rows: string[][]): DayFacts[] | null {
  const hd = header(rows, [D_DATE, /sales|ventes|\bca\b|revenue|total/]);
  if (!hd) return null;
  const { h, head } = hd, data = rows.slice(h + 1);
  // La colonne de date est celle dont les lignes se lisent comme des dates (« Day » peut porter « Mon », « Tue »…).
  const iDate = head.findIndex((x, i) => D_DATE.test(x) && data.slice(0, 5).some((r) => isoOf(r[i])));
  if (iDate < 0) return null;
  const iGross = col(head, D_GROSS), iDisc = col(head, /discount|remise/), iComp = col(head, /\bcomps?\b|void|offert|annul/), iNet = col(head, D_NET);
  const iServ = col(head, /service charge|^service$/), iTot = col(head, /^total (revenue|revenu|encaisse|ttc|collected|collecte)|^total$/);
  const iFood = col(head, /^(food|nourriture|cuisine|solides?)\b/), iBev = col(head, /^(beverage|beverages|boissons?|bar|drinks?|liquides?)\b/);
  const iCov = col(head, /^(covers total|couverts total|couverts|covers|pax|guests)$/);
  const covParts = head.map((x, i) => (/^(covers?|couverts) (lunch|dinner|midi|soir|dejeuner|diner)$/.test(x) ? i : -1)).filter((i) => i >= 0);
  const iIn = col(head, /^(dine.?in|sur place|salle)\b/), iAway = col(head, /^(take.?away|takeout|a emporter|emporte|vente a emporter)\b/);
  const deliv = head.map((x, i) => { const m = x.match(/^(?:delivery|livraison)\b\s*(.*)$/); return m ? { i, name: (m[1].replace(/\b(net )?(sales|ventes)\b/g, "").trim() || "livraison") } : null; }).filter((x): x is { i: number; name: string } => !!x);
  const tend = head.map((x, i) => { const m = x.match(/^(?:paid|paye|payes|paiement|paiements|reglement|reglements|tender|encaisse)\b\s*(?:par |en |by )?(.+)$/); return m ? { i, name: m[1].trim() } : null; }).filter((x): x is { i: number; name: string } => !!x);
  if (iNet < 0 && iGross < 0 && iTot < 0) return null;
  const out: DayFacts[] = [];
  for (const r of data) {
    const date = isoOf(r[iDate]); if (!date) continue;
    const d: DayFacts = { date };
    const put = (k: "gross" | "discounts" | "comps" | "net" | "service" | "total" | "food" | "beverage" | "covers" | "dinein" | "takeaway", i: number) => { if (i >= 0) { const x = money(r[i]); if (x != null) d[k] = k === "discounts" || k === "comps" ? Math.abs(x) : x; } };
    put("gross", iGross); put("discounts", iDisc); put("comps", iComp); put("net", iNet); put("service", iServ); put("total", iTot);
    put("food", iFood); put("beverage", iBev); put("covers", iCov); put("dinein", iIn); put("takeaway", iAway);
    if (d.covers == null && covParts.length) { const xs = covParts.map((i) => money(r[i])).filter((x): x is number => x != null); if (xs.length) d.covers = xs.reduce((a, b) => a + b, 0); }
    for (const { i, name } of deliv) { const x = money(r[i]); if (x != null) (d.delivery ??= {})[name] = x; }
    for (const { i, name } of tend) { const x = money(r[i]); if (x != null) (d.tenders ??= {})[name] = x; }
    if (Object.keys(d).length > 1) out.push(d);
  }
  return out.length >= 3 ? out : null;
}

// ── Relevé du terminal de paiement ────────────────────────────────────────────────────────────────────────────────
const RATE = /rate|taux/, FEE = /fee|frais|commission|mdr/, P_GROSS = /gross|brut|transaction amount|montant (de la )?transaction|sales amount/;
function pspReport(rows: string[][]): PieceFacts["psp"] | null {
  const hd = header(rows, [P_GROSS, /date/, /fee|frais|commission|mdr|net/]);
  if (!hd) return null;
  const { h, head } = hd;
  const iSettle = col(head, /settle\w* date|date (de |du )?(reglement|versement|remise|paiement)|payout date|value date|date de valeur/);
  const iDate = head.findIndex((x, i) => /date/.test(x) && i !== iSettle);
  const iScheme = col(head, /scheme|card type|type de carte|brand|marque|reseau|method|moyen|type/, /date/);
  const iGross = col(head, P_GROSS), iRate = col(head, RATE), iFee = col(head, FEE, RATE), iNet = col(head, /^net|net settlement|montant net|net amount|net verse/);
  if (iDate < 0 || iGross < 0) return null;
  const out: PspRow[] = []; let otherFees = 0;
  for (const r of rows.slice(h + 1)) {
    if (TOTAL_ROW.test(norm(r.find((c) => c.trim())))) continue;
    const date = isoOf(r[iDate]); if (!date) continue;
    const gross = money(r[iGross]), fee = iFee >= 0 ? money(r[iFee]) : null, net = iNet >= 0 ? money(r[iNet]) : null;
    // Ligne sans vente (location du terminal, frais fixes) : des frais en plus, retenus sur un versement.
    if (gross == null || gross === 0) { if (fee != null) otherFees += Math.abs(fee); if (net != null && net !== 0) out.push({ date, scheme: "frais", gross: 0, fee: Math.abs(fee ?? -net), net, ...(iSettle >= 0 && isoOf(r[iSettle]) ? { settle: isoOf(r[iSettle])! } : {}) }); continue; }
    const f = fee != null ? Math.abs(fee) : net != null ? gross - net : 0, rate = iRate >= 0 ? pctOf(r[iRate]) : null, settle = iSettle >= 0 ? isoOf(r[iSettle]) : null;
    out.push({ date, scheme: (iScheme >= 0 ? r[iScheme] : "").trim() || "cartes", gross, fee: r2(f), net: net ?? r2(gross - f), ...(rate != null ? { rate } : {}), ...(settle ? { settle } : {}) });
  }
  return out.filter((x) => x.gross > 0).length >= 2 ? { rows: out, otherFees: r2(otherFees) } : null;
}

// ── Relevé des plateformes de livraison ───────────────────────────────────────────────────────────────────────────
const PLATFORM = /platform|plateforme|partner|partenaire|channel|canal|marketplace/;
function deliveryStatement(rows: string[][]): DeliveryRow[] | null {
  const hd = header(rows, [PLATFORM, /gross|brut|sales|ventes|order value|montant/, /date/]);
  if (!hd) return null;
  const { h, head } = hd;
  const iPayout = col(head, /payout date|date (de |du )?(versement|paiement|reglement)|paid on|payment date/);
  const iDate = head.findIndex((x, i) => /date/.test(x) && i !== iPayout && !/week|semaine/.test(x));
  const iPlat = col(head, PLATFORM), iOrders = col(head, /^(orders|commandes|nb commandes|order count)$/);
  const iRate = col(head, RATE), iFee = col(head, FEE, RATE), iNet = col(head, /^net|net payout|montant net|net verse/);
  const iGross = col(head, /gross|brut|order value|^sales|^ventes|montant/, /net|commission|fee|frais/);
  if (iDate < 0 || iGross < 0) return null;
  const out: DeliveryRow[] = [];
  for (const r of rows.slice(h + 1)) {
    if (TOTAL_ROW.test(norm(r.find((c) => c.trim()))) || /^total\b/.test(norm(r[iPlat]))) continue;
    const date = isoOf(r[iDate]), gross = money(r[iGross]); if (!date || gross == null) continue;
    const fee = iFee >= 0 ? money(r[iFee]) : null, net = iNet >= 0 ? money(r[iNet]) : null;
    const f = fee != null ? Math.abs(fee) : net != null ? gross - net : 0, rate = iRate >= 0 ? pctOf(r[iRate]) : null, payout = iPayout >= 0 ? isoOf(r[iPayout]) : null, orders = iOrders >= 0 ? money(r[iOrders]) : null;
    out.push({ date, platform: (r[iPlat] ?? "").trim() || "livraison", gross, fee: r2(f), net: net ?? r2(gross - f), ...(rate != null ? { rate } : {}), ...(payout ? { payout } : {}), ...(orders != null ? { orders } : {}) });
  }
  return out.length >= 2 ? out : null;
}

// ── Grand livre d'achats et de frais généraux ─────────────────────────────────────────────────────────────────────
const SUPPLIER = /^(supplier|fournisseur|vendor|payee|beneficiaire|tiers|creditor|nom du fournisseur|supplier name)\b/;
const AMOUNT = /^(amount|montant|total|net amount|invoice amount|montant ttc|montant ht|ttc|ht)\b/;
const DESC = /^(description|designation|libelle|detail|details|objet|item|asset|immobilisation|bien|equipement|equipment)\b/;
const PAID_ON = /^paid on|date (de |du )?(paiement|reglement)|payment date|paye le|regle le|reglee? le/;
// Tableau des immobilisations du mois (équipements, travaux) : reconnu à son titre ou à sa colonne « Asset ».
const ASSET_SHEET = /fixed asset|immobilis|capex|capital expenditure|investissement|asset addition|acquisitions? d (immobilisation|equipement)/;
function fixedAssets(rows: string[][]): AssetRow[] | null {
  const hd = header(rows, [/date/, SUPPLIER, AMOUNT]);
  if (!hd) return null;
  const { h, head } = hd, title = rows.slice(0, h).map((r) => norm(r.find((c) => c.trim()))).join(" ");
  if (!ASSET_SHEET.test(title) && !head.some((x) => /^(asset|immobilisation)\b/.test(x))) return null;
  const iPaid = col(head, PAID_ON), iDate = head.findIndex((x, i) => /date/.test(x) && i !== iPaid), iSup = col(head, SUPPLIER), iAmt = col(head, AMOUNT), iLabel = col(head, DESC);
  const iRef = col(head, /invoice (no|number|#)|^(no|n|numero|num|ref|reference)\b|facture n|n facture|numero de facture|piece/, /date/);
  const out: AssetRow[] = [];
  for (const r of rows.slice(h + 1)) {
    const date = isoOf(r[iDate]), amount = money(r[iAmt]), supplier = (r[iSup] ?? "").trim();
    if (!date || !supplier || amount == null) continue;
    const ref = iRef >= 0 ? (r[iRef] ?? "").trim() : "", label = iLabel >= 0 ? (r[iLabel] ?? "").trim().slice(0, 120) : "", paidOn = iPaid >= 0 ? isoOf(r[iPaid]) : null;
    out.push({ date, supplier, amount, ...(ref && !/^[-–—.]*$/.test(ref) ? { ref } : {}), ...(label ? { label } : {}), ...(paidOn ? { paidOn } : {}) });
  }
  return out.length ? out : null;
}
const OPEN = /outstanding|unpaid|open|impaye|non paye|non regle|a payer|en attente|due\b|\bdu$|overdue|en retard/, PAID = /paid|paye|regle|solde|settled/;
function invoiceLedger(rows: string[][]): InvoiceLedger | null {
  const hd = header(rows, [/date/, SUPPLIER, AMOUNT]);
  if (!hd) return null;
  const { h, head } = hd;
  const iDue = col(head, /due date|echeance|date d echeance|date limite/), iPaid = col(head, /^paid on|date (de |du )?(paiement|reglement)|payment date|paye le|regle le|reglee? le/);
  const iDate = head.findIndex((x, i) => /date/.test(x) && i !== iDue && i !== iPaid);
  const iSup = col(head, SUPPLIER), iAmt = col(head, AMOUNT), iRef = col(head, /invoice (no|number|#)|^(no|n|numero|num|ref|reference)\b|facture n|n facture|numero de facture|piece/, /date/);
  const iCat = col(head, /^(category|categorie|famille|expense type|type de (charge|depense)|nature|type|account|compte)\b/), iStatus = col(head, /^(status|statut|etat)\b/);
  const iDesc = col(head, DESC);
  if (iDate < 0 || iSup < 0 || iAmt < 0) return null;
  const out: InvoiceRow[] = [], totals: { label: string; amount: number }[] = [];
  for (const r of rows.slice(h + 1)) {
    const date = isoOf(r[iDate]), amount = money(r[iAmt]), supplier = (r[iSup] ?? "").trim();
    if (!date || !supplier) {
      // Ligne de total affichée par le document : gardée pour vérifier que les lignes s'additionnent bien.
      const label = r.map((c) => c.trim()).find((c) => /total/i.test(c));
      if (label && amount != null) totals.push({ label, amount });
      continue;
    }
    if (amount == null) continue;
    const st = iStatus >= 0 ? norm(r[iStatus]) : "", paidOn = iPaid >= 0 ? isoOf(r[iPaid]) : null, due = iDue >= 0 ? isoOf(r[iDue]) : null;
    const status = paidOn ? "paid" : OPEN.test(st) ? "open" : PAID.test(st) ? "paid" : iPaid >= 0 ? "open" : undefined;
    const ref = iRef >= 0 ? (r[iRef] ?? "").trim() : "", cat = iCat >= 0 ? (r[iCat] ?? "").trim() : "", desc = iDesc >= 0 ? (r[iDesc] ?? "").trim().slice(0, 120) : "";
    out.push({ date, supplier, amount, ...(ref && !/^[-–—.]*$/.test(ref) ? { ref } : {}), ...(cat ? { cat } : {}), ...(desc ? { desc } : {}), ...(due ? { due } : {}), ...(status ? { status } : {}), ...(paidOn ? { paidOn } : {}) });
  }
  const title = rows.slice(0, h).map((r) => r.find((c) => c.trim())?.trim() ?? "").filter(Boolean).join(" ").slice(0, 160);
  return out.length >= 2 ? { title, rows: out, totals } : null;
}

// ── Fiche d'inventaire (comptage valorisé) ────────────────────────────────────────────────────────────────────────
const ITEM = /^(item|article|designation|produit|product|libelle|description|ingredient|reference)\b/, QTY = /^(quantity|qty|quantite|qte|stock|counted|compte|count)\b/;
const UNIT_COST = /unit cost|cout unitaire|prix unitaire|^pu\b|cost per|prix d achat|unit price|^cout$|^cost$/, VALUE = /^(value|valeur|total value|valeur totale|montant|total|stock value|valeur du stock|extended)\b/;
function stockCount(rows: string[][]): StockCount | null {
  const hd = header(rows, [ITEM, QTY, /cost|cout|prix|value|valeur|montant/]);
  if (!hd) return null;
  const { h, head } = hd;
  const iItem = col(head, ITEM), iQty = col(head, QTY), iCost = col(head, UNIT_COST), iVal = col(head, VALUE, UNIT_COST);
  const iCat = col(head, /^(category|categorie|famille|family|group|groupe|type)\b/), iUnit = col(head, /^(unit|unite|uom|u)$/);
  if (iItem < 0 || iQty < 0 || (iCost < 0 && iVal < 0)) return null;
  const items: StockItem[] = [], totals: { label: string; amount: number }[] = [];
  for (const r of rows.slice(h + 1)) {
    const item = (r[iItem] ?? "").trim(), qty = money(r[iQty]), unitCost = iCost >= 0 ? money(r[iCost]) : null, value = iVal >= 0 ? money(r[iVal]) : null;
    const label = r.map((c) => c.trim()).find((c) => /total/i.test(c));
    if (label && qty == null) { if (value != null) totals.push({ label, amount: value }); continue; }
    if (!item || qty == null || (unitCost == null && value == null)) continue;
    const cat = iCat >= 0 ? (r[iCat] ?? "").trim() : "", unit = iUnit >= 0 ? (r[iUnit] ?? "").trim() : "";
    items.push({ item, qty, ...(cat ? { cat } : {}), ...(unit ? { unit } : {}), ...(unitCost != null ? { unitCost } : {}), ...(value != null ? { value } : {}) });
  }
  return items.length >= 3 ? { items, totals } : null;
}

// ── Registre de paie ──────────────────────────────────────────────────────────────────────────────────────────────
const W_ID = /^(staff id|employee id|emp id|id|matricule|code|n)$/, W_NAME = /^(name|nom|staff name|employee name|full name|nom et prenom|nom prenom|employee|employe|salarie|collaborateur|staff)$/;
const W_GROSS = /^(gross pay|gross salary|gross|salaire brut|brut|total brut|remuneration brute)$/, W_NET = /^(net pay|net salary|net|net a payer|salaire net|net paye|net verse)$/;
const W_CONTRIB = /mpf|cotis|contribution|pension|social|cpf|retraite|charges|deduction|retenue|gosi|cnss/;
function payRegister(rows: string[][]): Pick<PayrollFacts, "staff" | "totals" | "rates"> | null {
  const hd = header(rows, [/^(staff|employee|employe|salarie|name|nom|matricule|position|poste|collaborateur)/, /gross|brut|net pay|net a payer|salaire net|net salary/]);
  if (!hd) return null;
  const { h, head } = hd;
  const iId = col(head, W_ID), iName = col(head, W_NAME), iRole = col(head, /^(position|poste|role|fonction|job title|title|emploi|qualification)\b/);
  const iBasic = col(head, /^(basic|base|salaire de base|basic salary|fixe|salaire fixe)\b/), iOt = col(head, /overtime|heures sup|^hs\b|^ot\b/);
  const iGross = col(head, W_GROSS), iNet = col(head, W_NET), iHours = col(head, /^(hours|heures)\b|hours worked|heures travaillees/, /overtime|sup/);
  const iEe = head.findIndex((x) => W_CONTRIB.test(x) && /\bemployee\b|salarial|salarie|\bee\b|deduction|retenue/.test(x) && !/employer|patronal/.test(x));
  const iEr = head.findIndex((x) => W_CONTRIB.test(x) && /\bemployer\b|patronal|\ber\b/.test(x));
  if ((iId < 0 && iName < 0 && iRole < 0) || (iGross < 0 && iNet < 0)) return null;
  const read = (r: string[]): StaffRow => {
    const o: StaffRow = {};
    const put = (k: "basic" | "overtime" | "gross" | "ee" | "net" | "er" | "hours", i: number) => { if (i >= 0) { const x = money(r[i]); if (x != null) o[k] = k === "ee" ? Math.abs(x) : x; } };
    put("basic", iBasic); put("overtime", iOt); put("gross", iGross); put("ee", iEe); put("net", iNet); put("er", iEr); put("hours", iHours);
    return o;
  };
  const staff: StaffRow[] = []; let totals: StaffRow | undefined;
  for (const r of rows.slice(h + 1)) {
    const first = norm(r.find((c) => c.trim()));
    if (TOTAL_ROW.test(first)) { const tt = read(r); if (Object.keys(tt).length) totals = tt; continue; }
    const id = iId >= 0 ? (r[iId] ?? "").trim() : "", name = iName >= 0 ? (r[iName] ?? "").trim() : "", role = iRole >= 0 ? (r[iRole] ?? "").trim() : "";
    const o = read(r);
    if ((!id && !name && !role) || (o.gross == null && o.net == null)) continue;
    staff.push({ ...(id ? { id } : {}), ...(name ? { name } : {}), ...(role ? { role } : {}), ...o });
  }
  if (!staff.length) return null;
  const rateOf = (i: number) => { const m = i >= 0 ? String(rows[h][i]).match(/(\d+(?:[.,]\d+)?)\s*%/) : null; return m ? Math.round(Number(m[1].replace(",", ".")) * 1e4) / 1e6 : undefined; };
  const ee = rateOf(iEe), er = rateOf(iEr);
  return { staff, ...(totals ? { totals } : {}), ...(ee != null || er != null ? { rates: { ...(ee != null ? { ee } : {}), ...(er != null ? { er } : {}) } } : {}) };
}
function casualPay(rows: string[][]): PayrollFacts["casual"] | null {
  const hd = header(rows, [/date/, /hours|heures/, /amount|montant|total/]);
  if (!hd) return null;
  const { h, head } = hd, iDate = col(head, /date/), iHours = col(head, /hours|heures/), iRate = col(head, RATE), iAmt = col(head, /amount|montant|total/);
  const out: NonNullable<PayrollFacts["casual"]> = [];
  for (const r of rows.slice(h + 1)) {
    const date = isoOf(r[iDate]), amount = money(r[iAmt]); if (!date || amount == null) continue;
    const hours = money(r[iHours]), rate = iRate >= 0 ? money(r[iRate]) : null;
    out.push({ date, amount, ...(hours != null ? { hours } : {}), ...(rate != null ? { rate } : {}) });
  }
  return out.length ? out : null;
}
/** Récapitulatif « libellé, montant » d'un coût de personnel : gardé seulement s'il porte un total. */
function costSummary(rows: string[][]): PayrollFacts["summary"] | null {
  const out: NonNullable<PayrollFacts["summary"]> = [];
  for (const r of rows) {
    const cells = r.map((c) => c.trim()).filter(Boolean); if (cells.length !== 2) continue;
    const amount = money(cells[1]); if (amount == null || money(cells[0]) != null) continue;
    out.push({ label: cells[0].slice(0, 90), amount });
  }
  return out.length >= 2 && out.some((x) => /total|masse salariale/i.test(x.label)) ? out.slice(0, 20) : null;
}

/** Faits d'une pièce en texte (CSV, ou tableur converti), selon sa nature. Nature inconnue : chaque lecteur est essayé.
 *  null si rien n'est reconnu. */
export function pieceFacts(kind: DocKind | null | undefined, text: string): PieceFacts | null {
  const any = !kind || kind === "other";
  const out: PieceFacts = {};
  const best = <T>(read: (rows: string[][]) => T | null, size: (x: T) => number): T | null => {
    let b: T | null = null;
    for (const rows of blocks(text)) { const x = read(rows); if (x && (!b || size(x) > size(b))) b = x; }
    return b;
  };
  if (any || kind === "pos" || kind === "pos_detail") { const d = best(dailySales, (x) => x.length); if (d) out.days = d; }
  if (any || kind === "psp") { const p = best(pspReport, (x) => x!.rows.length); if (p) out.psp = p; }
  if (any || kind === "delivery") { const d = best(deliveryStatement, (x) => x.length); if (d) out.delivery = d; }
  // Grand livre : toutes les feuilles sont gardées (achats de matières, frais généraux…).
  // Les immobilisations du mois sont lues à part : elles ne sont pas des charges.
  if (any || kind === "purchases") {
    const bs = blocks(text), fa = bs.map(fixedAssets), assets = fa.flatMap((x) => x ?? []);
    const ls = bs.filter((_, i) => !fa[i]).map(invoiceLedger).filter((x): x is InvoiceLedger => !!x);
    if (ls.length) out.ledgers = ls;
    if (assets.length && (ls.length || kind === "purchases")) out.assets = assets;
  }
  if (any || kind === "inventory") { const st = best(stockCount, (x) => x.items.length); if (st) out.stock = st; }
  // Paie : le registre, puis (seulement s'il est là, ou si le document est classé « paie ») les extras et le récapitulatif.
  if (any || kind === "payroll") {
    const reg = best(payRegister, (x) => x.staff.length);
    if (reg || kind === "payroll") {
      const casual = best(casualPay, (x) => x!.length), summary = best(costSummary, (x) => x!.length);
      if (reg || casual || summary) out.payroll = { staff: reg?.staff ?? [], ...(reg?.totals ? { totals: reg.totals } : {}), ...(reg?.rates ? { rates: reg.rates } : {}), ...(casual ? { casual } : {}), ...(summary ? { summary } : {}) };
    }
  }
  return Object.keys(out).length ? out : null;
}

/** Montants des faits passés dans la devise du dossier (f = conversion). */
export function convertFacts(f: PieceFacts, c: (x: number) => number): PieceFacts {
  const rec = (m?: Record<string, number>) => (m ? Object.fromEntries(Object.entries(m).map(([k, x]) => [k, r2(c(x))])) : undefined);
  const cv = (x: number | undefined) => (x == null ? undefined : r2(c(x)));
  const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined)) as T;
  return clean({
    days: f.days?.map((d) => clean({ ...d, gross: cv(d.gross), discounts: cv(d.discounts), comps: cv(d.comps), net: cv(d.net), service: cv(d.service), total: cv(d.total),
      food: cv(d.food), beverage: cv(d.beverage), dinein: cv(d.dinein), takeaway: cv(d.takeaway), delivery: rec(d.delivery), tenders: rec(d.tenders) })),
    psp: f.psp ? { rows: f.psp.rows.map((r) => ({ ...r, gross: r2(c(r.gross)), fee: r2(c(r.fee)), net: r2(c(r.net)) })), otherFees: r2(c(f.psp.otherFees)) } : undefined,
    delivery: f.delivery?.map((r) => ({ ...r, gross: r2(c(r.gross)), fee: r2(c(r.fee)), net: r2(c(r.net)) })),
    ledgers: f.ledgers?.map((l) => ({ ...l, rows: l.rows.map((r) => ({ ...r, amount: r2(c(r.amount)) })), totals: l.totals.map((x) => ({ ...x, amount: r2(c(x.amount)) })) })),
    assets: f.assets?.map((a) => ({ ...a, amount: r2(c(a.amount)) })),
    payroll: f.payroll ? clean({ ...f.payroll, staff: f.payroll.staff.map((r) => clean({ ...r, basic: cv(r.basic), overtime: cv(r.overtime), gross: cv(r.gross), ee: cv(r.ee), net: cv(r.net), er: cv(r.er) })),
      totals: f.payroll.totals ? clean({ ...f.payroll.totals, basic: cv(f.payroll.totals.basic), overtime: cv(f.payroll.totals.overtime), gross: cv(f.payroll.totals.gross), ee: cv(f.payroll.totals.ee), net: cv(f.payroll.totals.net), er: cv(f.payroll.totals.er) }) : undefined,
      casual: f.payroll.casual?.map((x) => clean({ ...x, amount: r2(c(x.amount)), rate: cv(x.rate) })), summary: f.payroll.summary?.map((x) => ({ ...x, amount: r2(c(x.amount)) })) }) : undefined,
    stock: f.stock ? { items: f.stock.items.map((i) => clean({ ...i, unitCost: cv(i.unitCost), value: cv(i.value) })), totals: f.stock.totals.map((x) => ({ ...x, amount: r2(c(x.amount)) })) } : undefined,
  });
}
