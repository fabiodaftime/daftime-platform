// Contrôle du suivi commercial : les leads arrivés sur une période ont-ils été contactés, et à temps ?
// Pensé pour être lu en dix secondes sur un téléphone. Sans React ni Supabase, testable seul.
//
// « Contacté » = l'équipe l'a sorti de « Premier contact à faire ». Le délai se juge avec la règle commune
// (_shared/leadFollowUp.ts) : premier contact sous 24 h, reporté au lundi si l'échéance tombe un week-end.
import { addDays, dubaiDay, firstContactDay, isLate } from '../../supabase/functions/_shared/leadFollowUp';
import type { Lead } from './leads';

export type ControlPeriod = '7j' | '30j' | 'mois' | 'tout';
export const CONTROL_PERIODS: { key: ControlPeriod; label: string }[] = [
  { key: '7j', label: '7 jours' }, { key: '30j', label: '30 jours' }, { key: 'mois', label: 'Ce mois-ci' }, { key: 'tout', label: 'Tout' },
];

/** Premier jour de la période, à l'heure de Dubaï (AAAA-MM-JJ) ; '' = depuis le début. Aujourd'hui compte. */
export function periodStart(period: ControlPeriod, now = new Date()): string {
  const today = dubaiDay(now);
  return period === '7j' ? addDays(today, -6) : period === '30j' ? addDays(today, -29) : period === 'mois' ? `${today.slice(0, 7)}-01` : '';
}

export type ControlRow = {
  lead: Lead;
  /** Jour d'arrivée. */
  arrived: string;
  contacted: boolean;
  /** Jour du premier contact, s'il est connu. */
  firstOn: string | null;
  /** Premier contact dans les 24 h ? null = pas encore jugeable (délai en cours) ou date de contact inconnue. */
  onTime: boolean | null;
  /** Quelque chose est en retard : premier contact pas fait, ou relance dépassée. */
  late: boolean;
};
export type ControlFilter = 'tous' | 'a_contacter' | 'relances' | 'rdv';
export type Control = {
  rows: ControlRow[];
  arrived: number; contacted: number; waiting: number; waitingLate: number;
  /** Déjà contactés, relance dépassée. */
  chaseLate: number;
  meetings: number;
  /** Sur les leads dont on peut juger le délai : combien à temps. */
  onTime: number; judged: number;
};

const MEETING = ['rdv_pris', 'rdv_fait', 'diagnostic', 'proposition', 'gagne'];
export const inFilter = (r: ControlRow, f: ControlFilter): boolean =>
  f === 'tous' || (f === 'a_contacter' ? !r.contacted : f === 'relances' ? r.contacted && r.late : MEETING.includes(r.lead.stage));

export function controlOf(leads: Lead[], period: ControlPeriod, now = new Date()): Control {
  const from = periodStart(period, now);
  const rows = leads
    .map((lead): ControlRow => {
      const contacted = lead.stage !== 'nouveau';
      const firstOn = contacted && lead.first_contact_at ? dubaiDay(lead.first_contact_at) : null;
      const late = isLate(lead, now);
      return { lead, arrived: dubaiDay(lead.created_at), contacted, firstOn, late, onTime: firstOn ? firstOn <= firstContactDay(lead.created_at) : !contacted && late ? false : null };
    })
    .filter((r) => r.arrived >= from)
    // Ce qui cloche d'abord : jamais contactés en retard, puis relances en retard, puis jamais contactés, puis le reste ;
    // à égalité, le plus récent en tête.
    .sort((a, b) => rank(a) - rank(b) || b.lead.created_at.localeCompare(a.lead.created_at));
  const count = (test: (r: ControlRow) => boolean) => rows.filter(test).length;
  return {
    rows, arrived: rows.length, contacted: count((r) => r.contacted), waiting: count((r) => !r.contacted), waitingLate: count((r) => !r.contacted && r.late),
    chaseLate: count((r) => inFilter(r, 'relances')), meetings: count((r) => inFilter(r, 'rdv')),
    onTime: count((r) => r.onTime === true), judged: count((r) => r.onTime !== null),
  };
}
const rank = (r: ControlRow) => (!r.contacted && r.late ? 0 : r.late ? 1 : !r.contacted ? 2 : 3);
