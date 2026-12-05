// Connecteur FOODICS (caisse, Émirats / Arabie saoudite) — module PUR.
// Foodics n'est pas dans Nango : OAuth « code » direct, jeton sans expiration ni renouvellement, rangé dans
// Supabase Vault. Les chiffres viennent de l'API Reports (pré-agrégée, 90 appels par heure et par jeton) :
// un seul rapport « ventes par type de commande » groupé par jour donne tout le mois.
//
// Lecture des champs (doc Reports, déc. 2026 ; à confirmer sur le compte de test) :
//   net_sales = CA net HORS taxes, après remises ; net_sales_with_tax = TTC ; taxes ; discount_amount ;
//   void_amount = articles annulés ; guest_count = couverts ; order_count = commandes.
//   gross_sales Foodics suit le mode de prix de l'établissement (souvent TTC) : on ne le reprend PAS tel quel,
//   les ventes brutes du catalogue (hors taxes, avant remises) = CA net + remises.
// Types de commande : 1 sur place, 2 à emporter, 3 livraison, 4 drive.

import type { Fact } from "./registry.ts";

export type FoodicsEnv = "production" | "sandbox";
export const foodicsHosts = (env: FoodicsEnv) => env === "sandbox"
  ? { console: "https://console-sandbox.foodics.com", api: "https://api-sandbox.foodics.com", reports: "https://reports-sandbox.foodics.com/api" }
  : { console: "https://console.foodics.com", api: "https://api.foodics.com", reports: "https://reports.foodics.com/api" };

export const foodicsAuthorizeUrl = (env: FoodicsEnv, clientId: string, state: string) =>
  `${foodicsHosts(env).console}/authorize?client_id=${encodeURIComponent(clientId)}&state=${encodeURIComponent(state)}`;

export const FOODICS_SOURCE = "foodics_api";
export const ORDER_TYPE = { DINE_IN: 1, PICK_UP: 2, DELIVERY: 3, DRIVE_THRU: 4 } as const;

export type ReportRow = Record<string, unknown>;
export type MonthSales = {
  net_sales: number; net_sales_with_tax: number; taxes: number; discounts: number; voids: number;
  delivery_sales: number; dine_in_guests: number; orders: number; open_days: number;
};

const num = (v: unknown): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return isFinite(n) ? n : 0; };
const r2 = (x: number) => Math.round(x * 100) / 100;

// Date du groupe « jour » : le nom exact du champ n'est pas documenté → on accepte les variantes plausibles.
export function rowDay(r: ReportRow): string | null {
  for (const k of ["day_date", "date", "business_date", "day"]) {
    const v = r[k];
    if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  }
  return null;
}

// Lignes (type de commande × jour) → mois. Jours d'ouverture = jours avec au moins une commande.
export function aggregateByMonth(rows: ReportRow[]): Record<string, MonthSales> {
  const out: Record<string, MonthSales> = {};
  const days: Record<string, Set<string>> = {};
  for (const r of rows) {
    const day = rowDay(r); if (!day) continue;
    const period = `${day.slice(0, 7)}-01`;
    const m = out[period] ??= { net_sales: 0, net_sales_with_tax: 0, taxes: 0, discounts: 0, voids: 0, delivery_sales: 0, dine_in_guests: 0, orders: 0, open_days: 0 };
    const type = Number(r.order_type);
    const orders = num(r.order_count ?? r.orders_count);
    m.net_sales += num(r.net_sales);
    m.net_sales_with_tax += num(r.net_sales_with_tax);
    m.taxes += num(r.taxes);
    m.discounts += num(r.discount_amount);
    m.voids += num(r.void_amount);
    m.orders += orders;
    if (type === ORDER_TYPE.DELIVERY) m.delivery_sales += num(r.net_sales);
    if (type === ORDER_TYPE.DINE_IN) m.dine_in_guests += num(r.guest_count);
    if (orders > 0) (days[period] ??= new Set()).add(day);
  }
  for (const [p, m] of Object.entries(out)) {
    m.open_days = days[p]?.size ?? 0;
    for (const k of Object.keys(m) as (keyof MonthSales)[]) m[k] = r2(m[k]);
  }
  return out;
}

// Mois → faits du registre (source « foodics_api », prioritaire sur un export de caisse déposé : 110 > 100).
// factor : conversion de la devise Foodics vers la devise de reporting du dossier (1 si identiques).
export function foodicsFacts(byMonth: Record<string, MonthSales>, ctx: { client_id: string; business: string; factor?: number }): Fact[] {
  const f = ctx.factor ?? 1;
  const doc = `foodics:${ctx.business}`;
  const out: Fact[] = [];
  const push = (period: string, concept: string, amount: number, money = true) => out.push({
    client_id: ctx.client_id, period, concept, amount: money ? r2(amount * f) : amount, source: FOODICS_SOURCE, source_doc: doc,
    role: "revenue", exclusive: true, priority: 110, file_id: null, basis: "engagement",
    dedup_key: `${ctx.client_id}|${FOODICS_SOURCE}|${doc}|${concept}|${period}` });
  for (const [period, m] of Object.entries(byMonth)) {
    if (m.orders <= 0 && m.net_sales === 0) continue; // mois sans activité : rien plutôt que des zéros
    push(period, "ca", m.net_sales);
    push(period, "discounts", m.discounts);
    push(period, "gross_sales", m.net_sales + m.discounts);
    if (m.voids) push(period, "comps", m.voids);
    if (m.delivery_sales) push(period, "delivery_sales", m.delivery_sales);
    if (m.dine_in_guests > 0) push(period, "covers", m.dine_in_guests, false); // couverts non saisis en caisse → pas de 0
    if (m.open_days > 0) push(period, "open_days", m.open_days, false);
    // Hors catalogue, pour les contrôles croisés (encaissements, TVA) — même convention que Shopify.
    push(period, "_sales_ttc", m.net_sales_with_tax);
    push(period, "_taxes_collected", m.taxes);
  }
  return out;
}

// Fenêtre de lecture : première synchro = mois en cours + 13 mois ; ensuite les 3 derniers mois (corrections
// tardives en caisse) pour ménager la limite de 90 appels par heure.
export function foodicsWindow(now: Date, firstSync: boolean, from?: string | null): { from: string; to: string } {
  const to = now.toISOString().slice(0, 10);
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) return { from, to };
  const back = firstSync ? 13 : 2;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 10);
  return { from: start, to };
}
