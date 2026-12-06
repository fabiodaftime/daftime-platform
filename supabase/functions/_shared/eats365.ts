// Connecteur EATS365 (caisse, Hong Kong) — module PUR.
// Pas de jeton par client : l'appli Daftime s'authentifie avec ses identifiants (client_credentials) et voit les
// restaurants qui lui ont donné accès (le restaurant saisit notre « Production Token » dans son portail Eats365).
// L'API ne donne que des VENTES (par lots de 120, curseur = numéro de version) : pas de rapport mensuel ni de
// journée d'exploitation. On range chaque vente (src_pos_sales), puis on recalcule les mois.
//
// Montants d'une vente (doc OpenAPI 20250410) : sub_total, total_service_charge, total_surcharge,
// total_delivery_fee HT ; total_discount, total_tax, total_tips, total_price, rounding_difference.
// CA net HT = sub_total − remises + service charge + surcharge + frais de livraison facturés. L'égalité
// total_price = CA net + taxes + arrondi (+ pourboires ?) est contrôlée à chaque lecture (checkSale), à confirmer
// sur le compte de test.

import { emptyMonth, r2, roundMonth, type MonthSales } from "./posFacts.ts";

export type Eats365Env = "production" | "sandbox";
export const eats365Host = (env: Eats365Env) => env === "sandbox" ? "https://dev.eats365pos.net" : "https://api.eats365pos.net";
export const EATS365_SOURCE = "eats365_api";
export const SALES_PAGE = 120; // maximum renvoyé par /v1/sales/list

// Statuts : vendus (comptés), remboursement (déduit), annulé (offerts & annulations), le reste ignoré
// (PROCESSING = ticket ouvert, RETURNED = vente entièrement retournée).
const SOLD = new Set(["COMPLETED", "PAID", "PARTIAL_PAID", "PACKED", "ON_DELIVERY"]);

export type Sale = Record<string, unknown>;
export type PosSaleRow = {
  client_id: string; source: string; account: string; sale_id: string; version: number | null; business_date: string;
  order_type: string | null; status: string; net_sales: number; discount: number; service_charge: number; tax: number;
  tips: number; total: number; party_size: number | null;
};

const num = (v: unknown): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return isFinite(n) ? n : 0; };
// Horodatage « unix time » : secondes ou millisecondes selon les ressources → millisecondes.
export const toMs = (v: unknown): number | null => { const n = num(v); return n > 0 ? (n < 1e12 ? n * 1000 : n) : null; };

// Début de journée d'exploitation (minutes après minuit) : début du premier service du restaurant s'il est le
// matin ; sinon 4 h (un ticket de 1 h du matin appartient à la veille).
export function dayStartMinutes(periods: { start_time?: string }[] | null | undefined): number {
  const mins = (periods ?? []).map((p) => /^(\d{1,2}):(\d{2})/.exec(p.start_time ?? "")).filter(Boolean).map((m) => Number(m![1]) * 60 + Number(m![2]));
  const first = mins.length ? Math.min(...mins) : null;
  return first != null && first < 12 * 60 ? first : 4 * 60;
}

// Journée d'exploitation d'un instant, dans le fuseau du restaurant.
export function businessDate(ms: number, timeZone: string, dayStart: number): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  if (Number(parts.hour) * 60 + Number(parts.minute) >= dayStart) return date;
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function saleNet(s: Sale): number {
  return r2(num(s.sub_total) - num(s.total_discount) + num(s.total_service_charge) + num(s.total_surcharge) + num(s.total_delivery_fee));
}

// Contrôle de lecture des montants : « ok » si total = CA net + taxes + arrondi, « tips » s'il faut y ajouter les
// pourboires, sinon « ecart ». Sert à valider la formule du CA net sur les vraies ventes.
export function checkSale(s: Sale): "ok" | "tips" | "ecart" {
  const base = saleNet(s) + num(s.total_tax) + num(s.rounding_difference), total = num(s.total_price);
  if (Math.abs(total - base) < 0.011) return "ok";
  if (Math.abs(total - base - num(s.total_tips)) < 0.011) return "tips";
  return "ecart";
}

// Vente Eats365 → ligne de src_pos_sales (null si inutilisable : pas d'identifiant ni de date).
export function saleToRow(s: Sale, ctx: { client_id: string; account: string; timeZone: string; dayStart: number }): PosSaleRow | null {
  const id = String(s.id ?? ""); const ms = toMs(s.created_at);
  if (!id || ms == null) return null;
  const tipsInTotal = checkSale(s) === "tips";
  return {
    client_id: ctx.client_id, source: EATS365_SOURCE, account: ctx.account, sale_id: id,
    version: s.version != null ? num(s.version) : null,
    business_date: businessDate(ms, ctx.timeZone, ctx.dayStart),
    order_type: typeof s.type === "string" ? s.type : null, status: String(s.status ?? "").toUpperCase(),
    net_sales: saleNet(s), discount: r2(num(s.total_discount)), service_charge: r2(num(s.total_service_charge)), tax: r2(num(s.total_tax)),
    tips: r2(num(s.total_tips)), total: r2(num(s.total_price) - (tipsInTotal ? num(s.total_tips) : 0)),
    party_size: s.party_size != null ? Math.round(num(s.party_size)) : null,
  };
}

// Ventes rangées → mois. Jours d'ouverture = journées avec au moins une vente.
export function aggregatePosSales(rows: Pick<PosSaleRow, "business_date" | "status" | "order_type" | "net_sales" | "discount" | "service_charge" | "tax" | "total" | "party_size">[]): Record<string, MonthSales> {
  const out: Record<string, MonthSales> = {};
  const days: Record<string, Set<string>> = {};
  for (const r of rows) {
    const period = `${String(r.business_date).slice(0, 7)}-01`;
    const m = out[period] ??= emptyMonth();
    const st = String(r.status).toUpperCase();
    const net = num(r.net_sales);
    if (st === "VOIDED") { m.voids += Math.abs(net); continue; }
    const sign = st === "REFUND" ? -1 : SOLD.has(st) ? 1 : 0;
    if (!sign) continue;
    m.net_sales += sign * Math.abs(net);
    m.net_sales_with_tax += sign * Math.abs(num(r.total));
    m.taxes += sign * Math.abs(num(r.tax));
    m.service_charge += sign * Math.abs(num(r.service_charge));
    if (sign > 0) {
      m.discounts += Math.abs(num(r.discount));
      m.orders += 1;
      if (r.order_type === "delivery") m.delivery_sales += net;
      if (r.order_type === "dine_in") m.dine_in_guests += num(r.party_size);
      (days[period] ??= new Set()).add(String(r.business_date).slice(0, 10));
    } else if (r.order_type === "delivery") m.delivery_sales -= Math.abs(net);
  }
  for (const [p, m] of Object.entries(out)) { m.open_days = days[p]?.size ?? 0; roundMonth(m); }
  return out;
}

// Nom lisible d'un restaurant (champ multilingue Eats365).
export function restaurantName(name: unknown, fallback: string): string {
  if (typeof name === "string" && name.trim()) return name.trim();
  if (name && typeof name === "object") {
    const o = name as Record<string, unknown>;
    for (const k of ["en", "en_US", "en-US", "zh_HK", "zh-HK", "zh_TW"]) if (typeof o[k] === "string" && (o[k] as string).trim()) return (o[k] as string).trim();
    const first = Object.values(o).find((v) => typeof v === "string" && v.trim());
    if (typeof first === "string") return first.trim();
  }
  return fallback;
}
