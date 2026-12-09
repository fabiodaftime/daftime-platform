// Journées d'un HÔTEL (logiciel hôtelier, Cloudbeds) → faits du mois du registre — module PUR.
// Les journées lues sont rangées dans src_pms_days (une ligne par hôtel et par jour), puis les mois sont recalculés ici.
//
// Ce que le mois reçoit (catalogue hôtellerie, et catalogue restauration, section Hôtellerie, pour un restaurant avec chambres) :
//  - ca            : CA net de l'hôtel, HORS taxes et HORS frais = hébergement + articles, suppléments et annulations
//                    facturées (« Total Revenue » de Cloudbeds). Les frais (taxe de séjour, Tourism Dirham…) sont souvent
//                    reversés : gardés à part (_pms_fees) ;
//  - room_revenue  : CA hébergement (HT) ; room_nights : nuitées vendues ; rooms : chambres (le plus grand nombre de
//                    chambres disponibles sur une nuit du mois) ;
//  - occupancy, adr, revpar : calculés ICI depuis les chambres disponibles de chaque nuit données par le logiciel,
//    et non par la formule du catalogue, qui suppose toutes les chambres ouvertes chaque « jour d'ouverture » ;
//    available_room_nights (chambres-nuits disponibles) : la capacité qui a servi au calcul ;
//  - pms_payments : encaissements du mois (paiements reçus, acomptes compris), affichés dans la trésorerie du catalogue
//    hôtellerie — ce n'est pas du CA ;
//  - hors postes, pour les contrôles croisés : _sales_ttc (tout ce qui est facturé : CA + frais + taxes),
//    _taxes_collected, _pms_fees, _pms_payments (encaissements).
// Les jours d'ouverture (open_days) ne sont PAS écrits : ce sont ceux du restaurant (couverts par jour…), que la caisse
// donne ; une nuit d'hôtel n'est pas un jour de service.
//
// Même convention que les caisses : source exclusive. Priorité 112 (une caisse : 110) : dans un hôtel qui a aussi une
// caisse de restaurant connectée, le CA du logiciel hôtelier (tout l'hôtel) est retenu et celui de la caisse sert de
// contrôle ; l'écart est signalé, jamais additionné en silence (la restauration passée en chambre est déjà dans l'hôtel).
import type { Fact } from "./registry.ts";
import { factorFor, r2, type Factor } from "./posFacts.ts";

export const PMS_PRIORITY = 112;

export type PmsDayRow = {
  client_id: string; source: string; property_id: string; day: string; currency: string | null;
  room_revenue: number; item_revenue: number; fee_revenue: number; taxes: number; payments: number;
  rooms_available: number | null; rooms_sold: number | null; detail?: Record<string, unknown> | null;
};

export type PmsMonth = {
  room_revenue: number; item_revenue: number; fee_revenue: number; taxes: number; payments: number;
  room_nights: number; rooms_available_nights: number; rooms: number; days: number; nights_known: number;
};

const num = (v: unknown): number => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return isFinite(n) ? n : 0; };
const emptyMonth = (): PmsMonth => ({ room_revenue: 0, item_revenue: 0, fee_revenue: 0, taxes: 0, payments: 0, room_nights: 0, rooms_available_nights: 0, rooms: 0, days: 0, nights_known: 0 });

/** Journées → mois. Une nuit ne compte dans l'occupation que si ses chambres disponibles sont connues. */
export function aggregatePmsDays(rows: Pick<PmsDayRow, "day" | "room_revenue" | "item_revenue" | "fee_revenue" | "taxes" | "payments" | "rooms_available" | "rooms_sold">[]): Record<string, PmsMonth> {
  const out: Record<string, PmsMonth> = {};
  for (const r of rows) {
    const period = `${String(r.day).slice(0, 7)}-01`;
    const m = out[period] ??= emptyMonth();
    m.days++;
    m.room_revenue += num(r.room_revenue); m.item_revenue += num(r.item_revenue); m.fee_revenue += num(r.fee_revenue);
    m.taxes += num(r.taxes); m.payments += num(r.payments);
    const avail = r.rooms_available == null ? null : num(r.rooms_available);
    const sold = r.rooms_sold == null ? null : num(r.rooms_sold);
    if (sold != null) m.room_nights += sold;
    if (avail != null && avail > 0) { m.rooms_available_nights += avail; m.nights_known++; m.rooms = Math.max(m.rooms, avail); }
  }
  for (const m of Object.values(out)) for (const k of ["room_revenue", "item_revenue", "fee_revenue", "taxes", "payments"] as const) m[k] = r2(m[k]);
  return out;
}

/** CA net HT de l'hôtel pour le mois : hébergement + articles, suppléments et annulations (frais exclus). */
export const pmsNetSales = (m: PmsMonth) => r2(m.room_revenue + m.item_revenue);

export function pmsFacts(byMonth: Record<string, PmsMonth>, ctx: { client_id: string; source: string; doc: string; factor?: Factor }): Fact[] {
  const out: Fact[] = [];
  const push = (period: string, concept: string, amount: number, money = true) => {
    if (!isFinite(amount)) return;
    out.push({
      client_id: ctx.client_id, period, concept, amount: money ? r2(amount * factorFor(ctx.factor, period)) : Math.round(amount * 100) / 100,
      source: ctx.source, source_doc: ctx.doc, role: "revenue", exclusive: true, priority: PMS_PRIORITY, file_id: null, basis: "engagement",
      dedup_key: `${ctx.client_id}|${ctx.source}|${ctx.doc}|${concept}|${period}`,
    });
  };
  for (const [period, m] of Object.entries(byMonth)) {
    const net = pmsNetSales(m);
    if (net === 0 && m.room_nights === 0 && m.payments === 0 && m.fee_revenue === 0) continue; // mois sans activité : rien plutôt que des zéros
    push(period, "ca", net);
    push(period, "room_revenue", m.room_revenue);
    if (m.room_nights > 0) push(period, "room_nights", m.room_nights, false);
    if (m.rooms > 0) push(period, "rooms", m.rooms, false);
    // Capacité connue sur TOUTES les nuits lues du mois : sinon l'occupation serait gonflée.
    const capacity = m.nights_known === m.days && m.rooms_available_nights > 0 ? m.rooms_available_nights : 0;
    if (capacity) {
      push(period, "available_room_nights", capacity, false);
      push(period, "occupancy", (m.room_nights / capacity) * 100, false);
      push(period, "revpar", m.room_revenue / capacity);
    }
    if (m.room_nights > 0) push(period, "adr", m.room_revenue / m.room_nights);
    // Hors catalogue, pour les contrôles croisés (encaissements, taxes).
    push(period, "_sales_ttc", net + m.fee_revenue + m.taxes);
    push(period, "_taxes_collected", m.taxes);
    if (m.fee_revenue) push(period, "_pms_fees", m.fee_revenue);
    push(period, "_pms_payments", m.payments);
    push(period, "pms_payments", m.payments); // poste de trésorerie du catalogue hôtellerie (visible dans le mois)
  }
  return out;
}
