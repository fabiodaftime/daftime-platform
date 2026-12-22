// SAF-T (PT) : le fichier de ventes normalisé que TOUT logiciel de caisse ou de facturation certifié au Portugal sait
// exporter (Zone Soft, XD, WinRest, Vendus, InvoiceXpress, Moloni, Sage, PHC…). Un seul lecteur les couvre tous. Module PUR.
// Format : XML « StandardAuditFile-Tax:PT_1.04_01 » (Portaria 321-A/2007 et suivantes), le même fichier que celui
// envoyé chaque mois aux impôts portugais.
//
// Ce qui compte comme vente (section SalesInvoices seulement) :
//  - factures FT, FS, FR, notes de débit ND (et les anciens VD, TV) s'ajoutent ; avoirs NC (et TD, DA, RE) se déduisent ;
//  - documents annulés (statut A) et déjà repris dans une autre facture (statut F) : écartés ;
//  - additions présentées à table (WorkingDocuments), reçus (Payments) et bons de transport : jamais des ventes.
// Montants : NetTotal = CA net hors TVA ; TaxPayable = TVA ; GrossTotal = TTC ; SettlementAmount des lignes = remises.
//
// Le fichier peut peser 10 à 30 Mo pour un mois de restaurant et le moteur n'a que ~2 s de calcul : lecture par
// recherche de balises dans chaque document, sans construire d'arbre XML.

import { convert } from "./fx.ts";
import type { Breakdown, ParseCtx, ParsedExtract } from "./parsers.ts";
import type { DayFacts } from "./pieceFacts.ts";
import type { PosSaleRow } from "./posFacts.ts";

export const SAFT_PARSER = "saft_pt";

const r2 = (x: number) => Math.round(x * 100) / 100;
const num = (s: string) => { const n = parseFloat(s.trim().replace(",", ".")); return isFinite(n) ? n : 0; };
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
  const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : m;
}).replace(/\s+/g, " ").trim();
const day = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const lastDay = (period: string) => { const [y, m] = period.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

/** Octets d'un fichier XML → texte, selon l'encodage qu'il déclare (beaucoup de SAF-T sont en Windows-1252). */
export function decodeXml(bytes: Uint8Array): string {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 200));
  const enc = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1]?.toLowerCase() ?? "utf-8";
  return new TextDecoder(/^(windows-1252|cp1252|iso-8859-1|iso-8859-15|latin1)$/.test(enc) ? "windows-1252" : "utf-8").decode(bytes);
}

export interface SaftHeader { nif: string; company: string; basis: string; from: string; to: string; currency: string; entity: string; software: string }

/** Préfixe des balises (« » ou « ns: ») si le texte est un SAF-T portugais, sinon null. */
function prefixOf(text: string): string | null {
  const head = text.slice(0, 6000);
  const root = /<((?:[\w-]+:)?)AuditFile[\s>]/.exec(head);
  if (!root) return null;
  return /StandardAuditFile-Tax:PT/i.test(head) || (/SoftwareCertificateNumber>/.test(head) && /TaxAccountingBasis>/.test(head)) ? root[1] : null;
}
export const isSaftPt = (text: string): boolean => prefixOf(text) != null;

/** Texte d'une balise dans un morceau (jamais dans le fichier entier : une balise absente le relirait en entier). */
const tag = (chunk: string, p: string, name: string, from = 0): string => {
  const open = `<${p}${name}>`, i = chunk.indexOf(open, from);
  if (i < 0) return "";
  const s = i + open.length, e = chunk.indexOf("</", s);
  return e < 0 ? "" : chunk.slice(s, e);
};

export function saftHeader(text: string): SaftHeader | null {
  const p = prefixOf(text);
  if (p == null) return null;
  const end = text.indexOf(`</${p}Header>`);
  const h = text.slice(0, end > 0 ? end : 8000);
  const name = plain(tag(h, p, "BusinessName")) || plain(tag(h, p, "CompanyName"));
  return { nif: tag(h, p, "TaxRegistrationNumber").trim(), company: name, basis: tag(h, p, "TaxAccountingBasis").trim().toUpperCase(),
    from: tag(h, p, "StartDate").trim().slice(0, 10), to: tag(h, p, "EndDate").trim().slice(0, 10), currency: tag(h, p, "CurrencyCode").trim().toUpperCase() || "EUR",
    entity: plain(tag(h, p, "TaxEntity")), software: plain(tag(h, p, "ProductID")).split("/")[0].trim() };
}

