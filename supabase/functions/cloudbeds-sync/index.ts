// cloudbeds-sync — hôtel Cloudbeds d'un dossier → journées (src_pms_days) → mois du registre (std_facts).
// Lecture seule : transactions comptables (API Accounting, par date de service) et chambres physiques (getRooms).
// Première lecture : les 13 derniers mois, un mois par étape, reprise au mois suivant (src_connections.sync_cursor) ;
// chaque appel lit pendant ~100 s au plus et répond { more: true } s'il reste des mois : l'écran relance. Ensuite :
// le mois précédent et le mois en cours, relus en entier à chaque synchro (ajustements, audit de nuit).
// Les mois relus restent « en attente » dans le curseur jusqu'à ce que leur recalcul réussisse (taux de change, base).
// Appelée aussi chaque nuit par connectors_nightly_run : la clé Cloudbeds expire si elle ne sert pas pendant 30 jours.
// Équipe ou client du dossier.
//
// Body : { client_id }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { pendingMonths } from "../_shared/posFacts.ts";
import { clientTimeZone, localDate, monthStartLocal, type ZoneClient } from "../_shared/clientZone.ts";
import { CLOUDBEDS_PROVIDER, CLOUDBEDS_SOURCE, cloudbedsDoc, daysBetween, monthsToRead, nextMonth, transactionsToDays } from "../_shared/cloudbeds.ts";
import { cloudbedsHotels, cloudbedsKey, cloudbedsRoomCount, cloudbedsTransactions, CloudbedsError, RECONNECT } from "../_shared/cloudbedsApi.ts";
import { recalcPmsMonths } from "../_shared/pmsMonths.ts";

const BUDGET_MS = 100_000;
type Cursor = { next?: string | null; backfilled?: boolean; pending?: string[] };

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
      .eq("client_id", client_id).eq("provider", CLOUDBEDS_PROVIDER).eq("status", "active").maybeSingle();
    if (!conn?.external_account_id) return json({ error: "Aucun hôtel Cloudbeds relié à ce dossier." }, 404);
    connId = conn.id;
    const property: string = conn.external_account_id;
    const meta = (conn.meta as Record<string, unknown> | null) ?? {};
    const key = await cloudbedsKey(admin, conn.id);

    // Établissement relu à chaque synchro (nom, fuseau, devise) : c'est aussi l'appel qui garde la clé en vie.
    const hotels = await cloudbedsHotels(key);
    const hotel = hotels.find((h) => h.id === property);
    const currency = hotel?.currency ?? (typeof meta.currency === "string" ? meta.currency : null);
    const { data: client } = await admin.from("clients").select("currency, location, timezone").eq("id", client_id).maybeSingle();
    // Fuseau : celui fixé au dossier, sinon celui de l'hôtel dans Cloudbeds, sinon celui du pays du dossier.
    const timeZone = clientTimeZone(client as ZoneClient, hotel?.timezone ?? (typeof meta.timezone === "string" ? meta.timezone : null));
    const capacity = await cloudbedsRoomCount(key, property);

    const now = new Date();
    const today = localDate(now, timeZone);
    const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const current = monthStartLocal(now, timeZone, 0), oldest = monthStartLocal(now, timeZone, 13);
    const cursor = (conn.sync_cursor as Cursor | null) ?? {};
    const plan = monthsToRead(cursor, oldest, current);

    let next = cursor.next ?? null, backfilled = !!cursor.backfilled, more = false, read = 0, foreign = 0;
    const touched = new Set<string>();
    for (const m of plan.months) {
      if (Date.now() - t0 > BUDGET_MS) { more = true; break; }
      const to = nextMonth(m) < tomorrow ? nextMonth(m) : tomorrow; // jamais au-delà d'aujourd'hui (heure de l'hôtel)
      const txs = await cloudbedsTransactions(key, property, m, to);
      const days = transactionsToDays(txs, { client_id, property_id: property, currency, capacity, days: daysBetween(m, to) });
      foreign += days.foreign;
      // Chaque jour du mois lu est réécrit (un jour revenu à zéro remplace l'ancien) : pas d'effacement à faire.
      for (let i = 0; i < days.rows.length; i += 500) {
        const { error } = await admin.from("src_pms_days").upsert(days.rows.slice(i, i + 500).map((r) => ({ ...r, updated_at: new Date().toISOString() })),
          { onConflict: "client_id,source,property_id,day" });
        if (error) throw error;
      }
      read += txs.length;
      touched.add(m);
      if (plan.backfill) { next = nextMonth(m); backfilled = m >= current; }
      // Journées rangées : la lecture peut reprendre plus loin, mais leurs mois restent à recalculer.
      const { error: ce } = await admin.from("src_connections").update({ sync_cursor: { next, backfilled, pending: pendingMonths(cursor.pending, touched, oldest) } }).eq("id", conn.id);
      if (ce) throw ce;
    }

    const months = pendingMonths(cursor.pending, touched, oldest);
    const recalc = await recalcPmsMonths(admin, { client_id, source: CLOUDBEDS_SOURCE, doc: cloudbedsDoc(property), property_id: property, months, currency });
    const warnings: string[] = [];
    if (capacity == null) warnings.push("chambres de l'hôtel non lues (droit read:room ?) : pas de taux d'occupation ni de RevPAR");
    if (foreign) warnings.push(`${foreign} transaction(s) dans une autre devise que celle de l'hôtel, non comptées`);
    const props = Array.isArray(meta.properties) ? meta.properties as unknown[] : [];
    if (props.length > 1) warnings.push(`la clé donne accès à ${props.length} établissements : seul « ${hotel?.name ?? property} » est lu sur ce dossier`);
    await admin.from("src_connections").update({ sync_cursor: { next, backfilled, pending: [] }, last_synced_at: new Date().toISOString(),
      last_error: warnings.length ? warnings.join(" ; ") : null,
      meta: { ...meta, property_name: hotel?.name ?? meta.property_name ?? null, timezone: hotel?.timezone ?? meta.timezone ?? null, currency, rooms: capacity } }).eq("id", conn.id);
    return json({ ok: true, more, read, months, facts: recalc.facts, currency: recalc.currency, factors: recalc.factors, rooms: capacity,
      property: hotel?.name ?? meta.property_name ?? property, time_zone: timeZone, today, warnings });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("cloudbeds-sync:", msg);
    // 401 / 403 : clé retirée par l'hôtel dans Cloudbeds, ou expirée (30 jours sans servir).
    const revoked = e instanceof CloudbedsError && (e.status === 401 || e.status === 403);
    if (connId) await admin.from("src_connections").update({ last_error: (revoked ? `${RECONNECT} ` : "") + msg.slice(0, 400), ...(revoked ? { status: "revoked" } : {}) }).eq("id", connId);
    return json({ error: revoked ? RECONNECT : msg }, e instanceof CloudbedsError && e.status === 429 ? 429 : revoked ? 409 : 500);
  }
});
