// CLOUDBEDS (logiciel de gestion hôtelière) — module PUR : classement des transactions comptables, journées de
// l'hôtel, filtres de lecture, retour de l'autorisation. Les appels HTTP sont dans cloudbedsApi.ts.
//
// Source des chiffres : l'API Accounting (POST /accounting/v1.0/transactions, droit read:payment). L'ancienne
// lecture getTransactions de l'API PMS est arrêtée depuis le 1er déc. 2026 (annonce Cloudbeds d'octobre 2026).
// Chaque transaction porte un code interne Cloudbeds ; le classement suit la formule officielle de leurs rapports
// (« How are the Accounting codes related to each transaction type? ») : suffixe A (ajustement), V (annulation) et R
// (renvoi vers un autre compte) compris dans chaque famille.
//   1000, 1100, 1200         hébergement (tarif, autre revenu de chambre, no-show)       → room
//   2000, 2900, 3000, 4000   articles et services, suppléments, caisse (POS)             → other
//   5000                     annulations facturées (« Miscellaneous Income »)            → other
//   8000                     taxes                                                       → tax
//   8100                     frais (taxe de séjour, Tourism Dirham, ménage…)             → fee
//   9000, 9100, 9200, 9300   encaissements et remboursements (montants négatifs)         → payment
//   6000, 7000, autres       transferts (dépôts, comptes clients) : ni CA ni encaissement → ignored
// Montants : décimaux dans la devise de l'hôtel (exemples de la doc : -300.00 avec currencyScale 2). À confirmer
// sur la propriété de test 321637 : si l'API rendait des unités mineures, tous les montants seraient ×100.
import type { PmsDayRow } from "./pmsFacts.ts";
import { r2 } from "./posFacts.ts";

export const CLOUDBEDS_PROVIDER = "cloudbeds";
export const CLOUDBEDS_SOURCE = "cloudbeds_api";
export const CLOUDBEDS_API = "https://api.cloudbeds.com";              // PMS (/api/v1.3/…) et Accounting (/accounting/v1.0/…)
export const CLOUDBEDS_HOTELS = "https://hotels.cloudbeds.com/api/v1.3"; // autorisation (oauth) et échange du code (access_token)
export const KEY_GRANT = "urn:ietf:params:oauth:grant-type:api-key";
export const TX_PAGE = 1100; // maximum accepté par l'API Accounting
export const cloudbedsDoc = (propertyId: string) => `cloudbeds:${propertyId}`;
// Droits demandés dans l'adresse d'autorisation (format de la page App Details : séparés par des espaces).
export const CLOUDBEDS_SCOPES = "read:hotel read:payment read:room";

// Accès d'un hôtel. Deux réglages possibles de l'appli chez Cloudbeds (réglage interne, fait par leur équipe) :
//  - « key »   : clé API à livraison automatique (cbat_…), sans expiration tant qu'elle sert une fois tous les 30 jours ;
//  - « oauth » : OAuth 2.0, jeton d'accès d'une heure + jeton de renouvellement (appli de test au 9 déc. 2026).
// Rangé dans Vault : la clé seule, ou le JSON des jetons OAuth.
export type CbToken = { mode: "key"; key: string } | { mode: "oauth"; access_token: string; refresh_token: string | null; expires_at: string | null };

/** Réponse de access_token → accès rangé. Une clé « cbat_ » est une clé API, le reste un jeton OAuth. */
export function tokenFromResponse(j: Record<string, unknown>, now = Date.now(), previousRefresh: string | null = null): CbToken | null {
  const access = String(j.access_token ?? "").trim();
  if (!access) return null;
  if (access.startsWith("cbat_")) return { mode: "key", key: access };
  const secs = Number(j.expires_in);
  return { mode: "oauth", access_token: access, refresh_token: j.refresh_token ? String(j.refresh_token) : previousRefresh,
    expires_at: isFinite(secs) && secs > 0 ? new Date(now + secs * 1000).toISOString() : null };
}

export const serializeToken = (t: CbToken) => (t.mode === "key" ? t.key : JSON.stringify(t));