// Avoirs et retours : montants positifs dans le fichier, à déduire. AA (cession de matériel) n'est pas une vente de l'activité.
const MINUS = new Set(["NC", "TD", "DA", "RE"]);
const IGNORED = new Set(["AA"]);
const NOT_SALES: Record<string, string> = {
  C: "un SAF-T de comptabilité", R: "un SAF-T de reçus", T: "un SAF-T de documents de transport",
  S: "un SAF-T d'autofacturation (des achats, pas des ventes)",
};
// Moyens de paiement (PaymentMechanism) : liste fermée du format.
const PAYMENTS: Record<string, string> = {
  CC: "Carte de crédit", CD: "Carte de débit", NU: "Espèces", MB: "Référence Multibanco", TB: "Virement ou prélèvement", TR: "Titres-restaurant",
  CH: "Chèque", CO: "Chèque ou carte cadeau", DE: "Monnaie électronique", CS: "Compensation", PR: "Échange", LC: "Lettre de change", CI: "Crédit documentaire", OU: "Autre moyen",
};

/** Heure (locale) avant laquelle une vente appartient au service de la veille. */
export const NIGHT_END_HOUR = 5;
/** Journée de service d'une vente : celle de la veille pour une vente d'après minuit, SAUF le 1er du mois, où elle reste
 *  à sa date fiscale — le total du mois est ainsi exactement celui déclaré aux impôts. */
