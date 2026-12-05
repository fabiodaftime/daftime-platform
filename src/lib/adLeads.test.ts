import { describe, expect, it } from 'vitest';
import { adLeads, costPer, dubaiDay, entityOf, fromMeta, funnelOf, matchesAny, type AdLead } from './adLeads';

const lead = (p: Partial<AdLead>): AdLead => ({
  id: 'l1', created_at: '2026-12-03T15:15:14Z', name: 'Test', email: 't@x.fr', company: null, stage: 'nouveau', booking_uid: null, origin: 'restauration', utm: null, ...p,
});
const campaigns = [{ id: '120247854065730352', name: 'Dashboard - Restauration' }];

describe('rattachement des leads aux publicités', () => {
  it('par identifiant de campagne, d’ensemble ou de publicité, ou par nom, sans casse', () => {
    expect(matchesAny(lead({ utm: { utm_source: 'fb', utm_campaign: '120247854065730352' } }), campaigns)).toBe(true);
    expect(matchesAny(lead({ utm: { utm_campaign: 'dashboard - restauration' } }), campaigns)).toBe(true);
    expect(matchesAny(lead({ utm: { utm_campaign: '999' } }), campaigns)).toBe(false);
    expect(matchesAny(lead({ utm: null }), campaigns)).toBe(false);
    expect(entityOf(lead({ utm: { utm_content: 'a2' } }), [{ id: 'a1', name: null }, { id: 'a2', name: 'Cas client' }])).toBe('a2');
  });

  it('source Meta reconnue', () => {
    expect(fromMeta(lead({ utm: { utm_source: 'FB' } }))).toBe(true);
    expect(fromMeta(lead({ utm: { utm_source: 'an' } }))).toBe(true);
    expect(fromMeta(lead({ utm: { utm_source: 'google' } }))).toBe(false);
  });

  it('période en jours de Dubaï ; Meta sans campagne suivie mis à part', () => {
    expect(dubaiDay('2026-12-03T21:30:00Z')).toBe('2026-12-04');
    const r = adLeads([
      lead({ id: 'a', utm: { utm_source: 'fb', utm_campaign: '120247854065730352' } }),
      lead({ id: 'b', utm: { utm_source: 'ig', utm_campaign: 'autre' } }),
      lead({ id: 'c', utm: null }),
      lead({ id: 'd', created_at: '2026-11-01T10:00:00Z', utm: { utm_campaign: '120247854065730352' } }),
    ], campaigns, { since: '2026-12-01', until: '2026-12-05' });
    expect(r.matched.map((l) => l.id)).toEqual(['a']);
    expect(r.unmatched.map((l) => l.id)).toEqual(['b']);
  });
});

describe('entonnoir', () => {
  it('étape actuelle, rendez-vous réservé compté même si le lead est perdu', () => {
    expect(funnelOf([
      { stage: 'nouveau', booking_uid: null },
      { stage: 'rdv_pris', booking_uid: 'x' },
      { stage: 'perdu', booking_uid: 'y' },
      { stage: 'diagnostic', booking_uid: null },
      { stage: 'proposition', booking_uid: 'z' },
      { stage: 'gagne', booking_uid: 'w' },
    ])).toEqual({ leads: 6, booked: 5, met: 3, proposed: 2, won: 1, lost: 1 });
  });
  it('coût par étape', () => {
    expect(costPer(300, 3)).toBe(100);
    expect(costPer(0, 3)).toBeNull();
    expect(costPer(300, 0)).toBeNull();
  });
});
