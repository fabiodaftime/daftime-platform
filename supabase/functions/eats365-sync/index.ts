// eats365-sync — ventes de la caisse Eats365 d'un dossier → src_pos_sales → mois du registre (std_facts).
// Lecture par lots de 120 ventes, reprise au dernier numéro de version lu (src_connections.sync_cursor) : une
// vente modifiée plus tard (annulée, remboursée) revient avec un numéro plus grand et remplace l'ancienne.
// Chaque appel lit pendant ~100 s au plus et répond { more: true } s'il reste des ventes : l'écran relance.
// Seuls les 13 derniers mois sont gardés. Équipe ou client du dossier.
//
// Body : { client_id }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { ratesToReporting } from "../_shared/fx.ts";
import { posFacts } from "../_shared/posFacts.ts";
import { aggregatePosSales, businessDate, checkSale, dayStartMinutes, EATS365_SOURCE, SALES_PAGE, saleToRow, type PosSaleRow, type Sale } from "../_shared/eats365.ts";
import { Eats365Error, eats365Configured, eats365Post, eats365Restaurant } from "../_shared/eats365Api.ts";

const BUDGET_MS = 100_000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const t0 = Date.now();
  const body = await req.json().catch(() => ({}));
  const guard = await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  if (!eats365Configured()) return json({ error: "Eats365 n'est pas encore configuré (identifiants de l'appli manquants)." }, 409);
  const { admin } = guard;
  const client_id: string = body.client_id;
  let connId: string | null = null;
  try {
    const { data: conn } = await admin.from("src_connections").select("id, external_account_id, sync_cursor")
      .eq("client_id", client_id).eq("provider", "eats365").eq("status", "active").maybeSingle();
    if (!conn?.external_account_id) return json({ error: "Aucun restaurant Eats365 rattaché à ce dossier." }, 404);
    connId = conn.id;
    const code: string = conn.external_account_id;

    const info = await eats365Restaurant(code);
    const timeZone = info.timezone ?? "Asia/Hong_Kong";
    const dayStart = dayStartMinutes(info.periods);
    const now = new Date();
    const oldest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 13, 1)).toISOString().slice(0, 10);

    // Lecture par lots depuis le dernier numéro de version lu.
    let after = Number((conn.sync_cursor as { after?: number } | null)?.after ?? 0);
    let more = true, read = 0;
    const touched = new Set<string>();
    const checks = { ok: 0, tips: 0, ecart: 0 };
    while (more && Date.now() - t0 < BUDGET_MS) {
      const res = await eats365Post("/v1/sales/list", { restaurant_code: code, after });
      const sales = (Array.isArray(res.data) ? res.data : []) as Sale[];
      const rows: PosSaleRow[] = [];
      for (const s of sales) {
        const row = saleToRow(s, { client_id, account: code, timeZone, dayStart });
        if (!row || row.business_date < oldest) continue;
        checks[checkSale(s)]++;
        rows.push(row);
        touched.add(`${row.business_date.slice(0, 7)}-01`);
      }
      if (rows.length) {
        const { error } = await admin.from("src_pos_sales").upsert(rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })), { onConflict: "client_id,source,sale_id" });
        if (error) throw error;
      }
      read += sales.length;
      const max = Number((res.version as { max?: number } | undefined)?.max);
      // Curseur = plus grand numéro lu (borne incluse ou non : l'upsert dédoublonne) ; lot incomplet = fin.
      more = sales.length >= SALES_PAGE && isFinite(max) && max > after;
      if (isFinite(max) && max > after) after = max;
      await admin.from("src_connections").update({ sync_cursor: { after } }).eq("id", conn.id);
    }

    // Mois touchés → recalcul depuis les ventes rangées (une vente modifiée a remplacé l'ancienne).
    const months = [...touched].sort();
    let facts = 0, currency = info.currency ?? null, factor = 1;
    if (months.length) {
      const { data: client } = await admin.from("clients").select("currency").eq("id", client_id).maybeSingle();
      const reporting: string = (client as { currency?: string } | null)?.currency ?? "EUR";
      currency = currency ?? reporting;
      if (currency !== reporting) {
        const fx = await ratesToReporting(months[months.length - 1], reporting);
        const f = fx.factor[currency];
        if (!f) throw new Error(`Pas de taux de change ${currency} → ${reporting} : chiffres non enregistrés.`);
        factor = f;
      }
      const end = new Date(`${months[months.length - 1]}T00:00:00Z`); end.setUTCMonth(end.getUTCMonth() + 1);
      const stored: Parameters<typeof aggregatePosSales>[0] = [];
      for (let off = 0; ; off += 1000) {
        const { data: pg, error } = await admin.from("src_pos_sales").select("business_date, status, order_type, net_sales, discount, service_charge, tax, total, party_size")
          .eq("client_id", client_id).eq("source", EATS365_SOURCE).gte("business_date", months[0]).lt("business_date", end.toISOString().slice(0, 10))
          .order("sale_id").range(off, off + 999);
        if (error) throw error;
        stored.push(...(pg ?? []));
        if (!pg || pg.length < 1000) break;
      }
      const byMonth = Object.fromEntries(Object.entries(aggregatePosSales(stored)).filter(([p]) => touched.has(p)));
      const rows = posFacts(byMonth, { client_id, source: EATS365_SOURCE, doc: `eats365:${code}`, factor });
      // Un mois touché qui n'a plus aucune vente (tout annulé) perd ses anciens chiffres.
      const empty = months.filter((p) => !rows.some((f) => f.period === p));
      if (empty.length) await admin.from("std_facts").delete().eq("client_id", client_id).eq("source", EATS365_SOURCE).in("period", empty);
      if (rows.length) { const { error } = await admin.from("std_facts").upsert(rows, { onConflict: "dedup_key" }); if (error) throw error; }
      facts = rows.length;
    }
    await admin.from("src_connections").update({ last_synced_at: new Date().toISOString(), last_error: null }).eq("id", conn.id);
    return json({ ok: true, more, read, months, facts, currency, factor, checks, day_start: dayStart, time_zone: timeZone, today: businessDate(Date.now(), timeZone, dayStart) });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("eats365-sync:", msg);
    if (connId) {
      // 403 : le restaurant a retiré l'accès dans son portail Eats365.
      const revoked = e instanceof Eats365Error && e.status === 403;
      await admin.from("src_connections").update({ last_error: (revoked ? "Accès retiré dans le portail Eats365 : le restaurant doit redonner l'accès. " : "") + msg.slice(0, 400), ...(revoked ? { status: "revoked" } : {}) }).eq("id", connId);
    }
    return json({ error: msg }, e instanceof Eats365Error && e.status === 429 ? 429 : 500);
  }
});
