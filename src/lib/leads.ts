// Suivi commercial (phase 48) : types et libellés des leads. Sans React ni Supabase, pour être
// partagé par l'écran (components/commercial) et testable seul.
//
// Un lead = une personne (un e-mail) entrée par un rendez-vous cal.com, un envoi de documents depuis
// une landing, ou un ajout manuel. Les étapes sont volontairement peu nombreuses : on doit pouvoir
// classer un lead en une seconde.
//
// Deux étapes avant le rendez-vous (22 déc. 2026) : « nouveau » = personne ne l'a encore contacté ;
// « contacte » = un premier appel ou message est parti, on attend sa réponse ou on relance.
//
// Relance : sans réponse, un lead est recontacté toutes les 72 h (règle dans _shared/leadFollowUp.ts, partagée avec
// la synchro du Google Sheet).
import { daysBetween, dubaiDay, followUp, hasUpcomingBooking, isDue, isLate } from '../../supabase/functions/_shared/leadFollowUp';
export { followUp, hasUpcomingBooking, isDue, isLate };

export type LeadStage = 'nouveau' | 'contacte' | 'rdv_pris' | 'rdv_fait' | 'diagnostic' | 'proposition' | 'gagne' | 'perdu';
export type LeadSource = 'rdv' | 'documents' | 'manuel' | 'ebook';

export type Lead = {
  id: string;
  created_at: string;
  last_event_at: string;
  email: string;
  /** Autres adresses utilisées par le même prospect (rendez-vous pris avec l'une, documents envoyés avec l'autre). */
  alt_emails?: string[] | null;
  name: string | null;
  company: string | null;
  phone: string | null;
  kind: string | null;
  city: string | null;
  source: LeadSource;
  origin: string | null;
  variant: string | null;
  utm: Record<string, string> | null;
  stage: LeadStage;
  booking_uid: string | null;
  booking_title: string | null;
  booking_start: string | null;
  booking_status: 'active' | 'cancelled' | null;
  booking_url: string | null;
  submission_id: string | null;
  /** Dossier du prospect (dossier essai pour son dashboard test, puis dossier client) : phase 58. */
  client_id?: string | null;
  advisor_id: string | null;
  next_action: string | null;
  next_action_at: string | null; // AAAA-MM-JJ
  notes: string | null;
  lost_reason: string | null;
  /** Dernier appel ou message de l'équipe, et nombre de contacts depuis son arrivée (phase 81). */
  last_contact_at?: string | null;
  /** Premier contact (phase 83) : sert à juger le délai de 24 h. */
  first_contact_at?: string | null;
  contact_count?: number;
  /** Relancé depuis son dernier changement d'étape, sans réponse. */
  awaiting_reply?: boolean;
};
/** Façon de recontacter un lead : bouton de sa fiche, noté dans l'historique (fonction lead_log_contact). */
export type ContactChannel = 'appel' | 'whatsapp' | 'email';

export type LeadEvent = { id: string; lead_id: string; created_at: string; kind: string; detail: string | null; author_id: string | null };
export type LeadPatch = Partial<Pick<Lead, 'stage' | 'name' | 'company' | 'phone' | 'advisor_id' | 'next_action' | 'next_action_at' | 'notes' | 'lost_reason'>>;
export type NewLead = { email: string; name: string; company: string; phone: string; origin: string };

/** Ordre du parcours commercial. Les deux dernières étapes closent le lead. */
export const STAGES: { key: LeadStage; label: string; hint: string }[] = [
  { key: 'nouveau', label: 'Premier contact à faire', hint: 'À contacter sous 24 h, personne ne l’a encore fait : e-book téléchargé, documents reçus sans rendez-vous, ou lead ajouté à la main' },
  { key: 'contacte', label: 'Contacté, à relancer', hint: 'Un premier appel ou message est parti, sans réponse : à recontacter toutes les 72 h' },
  { key: 'rdv_pris', label: 'RDV pris', hint: 'Un rendez-vous est planifié' },
  { key: 'rdv_fait', label: 'RDV fait', hint: 'L’échange a eu lieu, documents à récupérer ou à analyser' },
  { key: 'diagnostic', label: 'Diagnostic', hint: 'Diagnostic en cours ou envoyé' },
  { key: 'proposition', label: 'Proposition', hint: 'Proposition tarifaire envoyée' },
  { key: 'gagne', label: 'Gagné', hint: 'Client signé' },
  { key: 'perdu', label: 'Perdu', hint: 'Sans suite' },
];
export const CLOSED: LeadStage[] = ['gagne', 'perdu'];
export const stageLabel = (s: string) => STAGES.find((x) => x.key === s)?.label ?? s;

/** Google Sheet de l'équipe commerciale pour les leads e-books. Statut, prochaine étape et notes y sont tenus
 *  d'accord avec les fiches, dans les deux sens (edge function ebook-sheet-sync, phase 76). */
export const EBOOK_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1vCYLBOf5yqLJtWiAUzUXSw2sxXjE6kvJPdw5p2yLDqA/edit';
export type SheetSync = { state: 'idle' | 'running' | 'ok' | 'error'; at: string | null; detail?: string | null };

