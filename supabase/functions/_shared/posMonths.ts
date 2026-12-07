// Recalcul des MOIS d'une caisse lue ticket par ticket (Eats365, Loyverse) depuis les ventes rangées (src_pos_sales)
// → registre de faits (std_facts). Commun aux deux synchros (auparavant recopié dans chacune).
// Lance une erreur si un taux de change manque ou si la base refuse : l'appelant garde alors les mois « en attente »
// dans son curseur, et l'erreur reste affichée jusqu'à un recalcul réussi.
import { ratesToReporting } from "./fx.ts";
import { aggregatePosSales, posFacts } from "./posFacts.ts";

type Admin = any; // client Supabase (service role)
const SALE_COLS = "business_date, status, order_type, net_sales, discount, service_charge, tax, total, party_size";

export async function recalcPosMonths(admin: Admin, o: { client_id: string; source: string; doc: string; months: string[]; currency: string | null }):
  Promise<{ facts: number; currency: string; factor: number }> {
  const months = [...new Set(o.months)].sort();
  const { data: client } = await admin.from("clients").select("currency").eq("id", o.client_id).maybeSingle();
  const reporting = String((client as { currency?: string } | null)?.currency ?? "EUR").toUpperCase();
  const currency = String(o.currency ?? reporting).toUpperCase();
  if (!months.length) return { facts: 0, currency, factor: 1 };
  let factor = 1;
  if (currency !== reporting) {
    const fx = await ratesToReporting(months[months.length - 1], reporting);
    const f = fx.factor[currency];
    if (!f) throw new Error(`Pas de taux de change ${currency} → ${reporting} : chiffres non enregistrés.`);
    factor = f;
  }
  const end = new Date(`${months[months.length - 1]}T00:00:00Z`); end.setUTCMonth(end.getUTCMonth() + 1);
  const stored: Parameters<typeof aggregatePosSales>[0] = [];
  for (let off = 0; ; off += 1000) {
    const { data: pg, error } = await admin.from("src_pos_sales").select(SALE_COLS)
      .eq("client_id", o.client_id).eq("source", o.source).gte("business_date", months[0]).lt("business_date", end.toISOString().slice(0, 10))
      .order("sale_id").range(off, off + 999);
    if (error) throw error;
    stored.push(...(pg ?? []));
    if (!pg || pg.length < 1000) break;
  }
  const wanted = new Set(months);
  const byMonth = Object.fromEntries(Object.entries(aggregatePosSales(stored)).filter(([p]) => wanted.has(p)));
  const rows = posFacts(byMonth, { client_id: o.client_id, source: o.source, doc: o.doc, factor });
  // Un mois qui n'a plus aucune vente (tout annulé) perd ses anciens chiffres.
  const empty = months.filter((p) => !rows.some((f) => f.period === p));
  if (empty.length) {
    const { error } = await admin.from("std_facts").delete().eq("client_id", o.client_id).eq("source", o.source).in("period", empty);
    if (error) throw error;
  }
  if (rows.length) { const { error } = await admin.from("std_facts").upsert(rows, { onConflict: "dedup_key" }); if (error) throw error; }
  return { facts: rows.length, currency, factor };
}
