// Ventes de CAISSE d'un mois → faits du registre (connecteurs Foodics, Eats365) — module PUR.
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

// factor : conversion de la devise de la caisse vers la devise de reporting du dossier (1 si identiques).
export function posFacts(byMonth: Record<string, MonthSales>, ctx: { client_id: string; source: string; doc: string; factor?: number }): Fact[] {
  const f = ctx.factor ?? 1;
  const out: Fact[] = [];
  const push = (period: string, concept: string, amount: number, money = true) => out.push({
    client_id: ctx.client_id, period, concept, amount: money ? r2(amount * f) : amount, source: ctx.source, source_doc: ctx.doc,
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
