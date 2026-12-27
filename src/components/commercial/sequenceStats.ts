// Chiffres de Commercial → Séquences : ce que chaque séquence a donné, et ce que chaque mail a donné.
//
// Ce que chaque chiffre prouve :
//   - partis, remis, ouverts, cliqués : ce que Brevo rapporte, mail par mail. Une ouverture est indicative (des
//     messageries ouvrent les mails toutes seules, d'autres bloquent les images) ; un clic est fiable.
//   - ouverts par relais : mails que Brevo ne dit ouverts que par un relais (« loadedByProxy », Apple Mail surtout,
//     qui charge souvent les mails tout seul). Signal plus faible encore : comptés à part, jamais ajoutés aux
//     ouverts. Un mail ouvert des deux façons ne compte que parmi les ouverts.
//   - rendez-vous « depuis ce mail » : la réservation est arrivée avec le numéro du mail dans son lien. C'est le
//     seul rattachement prouvé à un mail précis.
//   - rendez-vous de la séquence : les leads qui ont pris rendez-vous APRÈS avoir reçu au moins un mail de la
//     séquence, par le bouton d'un mail ou autrement (téléphone, relance de l'équipe). Le chiffre dit donc « rendez-vous
//     pris pendant la séquence », pas « grâce à elle » : seul « depuis le bouton d'un mail » prouve le lien.
//     Date du rendez-vous : pour une séquence e-book (qui ne s'arrête plus au rendez-vous pris), celle que
//     l'historique du lead prouve (réservation cal.com, ou passage à l'étape « RDV pris » ou plus loin, posé par
//     l'équipe ou par le Sheet des leads e-books) ; pour les autres, l'arrêt de la séquence par le nouveau rendez-vous.
//   - rendez-vous « avant le premier mail » : le lead avait déjà son rendez-vous quand son premier mail est parti
//     (ou aucun mail n'est parti, ou l'historique ne date pas le rendez-vous). Montrés à part, jamais comptés : la
//     séquence n'y est pour rien. Constat du 27 déc. 2026 : les 3 rendez-vous affichés venaient tous d'appels passés
//     avant le premier mail.
//   - désinscrits après ce mail : le lead s'est désinscrit ou a signalé le mail alors que c'était le dernier reçu.
import { BOOKED_STAGES } from '../../../supabase/functions/_shared/mailSequences';
import type { Enrollment, Send } from './sequencesApi';

type SendLite = Pick<Send, 'enrollment_id' | 'sequence_key' | 'step' | 'status' | 'sent_at' | 'delivered_at' | 'opened_at' | 'clicked_at' | 'bounced_at' | 'booked_at'> & Pick<Send, 'proxy_opened_at'>;
type EnrollmentLite = Pick<Enrollment, 'id' | 'sequence_key' | 'status' | 'stop_reason' | 'step'>
  & { ended_at?: string | null; rdv_at?: string | null; lead?: { stage: string | null } | null };

export type MailStats = {
  step: number; sent: number; opened: number;
  /** Mails ouverts seulement par un relais (Apple Mail surtout) : en plus des ouverts, signal plus faible. */
  proxyOnly: number;
  clicked: number; booked: number; optouts: number; bounced: number;
};
export type SequenceStats = {
  active: number;
  /** Leads entrés dans la séquence, toutes issues confondues. */
  entered: number;
  sent: number; opened: number; clicked: number; bounced: number;
  /** Mails ouverts seulement par un relais : en plus des ouverts. */
  proxyOnly: number;
  /** Leads qui ont pris rendez-vous après avoir reçu au moins un mail de la séquence. */
  booked: number;
  /** Parmi eux, ceux dont la réservation porte le numéro d'un mail. */
  bookedFromMail: number;
  /** Leads en rendez-vous que la séquence ne peut pas revendiquer : pris avant leur premier mail, ou sans date prouvée. */
  bookedBefore: number;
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
  const proxyOnly = (rows: SendLite[]) => rows.filter((s) => s.proxy_opened_at && !s.opened_at).length;

  const ebook = key.startsWith('ebook-');
  const firstSent = new Map<string, number>();
  for (const x of sent) {
    const t = Date.parse(x.sent_at ?? '');
    if (!Number.isNaN(t) && t < (firstSent.get(x.enrollment_id) ?? Infinity)) firstSent.set(x.enrollment_id, t);
  }
  const stoppedByBooking = (e: EnrollmentLite) => e.stop_reason === 'rdv_pris' || e.stop_reason === 'suite';
  const hasBooking = (e: EnrollmentLite) => stoppedByBooking(e) || (ebook && BOOKED_STAGES.includes(e.lead?.stage ?? ''));
  /** Le rendez-vous est daté, et il vient après le premier mail parti. */
  const afterAMail = (e: EnrollmentLite) => {
    const first = firstSent.get(e.id);
    const when = Date.parse((ebook ? e.rdv_at : null) ?? (stoppedByBooking(e) ? e.ended_at : null) ?? '');
    return first !== undefined && !Number.isNaN(when) && when > first;
  };
  const fromMail = new Set(sent.filter((s) => s.booked_at).map((s) => s.enrollment_id));
  const withBooking = mine.filter(hasBooking);
  const bookedEnrollments = new Set(withBooking.filter(afterAMail).map((e) => e.id));
  for (const id of fromMail) bookedEnrollments.add(id);
  const bookedBefore = withBooking.filter((e) => !bookedEnrollments.has(e.id)).length;
  const optouts = mine.filter((e) => OPTOUT.has(e.stop_reason ?? ''));

  const mails: MailStats[] = Array.from({ length: mailCount }, (_, i) => {
    const step = i + 1, rows = sent.filter((s) => s.step === step);
    return {
      step, sent: rows.length, opened: count(rows, 'opened_at'), proxyOnly: proxyOnly(rows), clicked: count(rows, 'clicked_at'), booked: count(rows, 'booked_at'),
      bounced: count(rows, 'bounced_at'), optouts: optouts.filter((e) => e.step === step).length,
    };
  });

  return {
    active: mine.filter((e) => e.status === 'active').length,
    entered: mine.length,
    sent: sent.length, opened: count(sent, 'opened_at'), clicked: count(sent, 'clicked_at'), bounced: count(sent, 'bounced_at'),
    proxyOnly: proxyOnly(sent),
    booked: bookedEnrollments.size, bookedFromMail: fromMail.size, bookedBefore, optouts: optouts.length, mails,
  };
}
