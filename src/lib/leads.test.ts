import { describe, expect, it } from 'vitest';
import { bookingToConfirm, followUpLabel, nothingPlanned, sortLeads, type Lead } from './leads';

const NOW = new Date('2026-12-29T09:00:00Z');   // mardi
const lead = (o: Partial<Lead> = {}): Lead => ({
  id: 'l', created_at: '2026-12-20T08:00:00Z', last_event_at: '2026-12-23T08:00:00Z', email: 't@x.fr', name: null, company: null, phone: null, kind: null, city: null,
  source: 'ebook', origin: null, variant: null, utm: null, stage: 'contacte', booking_uid: null, booking_title: null, booking_start: null, booking_status: null, booking_url: null,
  submission_id: null, advisor_id: null, next_action: null, next_action_at: null, notes: null, lost_reason: null,
  last_contact_at: '2026-12-23T11:38:00Z', contact_count: 1, awaiting_reply: true, ...o,
});

describe('relance affichée sur l’écran des leads', () => {
  it('dit quand recontacter, et combien de fois on a déjà essayé', () => {
    expect(followUpLabel(lead(), NOW)).toBe('À recontacter, en retard de 1 j');
    expect(followUpLabel(lead({ last_contact_at: '2026-12-26T08:00:00Z', contact_count: 3 }), NOW)).toBe('À recontacter aujourd’hui · 3 contacts sans réponse');
    expect(followUpLabel(lead({ next_action_at: '2027-01-01' }), NOW)).toBe('À recontacter dans 3 j (date choisie)');
    expect(followUpLabel(lead({ stage: 'nouveau', last_contact_at: null }), NOW)).toBe('Premier contact en retard de 8 j');
    expect(followUpLabel(lead({ stage: 'nouveau', last_contact_at: null, created_at: '2026-12-29T06:00:00Z' }), NOW)).toBe('Premier contact demain');
    expect(followUpLabel(lead({ stage: 'perdu' }), NOW)).toBeNull();
  });
  it('« Rien de prévu » : seulement les leads sortis de la relance, sans date ni rendez-vous', () => {
    expect(nothingPlanned(lead(), NOW)).toBe(false);
    expect(nothingPlanned(lead({ stage: 'rdv_pris', awaiting_reply: false }), NOW)).toBe(true);
    expect(nothingPlanned(lead({ stage: 'rdv_pris', awaiting_reply: false, booking_status: 'active', booking_start: '2026-12-30T08:00:00Z' }), NOW)).toBe(false);
    expect(nothingPlanned(lead({ stage: 'rdv_fait', awaiting_reply: false, next_action_at: '2027-01-05' }), NOW)).toBe(false);
  });
  it('rendez-vous passé resté à « RDV pris » : on demande s’il a eu lieu', () => {
    const rdv = (o: Partial<Lead>) => lead({ stage: 'rdv_pris', awaiting_reply: false, booking_status: 'active', booking_start: '2026-12-22T11:00:00Z', ...o });
    expect(bookingToConfirm(rdv({}), NOW)).toBe(true);
    expect(bookingToConfirm(rdv({ booking_start: '2026-12-30T08:00:00Z' }), NOW)).toBe(false);   // à venir
    expect(bookingToConfirm(rdv({ stage: 'rdv_fait' }), NOW)).toBe(false);                        // déjà répondu
    expect(bookingToConfirm(rdv({ booking_status: 'cancelled' }), NOW)).toBe(false);
    expect(bookingToConfirm(rdv({ booking_start: null, booking_status: null }), NOW)).toBe(false);
  });
  it('tri : rendez-vous à venir, puis les plus en retard, puis le reste', () => {
    const ids = sortLeads([
      lead({ id: 'plus-tard', last_contact_at: '2026-12-28T08:00:00Z', last_event_at: '2026-12-29T08:00:00Z' }),
      lead({ id: 'retard-1', last_contact_at: '2026-12-23T08:00:00Z' }),
      lead({ id: 'retard-5', last_contact_at: '2026-12-19T08:00:00Z' }),
      lead({ id: 'rdv', stage: 'rdv_pris', awaiting_reply: false, booking_status: 'active', booking_start: '2026-12-30T08:00:00Z' }),
    ], NOW).map((l) => l.id);
    expect(ids).toEqual(['rdv', 'retard-5', 'retard-1', 'plus-tard']);
  });
});
