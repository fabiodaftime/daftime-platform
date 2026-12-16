import { describe, expect, it } from 'vitest';
import { groupFunnel, hasUpcomingCall, hkFunnel, isDue, isIdle, needsOutcome, noShowMessage, sortHk, sourceKey, stagePatch, type HkLead } from './hkLeads';
import { parseDay, parseTable, readHkSheet, sameProspect } from './hkImport';

const now = new Date('2026-12-16T08:00:00Z');
const lead = (p: Partial<HkLead>): HkLead => ({
  id: 'x', created_at: '2026-12-01T08:00:00Z', last_event_at: '2026-12-01T08:00:00Z', name: 'Test', company: null, email: null, alt_emails: [], phone: null,
  source: null, origin: null, variant: null, utm: null, stage: 'en_discussion', booking_uid: null, booking_title: null, booking_start: null, booking_status: null,
  booking_url: null, call_on: null, call_outcome: null, situation: null, offer: null, amount_hkd: null, last_contact_on: null, channel: null,
  next_action: null, next_action_at: null, notes: null, lost_reason: null, won_at: null, lost_at: null, ...p,
});

describe('suivi des leads HK', () => {
  it('changer d’étape note l’issue du call, sans écraser celle déjà connue', () => {
    const rdv = lead({ stage: 'rdv_a_venir' });
    expect(stagePatch(rdv, 'en_discussion')).toEqual({ stage: 'en_discussion', call_outcome: 'held', lost_reason: null });
    expect(stagePatch(rdv, 'no_show')).toEqual({ stage: 'no_show', call_outcome: 'no_show', lost_reason: null });
    expect(stagePatch(lead({ stage: 'no_show', call_outcome: 'no_show' }), 'rdv_a_venir').call_outcome).toBeNull();
    expect(stagePatch(lead({ stage: 'no_show', call_outcome: 'no_show' }), 'perdu', ' Trop cher ')).toEqual({ stage: 'perdu', lost_reason: 'Trop cher' });
  });
  it('un call à venir n’est pas une absence', () => {
    const f = hkFunnel([lead({ stage: 'rdv_a_venir', call_on: '2026-12-20' }), lead({ stage: 'no_show' }), lead({ call_outcome: 'held' })]);
    expect([f.booked, f.met, f.absent]).toEqual([3, 1, 1]);
  });
  it('call à venir, à trancher une fois passé, muet une fois tranché ou annulé', () => {
    const b = { stage: 'rdv_a_venir' as const, booking_status: 'active' as const };
    expect(hasUpcomingCall(lead({ ...b, booking_start: '2026-12-16T09:00:00Z' }), now)).toBe(true);
    expect(needsOutcome(lead({ ...b, booking_start: '2026-12-16T07:45:00Z' }), now)).toBe(false);
    expect(needsOutcome(lead({ ...b, booking_start: '2026-12-16T07:30:00Z' }), now)).toBe(true);
    expect(needsOutcome(lead({ ...b, booking_start: '2026-12-15T07:30:00Z', call_outcome: 'no_show' }), now)).toBe(false);
    expect(needsOutcome(lead({ ...b, booking_status: 'cancelled', booking_start: '2026-12-15T07:30:00Z' }), now)).toBe(false);
    expect(needsOutcome(lead({ stage: 'rdv_a_venir', call_on: '2026-12-16' }), now)).toBe(false);
    expect(needsOutcome(lead({ stage: 'rdv_a_venir', call_on: '2026-12-15' }), now)).toBe(true);
  });
  it('relance due, rien de prévu, dossiers clos ignorés', () => {
    expect(isDue(lead({ next_action_at: '2026-12-16' }), now)).toBe(true);
    expect(isDue(lead({ next_action_at: '2026-12-17' }), now)).toBe(false);
    expect(isDue(lead({ next_action_at: '2026-12-01', stage: 'perdu' }), now)).toBe(false);
    expect(isIdle(lead({}), now)).toBe(true);
    expect(isIdle(lead({ next_action_at: '2027-01-11' }), now)).toBe(false);
  });
  it('ordre de travail', () => {
    const ids = sortHk([
      lead({ id: 'recent', last_event_at: '2026-12-15T00:00:00Z' }),
      lead({ id: 'venir', stage: 'rdv_a_venir', call_on: '2026-12-18' }),
      lead({ id: 'due2', next_action_at: '2026-12-15' }), lead({ id: 'due1', next_action_at: '2026-12-11' }),
      lead({ id: 'trancher', stage: 'rdv_a_venir', call_on: '2026-12-15' }),
    ], now).map((l) => l.id);
    expect(ids).toEqual(['trancher', 'due1', 'due2', 'venir', 'recent']);
  });
  it('entonnoir : un perdu garde ce qu’il a atteint, un no-show ne compte pas comme venu', () => {
    const f = hkFunnel([
      lead({ stage: 'perdu', call_on: '2026-12-01', call_outcome: 'held', offer: '15 000 HKD' }),
      lead({ stage: 'perdu', call_on: '2026-12-01', call_outcome: 'no_show' }),
      lead({ stage: 'a_relancer', call_on: '2026-12-01', call_outcome: 'no_show' }),
      lead({ stage: 'gagne' }),
    ]);
    expect(f).toEqual({ leads: 4, booked: 4, met: 2, absent: 2, proposed: 2, won: 1, lost: 2 });
  });
  it('provenance regroupée sans le détail entre parenthèses', () => {
    const g = groupFunnel([lead({ source: 'Recommandation (A)' }), lead({ source: 'Recommandation (B, Dubaï)' }), lead({})], sourceKey);
    expect(g.map((x) => [x.key, x.funnel.leads])).toEqual([['Recommandation', 2], ['Non renseignée', 1]]);
  });
  it('relance d’un no-show datée sans moment de la journée', () => {
    expect(noShowMessage(lead({ name: 'Ana Test', call_on: '2026-12-15' }), now).body).toContain('Bonjour Ana,\n\nOn devait se parler hier');
    expect(noShowMessage(lead({ call_on: '2026-12-09' }), now).body).toContain('le 9 décembre');
  });
});

