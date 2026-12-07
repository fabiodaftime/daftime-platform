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
import { emptyMonth, posFacts, roundMonth, type MonthSales } from "./posFacts.ts";
export type { MonthSales } from "./posFacts.ts";

export type FoodicsEnv = "production" | "sandbox";
export const foodicsHosts = (env: FoodicsEnv) => env === "sandbox"
  ? { console: "https://console-sandbox.foodics.com", api: "https://api-sandbox.foodics.com", reports: "https://reports-sandbox.foodics.com/api" }
  : { console: "https://console.foodics.com", api: "https://api.foodics.com", reports: "https://reports.foodics.com/api" };

export const foodicsAuthorizeUrl = (env: FoodicsEnv, clientId: string, state: string) =>
  `${foodicsHosts(env).console}/authorize?client_id=${encodeURIComponent(clientId)}&state=${encodeURIComponent(state)}`;

export const FOODICS_SOURCE = "foodics_api";
export const ORDER_TYPE = { DINE_IN: 1, PICK_UP: 2, DELIVERY: 3, DRIVE_THRU: 4 } as const;

export type ReportRow = Record<string, unknown>;
const num = (v: unknown): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return isFinite(n) ? n : 0; };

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
    const m = out[period] ??= emptyMonth();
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
    roundMonth(m);
  }
  return out;
}

// Mois → faits du registre (source « foodics_api »), voir posFacts.
export const foodicsFacts = (byMonth: Record<string, MonthSales>, ctx: { client_id: string; business: string; factor?: number }): Fact[] =>
  posFacts(byMonth, { client_id: ctx.client_id, source: FOODICS_SOURCE, doc: `foodics:${ctx.business}`, factor: ctx.factor });

// Fenêtre de lecture : première synchro = mois en cours + 13 mois ; ensuite tout ce qui s'est passé depuis le début du
// mois de la dernière synchro RÉUSSIE, et au moins les 3 derniers mois (corrections tardives en caisse), jamais plus
// de 13 mois. Un dossier resté longtemps sans synchro rattrape ainsi les mois du milieu.
export function foodicsWindow(now: Date, lastSynced: string | null | undefined, from?: string | null): { from: string; to: string } {
  const to = now.toISOString().slice(0, 10);
  // Date de départ imposée : ramenée au 1er du mois (un mois est toujours lu et remplacé en entier).
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) return { from: `${from.slice(0, 7)}-01`, to };
  const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const oldest = monthStart(now.getUTCFullYear(), now.getUTCMonth() - 13);
  const last = lastSynced ? new Date(lastSynced) : null;
  if (!last || isNaN(last.getTime())) return { from: oldest, to };
  const recent = monthStart(now.getUTCFullYear(), now.getUTCMonth() - 2);
  const sinceLast = monthStart(last.getUTCFullYear(), last.getUTCMonth());
  const start = sinceLast < recent ? sinceLast : recent;
  return { from: start < oldest ? oldest : start, to };
}
