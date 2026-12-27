import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, dubaiDay, followUp, isDue, isLate, type FollowUpLead } from '../leadFollowUp.ts';

const NOW = new Date('2026-12-27T09:00:00Z');   // dimanche 27 déc., 13 h à Dubaï
const lead = (o: Partial<FollowUpLead> = {}): FollowUpLead => ({ stage: 'contacte', created_at: '2026-12-20T08:00:00Z', last_contact_at: '2026-12-23T11:38:00Z', awaiting_reply: true, next_action: null, next_action_at: null, ...o });

describe('règle des 72 h', () => {
  it('sans réponse : à recontacter 3 jours après le dernier contact, puis encore', () => {
    expect(followUp(lead(), NOW)).toEqual({ on: '2026-12-26', why: 'regle' });
    expect(isDue(lead(), NOW)).toBe(true); expect(isLate(lead(), NOW)).toBe(true);
    const again = lead({ last_contact_at: NOW.toISOString() });
    expect(followUp(again, NOW)?.on).toBe('2026-12-30'); expect(isDue(again, NOW)).toBe(false);
    const today = lead({ last_contact_at: '2026-12-24T05:00:00Z' });
    expect(isDue(today, NOW)).toBe(true); expect(isLate(today, NOW)).toBe(false);
  });
  it('compte en jours de Dubaï', () => {
    expect(dubaiDay('2026-12-23T21:30:00Z')).toBe('2026-12-24');
    expect(followUp(lead({ last_contact_at: '2026-12-23T21:30:00Z' }), NOW)?.on).toBe('2026-12-27');
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02'); expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
  });
  it('contacté à une date inconnue : on compte depuis son arrivée', () => {
    expect(followUp(lead({ last_contact_at: null }), NOW)).toEqual({ on: '2026-12-23', why: 'regle' });
  });
});

describe('cas exceptionnel : une date choisie à la main', () => {
  it('remplace les 72 h, plus tôt ou plus tard', () => {
    expect(followUp(lead({ next_action_at: '2027-01-14' }), NOW)).toEqual({ on: '2027-01-14', why: 'date' });
    expect(followUp(lead({ next_action_at: '2026-12-24' }), NOW)).toEqual({ on: '2026-12-24', why: 'date' });
  });
  it('une fois ce contact fait, la règle reprend', () => {
    expect(followUp(lead({ next_action_at: '2026-12-23' }), NOW)).toEqual({ on: '2026-12-26', why: 'regle' });
  });
});

describe('premier contact et fin de la règle', () => {
  it('jamais contacté : à contacter dès l’arrivée, ou à l’échéance de sa note', () => {
    expect(followUp(lead({ stage: 'nouveau', last_contact_at: null }), NOW)).toEqual({ on: '2026-12-20', why: 'premier' });
    const b = { next_action: 'Appeler sous 72 h · lead B (61/100), e-book 10 chiffres', next_action_at: '2026-12-29' };
    expect(followUp(lead({ stage: 'nouveau', last_contact_at: null, ...b }), NOW)).toEqual({ on: '2026-12-29', why: 'premier' });
    // Une fois contacté, cette échéance ne compte plus.
    expect(followUp(lead(b), NOW)?.on).toBe('2026-12-26');
  });
  it('il a répondu, ou le lead est clos : plus de relance', () => {
    for (const stage of ['rdv_pris', 'rdv_fait', 'proposition']) expect(followUp(lead({ stage, awaiting_reply: false }), NOW)).toBeNull();
    for (const stage of ['gagne', 'perdu']) expect(followUp(lead({ stage, next_action_at: '2026-12-28' }), NOW)).toBeNull();
  });
  it('relancé plus loin dans le parcours sans réponse : la règle vaut aussi, sauf rendez-vous à venir', () => {
    expect(followUp(lead({ stage: 'proposition' }), NOW)?.on).toBe('2026-12-26');
    expect(followUp(lead({ stage: 'rdv_pris', booking_status: 'active', booking_start: '2026-12-29T08:00:00Z' }), NOW)).toBeNull();
  });
});