/** « à jour à 14:32 », avec le jour si ce n'est pas aujourd'hui. */
export function sheetSyncLabel(s: SheetSync, now = new Date()): string {
  if (s.state === 'running') return 'synchronisation en cours…';
  const when = (iso: string) => {
    const d = new Date(iso);
    const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return d.toDateString() === now.toDateString() ? `à ${time}` : `le ${d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' })} à ${time}`;
  };
  if (s.state === 'error') return s.at ? `synchronisation en échec, dernière réussie ${when(s.at)}` : 'synchronisation en échec';
  return s.at ? `à jour ${when(s.at)}` : 'pas encore synchronisé';
}

export const SOURCE_LABEL: Record<LeadSource, string> = { rdv: 'Rendez-vous', documents: 'Documents', manuel: 'Ajout manuel', ebook: 'E-book' };

/** Landing ou offre d'origine. Clé inconnue → affichée telle quelle. */
export const ORIGIN_LABEL: Record<string, string> = {
  restauration: 'Restauration',
  'restauration-en': 'Restauration (EN)',
  advisory: 'Advisory',
  ecommerce: 'E-commerce',
  'hong-kong': 'Hong Kong',
  portugal: 'Portugal',
  'ebook-10-chiffres': 'E-book 10 chiffres',
  'ebook-tresorerie': 'E-book trésorerie',
  autre: 'Autre',
};
export const originLabel = (o: string | null) => (o ? ORIGIN_LABEL[o] ?? o : 'Origine inconnue');

/** `?a=` de la landing restauration → pub d'origine. */
export const RESTAURATION_ADS: Record<string, string> = { '1': 'Trois chiffres', '2': 'Vos chiffres parlent', '3': 'Restaurant plein', '4': 'Cas client' };
export const adLabel = (lead: Pick<Lead, 'origin' | 'variant' | 'utm'>) =>
  ((lead.origin === 'restauration' || lead.origin === 'restauration-en') && lead.variant ? RESTAURATION_ADS[lead.variant] : null) ?? lead.utm?.utm_content ?? lead.utm?.utm_campaign ?? null;

const DAY = 86_400_000;
const today = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

/** Rendez-vous passé sans qu'on sache s'il a eu lieu : la fiche est restée à « RDV pris ». L'équipe répond « venu » ou
 *  « absent », rien n'est supposé (l'agenda dit qu'un rendez-vous était prévu, pas qu'il s'est tenu). */
export const bookingToConfirm = (l: Lead, now = new Date()) =>
  l.stage === 'rdv_pris' && l.booking_status === 'active' && !!l.booking_start && !hasUpcomingBooking(l, now);

/** Lead ouvert sans rendez-vous à venir ni date pour le recontacter : rien n'est prévu, il va s'oublier. */
export const nothingPlanned = (l: Lead, now = new Date()) =>
  !CLOSED.includes(l.stage) && !hasUpcomingBooking(l, now) && !followUp(l, now);

/** Ce qui est prévu pour recontacter un lead, en une ligne : « À recontacter demain · 2 contacts sans réponse ». */
export function followUpLabel(l: Lead, now = new Date()): string | null {
  const f = followUp(l, now);
  if (!f) return null;
  const late = daysBetween(f.on, dubaiDay(now));
  if (l.stage === 'nouveau') return `Premier contact ${late > 0 ? `en retard de ${late} j` : relativeDay(f.on, now)}`;
  const when = late > 0 ? `À recontacter, en retard de ${late} j` : `À recontacter ${relativeDay(f.on, now)}`;
  if (f.why === 'date') return `${when} (date choisie)`;
  const n = l.contact_count ?? 0;
  return n > 1 ? `${when} · ${n} contacts sans réponse` : when;
}

/** Tri de la liste : rendez-vous à venir d'abord (le plus proche en tête), puis les leads à recontacter (le plus en
 *  retard en tête), puis ce qui a bougé en dernier. */
export function sortLeads(leads: Lead[], now = new Date()): Lead[] {
  return [...leads].sort((a, b) => {
    const ua = hasUpcomingBooking(a, now), ub = hasUpcomingBooking(b, now);
    if (ua !== ub) return ua ? -1 : 1;
    if (ua && ub) return new Date(a.booking_start!).getTime() - new Date(b.booking_start!).getTime();
    const da = isDue(a, now), db = isDue(b, now);
    if (da !== db) return da ? -1 : 1;
    const by = da && db ? followUp(a, now)!.on.localeCompare(followUp(b, now)!.on) : 0;
    if (by) return by;
    return new Date(b.last_event_at).getTime() - new Date(a.last_event_at).getTime();
  });
}

/** « aujourd'hui », « demain », « dans 3 j », « il y a 2 j », sinon la date. */
export function relativeDay(iso: string, now = new Date()): string {
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  const diff = Math.round((today(d) - today(now)) / DAY);
  if (diff === 0) return 'aujourd’hui';
  if (diff === 1) return 'demain';
  if (diff === -1) return 'hier';
  if (diff > 1 && diff <= 14) return `dans ${diff} j`;
  if (diff < -1 && diff >= -30) return `il y a ${-diff} j`;
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}