export function serviceDay(fiscalDate: string, localTime: string): string {
  const h = Number(/[T ](\d{2}):/.exec(localTime)?.[1] ?? NaN);
  if (!(h < NIGHT_END_HOUR) || localTime.slice(0, 10) !== fiscalDate || fiscalDate.endsWith("-01")) return fiscalDate;
  const d = new Date(`${fiscalDate}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** [documents, net, TVA, TTC, remises, dont ventes (documents qui s'ajoutent)] */
type Cell = [n: number, net: number, tax: number, gross: number, discount: number, sales: number];
export interface SaftMonth {
  header: SaftHeader;
  /** « NIF|série|date fiscale|journée de service » → totaux. Deux exports qui se chevauchent (semaine puis mois) partagent
   *  les mêmes clés : on garde la plus complète ; deux caisses ou deux périodes ont des clés distinctes : on additionne. */
  cells: Record<string, Cell>;
  products: Record<string, number>; payments: Record<string, number>; services: Record<string, number>;
  credits: number; cancelled: number; summaries: number;
  checks: { lus: number; ecarts: number; sans_lignes: number; exemples: string[] };
  /** Contrôle interne du fichier : ce qu'il annonce en tête de section et ce qui a été lu (fichier entier). */
  control: { entries: number | null; read: number; net: number | null; netRead: number };
  complete: boolean; // section des ventes lue jusqu'au bout
}

const add = (m: Record<string, number>, k: string, x: number) => { m[k] = (m[k] ?? 0) + x; };
const top = (m: Record<string, number>, n: number) => Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n));

/** Un document de vente du mois, tel qu'il compte : montants signés (avoir en négatif), statut du fichier. */
export type SaftDoc = { no: string; type: string; status: string; date: string; service: string; net: number; tax: number; gross: number; discount: number; check: "ok" | "ecart" | "sans_lignes" };

/** Ventes du mois lues dans un SAF-T. null si ce n'est pas un SAF-T portugais. `onDoc` : chaque document du mois, y
 *  compris les annulés (A) et les déjà facturés (F), que les totaux ne comptent pas. */
export function readSaftMonth(text: string, period: string, onDoc?: (d: SaftDoc) => void): SaftMonth | null {
  const p = prefixOf(text), header = saftHeader(text);
  if (p == null || !header) return null;
  const out: SaftMonth = { header, cells: {}, products: {}, payments: {}, services: {}, credits: 0, cancelled: 0, summaries: 0,
    checks: { lus: 0, ecarts: 0, sans_lignes: 0, exemples: [] }, control: { entries: null, read: 0, net: null, netRead: 0 }, complete: true };
  const T = (n: string) => `<${p}${n}>`, E = (n: string) => `</${p}${n}>`;
  const s0 = text.indexOf(T("SalesInvoices"));
  if (s0 < 0) { out.complete = text.includes(E("AuditFile")); return out; }
  const s1 = text.indexOf(E("SalesInvoices"), s0);
  out.complete = s1 > 0;
  const stop = s1 > 0 ? s1 : text.length;
  const first = text.indexOf(T("Invoice"), s0);
  const intro = text.slice(s0, first > 0 && first < stop ? first : Math.min(stop, s0 + 1000));
  const entries = tag(intro, p, "NumberOfEntries");
  out.control.entries = entries ? Math.round(num(entries)) : null;
  if (intro.includes(T("TotalCredit"))) out.control.net = r2(num(tag(intro, p, "TotalCredit")) - num(tag(intro, p, "TotalDebit")));

  const ym = period.slice(0, 7), openInv = T("Invoice"), endInv = E("Invoice"), openLine = T("Line"), endLine = E("Line"), totalsTag = T("DocumentTotals");
  for (let i = first; i >= 0 && i < stop;) {
    const e = text.indexOf(endInv, i);
    if (e < 0 || e > stop) { out.complete = false; break; }
    const inv = text.slice(i, e);
    i = text.indexOf(openInv, e);
    out.control.read++;
    const type = tag(inv, p, "InvoiceType").trim().toUpperCase(), status = tag(inv, p, "InvoiceStatus").trim().toUpperCase();
    const date = tag(inv, p, "InvoiceDate").trim().slice(0, 10), month = date.slice(0, 7) === ym;
    const dead = status === "A" || status === "F";
    if (dead && !(month && onDoc)) { if (month && status === "A") out.cancelled++; continue; }
    const t0 = inv.lastIndexOf(totalsTag);
    const totals = t0 < 0 ? "" : inv.slice(t0), sign = MINUS.has(type) ? -1 : 1;
    const net = sign * Math.abs(num(tag(totals, p, "NetTotal")));
    if (!dead) out.control.netRead += net;
    if (!month || IGNORED.has(type)) continue;

    const no = plain(tag(inv, p, "InvoiceNo")), entry = tag(inv, p, "SystemEntryDate").trim(), service = serviceDay(date, entry);
    const tax = sign * Math.abs(num(tag(totals, p, "TaxPayable"))), gross = sign * Math.abs(num(tag(totals, p, "GrossTotal")));
    if (dead) {
      if (status === "A") out.cancelled++;
      onDoc!({ no, type, status, date, service, net, tax, gross, discount: 0, check: "ok" });
      continue;
    }
    if (sign < 0) out.credits++;
    if (status === "R") out.summaries++;
    // Lignes : remises, produits. Un document sans ligne garde ses totaux.
    const body = t0 < 0 ? inv : inv.slice(0, t0);
    let discount = 0, lines = 0, sum = 0;
    for (let l = body.indexOf(openLine); l >= 0;) {
      const le = body.indexOf(endLine, l);
      if (le < 0) break;
      const line = body.slice(l, le); l = body.indexOf(openLine, le); lines++;
      const credit = num(tag(line, p, "CreditAmount")), debit = num(tag(line, p, "DebitAmount"));
      const amount = credit - debit; // vente au crédit, avoir au débit
      sum += amount; discount += num(tag(line, p, "SettlementAmount"));
      const label = plain(tag(line, p, "ProductDescription"));
      if (label && amount) add(out.products, label, amount);
    }
    out.checks.lus++;
    const tol = 0.02 + lines * 0.005;
    const check = !lines ? "sans_lignes" : Math.abs(net + tax - gross) > 0.02 || Math.abs(Math.abs(sum) - Math.abs(net)) > tol ? "ecart" : "ok";
    if (check === "sans_lignes") out.checks.sans_lignes++;
    else if (check === "ecart") { out.checks.ecarts++; if (out.checks.exemples.length < 5) out.checks.exemples.push(no); }
    onDoc?.({ no, type, status, date, service, net, tax, gross, discount: r2(discount), check });

    const c = out.cells[`${header.nif}|${no.split("/")[0]}|${date}|${service}`] ??= [0, 0, 0, 0, 0, 0];
    c[0]++; c[1] += net; c[2] += tax; c[3] += gross; if (sign > 0) { c[4] += discount; if (net > 0) c[5]++; }
    const hour = Number(/[T ](\d{2}):/.exec(entry)?.[1] ?? NaN);
    if (entry.slice(0, 10) === date && hour >= 0) add(out.services, hour >= NIGHT_END_HOUR && hour < 11 ? "Matin (avant 11 h)" : hour >= 11 && hour < 17 ? "Midi (11 h – 17 h)" : "Soir (après 17 h)", net);
    for (let k = totals.indexOf(T("Payment")); k >= 0;) {
      const ke = totals.indexOf(E("Payment"), k); if (ke < 0) break;
      const pay = totals.slice(k, ke); k = totals.indexOf(T("Payment"), ke);
      add(out.payments, PAYMENTS[tag(pay, p, "PaymentMechanism").trim().toUpperCase()] ?? PAYMENTS.OU, sign * Math.abs(num(tag(pay, p, "PaymentAmount"))));
    }
  }
  out.control.netRead = r2(out.control.netRead);
  for (const c of Object.values(out.cells)) for (let k = 1; k <= 4; k++) c[k] = r2(c[k]);
  out.products = top(out.products, 60);
  return out;
}

/** Documents de vente du mois → ventes de caisse (src_pos_sales), pour les logiciels qui rendent leur SAF-T par API
 *  (Vendus, InvoiceXpress). Un document annulé ou déjà facturé ailleurs est rangé mais ne compte pas : au Portugal une
 *  facture s'annule surtout pour être refaite (numéro fiscal du client), ce n'est ni un offert ni une fraude. */
export function saftPosRows(text: string, ctx: { client_id: string; account: string; source: string; period: string }): { month: SaftMonth; rows: PosSaleRow[] } | null {
  const rows: PosSaleRow[] = [];
  const month = readSaftMonth(text, ctx.period, (d) => rows.push({
    client_id: ctx.client_id, source: ctx.source, account: ctx.account, sale_id: d.no, version: null, business_date: d.service, order_type: null,
    status: d.status === "A" ? "CANCELLED" : d.status === "F" ? "INVOICED" : MINUS.has(d.type) ? "REFUND" : "COMPLETED",
    net_sales: r2(Math.abs(d.net)), discount: d.discount, service_charge: 0, tax: r2(Math.abs(d.tax)), tips: 0, total: r2(Math.abs(d.gross)), party_size: null,
    read_check: d.check, site: null,
  }));
  return month && { month, rows };
}

/** Plusieurs SAF-T d'un même mois → un seul : chevauchements comptés une fois, caisses et périodes distinctes additionnées. */
export function mergeSaftMonths(list: SaftMonth[]): SaftMonth {
  if (list.length === 1) return list[0];
  const sorted = [...list].sort((a, b) => b.checks.lus - a.checks.lus);
  const out: SaftMonth = JSON.parse(JSON.stringify(sorted[0]));
  for (const m of sorted.slice(1)) {
    const overlap = Object.keys(m.cells).some((k) => k in out.cells);
    for (const [k, c] of Object.entries(m.cells)) if (!(k in out.cells) || c[0] > out.cells[k][0]) out.cells[k] = [...c] as Cell;
    if (m.header.from && m.header.from < out.header.from) out.header.from = m.header.from;
    if (m.header.to > out.header.to) out.header.to = m.header.to;
    out.complete = out.complete && m.complete;
    if (overlap) continue; // mêmes documents en partie : répartitions et contrôles du fichier le plus complet
    for (const part of ["products", "payments", "services"] as const) for (const [k, v] of Object.entries(m[part])) add(out[part], k, v);
    out.credits += m.credits; out.cancelled += m.cancelled; out.summaries += m.summaries;
    out.checks = { lus: out.checks.lus + m.checks.lus, ecarts: out.checks.ecarts + m.checks.ecarts, sans_lignes: out.checks.sans_lignes + m.checks.sans_lignes, exemples: [...out.checks.exemples, ...m.checks.exemples].slice(0, 5) };
  }
  return out;
}

/** Ventes du mois par journée de service (devise du fichier) : pour le calendrier et le programme d'audit. */
export function saftDays(m: SaftMonth): DayFacts[] {
  const by = new Map<string, Cell>();
  for (const [k, c] of Object.entries(m.cells)) {
    const d = k.split("|")[3], x = by.get(d) ?? by.set(d, [0, 0, 0, 0, 0, 0]).get(d)!;
    for (let i = 0; i < 6; i++) x[i] += c[i];
  }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([date, c]) => ({ date, net: r2(c[1]), discounts: r2(c[4]), gross: r2(c[1] + c[4]) }));
}

export type SaftWarning = { id: string; label: string };
/** Ce qui empêche de se fier au fichier tel quel, dit en clair avec quoi faire. */
export function saftWarnings(m: SaftMonth, file: string, period: string): SaftWarning[] {
  const out: SaftWarning[] = [], end = lastDay(period), start = `${period.slice(0, 7)}-01`, h = m.header, c = m.control;
  if (!m.complete) out.push({ id: "_saft_cut", label: `« ${file} » : le fichier SAF-T s'arrête avant la fin (export coupé ou trop lourd). Ses ventes ne sont pas comptées : redépose l'export complet, un mois par fichier.` });
  else if (NOT_SALES[h.basis] && !Object.keys(m.cells).length) out.push({ id: "_saft_basis", label: `« ${file} » est ${NOT_SALES[h.basis]} : il ne donne pas les ventes. Demande l'export SAF-T de FACTURATION (« SAF-T de faturação ») du logiciel de caisse.` });
  else {
    if (h.basis === "S") out.push({ id: "_saft_basis", label: `« ${file} » est ${NOT_SALES.S} : il n'est pas compté dans les ventes.` });
    if (c.entries != null && c.entries !== c.read) out.push({ id: "_saft_count", label: `« ${file} » annonce ${c.entries} documents de vente et en contient ${c.read} : vérifie que l'export est complet.` });
    if (c.net != null && Math.abs(c.net - c.netRead) > Math.max(1, Math.abs(c.net) * 0.001)) out.push({ id: "_saft_net", label: `« ${file} » annonce ${c.net.toFixed(2)} ${h.currency} de ventes nettes en tête et ses documents en totalisent ${c.netRead.toFixed(2)} : lecture à vérifier.` });
    if (h.to && h.to >= start && h.to < end) out.push({ id: "_saft_partial", label: `« ${file} » s'arrête au ${day(h.to)} : le mois n'est pas complet.` });
    if (h.from && h.from > start && h.from <= end) out.push({ id: "_saft_partial_start", label: `« ${file} » commence au ${day(h.from)} : le début du mois manque.` });
    if (m.summaries) out.push({ id: "_saft_summary", label: `« ${file} » contient ${m.summaries} document(s) récapitulant des ventes faites dans un autre logiciel : si le SAF-T de cet autre logiciel est aussi déposé, ces ventes seraient comptées deux fois.` });
  }
  return out;
}

const service = (activity?: string | null) => /^(restau|hotel)/.test(activity ?? "");

/** Mois lu → extraction du moteur. Rapport de caisse exclusif : un connecteur de caisse (110) reste prioritaire. */
export function saftExtract(m: SaftMonth, ctx: Pick<ParseCtx, "factor" | "period" | "reporting" | "activity">, file = "SAF-T"): ParsedExtract {
  const h = m.header, food = service(ctx.activity);
  const C = (x: number) => r2(convert(x, h.currency, ctx.factor));
  const cells = Object.values(m.cells), S = (i: number) => r2(cells.reduce((s, c) => s + c[i], 0));
  const usable = m.complete && h.basis !== "S" && cells.length > 0;
  const n = S(0), net = S(1), tax = S(2), gross = S(3), discounts = S(4);
  const openDays = new Set(Object.entries(m.cells).filter(([, c]) => c[5] > 0).map(([k]) => k.split("|")[3])).size;
  const who = [h.software, h.company].filter(Boolean).join(" · ");
  const from = `SAF-T (PT)${who ? ` ${who}` : ""}`;
  const base = { parser: SAFT_PARSER, role: "revenue" as const, source_type: "sales_export" as const, currency: ctx.reporting, exclusive: true,
    priority: food ? 100 : 85, aux: { saft: m } as Record<string, unknown> };
  if (!usable) return { ...base, values: {}, sources: {}, ...(m.complete && !cells.length && !NOT_SALES[h.basis]
    ? { note: `${from} : aucune vente pour ce mois (le fichier couvre ${h.from} → ${h.to}).` } : {}) };

  const values: Record<string, number> = {}, how = "documents de vente du mois, avoirs déduits, annulés écartés";
  const sources: Record<string, string> = { ca: `${from} · somme des totaux hors TVA de ${n} ${how}` };
  if (food) {
    values.discounts = C(discounts); sources.discounts = `${from} · remises des lignes de vente`;
    values.gross_sales = r2(C(net) + C(discounts)); sources.gross_sales = `${from} · ventes nettes + remises`;
    if (openDays) { values.open_days = openDays; sources.open_days = `${from} · journées avec au moins une vente (une vente avant ${NIGHT_END_HOUR} h compte pour la veille)`; }
  }
  const rows = (x: Record<string, number>, k: number) => Object.entries(x).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, k).map(([label, v]) => ({ label, value: C(v) }));
  const breakdowns: Record<string, Breakdown> = { daily_sales: { label: "Ventes par jour", rows: saftDays(m).map((d) => ({ label: d.date, value: C(d.net ?? 0) })) } };
  if (rows(m.products, 1).length) breakdowns.top_products = { label: "Meilleures ventes (hors TVA)", rows: rows(m.products, 12) };
  if (rows(m.payments, 1).length) breakdowns.payments_by_method = { label: "Encaissements par moyen de paiement (TTC)", rows: rows(m.payments, 12) };
  if (food && Object.keys(m.services).length) breakdowns.sales_by_service = { label: "Ventes par service (heure de la facture)", rows: rows(m.services, 3) };
  return { ...base, values, revenueCandidate: C(net), sources, count: n, breakdowns,
    aux: { ...base.aux, salesTTC: C(gross), taxesCollected: C(tax) },
    note: `${from} : ${n} documents de vente lus un par un${m.credits ? `, dont ${m.credits} avoir(s) déduit(s)` : ""}${m.cancelled ? ` ; ${m.cancelled} document(s) annulé(s) écarté(s)` : ""}. Fichier : ${file}.` };
}