const HEAD = ['Prospect', 'Société', 'Email', 'Téléphone', 'Source', 'Date du call', 'Situation', 'Offre posée', 'Dernier contact', 'Canal', 'Statut', 'Prochaine action', 'Date de relance', 'Notes'].join('\t');
const line = (...c: string[]) => Array.from({ length: 14 }, (_, i) => c[i] ?? '').join('\t');

describe('reprise du Sheet', () => {
  it('cellules entre guillemets avec retour à la ligne', () => {
    expect(parseTable('a\tb\n"x ""y""\nz"\t2')).toEqual([['a', 'b'], ['x "y"\nz', '2']]);
  });
  it('dates jour/mois/année, refusées si elles n’existent pas', () => {
    expect(parseDay('09/12/2026')).toBe('2026-12-09');
    expect(parseDay('31/02/2026')).toBeNull();
  });
  it('statuts, issue du call, date d’arrivée jamais dans le futur', () => {
    const r = readHkSheet([HEAD,
      line('Ana', 'A SARL', 'Ana@Exemple.test', '+971 50 000 0001', 'cal.com', '25/11/2026', 'E-commerce', '15 000 HKD', '01/12/2026', 'WhatsApp', 'En attente du prospect', 'Relancer', '11/12/2026'),
      line('Bob', '', 'bob@exemple.test', '', 'cal.com', '30/11/2026', "Non connue, le call n'a pas eu lieu.", '', '01/12/2026', 'Mail', 'Perdu', '', '', 'No-show'),
      line('Cléo', '', 'cleo@exemple.test', '', 'cal.com', '20/12/2026', '', '', '', '', 'RDV à venir'),
    ].join('\n'), now);
    expect(r.error).toBeNull();
    expect(r.warnings).toEqual([]);
    expect(r.rows.map((x) => [x.email, x.stage, x.call_outcome, x.created_at.slice(0, 10)])).toEqual([
      ['ana@exemple.test', 'en_attente', 'held', '2026-11-25'], ['bob@exemple.test', 'perdu', 'no_show', '2026-11-30'], ['cleo@exemple.test', 'rdv_a_venir', null, '2026-12-16'],
    ]);
    expect(r.rows[1].lost_reason).toBe('No-show');
  });
  it('deux lignes du même prospect : une fiche, la dernière fait foi, notes gardées', () => {
    const r = readHkSheet([HEAD,
      line('Gil Test', '', 'g@exemple.test', '+33600000000', 'cal.com', '14/12/2026', '', '', '14/12/2026', '', 'RDV à venir', 'Call', '', 'Réservé'),
      line('', 'GIL PROD', 'g@exemple.test', '33600000000', 'cal.com', '14/12/2026', 'Le call n’a pas eu lieu.', '', '14/12/2026', 'Mail', 'No-show', 'Relance', '18/12/2026', 'Absent'),
    ].join('\n'), now);
    expect(r.merged).toBe(1);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ name: 'Gil Test', company: 'GIL PROD', stage: 'no_show', call_outcome: 'no_show', next_action_at: '2026-12-18', notes: 'Réservé\nAbsent' });
  });
  it('ce qui est illisible est signalé, pas deviné', () => {
    const r = readHkSheet([HEAD, line('Dan', '', 'pas-un-mail', '', '', 'bientôt', '', '', '', '', 'Bizarre')].join('\n'), now);
    expect(r.warnings).toHaveLength(3);
    expect(r.rows[0]).toMatchObject({ email: null, call_on: null, stage: 'en_discussion', call_outcome: null });
    expect(readHkSheet('x\ty\n1\t2', now).error).toMatch(/titres/);
  });
  it('même prospect par téléphone, quel que soit le format', () => {
    expect(sameProspect({ email: null, phone: '+33 6 00 00 00 00' }, { email: 'z@exemple.test', phone: '33600000000' })).toBe(true);
    expect(sameProspect({ email: null, phone: null }, { email: null, phone: null })).toBe(false);
  });
});
