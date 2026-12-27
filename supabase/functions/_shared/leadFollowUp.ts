// Règle de relance des leads (décision de Fabio, 27 déc. 2026) : quelqu'un qui ne répond pas est recontacté toutes
// les 72 heures, sauf cas exceptionnel.
//
// Pur TypeScript (ni Deno ni navigateur) : c'est le SEUL endroit où la règle est écrite. L'écran « Suivi des leads »,
// la synchro du Google Sheet (ebookSheetSync.ts) et le mail du matin (leadDigest.ts) l'utilisent : ils donnent donc la
// même date.
//
//   - Premier contact à faire  : sous 24 h après l'arrivée du lead, quelle que soit sa note.
//   - Contacté, sans réponse   : à recontacter 72 h (3 jours) après le dernier contact, autant de fois qu'il le faut.
//   - Week-end                 : samedi et dimanche comptent dans les délais, mais une échéance qui tombe un week-end
//                                est reportée au lundi. Les jours fériés ne sont pas connus.
//   - Cas exceptionnel         : une date choisie à la main (« À recontacter le ») remplace les 72 h, même un
//                                week-end. Une fois ce contact fait, la règle reprend.
//   - Fin de la règle          : le lead répond, donc il change d'étape (rendez-vous, diagnostic, perdu…).
// Aucune limite au nombre de relances : le compteur de contacts est affiché, c'est l'équipe qui décide d'arrêter.
//
// Tout se compte en jours pleins, à l'heure de Dubaï (fuseau du Sheet et de l'équipe).

export const FIRST_CONTACT_DAYS = 1;
export const FOLLOW_UP_DAYS = 3;

/** Prochaine action posée automatiquement par ebook-intake (« Appeler sous 24 h · lead B (61/100), e-book … ») : elle
 *  ne vaut que pour le premier contact. */
export const AUTO_NEXT = /^Appeler sous \d+ h · lead [A-D] \(\d+\/100\), e-book /;

export type FollowUpLead = {
  stage: string;
  created_at: string;
  /** Dernier appel ou message de l'équipe. */
  last_contact_at?: string | null;
  /** Relancé depuis son dernier changement d'étape, sans réponse (toujours vrai à l'étape « contacte »). */
  awaiting_reply?: boolean | null;
  next_action: string | null;
  next_action_at: string | null; // AAAA-MM-JJ
  booking_start?: string | null;
  booking_status?: string | null;
};

/** `on` : jour où le recontacter. `why` : premier contact, règle des 72 h, ou date choisie à la main. */
export type FollowUp = { on: string; why: 'premier' | 'regle' | 'date' };

const DUBAI = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Jour à l'heure de Dubaï, AAAA-MM-JJ. */
export const dubaiDay = (at: string | Date): string => DUBAI.format(typeof at === 'string' ? new Date(at) : at);

export const addDays = (day: string, n: number): string => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Le jour même s'il est ouvré, sinon le lundi qui suit. */
export const workingDay = (day: string): string => {
  const w = new Date(`${day}T00:00:00Z`).getUTCDay();
  return w === 6 ? addDays(day, 2) : w === 0 ? addDays(day, 1) : day;
};
/** Échéance du premier contact d'un lead arrivé à cette date. */
export const firstContactDay = (arrivedAt: string | Date): string => workingDay(addDays(dubaiDay(arrivedAt), FIRST_CONTACT_DAYS));
/** Nombre de jours de `from` à `to`. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Rendez-vous planifié et pas encore passé. */
export const hasUpcomingBooking = (l: Pick<FollowUpLead, 'booking_start' | 'booking_status'>, now = new Date()): boolean =>
  l.booking_status === 'active' && !!l.booking_start && new Date(l.booking_start).getTime() >= now.getTime() - 3_600_000;

/** Quand recontacter ce lead ? null = rien de prévu par la règle (lead clos, rendez-vous à venir, ou échange en cours). */
export function followUp(l: FollowUpLead, now = new Date()): FollowUp | null {
  if (l.stage === 'gagne' || l.stage === 'perdu') return null;
  const auto = AUTO_NEXT.test(l.next_action ?? '');
  if (l.stage === 'nouveau') {
    return l.next_action_at && !auto ? { on: l.next_action_at, why: 'date' } : { on: firstContactDay(l.created_at), why: 'premier' };
  }
  const waiting = l.stage === 'contacte' || l.awaiting_reply === true;
  const contact = l.last_contact_at ? dubaiDay(l.last_contact_at) : null;
  // La date choisie vaut jusqu'au contact qu'elle prévoyait : un contact fait ce jour-là (ou après) l'a consommée.
  const chosen = l.next_action_at && !auto ? l.next_action_at : null;
  if (chosen && (!waiting || !contact || chosen > contact)) return { on: chosen, why: 'date' };
  if (!waiting || hasUpcomingBooking(l, now)) return null;
  // Contacté à une date inconnue (fiches d'avant la règle) : on compte à partir de son arrivée.
  return { on: workingDay(addDays(contact ?? dubaiDay(l.created_at), FOLLOW_UP_DAYS)), why: 'regle' };
}

/** À recontacter aujourd'hui, ou en retard. */
export const isDue = (l: FollowUpLead, now = new Date()): boolean => { const f = followUp(l, now); return !!f && f.on <= dubaiDay(now); };
/** Le jour prévu est passé. */
export const isLate = (l: FollowUpLead, now = new Date()): boolean => { const f = followUp(l, now); return !!f && f.on < dubaiDay(now); };

/** Rendez-vous passé sans qu'on sache s'il a eu lieu : la fiche est restée à « RDV pris ». L'équipe répond « venu » ou
 *  « absent », rien n'est supposé (l'agenda dit qu'un rendez-vous était prévu, pas qu'il s'est tenu). */
export const bookingToConfirm = (l: FollowUpLead, now = new Date()): boolean =>
  l.stage === 'rdv_pris' && l.booking_status === 'active' && !!l.booking_start && !hasUpcomingBooking(l, now);

/** Lead ouvert sans rendez-vous à venir ni date pour le recontacter : rien n'est prévu, il va s'oublier. */
export const nothingPlanned = (l: FollowUpLead, now = new Date()): boolean =>
  l.stage !== 'gagne' && l.stage !== 'perdu' && !hasUpcomingBooking(l, now) && !followUp(l, now);
