// Ventes de CAISSE d'un mois → faits du registre (connecteurs Foodics, Eats365, Loyverse) — module PUR.
// Caisses lues ticket par ticket (Eats365, Loyverse) : ventes rangées dans src_pos_sales, puis mois recalculés ici.
// Même convention que Shopify : source exclusive, prioritaire sur un export de caisse déposé (110 > 100).
import type { Fact } from "./registry.ts";

export type MonthSales = {
  net_sales: number;          // CA net HT, après remises (service charge compris s'il est facturé)
  net_sales_with_tax: number; // TTC hors pourboires
  taxes: number; discounts: number; voids: number;
  service_charge: number;     // 0 si la caisse ne le donne pas
  delivery_sales: number; dine_in_guests: number; orders: number; open_days: number;
};

export const emptyMonth = (): MonthSales => ({ net_sales: 0, net_sales_with_tax: 0, taxes: 0, discounts: 0, voids: 0, service_charge: 0,
  delivery_sales: 0, dine_in_guests: 0, orders: 0, open_days: 0 });

export const r2 = (x: number) => Math.round(x * 100) / 100;
export const roundMonth = (m: MonthSales) => { for (const k of Object.keys(m) as (keyof MonthSales)[]) m[k] = r2(m[k]); return m; };

// factor : conversion de la devise de la caisse vers la devise de reporting du dossier (1 si identiques) — un
// nombre, ou le taux de CHAQUE mois (fonction période → facteur).
export type Factor = number | ((period: string) => number);
export const factorFor = (f: Factor | undefined, period: string) => (typeof f === "function" ? f(period) : f ?? 1);
export function posFacts(byMonth: Record<string, MonthSales>, ctx: { client_id: string; source: string; doc: string; factor?: Factor }): Fact[] {
  const out: Fact[] = [];
  const push = (period: string, concept: string, amount: number, money = true) => out.push({
    client_id: ctx.client_id, period, concept, amount: money ? r2(amount * factorFor(ctx.factor, period)) : amount, source: ctx.source, source_doc: ctx.doc,
    role: "revenue", exclusive: true, priority: 110, file_id: null, basis: "engagement",
    dedup_key: `${ctx.client_id}|${ctx.source}|${ctx.doc}|${concept}|${period}` });
  for (const [period, m] of Object.entries(byMonth)) {
    if (m.orders <= 0 && m.net_sales === 0) continue; // mois sans activité : rien plutôt que des zéros
    push(period, "ca", m.net_sales);
    push(period, "discounts", m.discounts);
    push(period, "gross_sales", m.net_sales + m.discounts); // ventes brutes HT = CA net + remises
    if (m.voids) push(period, "comps", m.voids);
    if (m.service_charge) push(period, "service_charge", m.service_charge);
    if (m.delivery_sales) push(period, "delivery_sales", m.delivery_sales);
    if (m.dine_in_guests > 0) push(period, "covers", m.dine_in_guests, false); // couverts non saisis → pas de 0
    if (m.open_days > 0) push(period, "open_days", m.open_days, false);
    // Hors catalogue, pour les contrôles croisés (encaissements, TVA).
    push(period, "_sales_ttc", m.net_sales_with_tax);
    push(period, "_taxes_collected", m.taxes);
  }
  return out;
}

const num = (v: unknown): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return isFinite(n) ? n : 0; };

export type PosSaleRow = {
  client_id: string; source: string; account: string; sale_id: string; version: number | null; business_date: string;
  order_type: string | null; status: string; net_sales: number; discount: number; service_charge: number; tax: number;
  tips: number; total: number; party_size: number | null;
  // Contrôle de lecture du ticket (cohérence d'une pièce) : « ok », « tips » (total = CA net + taxes + pourboires),
  // « ecart » (les montants du ticket ne se recoupent pas) ou « sans_lignes » (Loyverse : reçu sans détail).
  read_check?: string | null;
  // Site (magasin) du ticket quand la caisse en gère plusieurs sous un même compte (Loyverse : store_id).
  site?: string | null;
};

// Journée d'exploitation d'un instant, dans le fuseau du restaurant.
export function businessDate(ms: number, timeZone: string, dayStart: number): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  if (Number(parts.hour) * 60 + Number(parts.minute) >= dayStart) return date;
  const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

