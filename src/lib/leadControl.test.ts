import { describe, expect, it } from 'vitest';
import { controlOf, inFilter, periodStart } from './leadControl';
import { isDue, isLate, type Lead } from './leads';

const NOW = new Date('2026-12-29T09:00:00Z');   // mardi
let n = 0;
const lead = (o: Partial<Lead> = {}): Lead => ({
  id: `l${++n}`, created_at: '2026-12-24T08:00:00Z', last_event_at: '2026-12-24T08:00:00Z', email: 't@x.fr', name: null, company: null, phone: null, kind: null, city: null,
  source: 'ebook', origin: null, variant: null, utm: null, stage: 'nouveau', booking_uid: null, booking_title: null, booking_start: null, booking_status: null, booking_url: null,
  submission_id: null, advisor_id: null, next_action: null, next_action_at: null, notes: null, lost_reason: null, last_contact_at: null, first_contact_at: null, contact_count: 0, awaiting_reply: false, ...o,
});
const called = (first: string, o: Partial<Lead> = {}) => lead({ stage: 'contacte', first_contact_at: first, last_contact_at: first, contact_count: 1, awaiting_reply: true, ...o });

describe('période', () => {
  it('compte aujourd’hui, à l’heure de Dubaï', () => {
    expect(periodStart('7j', NOW)).toBe('2026-12-23'); expect(periodStart('30j', NOW)).toBe('2026-11-30');
    expect(periodStart('mois', NOW)).toBe('2026-12-01'); expect(periodStart('tout', NOW)).toBe('');
    // 22 déc. à 21 h UTC = le 23 à Dubaï : dans les 7 jours.
    const c = controlOf([lead({ created_at: '2026-12-22T21:00:00Z' }), lead({ created_at: '2026-12-22T12:00:00Z' })], '7j', NOW);
    expect(c.arrived).toBe(1); expect(controlOf(c.rows.map((r) => r.lead), 'tout', NOW).arrived).toBe(1);
  });
});

describe('contactés, et à temps ?', () => {
  it('juge le premier contact sur la règle des 24 h, week-end reporté au lundi', () => {
    const c = controlOf([
      called('2026-12-25T06:00:00Z'),                                             // arrivé jeudi, appelé vendredi : à temps
      called('2026-12-28T06:00:00Z'),                                             // arrivé jeudi, appelé lundi : trop tard
      called('2026-12-28T06:00:00Z', { created_at: '2026-12-25T08:00:00Z' }),     // arrivé vendredi, échéance samedi → lundi : à temps
      lead(),                                                                     // arrivé jeudi, jamais contacté : en retard
      lead({ created_at: '2026-12-29T06:00:00Z' }),                               // arrivé ce matin : délai en cours
      called('', { first_contact_at: null, last_contact_at: null }),              // contacté, date inconnue : pas jugé
    ], '7j', NOW);
    expect(c).toMatchObject({ arrived: 6, contacted: 4, waiting: 2, waitingLate: 1, onTime: 2, judged: 4 });
  });
  it('une relance tardive ne change pas le jugement du premier contact', () => {
    const c = controlOf([called('2026-12-25T06:00:00Z', { last_contact_at: '2026-12-28T06:00:00Z', contact_count: 2 })], '7j', NOW);
    expect(c.rows[0]).toMatchObject({ firstOn: '2026-12-25', onTime: true, late: false });
  });
  it('ce qui cloche passe en tête, et chaque chiffre a sa liste', () => {
    const c = controlOf([
      lead({ id: 'rdv', stage: 'rdv_pris', contact_count: 1 }), lead({ id: 'nouveau', created_at: '2026-12-29T06:00:00Z' }),
      called('2026-12-24T09:00:00Z', { id: 'relance' }), lead({ id: 'oublie' }),
    ], '7j', NOW);
    expect(c.rows.map((r) => r.lead.id)).toEqual(['oublie', 'relance', 'nouveau', 'rdv']);
    const ids = (f: Parameters<typeof inFilter>[1]) => c.rows.filter((r) => inFilter(r, f)).map((r) => r.lead.id);
    expect(ids('a_contacter')).toEqual(['oublie', 'nouveau']); expect(ids('rdv')).toEqual(['rdv']);
    expect(c).toMatchObject({ waiting: 2, meetings: 1 });
  });
  it('un retard arrivé avant la période sort du bilan des arrivées, pas du compte « À recontacter »', () => {
    const vieux = called('2026-12-15T09:00:00Z', { created_at: '2026-12-14T09:00:00Z' });
    expect(controlOf([vieux], '7j', NOW).arrived).toBe(0);
    expect(isDue(vieux, NOW)).toBe(true); expect(isLate(vieux, NOW)).toBe(true);   // compté par le repère commun
  });
});