export function parseStoredToken(raw: string): CbToken {
  const s = String(raw ?? "").trim();
  if (s.startsWith("{")) {
    const j = JSON.parse(s) as Record<string, unknown>;
    return { mode: "oauth", access_token: String(j.access_token ?? ""), refresh_token: j.refresh_token ? String(j.refresh_token) : null,
      expires_at: typeof j.expires_at === "string" ? j.expires_at : null };
  }
  return { mode: "key", key: s };
}

export const bearerOf = (t: CbToken) => (t.mode === "key" ? t.key : t.access_token);

/** Jeton OAuth à renouveler : expiré ou expirant dans les 5 minutes (une synchro dure jusqu'à ~100 s). */
export function needsRefresh(t: CbToken, now = Date.now(), marginMs = 5 * 60_000): boolean {
  return t.mode === "oauth" && !!t.expires_at && Date.parse(t.expires_at) - now < marginMs;
}

export type Bucket = "room" | "other" | "tax" | "fee" | "payment" | "ignored";
const ROOM = new Set(["1000", "1100", "1200"]);
const OTHER = new Set(["2000", "2900", "3000", "4000", "5000"]);
const PAYMENT = new Set(["9000", "9100", "9200", "9300"]);

export function codeBucket(code: unknown): Bucket {
  const m = /^(\d{4})[ARV]?$/i.exec(String(code ?? "").trim());
  if (!m) return "ignored";
  const base = m[1];
  if (ROOM.has(base)) return "room";
  if (OTHER.has(base)) return "other";
  if (base === "8000") return "tax";
  if (base === "8100") return "fee";
  if (PAYMENT.has(base)) return "payment";
  return "ignored";
}

