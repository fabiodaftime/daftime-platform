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
export type PieceFacts = { days?: DayFacts[]; psp?: { rows: PspRow[]; otherFees: number }; delivery?: DeliveryRow[] };

/** Version des lecteurs : la changer fait relire les pièces concernées (elle entre dans la clé du cache de lecture). */
export const FACTS_VERSION = 1;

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
  });
}
