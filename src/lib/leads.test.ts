import { describe, expect, it } from 'vitest';
import { followUpLabel, nothingPlanned, sortLeads, type Lead } from './leads';

const NOW = new Date('2026-12-27T09:00:00Z');
const lead = (o: Partial<Lead> = {}): Lead => ({
  id: 'l', created_at: '2026-12-20T08:00:00Z', last_event_at: '2026-12-23T08:00:00Z', email: 't@x.fr', name: null, company: null, phone: null, kind: null, city: null,
  source: 'ebook', origin: null, variant: null, utm: null, stage: 'contacte', booking_uid: null, booking_title: null, booking_start: null, booking_status: null, booking_url: null,
  submission_id: null, advisor_id: null, next_action: null, next_action_at: null, notes: null, lost_reason: null,
  last_contact_at: '2026-12-23T11:38:00Z', contact_count: 1, awaiting_reply: true, ...o,
});

describe('relance affichée sur l’écran des leads', () => {
  it('dit quand recontacter, et combien de fois on a déjà essayé', () => {
    expect(followUpLabel(lead(), NOW)).toBe('À recontacter, en retard de 1 j');
    expect(followUpLabel(lead({ last_contact_at: '2026-12-24T08:00:00Z', contact_count: 3 }), NOW)).toBe('À recontacter aujourd’hui · 3 contacts sans réponse');
    expect(followUpLabel(lead({ next_action_at: '2026-12-30' }), NOW)).toBe('À recontacter dans 3 j (date choisie)');
    expect(followUpLabel(lead({ stage: 'nouveau', last_contact_at: null }), NOW)).toBe('Premier contact à faire, arrivé il y a 7 j');
    expect(followUpLabel(lead({ stage: 'nouveau', last_contact_at: null, next_action_at: '2026-12-28', next_action: 'Appeler sous 72 h · lead B (61/100), e-book 10 chiffres' }), NOW)).toBe('Premier contact demain');
    expect(followUpLabel(lead({ stage: 'perdu' }), NOW)).toBeNull();
  });
  it('« Rien de prévu » : seulement les leads sortis de la relance, sans date ni rendez-vous', () => {
    expect(nothingPlanned(lead(), NOW)).toBe(false);
    expect(nothingPlanned(lead({ stage: 'rdv_pris', awaiting_reply: false }), NOW)).toBe(true);
    expect(nothingPlanned(lead({ stage: 'rdv_pris', awaiting_reply: false, booking_status: 'active', booking_start: '2026-12-29T08:00:00Z' }), NOW)).toBe(false);
    expect(nothingPlanned(lead({ stage: 'rdv_fait', awaiting_reply: false, next_action_at: '2027-01-05' }), NOW)).toBe(false);
  });
  it('tri : rendez-vous à venir, puis les plus en retard, puis le reste', () => {
    const ids = sortLeads([
      lead({ id: 'plus-tard', last_contact_at: '2026-12-26T08:00:00Z', last_event_at: '2026-12-27T08:00:00Z' }),
      lead({ id: 'retard-1', last_contact_at: '2026-12-23T08:00:00Z' }),
      lead({ id: 'retard-5', last_contact_at: '2026-12-19T08:00:00Z' }),
      lead({ id: 'rdv', stage: 'rdv_pris', awaiting_reply: false, booking_status: 'active', booking_start: '2026-12-29T08:00:00Z' }),
    ], NOW).map((l) => l.id);
    expect(ids).toEqual(['rdv', 'retard-5', 'retard-1', 'plus-tard']);
  });
});
