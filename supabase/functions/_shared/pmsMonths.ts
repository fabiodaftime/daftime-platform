// Recalcul des MOIS d'un logiciel hôtelier (Cloudbeds) depuis ses journées rangées (src_pms_days) → registre de faits
// (std_facts). Même conduite que recalcPosMonths pour les caisses : lance une erreur si un taux de change manque ou si
// la base refuse ; l'appelant garde alors les mois « en attente » dans son curseur, l'erreur reste affichée.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { monthFactors } from "./fx.ts";
import { clientCurrency } from "./clientProfile.ts";
import { aggregatePmsDays, pmsFacts, type PmsDayRow } from "./pmsFacts.ts";
import { replaceFacts } from "./connectorWrites.ts";
import { nextMonth } from "./cloudbeds.ts";

const DAY_COLS = "day, room_revenue, item_revenue, fee_revenue, taxes, payments, rooms_available, rooms_sold";

export async function recalcPmsMonths(admin: SupabaseClient, o: { client_id: string; source: string; doc: string; property_id: string; months: string[]; currency: string | null }):
  Promise<{ facts: number; currency: string; factors: Record<string, number> }> {
  const months = [...new Set(o.months)].sort();
  const { data: client } = await admin.from("clients").select("currency").eq("id", o.client_id).maybeSingle();
  // Devise du dossier (jamais supposée) : sans elle, monthFactors refuse et rien n'est enregistré.
  const reporting = clientCurrency(client as { currency?: string | null } | null) ?? "";
  const currency = String(o.currency ?? reporting).toUpperCase();
  if (!months.length) return { facts: 0, currency, factors: {} };
  const fx = await monthFactors(months, currency, reporting);
  if (fx.problem) throw new Error(fx.problem);
  const stored: Pick<PmsDayRow, "day" | "room_revenue" | "item_revenue" | "fee_revenue" | "taxes" | "payments" | "rooms_available" | "rooms_sold">[] = [];
  for (let off = 0; ; off += 1000) {
    const { data: pg, error } = await admin.from("src_pms_days").select(DAY_COLS)
      .eq("client_id", o.client_id).eq("source", o.source).eq("property_id", o.property_id)
      .gte("day", months[0]).lt("day", nextMonth(months[months.length - 1])).order("day").range(off, off + 999);
    if (error) throw error;
    stored.push(...(pg ?? []));
    if (!pg || pg.length < 1000) break;
  }
  const wanted = new Set(months);
  const byMonth = Object.fromEntries(Object.entries(aggregatePmsDays(stored)).filter(([p]) => wanted.has(p)));
  const rows = pmsFacts(byMonth, { client_id: o.client_id, source: o.source, doc: o.doc, factor: fx.factorOf });
  // Remplacement « tout ou rien » des mois recalculés : un mois revenu à zéro perd ses anciens chiffres.
  await replaceFacts(admin, { client_id: o.client_id, source: o.source, periods: months, rows });
  return { facts: rows.length, currency, factors: fx.factors };
}