// Statuts rangés : vendus (comptés), remboursement (déduit), annulé (offerts & annulations), le reste ignoré
// (PROCESSING = ticket ouvert, RETURNED = vente entièrement retournée).
const SOLD = new Set(["COMPLETED", "PAID", "PARTIAL_PAID", "PACKED", "ON_DELIVERY"]);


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

// Mois à recalculer d'une caisse lue ticket par ticket : ceux touchés par la lecture en cours ET ceux restés en attente
// (src_connections.sync_cursor.pending) parce qu'un recalcul précédent a échoué. Le curseur de lecture avance dès que
// les ventes sont rangées ; ces mois restent donc « en attente » jusqu'à un recalcul réussi. Hors de la fenêtre gardée
// (`oldest`), un mois est abandonné.
export function pendingMonths(prev: unknown, touched: Iterable<string>, oldest: string): string[] {
  const floor = `${oldest.slice(0, 7)}-01`;
  const kept = Array.isArray(prev) ? prev.filter((p): p is string => typeof p === "string" && /^\d{4}-\d{2}-01$/.test(p)) : [];
  return [...new Set([...kept, ...touched])].filter((p) => p >= floor).sort();
}

// Contrôle de lecture des tickets, MOIS par MOIS (constat C10) — cohérence d'une pièce : pour chaque ticket vendu ou
// remboursé, son total doit se recouper avec le CA net + taxes (+ arrondi, + pourboires). Un ticket qui ne se recoupe
// pas signale une formule de CA net à revoir pour ce type de ticket : le CA net du mois est alors « à confirmer ».
// Seuls les tickets lus depuis l'ajout du contrôle (read_check renseigné) comptent ; les annulés n'entrent pas au CA.
export type MonthCheck = { lus: number; ecarts: number; sans_lignes: number; exemples: string[] };
export function monthChecks(rows: { business_date: string; status: string; sale_id: string; read_check?: string | null }[]): Record<string, MonthCheck> {
  const out: Record<string, MonthCheck> = {};
  for (const r of rows) {
    if (!r.read_check) continue;
    const st = String(r.status).toUpperCase();
    if (st !== "REFUND" && !SOLD.has(st)) continue;
    const m = out[`${String(r.business_date).slice(0, 7)}-01`] ??= { lus: 0, ecarts: 0, sans_lignes: 0, exemples: [] };
    m.lus++;
    if (r.read_check === "ecart") { m.ecarts++; if (m.exemples.length < 5) m.exemples.push(String(r.sale_id)); }
    else if (r.read_check === "sans_lignes") m.sans_lignes++;
  }
  return out;
}

// Contrôles gardés sur la connexion (src_connections.meta.read_checks) : les mois recalculés remplacent les anciens,
// un mois sorti de la fenêtre gardée est oublié. Un mois recalculé sans ticket contrôlé disparaît.
export function mergeMonthChecks(prev: unknown, months: string[], fresh: Record<string, MonthCheck>, oldest: string): Record<string, MonthCheck> {
  const floor = `${oldest.slice(0, 7)}-01`, redone = new Set(months);
  const kept = prev && typeof prev === "object" ? Object.entries(prev as Record<string, MonthCheck>) : [];
  const out: Record<string, MonthCheck> = {};
  for (const [p, c] of kept) if (/^\d{4}-\d{2}-01$/.test(p) && p >= floor && !redone.has(p) && c && typeof c === "object") out[p] = c;
  for (const [p, c] of Object.entries(fresh)) if (redone.has(p) && p >= floor) out[p] = c;
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

// Sites retenus d'une connexion (src_connections.meta.sites) : null = tous (par défaut). Seuls les identifiants encore
// connus du compte (meta.stores) comptent ; une liste vide ou devenue sans objet revient à « tous ».
export function chosenSites(sites: unknown, known: { id: string }[] | null | undefined): string[] | null {
  if (!Array.isArray(sites)) return null;
  const ids = new Set((known ?? []).map((k) => String(k.id)));
  const kept = [...new Set(sites.map(String))].filter((s) => ids.has(s));
  return kept.length && kept.length < ids.size ? kept.sort() : null;
}
