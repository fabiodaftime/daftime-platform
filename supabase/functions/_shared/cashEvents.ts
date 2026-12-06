// ÉCHÉANCES DE TRÉSORERIE DU DOSSIER — module PUR (aucun accès base), partagé par le cockpit, le prévisionnel,
// la trésorerie à 13 semaines et les tests.
//
// Une échéance est une somme qui ne tombe PAS tous les mois : loyer annuel, assurance, impôt, achat de matériel,
// remboursement d'emprunt trimestriel, rentrée exceptionnelle. Elle est notée une fois par l'équipe (libellé,
// montant, date, rythme) et revient ensuite seule dans la trésorerie projetée.
//
// Deux natures, selon que la somme est déjà dans les charges mensuelles du prévisionnel ou non :
//  - EN PLUS des charges (spread_months = 0) : matériel, impôt, emprunt, dépôt. La trésorerie bouge à la date.
//  - DÉJÀ COMPTÉE chaque mois (spread_months > 0) : loyer ou assurance payés d'avance. Le résultat porte la charge
//    mois par mois ; la trésorerie, elle, ne bouge qu'à la date du paiement. Pour ne pas compter la somme deux
//    fois, la part mensuelle est rendue à la trésorerie des mois couverts (« ce mois-là, la charge ne sort pas »).

export interface CashEvent {
  id?: string;
  label: string;
  amount: number;                 // toujours positif
  direction: "out" | "in";        // sortie ou entrée d'argent
  first_date: string;             // AAAA-MM-JJ : première (ou unique) échéance
  every_months: number;           // 0 = une seule fois ; sinon l'écart en mois
  until_date?: string | null;     // dernière date possible (récurrent)
  spread_months: number;          // 0 = en plus des charges ; N = déjà comptée dans le résultat sur N mois
  note?: string | null;
}
/** Une échéance posée à une date. `amount` est signé : négatif pour une sortie. */
export interface CashOccurrence { date: string; label: string; amount: number; every_months: number }

export const RHYTHMS: { months: number; label: string }[] = [
  { months: 0, label: "Une seule fois" },
  { months: 2, label: "Tous les 2 mois" },
  { months: 3, label: "Tous les trimestres" },
  { months: 6, label: "Tous les 6 mois" },
  { months: 12, label: "Tous les ans" },
];
export const rhythmLabel = (n: number) => RHYTHMS.find((r) => r.months === n)?.label ?? (n === 1 ? "Tous les mois" : n > 0 ? `Tous les ${n} mois` : "Une seule fois");

const isDate = (x: unknown): x is string => typeof x === "string" && /^\d{4}-\d{2}-\d{2}/.test(x) && !isNaN(Date.parse(x.slice(0, 10)));
const int = (x: unknown) => (typeof x === "number" && isFinite(x) ? Math.max(0, Math.round(x)) : typeof x === "string" && /^\d+$/.test(x.trim()) ? Number(x) : 0);
const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
const signed = (e: CashEvent) => (e.direction === "in" ? e.amount : -e.amount);

/** Ne garde que les échéances exploitables (libellé, montant positif, date valide), dans une forme sûre. */
export function cleanEvents(raw: unknown): CashEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: CashEvent[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (!r || typeof r !== "object") continue;
    const label = typeof r.label === "string" ? r.label.trim().slice(0, 120) : "";
    const amount = typeof r.amount === "number" ? r.amount : typeof r.amount === "string" ? Number(r.amount) : NaN;
    if (!label || !isFinite(amount) || amount <= 0 || !isDate(r.first_date)) continue;
    const every = Math.min(int(r.every_months), 120);
    out.push({
      ...(typeof r.id === "string" ? { id: r.id } : {}),
      label, amount: Math.round(Math.abs(amount) * 100) / 100,
      direction: r.direction === "in" ? "in" : "out",
      first_date: r.first_date.slice(0, 10), every_months: every,
      until_date: isDate(r.until_date) ? r.until_date.slice(0, 10) : null,
      // Récurrent : « déjà comptée » vaut toujours pour l'intervalle entier (un loyer annuel couvre douze mois).
      spread_months: int(r.spread_months) > 0 ? (every > 0 ? every : Math.min(int(r.spread_months), 120)) : 0,
      note: typeof r.note === "string" && r.note.trim() ? r.note.trim().slice(0, 300) : null,
    });
  }
  return out;
}

