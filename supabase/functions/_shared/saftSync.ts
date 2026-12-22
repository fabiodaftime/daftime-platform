// Caisses et logiciels de facturation portugais lus par leur SAF-T mensuel (Vendus, InvoiceXpress) : un mois à la fois
// → documents rangés (src_pos_sales) → mois recalculé (std_facts), comme Loyverse et Eats365. Une seule lecture pour
// tous : _shared/saftPt.ts, la même que pour un SAF-T déposé à la main.
//
// Première synchro : les 14 derniers mois (mois en cours compris), du plus récent au plus ancien. Ensuite : le mois en
// cours et le précédent (avoirs, annulations tardives). Un mois n'est retiré de la passe (sync_cursor.pass) qu'une fois
// rangé ET recalculé : une erreur le laisse à refaire, et l'écran la montre. Choix des mois : _shared/saftPasses.ts.

import { saftPosRows } from "./saftPt.ts";
import { chosenMonths, type SaftCursor } from "./saftPasses.ts";
import { mergeMonthChecks, type MonthCheck } from "./posFacts.ts";
import { recalcPosMonths } from "./posMonths.ts";
import { clientTimeZone, localDate, monthStartLocal, type ZoneClient } from "./clientZone.ts";

type Admin = any; // client Supabase (service role)
/** Un mois demandé au logiciel : son SAF-T, « vide » (aucun document), « attente » (fichier en préparation) ou un refus. */
export type MonthFile = { xml: string } | "vide" | "attente" | { refus: string };
export type SaftConn = { id: string; external_account_id: string; sync_cursor: unknown; meta: Record<string, unknown> | null };
export type SaftSyncResult = { ok: true; more: boolean; waiting: boolean; read: number; months: string[]; facts: number; checks: { ok: number; ecart: number; sans_lignes: number }; warnings: string[]; org: string };

const CHUNK = 1000;

export async function syncSaft(admin: Admin, conn: SaftConn, o: { client_id: string; source: string; label: string; until: number; maxMonths?: number; fetchMonth: (period: string) => Promise<MonthFile> }): Promise<SaftSyncResult> {
  const { data: client } = await admin.from("clients").select("currency, location, timezone").eq("id", o.client_id).maybeSingle();
  const tz = clientTimeZone(client as ZoneClient, "Europe/Lisbon");
  const now = new Date(), oldest = monthStartLocal(now, tz, 13);
  const doc = `${o.source.replace(/_api$/, "")}:${conn.external_account_id}`;
  let cur: SaftCursor = chosenMonths(conn.sync_cursor, oldest, localDate(now, tz));
  let meta: Record<string, unknown> = { ...(conn.meta ?? {}) };
  const out: SaftSyncResult = { ok: true, more: false, waiting: false, read: 0, months: [], facts: 0, checks: { ok: 0, ecart: 0, sans_lignes: 0 }, warnings: [], org: String(meta.business_name ?? o.label) };

  for (let n = 0; cur.pass.length && n < (o.maxMonths ?? 3) && Date.now() < o.until; n++) {
    const period = cur.pass[0], ym = period.slice(0, 7);
    const file = await o.fetchMonth(period);
    if (file === "attente") { out.waiting = true; out.warnings.push(`${ym} : ${o.label} prépare encore le fichier, relance la synchro dans quelques minutes`); break; }
    const refused = typeof file === "object" && "refus" in file;
    if (refused) out.warnings.push(`${ym} non lu (${(file as { refus: string }).refus})`);
    else if (file !== "vide") {
      const r = saftPosRows((file as { xml: string }).xml, { client_id: o.client_id, account: conn.external_account_id, source: o.source, period });
      if (!r) throw new Error(`${o.label} : le fichier de ${ym} n'est pas un SAF-T (PT) lisible.`);
      // Export coupé : rien n'est rangé, le mois reste à refaire (un CA partiel passerait pour le vrai).
      if (!r.month.complete) throw new Error(`${o.label} : l'export SAF-T de ${ym} est coupé avant la fin. Relance la synchro.`);
      const c = r.month.control;
      if (c.entries != null && c.entries !== c.read) out.warnings.push(`${ym} : ${c.entries} documents annoncés, ${c.read} reçus`);
      const h = r.month.header;
      if (h.company) { meta = { ...meta, business_name: h.company, nif: h.nif }; out.org = h.company; }
      const at = new Date().toISOString();
      for (let i = 0; i < r.rows.length; i += CHUNK) {
        const { error } = await admin.from("src_pos_sales").upsert(r.rows.slice(i, i + CHUNK).map((x) => ({ ...x, updated_at: at })), { onConflict: "client_id,source,sale_id" });
        if (error) throw error;
      }
      out.read += r.rows.length;
      for (const x of r.rows) if (x.status === "COMPLETED" || x.status === "REFUND") out.checks[x.read_check as "ok" | "ecart" | "sans_lignes"]++;
    }
    if (!refused) {
      const m = await recalcPosMonths(admin, { client_id: o.client_id, source: o.source, doc, months: [period], currency: "EUR" });
      out.facts += m.facts; out.months.push(period);
      meta = { ...meta, currency: "EUR", read_checks: mergeMonthChecks(meta.read_checks, [period], m.checks as Record<string, MonthCheck>, oldest) };
    }
    cur = { ...cur, pass: cur.pass.slice(1), done: refused ? cur.done : [...new Set([...cur.done, period])].sort(), notes: [...new Set([...cur.notes, ...out.warnings])] };
    const { error } = await admin.from("src_connections").update({ sync_cursor: cur, meta }).eq("id", conn.id);
    if (error) throw error;
  }
  out.more = cur.pass.length > 0 && !out.waiting; // fichier en préparation : inutile de relancer tout de suite
  const notes = [...new Set([...cur.notes, ...out.warnings])];
  await admin.from("src_connections").update({ sync_cursor: cur, meta, last_synced_at: new Date().toISOString(), last_error: notes.length ? notes.join(" ; ").slice(0, 400) : null }).eq("id", conn.id);
  return out;
}