export type CbTransaction = {
  id?: string; internalTransactionCode?: string; amount?: number | string; currency?: string; currencyScale?: number;
  serviceDate?: string; businessDate?: string; transactionDatetimePropertyTime?: string;
  sourceKind?: string; sourceId?: string; subSourceId?: string;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Jour de la transaction dans le fuseau de l'hôtel : date de service, sinon date d'exploitation, sinon date de saisie. */
export function txDay(t: CbTransaction): string | null {
  for (const v of [t.serviceDate, t.businessDate, String(t.transactionDatetimePropertyTime ?? "").slice(0, 10)]) {
    const d = String(v ?? "").slice(0, 10);
    if (DAY.test(d)) return d;
  }
  return null;
}

const amountOf = (t: CbTransaction) => { const n = typeof t.amount === "number" ? t.amount : parseFloat(String(t.amount ?? "")); return isFinite(n) ? n : 0; };

/** Jours [from, to[ (dates locales AAAA-MM-JJ). */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`), end = Date.parse(`${to}T00:00:00Z`); t < end; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Premier jour du mois suivant (AAAA-MM-01). */
export function nextMonth(period: string): string {
  const d = new Date(`${period.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

/** Filtre de l'API Accounting : transactions dont la date de service est dans [from, to[. */
export function serviceDateFilter(from: string, to: string) {
  return { and: [
    { field: "service_date", operator: "greater_than_or_equal", value: from },
    { field: "service_date", operator: "less_than", value: to },
  ] };
}

export type DayTotals = { room: number; other: number; tax: number; fee: number; payment: number; ignored: number; count: number; nights: number; codes: Record<string, number> };

/**
 * Transactions → une ligne par jour de `days` (jours sans transaction compris : une journée relue à zéro remplace
 * l'ancienne). Nuitées vendues : chambres réservées (subSourceId, sinon réservation) dont le tarif de la nuit
 * (1000, moins ses annulations 1000V) est positif ce jour-là — une chambre offerte à 0 n'est donc pas comptée.
 * Une transaction dans une autre devise que celle de l'hôtel n'est pas additionnée (comptée dans `foreign`).
 */
export function transactionsToDays(txs: CbTransaction[], o: { client_id: string; property_id: string; currency: string | null; capacity: number | null; days: string[] }):
  { rows: PmsDayRow[]; foreign: number; undated: number } {
  const wanted = new Set(o.days);
  const acc = new Map<string, DayTotals>();
  const nightRates = new Map<string, Map<string, number>>(); // jour → chambre réservée → tarif net de la nuit
  const cur = (o.currency ?? "").toUpperCase();
  let foreign = 0, undated = 0;
  for (const t of txs) {
    const day = txDay(t);
    if (!day) { undated++; continue; }
    if (!wanted.has(day)) continue;
    if (cur && t.currency && String(t.currency).toUpperCase() !== cur) { foreign++; continue; }
    const code = String(t.internalTransactionCode ?? "").trim().toUpperCase();
    const a = amountOf(t);
    const d = acc.get(day) ?? { room: 0, other: 0, tax: 0, fee: 0, payment: 0, ignored: 0, count: 0, nights: 0, codes: {} };
    acc.set(day, d);
    d.count++;
    d.codes[code || "?"] = (d.codes[code || "?"] ?? 0) + a;
    d[codeBucket(code)] += a;
    if ((code === "1000" || code === "1000V") && String(t.sourceKind ?? "RESERVATION").toUpperCase() === "RESERVATION") {
      const room = String(t.subSourceId || t.sourceId || "");
      if (room) {
        const m = nightRates.get(day) ?? new Map<string, number>(); nightRates.set(day, m);
        m.set(room, (m.get(room) ?? 0) + a);
      }
    }
  }
  const rows: PmsDayRow[] = o.days.map((day) => {
    const d = acc.get(day);
    const sold = [...(nightRates.get(day)?.values() ?? [])].filter((v) => v > 0.005).length;
    return {
      client_id: o.client_id, source: CLOUDBEDS_SOURCE, property_id: o.property_id, day, currency: o.currency,
      room_revenue: r2(d?.room ?? 0), item_revenue: r2(d?.other ?? 0), fee_revenue: r2(d?.fee ?? 0), taxes: r2(d?.tax ?? 0),
      // Encaissements : négatifs dans Cloudbeds (un paiement réduit le solde du client) → montant encaissé positif.
      payments: r2(-(d?.payment ?? 0)) || 0, // jamais « -0 »
      rooms_available: o.capacity, rooms_sold: sold,
      detail: d ? { transactions: d.count, ignored: r2(d.ignored), codes: Object.fromEntries(Object.entries(d.codes).map(([k, v]) => [k, r2(v)])) } : null,
    };
  });
  return { rows, foreign, undated };
}

/** Chambres physiques (pas les chambres « virtuelles » des ventes partagées ni les chambres archivées). */
export function physicalRoomCount(rooms: { isVirtual?: boolean | null; archivedAt?: string | null }[]): number {
  return rooms.filter((r) => !r.isVirtual && !r.archivedAt).length;
}

/** Retour de l'autorisation Cloudbeds : code (« code », ou « authorization_code » selon la doc), state, erreur. */
export function readRedirect(get: (k: string) => unknown): { code: string | null; state: string | null; error: string | null } {
  const s = (k: string) => { const v = get(k); return typeof v === "string" && v.trim() ? v.trim().slice(0, 2000) : null; };
  return { code: s("code") ?? s("authorization_code"), state: s("state"), error: s("error_description") ?? s("error") };
}

/** Établissements donnés par la clé (réponse de access_token) : identifiants des ressources de type « property ». */
export function grantedProperties(resources: unknown): string[] {
  if (!Array.isArray(resources)) return [];
  return [...new Set(resources.filter((r) => r && typeof r === "object" && String((r as Record<string, unknown>).type) === "property")
    .map((r) => String((r as Record<string, unknown>).id ?? "")).filter(Boolean))];
}

/** Mois à lire à cette synchro. Première lecture : 13 mois, un mois par étape (reprise au mois `next` du curseur).
 *  Ensuite : le mois précédent et le mois en cours (ajustements tardifs, audit de nuit). */
export function monthsToRead(cursor: { next?: string | null; backfilled?: boolean } | null | undefined, oldest: string, current: string): { months: string[]; backfill: boolean } {
  if (cursor?.backfilled) {
    const prev = new Date(`${current}T00:00:00Z`); prev.setUTCMonth(prev.getUTCMonth() - 1);
    const p = prev.toISOString().slice(0, 10);
    return { months: (p < oldest ? [current] : [p, current]), backfill: false };
  }
  const out: string[] = [];
  for (let m = cursor?.next && cursor.next > oldest ? cursor.next : oldest; m <= current; m = nextMonth(m)) out.push(m);
  return { months: out, backfill: true };
}