/** Date de la k-ième échéance : même jour du mois, ramené au dernier jour si le mois est plus court. */
function dateAt(e: CashEvent, k: number): string {
  const y = Number(e.first_date.slice(0, 4)), m = Number(e.first_date.slice(5, 7)) - 1 + k * e.every_months, d = Number(e.first_date.slice(8, 10));
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}

/** Toutes les échéances qui tombent entre deux dates (bornes comprises), dans l'ordre. */
export function occurrences(events: CashEvent[], from: string, to: string): CashOccurrence[] {
  const out: CashOccurrence[] = [];
  for (const e of events) {
    const end = e.until_date && e.until_date < to ? e.until_date : to;
    if (e.every_months <= 0) {
      if (e.first_date >= from && e.first_date <= to) out.push({ date: e.first_date, label: e.label, amount: signed(e), every_months: 0 });
      continue;
    }
    // Première échéance à partir de `from` : on saute directement au bon rang (pas de boucle depuis l'origine).
    let k = Math.max(0, Math.floor((monthIndex(from) - monthIndex(e.first_date)) / e.every_months));
    for (let guard = 0; guard < 400; guard++, k++) {
      const d = dateAt(e, k);
      if (d > end) break;
      if (d >= from) out.push({ date: d, label: e.label, amount: signed(e), every_months: e.every_months });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount));
}

/** Part mensuelle déjà portée par le résultat, échéance par échéance, pour un mois (AAAA-MM-01). Signée comme un
 *  mouvement de trésorerie : positive pour une sortie déjà comptée (elle ne sort pas ce mois-là). */
export function spreadShares(events: CashEvent[], month: string): { event: CashEvent; share: number }[] {
  const m = monthIndex(month), out: { event: CashEvent; share: number }[] = [];
  for (const e of events) {
    if (e.spread_months <= 0) continue;
    const first = monthIndex(e.first_date);
    let covered: boolean;
    if (e.every_months > 0) {
      // Récurrent : la charge court en continu (le paiement précédent couvre les mois d'avant la date notée),
      // jusqu'à la fin de la période couverte par la dernière échéance.
      const lastK = e.until_date ? Math.floor((monthIndex(e.until_date) - first) / e.every_months) : Infinity;
      covered = lastK === Infinity || m < first + (Math.max(0, lastK) + 1) * e.every_months;
    } else covered = m >= first && m < first + e.spread_months;
    if (covered) out.push({ event: e, share: -signed(e) / (e.every_months > 0 ? e.every_months : e.spread_months) });
  }
  return out;
}

const lastDayOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);

/** Effet d'un mois sur la trésorerie, à ajouter au résultat prévu : paiements à leur date, moins la part déjà
 *  comptée dans les charges du mois. Un loyer annuel de 120 000 déjà compté 10 000 par mois donne −110 000 le mois
 *  du paiement et +10 000 les onze autres : sur l'année, exactement zéro en plus du résultat. */
export function monthlyEffect(events: CashEvent[], month: string): number {
  const m = `${month.slice(0, 7)}-01`;
  const paid = occurrences(events, m, lastDayOf(m)).reduce((s, o) => s + o.amount, 0);
  const back = spreadShares(events, m).reduce((s, x) => s + x.share, 0);
  return Math.round(paid + back);
}

/** Prochaine date d'une échéance après un jour donné (null si elle est passée ou terminée). */
export function nextOccurrence(e: CashEvent, after: string): string | null {
  const far = `${Number(after.slice(0, 4)) + 11}-12-31`;
  return occurrences([e], after, far).find((o) => o.date > after)?.date ?? null;
}

/** Début de phrase qui dit d'où vient une projection de trésorerie (relevés bancaires ou comptabilité). */
export function outlookLead(f: { source?: string; events?: unknown[] } | null | undefined): string {
  if (f?.source === "books") return "D'après ta comptabilité (estimation, faute de relevés bancaires)";
  return f?.events?.length ? "À rythme constant, échéances notées comprises" : "À rythme constant";
}
