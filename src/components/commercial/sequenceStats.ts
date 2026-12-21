// Chiffres de Commercial → Séquences : ce que chaque séquence a donné, et ce que chaque mail a donné.
//
// Ce que chaque chiffre prouve :
//   - partis, remis, ouverts, cliqués : ce que Brevo rapporte, mail par mail. Une ouverture est indicative (des
//     messageries ouvrent les mails toutes seules, d'autres bloquent les images) ; un clic est fiable.
//   - rendez-vous « depuis ce mail » : la réservation est arrivée avec le numéro du mail dans son lien. C'est le
//     seul rattachement prouvé à un mail précis.
//   - rendez-vous de la séquence : tout lead qui a réservé pendant sa séquence, plus ceux venus du bouton d'un mail
//     après la fin de la leur. Un rendez-vous pris au téléphone pendant la séquence y est donc compté aussi.
//   - désinscrits après ce mail : le lead s'est désinscrit ou a signalé le mail alors que c'était le dernier reçu.
import type { Enrollment, Send } from './sequencesApi';

type SendLite = Pick<Send, 'enrollment_id' | 'sequence_key' | 'step' | 'status' | 'delivered_at' | 'opened_at' | 'clicked_at' | 'bounced_at' | 'booked_at'>;
type EnrollmentLite = Pick<Enrollment, 'id' | 'sequence_key' | 'status' | 'stop_reason' | 'step'>;

export type MailStats = { step: number; sent: number; opened: number; clicked: number; booked: number; optouts: number; bounced: number };
export type SequenceStats = {
  active: number;
  /** Leads entrés dans la séquence, toutes issues confondues. */
  entered: number;
  sent: number; opened: number; clicked: number; bounced: number;
  /** Leads de la séquence qui ont pris rendez-vous. */
  booked: number;
  /** Parmi eux, ceux dont la réservation porte le numéro d'un mail. */
  bookedFromMail: number;
  optouts: number;
  mails: MailStats[];
};

const OPTOUT = new Set(['desinscrit', 'signalement']);

/** Part en pourcentage, arrondie ; « — » quand il n'y a rien à diviser. */
export function share(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)} %` : '—';
}

export function sequenceStats(key: string, mailCount: number, enrollments: EnrollmentLite[], sends: SendLite[]): SequenceStats {
  const mine = enrollments.filter((e) => e.sequence_key === key);
  const sent = sends.filter((s) => s.sequence_key === key && s.status === 'envoye');
  const count = (rows: SendLite[], col: 'opened_at' | 'clicked_at' | 'bounced_at' | 'booked_at') => rows.filter((s) => s[col]).length;

  const bookedEnrollments = new Set(mine.filter((e) => e.stop_reason === 'rdv_pris').map((e) => e.id));
  const fromMail = new Set(sent.filter((s) => s.booked_at).map((s) => s.enrollment_id));
  for (const id of fromMail) bookedEnrollments.add(id);
  const optouts = mine.filter((e) => OPTOUT.has(e.stop_reason ?? ''));

  const mails: MailStats[] = Array.from({ length: mailCount }, (_, i) => {
    const step = i + 1, rows = sent.filter((s) => s.step === step);
    return {
      step, sent: rows.length, opened: count(rows, 'opened_at'), clicked: count(rows, 'clicked_at'), booked: count(rows, 'booked_at'),
      bounced: count(rows, 'bounced_at'), optouts: optouts.filter((e) => e.step === step).length,
    };
  });

  return {
    active: mine.filter((e) => e.status === 'active').length,
    entered: mine.length,
    sent: sent.length, opened: count(sent, 'opened_at'), clicked: count(sent, 'clicked_at'), bounced: count(sent, 'bounced_at'),
    booked: bookedEnrollments.size, bookedFromMail: fromMail.size, optouts: optouts.length, mails,
  };
}
