// eats365-sync — ventes de la caisse Eats365 d'un dossier → src_pos_sales → mois du registre (std_facts).
// Lecture par lots de 120 ventes, reprise au dernier numéro de version lu (src_connections.sync_cursor) : une
// vente modifiée plus tard (annulée, remboursée) revient avec un numéro plus grand et remplace l'ancienne.
// Chaque appel lit pendant ~100 s au plus et répond { more: true } s'il reste des ventes : l'écran relance.
// Seuls les 13 derniers mois sont gardés. Équipe ou client du dossier.
// Les mois touchés restent « en attente » dans le curseur (sync_cursor.pending) jusqu'à ce que leur recalcul réussisse :
// une erreur de recalcul (taux de change, base) reste affichée et le mois est repris à la synchro suivante.
//
// Body : { client_id }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { mergeMonthChecks, pendingMonths } from "../_shared/posFacts.ts";
import { recalcPosMonths } from "../_shared/posMonths.ts";
import { clientTimeZone, monthStartLocal, type ZoneClient } from "../_shared/clientZone.ts";
import { businessDate, checkSale, dayStartMinutes, EATS365_SOURCE, SALES_PAGE, saleToRow, type PosSaleRow, type Sale } from "../_shared/eats365.ts";
import { Eats365Error, eats365Configured, eats365Post, eats365Restaurant } from "../_shared/eats365Api.ts";

const BUDGET_MS = 100_000;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const t0 = Date.now();
  const body = await req.json().catch(() => ({}));
  const guard = (await nightlyGuard(req)) ?? await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  if (!eats365Configured()) return json({ error: "Eats365 n'est pas encore configuré (identifiants de l'appli manquants)." }, 409);
  const { admin } = guard;
  const client_id: string = body.client_id;
  let connId: string | null = null;
  try {
    const { data: conn } = await admin.from("src_connections").select("id, external_account_id, sync_cursor, meta")
      .eq("client_id", client_id).eq("provider", "eats365").eq("status", "active").maybeSingle();
    if (!conn?.external_account_id) return json({ error: "Aucun restaurant Eats365 rattaché à ce dossier." }, 404);
    connId = conn.id;
    const code: string = conn.external_account_id;

    const info = await eats365Restaurant(code);
    // Fuseau : celui fixé au dossier, sinon celui du restaurant dans Eats365, sinon celui du pays du dossier.
    const { data: client } = await admin.from("clients").select("currency, location, timezone").eq("id", client_id).maybeSingle();
    const timeZone = clientTimeZone(client as ZoneClient, info.timezone);
    const dayStart = dayStartMinutes(info.periods);
    const now = new Date();
    const oldest = monthStartLocal(now, timeZone, 13);

    // Lecture par lots depuis le dernier numéro de version lu.
    const cursor = (conn.sync_cursor as { after?: number; pending?: string[] } | null) ?? {};
    let after = Number(cursor.after ?? 0);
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
      // Ventes rangées : la lecture peut reprendre plus loin, mais leurs mois restent à recalculer.
      const { error: ce } = await admin.from("src_connections").update({ sync_cursor: { after, pending: pendingMonths(cursor.pending, touched, oldest) } }).eq("id", conn.id);
      if (ce) throw ce;
    }

    // Mois touchés et mois en attente → recalcul depuis les ventes rangées (une vente modifiée a remplacé l'ancienne).
    const months = pendingMonths(cursor.pending, touched, oldest);
    const { facts, currency, factors, checks: monthly } = await recalcPosMonths(admin, { client_id, source: EATS365_SOURCE, doc: `eats365:${code}`, months, currency: info.currency ?? null });
    // Recalcul réussi : plus rien en attente, l'erreur éventuelle d'une synchro précédente peut s'effacer ; le contrôle
    // des tickets de chaque mois recalculé est gardé sur la connexion (affiché dans l'onglet Connecteurs).
    const meta = (conn.meta as Record<string, unknown> | null) ?? {};
    await admin.from("src_connections").update({ sync_cursor: { after, pending: [] }, last_synced_at: new Date().toISOString(), last_error: null,
      meta: { ...meta, read_checks: mergeMonthChecks(meta.read_checks, months, monthly, oldest) } }).eq("id", conn.id);
    return json({ ok: true, more, read, months, facts, currency, factors, checks, day_start: dayStart, time_zone: timeZone, today: businessDate(Date.now(), timeZone, dayStart) });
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