/** Lecture d'une pièce déposée (parsers.parseFile). null si ce n'est pas un SAF-T portugais. */
export function parseSaft(name: string, text: string, ctx: ParseCtx): ParsedExtract | null {
  const m = readSaftMonth(text, ctx.period);
  return m && saftExtract(m, ctx, name);
}

/** Avant la fusion du mois : plusieurs SAF-T (deux caisses, export semaine par semaine) deviennent une seule pièce, et
 *  chaque fichier dit ce qui ne va pas. `usable` : pièces dont le rôle n'a pas été changé à la main. */
export function combineSaft(parsed: ParsedExtract[], ctx: Pick<ParseCtx, "factor" | "period" | "reporting" | "activity">, usable: (e: ParsedExtract) => boolean): { parsed: ParsedExtract[]; warnings: SaftWarning[] } {
  const mine = parsed.filter((e) => e.parser === SAFT_PARSER && e.aux?.saft && usable(e));
  const warnings = mine.flatMap((e) => saftWarnings(e.aux!.saft as SaftMonth, e.file ?? "SAF-T", ctx.period));
  const full = mine.filter((e) => typeof e.revenueCandidate === "number");
  if (full.length < 2) return { parsed, warnings };
  const months = full.map((e) => e.aux!.saft as SaftMonth);
  const nifs = new Set(months.map((m) => m.header.nif).filter(Boolean));
  if (nifs.size > 1) warnings.push({ id: "_saft_nif", label: `Les fichiers SAF-T du mois viennent de ${nifs.size} sociétés différentes (${months.map((m) => m.header.company).filter((x, i, a) => a.indexOf(x) === i).join(", ")}) : leurs ventes sont additionnées. Retire celle qui n'est pas dans le périmètre du dossier.` });
  const file = full.map((e) => e.file ?? "SAF-T").join(" + ");
  const one: ParsedExtract = { ...saftExtract(mergeSaftMonths(months), ctx, file), file };
  return { parsed: [...parsed.filter((e) => !full.includes(e)), one], warnings };
}
