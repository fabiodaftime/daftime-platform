// Connecteur LOYVERSE (caisse gratuite, très répandue dans les cafés et petits restaurants, Émirats et Hong Kong
// compris) — module PUR.
// Pas d'appli à faire valider : le restaurant crée un « jeton d'accès personnel » dans son back-office Loyverse
// (Paramètres → Intégrations → Jetons d'accès) et le colle dans la plateforme ; il est rangé dans Supabase Vault.
// L'API (v1.0, doc du 6 déc. 2026) ne donne que des REÇUS (250 par page, curseur) : on range chaque reçu
// (src_pos_sales, comme Eats365), puis on recalcule les mois.
//
// Montants d'un reçu : total_money = payé par le client (remises déduites, taxes, surcharge et pourboire compris) ;
// total_tax = toutes les taxes (incluses dans les prix ou ajoutées) ; tip ; surcharge ; total_discount.
// CA net HT = total_money − pourboire − taxes. Contrôle à chaque lecture (checkReceipt) : même résultat par les
// lignes = Σ gross_total_money (taxes incluses comprises, avant remises) − remises − taxes incluses + surcharge.

import { businessDate, r2, type PosSaleRow } from "./posFacts.ts";

export const LOYVERSE_SOURCE = "loyverse_api";
export const LOYVERSE_API = "https://api.loyverse.com/v1.0";
export const LOYVERSE_PAGE = 250; // maximum de /receipts
// Page du back-office où le restaurant crée son jeton.
export const LOYVERSE_TOKEN_PAGE = "https://r.loyverse.com/dashboard/#/integrations/tokens";

export type Receipt = Record<string, unknown>;
type Obj = Record<string, unknown>;
const num = (v: unknown): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return isFinite(n) ? n : 0; };
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") as Obj[] : []);

// Jeton collé : on retire espaces, guillemets et un éventuel « Bearer » ; refus de ce qui n'en a pas la forme.
export function cleanToken(raw: unknown): string | null {
  const t = String(raw ?? "").trim().replace(/^["'«\s]+|["'»\s]+$/g, "").replace(/^bearer\s+/i, "").trim();
  return /^[A-Za-z0-9_-]{20,200}$/.test(t) ? t : null;
}

// Fuseau du restaurant : Loyverse donne les heures en UTC et seulement le PAYS du compte (ISO alpha-2).
const ZONES: Record<string, string> = {
  AE: "Asia/Dubai", HK: "Asia/Hong_Kong", SA: "Asia/Riyadh", QA: "Asia/Qatar", BH: "Asia/Bahrain", KW: "Asia/Kuwait", OM: "Asia/Muscat",
  SG: "Asia/Singapore", MO: "Asia/Macau", TW: "Asia/Taipei", MY: "Asia/Kuala_Lumpur", TH: "Asia/Bangkok", PH: "Asia/Manila",
  FR: "Europe/Paris", PT: "Europe/Lisbon", ES: "Europe/Madrid", BE: "Europe/Brussels", CH: "Europe/Zurich", GB: "Europe/London", MA: "Africa/Casablanca",
};
export const timeZoneFor = (country: unknown, fallback = "Asia/Dubai") => ZONES[str(country).toUpperCase()] ?? fallback;

// Journée d'exploitation : Loyverse n'a pas d'heure de clôture ; un reçu avant 4 h appartient à la veille.
export const LOYVERSE_DAY_START = 4 * 60;

// Mode de service (« dining option ») : libellé libre choisi par le restaurant → livraison, sur place, à emporter.
export function orderType(dining: unknown): "delivery" | "dine_in" | "take_away" | null {
  const d = str(dining).toLowerCase();
  if (!d) return null;
  if (/deliver|livr|talabat|deliveroo|careem|keeta|noon|foodpanda|uber|instashop|外賣|外卖|送餐/.test(d)) return "delivery";
  if (/dine|sur place|eat in|on site|table|堂食/.test(d)) return "dine_in";
  return "take_away";
}

export function receiptNet(r: Receipt): number {
  return r2(num(r.total_money) - num(r.tip) - num(r.total_tax));
}

// Contrôle de lecture : « ok » si le CA net tiré des totaux égale celui tiré des lignes, « ecart » sinon ;
// « sans_lignes » si le reçu n'a pas de lignes (reçu importé d'un autre système).
export function checkReceipt(r: Receipt): "ok" | "ecart" | "sans_lignes" {
  const lines = arr(r.line_items);
  if (!lines.length) return "sans_lignes";
  const gross = lines.reduce((s, l) => s + num(l.gross_total_money), 0);
  const included = arr(r.total_taxes).filter((t) => str(t.type).toUpperCase() === "INCLUDED").reduce((s, t) => s + num(t.money_amount), 0);
  const byLines = gross - num(r.total_discount) - included + num(r.surcharge);
  return Math.abs(byLines - receiptNet(r)) < 0.011 * Math.max(1, lines.length) ? "ok" : "ecart";
}

// Reçu Loyverse → ligne de src_pos_sales (null si inutilisable : pas de numéro ni de date).
// Reçu annulé → VOIDED (compté en annulations) ; remboursement → REFUND (déduit) ; vente → COMPLETED.
export function receiptToRow(r: Receipt, ctx: { client_id: string; account: string; timeZone: string; dayStart?: number }): PosSaleRow | null {
  const id = str(r.receipt_number);
  const when = Date.parse(str(r.receipt_date) || str(r.created_at));
  if (!id || !isFinite(when)) return null;
  const status = str(r.cancelled_at) ? "VOIDED" : str(r.receipt_type).toUpperCase() === "REFUND" ? "REFUND" : "COMPLETED";
  return {
    client_id: ctx.client_id, source: LOYVERSE_SOURCE, account: ctx.account, sale_id: id, version: null,
    business_date: businessDate(when, ctx.timeZone, ctx.dayStart ?? LOYVERSE_DAY_START),
    order_type: orderType(r.dining_option), status,
    net_sales: receiptNet(r), discount: r2(num(r.total_discount)), service_charge: 0, tax: r2(num(r.total_tax)),
    tips: r2(num(r.tip)), total: r2(num(r.total_money) - num(r.tip)), party_size: null, read_check: checkReceipt(r),
    site: str(r.store_id) || null,
  };
}

// Reprise de lecture (src_connections.sync_cursor). Une passe lit tous les reçus modifiés depuis `since` (au premier
// passage : créés depuis `oldest`), page par page ; `page` garde la page suivante si l'appel s'arrête en route.
// À la fin d'une passe, `since` avance au début de cette passe (moins 5 minutes de marge : l'upsert dédoublonne).
// `pending` : mois dont le recalcul reste à faire (voir pendingMonths dans posFacts.ts).
export type LoyverseCursor = { since?: string | null; page?: string | null; pass_started?: string | null; pending?: string[] };
export function receiptsQuery(c: LoyverseCursor, oldest: string): Record<string, string> {
  // Les filtres de la passe sont renvoyés avec le curseur de page (la page suivante reprend les mêmes filtres).
  const q: Record<string, string> = { limit: String(LOYVERSE_PAGE) };
  if (c.since) q.updated_at_min = c.since;
  else q.created_at_min = `${oldest}T00:00:00.000Z`;
  if (c.page) q.cursor = c.page;
  return q;
}
export function nextCursor(c: LoyverseCursor, nowMs: number, next: string | null): LoyverseCursor {
  const started = c.pass_started ?? new Date(nowMs - 5 * 60_000).toISOString();
  return next ? { since: c.since ?? null, page: next, pass_started: started } : { since: started, page: null, pass_started: null };
}
