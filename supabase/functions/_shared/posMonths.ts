// Recalcul des MOIS d'une caisse lue ticket par ticket (Eats365, Loyverse) depuis les ventes rangées (src_pos_sales)
// → registre de faits (std_facts). Commun aux deux synchros (auparavant recopié dans chacune).
// Lance une erreur si un taux de change manque ou si la base refuse : l'appelant garde alors les mois « en attente »
// dans son curseur, et l'erreur reste affichée jusqu'à un recalcul réussi.
import { monthFactors } from "./fx.ts";
import { clientCurrency } from "./clientProfile.ts";
import { aggregatePosSales, monthChecks, posFacts, type MonthCheck } from "./posFacts.ts";
import { replaceFacts } from "./connectorWrites.ts";

type Admin = any; // client Supabase (service role)
const SALE_COLS = "sale_id, business_date, status, order_type, net_sales, discount, service_charge, tax, total, party_size, read_check";

// `sites` : sites retenus (null = tous) ; seuls leurs tickets comptent dans les mois.
export async function recalcPosMonths(admin: Admin, o: { client_id: string; source: string; doc: string; months: string[]; currency: string | null; sites?: string[] | null }):
  Promise<{ facts: number; currency: string; factors: Record<string, number>; checks: Record<string, MonthCheck> }> {
  const months = [...new Set(o.months)].sort();
  const { data: client } = await admin.from("clients").select("currency").eq("id", o.client_id).maybeSingle();
  // Devise du dossier (jamais supposée) : sans elle, monthFactors refuse et rien n'est enregistré.
  const reporting = clientCurrency(client as { currency?: string | null } | null) ?? "";
  const currency = String(o.currency ?? reporting).toUpperCase();
  if (!months.length) return { facts: 0, currency, factors: {}, checks: {} };
  // Taux de CHAQUE mois recalculé ; sans taux fiable (BCE injoignable), erreur : les mois restent « en attente ».
  const fx = await monthFactors(months, currency, reporting);
  if (fx.problem) throw new Error(fx.problem);
  const end = new Date(`${months[months.length - 1]}T00:00:00Z`); end.setUTCMonth(end.getUTCMonth() + 1);
  const stored: (Parameters<typeof aggregatePosSales>[0][number] & { sale_id: string; read_check: string | null })[] = [];
  for (let off = 0; ; off += 1000) {
    let q = admin.from("src_pos_sales").select(SALE_COLS)
      .eq("client_id", o.client_id).eq("source", o.source).gte("business_date", months[0]).lt("business_date", end.toISOString().slice(0, 10));
    if (o.sites?.length) q = q.in("site", o.sites);
    const { data: pg, error } = await q.order("sale_id").range(off, off + 999);
    if (error) throw error;
    stored.push(...(pg ?? []));
    if (!pg || pg.length < 1000) break;
  }
  const wanted = new Set(months);
  const byMonth = Object.fromEntries(Object.entries(aggregatePosSales(stored)).filter(([p]) => wanted.has(p)));
  const rows = posFacts(byMonth, { client_id: o.client_id, source: o.source, doc: o.doc, factor: fx.factorOf });
  // Remplacement « tout ou rien » des mois recalculés : une valeur revenue à zéro (livraison, service, couverts…) perd
  // son ancien montant, et un mois qui n'a plus aucune vente (tout annulé) perd ses anciens chiffres.
  await replaceFacts(admin, { client_id: o.client_id, source: o.source, periods: months, rows });
  // Contrôle de lecture des tickets de chaque mois recalculé (gardé sur la connexion par l'appelant).
  const checks = Object.fromEntries(Object.entries(monthChecks(stored)).filter(([p]) => wanted.has(p)));
  return { facts: rows.length, currency, factors: fx.factors, checks };
}
