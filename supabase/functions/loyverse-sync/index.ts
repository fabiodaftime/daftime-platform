// loyverse-sync — reçus de la caisse Loyverse d'un dossier → src_pos_sales → mois du registre (std_facts).
// Lecture par pages de 250 reçus. Première passe : les 13 derniers mois ; ensuite, les reçus MODIFIÉS depuis la
// passe précédente (un reçu annulé ou remboursé plus tard revient et remplace l'ancien). Reprise au milieu d'une
// passe par le curseur de page (src_connections.sync_cursor). Chaque appel lit ~100 s au plus et répond
// { more: true } s'il reste des reçus : l'écran relance. Équipe ou client du dossier.
// Les mois touchés restent « en attente » dans le curseur (sync_cursor.pending) jusqu'à ce que leur recalcul réussisse :
// une erreur de recalcul (taux de change, base) reste affichée et le mois est repris à la synchro suivante.
//
// Body : { client_id }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { clientTimeZone, dayBefore, monthStartLocal, type ZoneClient } from "../_shared/clientZone.ts";
import { businessDate, chosenSites, mergeMonthChecks, pendingMonths, type PosSaleRow } from "../_shared/posFacts.ts";
import { recalcPosMonths } from "../_shared/posMonths.ts";
import { checkReceipt, LOYVERSE_DAY_START, LOYVERSE_SOURCE, nextCursor, receiptsQuery, receiptToRow, timeZoneFor, type LoyverseCursor, type Receipt } from "../_shared/loyverse.ts";
import { LoyverseError, loyverseGet, loyverseMerchant } from "../_shared/loyverseApi.ts";

const BUDGET_MS = 100_000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const t0 = Date.now();
  const body = await req.json().catch(() => ({}));
  const guard = (await nightlyGuard(req)) ?? await requireDossierAccess(req, body.client_id);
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
    // Fusion : ce qui est gardé d'une synchro à l'autre sur la connexion (contrôle des tickets, choix de sites) reste.
    const meta: Record<string, unknown> = { ...((conn.meta as Record<string, unknown> | null) ?? {}), business_name: m.name, country: m.country, currency: m.currency, stores: m.stores };
    await admin.from("src_connections").update({ meta }).eq("id", conn.id);
    // Fuseau : celui fixé au dossier, sinon celui du pays du compte Loyverse, sinon celui du pays du dossier.
    const { data: client } = await admin.from("clients").select("currency, location, timezone").eq("id", client_id).maybeSingle();
    const timeZone = clientTimeZone(client as ZoneClient, timeZoneFor(m.country, ""));
    const account: string = conn.external_account_id;
    const now = new Date();
    const oldest = monthStartLocal(now, timeZone, 13);

    let cur: LoyverseCursor = (conn.sync_cursor as LoyverseCursor | null) ?? {};
    const pendingBefore = cur.pending;
    let more = true, read = 0;
    const touched = new Set<string>();
    const checks = { ok: 0, ecart: 0, sans_lignes: 0 };
    while (more && Date.now() - t0 < BUDGET_MS) {
      if (!cur.page && !cur.pass_started) cur = { ...cur, pass_started: new Date(Date.now() - 5 * 60_000).toISOString() };
      let res: Record<string, unknown>;
      try { res = await loyverseGet(String(token), "/receipts", receiptsQuery(cur, dayBefore(oldest))); }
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
      // Reçus rangés : la lecture peut reprendre plus loin, mais leurs mois restent à recalculer.
      cur = { ...nextCursor(cur, Date.now(), next), pending: pendingMonths(pendingBefore, touched, oldest) };
      more = !!next;
      const { error: ce } = await admin.from("src_connections").update({ sync_cursor: cur }).eq("id", conn.id);
      if (ce) throw ce;
    }

    // Mois touchés et mois en attente → recalcul depuis les reçus rangés (un reçu modifié a remplacé l'ancien).
    const months = pendingMonths(pendingBefore, touched, oldest);
    // Magasins retenus (tous par défaut) : seuls leurs reçus comptent dans les mois du dossier.
    const sites = chosenSites(meta.sites, m.stores);
    const { facts, currency, factors, checks: monthly } = await recalcPosMonths(admin, { client_id, source: LOYVERSE_SOURCE, doc: `loyverse:${account}`, months, currency: m.currency ?? null, sites });
    // Recalcul réussi : plus rien en attente, l'erreur éventuelle d'une synchro précédente peut s'effacer ; le contrôle
    // des reçus de chaque mois recalculé est gardé sur la connexion (affiché dans l'onglet Connecteurs).
    await admin.from("src_connections").update({ sync_cursor: { ...cur, pending: [] }, last_synced_at: new Date().toISOString(), last_error: null,
      meta: { ...meta, read_checks: mergeMonthChecks(meta.read_checks, months, monthly, oldest) } }).eq("id", conn.id);
    return json({ ok: true, more, read, months, facts, currency, factors, checks, sites, time_zone: timeZone, today: businessDate(Date.now(), timeZone, LOYVERSE_DAY_START), org: m.name });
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
