// Chiffres de Commercial → Séquences : ce que chaque séquence a donné, et ce que chaque mail a donné.
//
// Ce que chaque chiffre prouve :
//   - partis, remis, ouverts, cliqués : ce que Brevo rapporte, mail par mail. Une ouverture est indicative (des
//     messageries ouvrent les mails toutes seules, d'autres bloquent les images) ; un clic est fiable.
//   - ouverts par relais : mails que Brevo ne dit ouverts que par un relais (« loadedByProxy », Apple Mail surtout,
//     qui charge souvent les mails tout seul). Signal plus faible encore : comptés à part, jamais ajoutés aux
//     ouverts. Un mail ouvert des deux façons ne compte que parmi les ouverts.
//   - cliqués : un clic sur un lien du mail qui mène vers nous (bouton de rendez-vous surtout). Le lien de
//     désinscription n'en est pas un : le suivi ne le date pas comme un clic (mail-sequences, pullEvents).
//   - rendez-vous pris : la réservation est arrivée avec le numéro du mail dans son lien (bouton du mail → page →
//     calendrier). C'est le seul lien prouvé entre un mail et un rendez-vous, et le seul compté, pour la séquence
//     comme pour chaque mail. Décision de Fabio du 31 déc. 2026 : cet écran ne mesure que ce que la chaîne de
//     mails amène elle-même ; le reste appartient au suivi des leads.
//   - « autrement » : leads de la séquence dont la fiche est en rendez-vous ou plus loin sans réservation depuis
//     un mail (appel de l'équipe, étape posée à la main ou par le Sheet, rendez-vous pris ailleurs). Dits à part,
//     jamais comptés. Constat du 31 déc. 2026 : les 2 rendez-vous affichés étaient un rendez-vous posé par Clément
//     dans son agenda et une fiche passée à « Proposition » sans rendez-vous.
//   - désinscrits après ce mail : le lead s'est désinscrit ou a signalé le mail alors que c'était le dernier reçu.
import { BOOKED_STAGES } from '../../../supabase/functions/_shared/mailSequences';
import type { Enrollment, Send } from './sequencesApi';

type SendLite = Pick<Send, 'enrollment_id' | 'sequence_key' | 'step' | 'status' | 'sent_at' | 'delivered_at' | 'opened_at' | 'clicked_at' | 'bounced_at' | 'booked_at'> & Pick<Send, 'proxy_opened_at'>;
type EnrollmentLite = Pick<Enrollment, 'id' | 'sequence_key' | 'status' | 'stop_reason' | 'step'>
  & { lead?: { stage: string | null } | null };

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
  /** Leads qui ont réservé depuis le bouton d'un mail de la séquence : le seul rendez-vous compté. */
  booked: number;
  /** Leads en rendez-vous ou plus loin sans réservation depuis un mail (appel de l'équipe, étape posée à la main…). */
  bookedElsewhere: number;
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
  const fromMail = new Set(sent.filter((s) => s.booked_at).map((s) => s.enrollment_id));
  // Fiche en rendez-vous ou plus loin : la séquence arrêtée par un rendez-vous ou une suite, ou (séquence e-book,
  // qui ne s'arrête pas au rendez-vous pris) l'étape de la fiche.
  const advanced = (e: EnrollmentLite) => e.stop_reason === 'rdv_pris' || e.stop_reason === 'suite' || (ebook && BOOKED_STAGES.includes(e.lead?.stage ?? ''));
  const bookedElsewhere = mine.filter((e) => advanced(e) && !fromMail.has(e.id)).length;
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
    booked: fromMail.size, bookedElsewhere, optouts: optouts.length, mails,
  };
}
