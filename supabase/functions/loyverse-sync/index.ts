// loyverse-sync — reçus de la caisse Loyverse d'un dossier → src_pos_sales → mois du registre (std_facts).
// Lecture par pages de 250 reçus. Première passe : les 13 derniers mois ; ensuite, les reçus MODIFIÉS depuis la
// passe précédente (un reçu annulé ou remboursé plus tard revient et remplace l'ancien). Reprise au milieu d'une
// passe par le curseur de page (src_connections.sync_cursor). Chaque appel lit ~100 s au plus et répond
// { more: true } s'il reste des reçus : l'écran relance. Équipe ou client du dossier.
//
// Body : { client_id }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { ratesToReporting } from "../_shared/fx.ts";
import { aggregatePosSales, businessDate, posFacts, type PosSaleRow } from "../_shared/posFacts.ts";
import { checkReceipt, LOYVERSE_DAY_START, LOYVERSE_SOURCE, nextCursor, receiptsQuery, receiptToRow, timeZoneFor, type LoyverseCursor, type Receipt } from "../_shared/loyverse.ts";
import { LoyverseError, loyverseGet, loyverseMerchant } from "../_shared/loyverseApi.ts";

const BUDGET_MS = 100_000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const t0 = Date.now();
  const body = await req.json().catch(() => ({}));
  const guard = await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  const { admin } = guard;
  const client_id: string = body.client_id;
  let connId: string | null = null;
  try {
    const { data: conn } = await admin.from("src_connections").select("id, external_account_id, sync_cursor, meta")
      .eq("client_id", client_id).eq("provider", "loyverse").eq("status", "active").maybeSingle();
    if (!conn?.external_account_id) return json({ error: "Aucune caisse Loyverse reliée à ce dossier." }, 404);
    connId = conn.id;
    const { data: token, error: te } = await admin.rpc("connector_token_get", { _connection_id: conn.id });
    if (te || !token) return json({ error: "Jeton Loyverse introuvable : recolle-le dans l'onglet Connecteurs." }, 409);

    // Compte relu à chaque synchro : nom, pays (fuseau), devise et magasins peuvent changer.
    const m = await loyverseMerchant(String(token));
    await admin.from("src_connections").update({ meta: { business_name: m.name, country: m.country, currency: m.currency, stores: m.stores } }).eq("id", conn.id);
    const timeZone = timeZoneFor(m.country);
    const account: string = conn.external_account_id;
    const now = new Date();
    const oldest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 13, 1)).toISOString().slice(0, 10);

    let cur: LoyverseCursor = (conn.sync_cursor as LoyverseCursor | null) ?? {};
    let more = true, read = 0;
    const touched = new Set<string>();
    const checks = { ok: 0, ecart: 0, sans_lignes: 0 };
    while (more && Date.now() - t0 < BUDGET_MS) {
      if (!cur.page && !cur.pass_started) cur = { ...cur, pass_started: new Date(Date.now() - 5 * 60_000).toISOString() };
      let res: Record<string, unknown>;
      try { res = await loyverseGet(String(token), "/receipts", receiptsQuery(cur, oldest)); }
      catch (e) {
        // Curseur de page périmé : on reprend la passe depuis le début (l'upsert dédoublonne).
        if (e instanceof LoyverseError && e.status === 400 && /cursor/i.test(e.message) && cur.page) { cur = { since: cur.since ?? null, page: null, pass_started: null }; continue; }
        throw e;
      }
      const receipts = (Array.isArray(res.receipts) ? res.receipts : []) as Receipt[];
      const rows: PosSaleRow[] = [];
      for (const r of receipts) {
        const row = receiptToRow(r, { client_id, account, timeZone, dayStart: LOYVERSE_DAY_START });
        if (!row || row.business_date < oldest) continue;
        checks[checkReceipt(r)]++;
        rows.push(row);
        touched.add(`${row.business_date.slice(0, 7)}-01`);
      }
      if (rows.length) {
        const { error } = await admin.from("src_pos_sales").upsert(rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })), { onConflict: "client_id,source,sale_id" });
        if (error) throw error;
      }
      read += receipts.length;
      const next = typeof res.cursor === "string" && res.cursor && receipts.length ? res.cursor : null;
      cur = nextCursor(cur, Date.now(), next);
      more = !!next;
      await admin.from("src_connections").update({ sync_cursor: cur }).eq("id", conn.id);
    }

    // Mois touchés → recalcul depuis les reçus rangés (un reçu modifié a remplacé l'ancien).
    const months = [...touched].sort();
    let facts = 0, currency = m.currency, factor = 1;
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
          .eq("client_id", client_id).eq("source", LOYVERSE_SOURCE).gte("business_date", months[0]).lt("business_date", end.toISOString().slice(0, 10))
          .order("sale_id").range(off, off + 999);
        if (error) throw error;
        stored.push(...(pg ?? []));
        if (!pg || pg.length < 1000) break;
      }
      const byMonth = Object.fromEntries(Object.entries(aggregatePosSales(stored)).filter(([p]) => touched.has(p)));
      const rows = posFacts(byMonth, { client_id, source: LOYVERSE_SOURCE, doc: `loyverse:${account}`, factor });
      // Un mois touché qui n'a plus aucune vente (tout annulé) perd ses anciens chiffres.
      const empty = months.filter((p) => !rows.some((f) => f.period === p));
      if (empty.length) await admin.from("std_facts").delete().eq("client_id", client_id).eq("source", LOYVERSE_SOURCE).in("period", empty);
      if (rows.length) { const { error } = await admin.from("std_facts").upsert(rows, { onConflict: "dedup_key" }); if (error) throw error; }
      facts = rows.length;
    }
    await admin.from("src_connections").update({ last_synced_at: new Date().toISOString(), last_error: null }).eq("id", conn.id);
    return json({ ok: true, more, read, months, facts, currency, factor, checks, time_zone: timeZone, today: businessDate(Date.now(), timeZone, LOYVERSE_DAY_START), org: m.name });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("loyverse-sync:", msg);
    if (connId) {
      // 401 : jeton supprimé dans le back-office Loyverse → connexion à refaire.
      const revoked = e instanceof LoyverseError && e.status === 401;
      await admin.from("src_connections").update({ last_error: msg.slice(0, 400), ...(revoked ? { status: "revoked" } : {}) }).eq("id", connId);
    }
    return json({ error: msg }, e instanceof LoyverseError && e.status === 429 ? 429 : e instanceof LoyverseError && e.status < 500 ? 409 : 500);
  }
});
