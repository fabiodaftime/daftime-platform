import { describe, expect, it } from 'vitest';
import { parseEvents, planCalendar, type CalendarEvent, type CalendarLead } from '../leadCalendar.ts';

const NOW = new Date('2026-12-28T08:00:00Z');
const lead = (o: Partial<CalendarLead> = {}): CalendarLead => ({ id: 'l1', email: 'Julien@resto.test', alt_emails: [], stage: 'contacte', booking_uid: null, booking_start: null, booking_status: null, ...o });
const ev = (o: Partial<CalendarEvent> = {}): CalendarEvent => ({ id: 'e1', cancelled: false, start: '2027-01-14T07:00:00.000Z', link: 'https://meet.google.com/x', guests: [{ email: 'julien@resto.test', declined: false }], ...o });
const booked = (o: Partial<CalendarLead> = {}) => lead({ stage: 'rdv_pris', booking_uid: 'gcal:e1', booking_start: '2027-01-14T07:00:00+00:00', booking_status: 'active', ...o });
const plan = (l: CalendarLead[], e: CalendarEvent[]) => planCalendar(l, e, NOW).patches;

describe('lecture de l’agenda', () => {
  it('garde l’heure, les invités et la visio ; ni l’équipe, ni les journées entières comme rendez-vous', () => {
    const p = parseEvents({ items: [
      { id: 'a', status: 'confirmed', start: { dateTime: '2027-01-14T11:00:00+04:00' }, hangoutLink: 'https://meet.google.com/x', attendees: [{ email: 'clement@daftime.ae', responseStatus: 'accepted' }, { email: 'Julien@Resto.test', responseStatus: 'needsAction' }] },
      { id: 'b', status: 'cancelled' }, { id: 'c', status: 'confirmed', start: { date: '2027-01-01' } }, { status: 'confirmed' },
    ] });
    expect(p).toEqual({ ok: true, events: [
      { id: 'a', cancelled: false, start: '2027-01-14T07:00:00.000Z', link: 'https://meet.google.com/x', guests: [{ email: 'julien@resto.test', declined: false }] },
      { id: 'b', cancelled: true, start: null, link: null, guests: [] }, { id: 'c', cancelled: false, start: null, link: null, guests: [] },
    ] });
  });
  it('refuse une réponse incomplète', () => {
    expect(parseEvents({ items: [], nextPageToken: 'x' }).ok).toBe(false); expect(parseEvents('Accepted').ok).toBe(false); expect(parseEvents(null).ok).toBe(false);
  });
});

describe('la base, ce sont nos leads', () => {
  it('un rendez-vous qui n’est pas celui d’un de nos leads est ignoré', () => {
    const r = planCalendar([lead()], [ev({ id: 'france', guests: [{ email: 'autre@prospect-france.test', declined: false }] }), ev({ id: 'interne', guests: [] })], NOW);
    expect(r.patches).toEqual([]); expect(r.report).toMatchObject({ evenements: 2, avec_un_lead: 0 });
  });
  it('un lead invité passe à « RDV pris », avec la date et la visio', () => {
    expect(plan([lead()], [ev()])).toEqual([{
      id: 'l1', seen: { stage: 'contacte', booking_uid: null }, kind: 'rdv_pris', detail: 'Rendez-vous avec Clément, le 14/01/2027 11:00 (heure de Dubaï), d’après son agenda',
      set: { booking_uid: 'gcal:e1', booking_title: 'Rendez-vous avec Clément', booking_start: '2027-01-14T07:00:00.000Z', booking_status: 'active', booking_url: 'https://meet.google.com/x', stage: 'rdv_pris' },
    }]);
  });
  it('reconnu aussi par une autre adresse de sa fiche ; une fiche de test à une adresse de l’équipe ne l’est jamais', () => {
    expect(plan([lead({ email: 'perso@x.test', alt_emails: ['julien@resto.test'] })], [ev()])).toHaveLength(1);
    expect(plan([lead({ email: 'fabio@daftime.ae' })], [ev({ guests: [{ email: 'fabio@daftime.ae', declined: false }] })])).toEqual([]);
  });
  it('une étape plus avancée ne recule pas, un client signé n’est pas touché', () => {
    expect(plan([lead({ stage: 'proposition' })], [ev()])[0].set).not.toHaveProperty('stage');
    expect(plan([lead({ stage: 'gagne' })], [ev()])).toEqual([]);
  });
});

describe('rendez-vous déjà connu', () => {
  it('rien à refaire s’il n’a pas bougé, la date suit s’il est déplacé', () => {
    expect(plan([booked()], [ev()])).toEqual([]);
    const [p] = plan([booked()], [ev({ start: '2027-01-15T07:00:00.000Z' })]);
    expect(p).toMatchObject({ kind: 'rdv_deplace', detail: 'Rendez-vous avec Clément déplacé au 15/01/2027 11:00 (heure de Dubaï), d’après son agenda', set: { booking_start: '2027-01-15T07:00:00.000Z' } });
  });
  it('un nouveau rendez-vous remplace un ancien déjà passé, même pris sur cal.com', () => {
    const [p] = plan([lead({ stage: 'rdv_pris', booking_uid: 'cal-123', booking_start: '2026-12-08T08:00:00Z', booking_status: 'active' })], [ev()]);
    expect(p).toMatchObject({ kind: 'rdv_pris', set: { booking_uid: 'gcal:e1' } });
  });
  it('un rendez-vous cal.com à venir garde la main', () => {
    expect(plan([lead({ stage: 'rdv_pris', booking_uid: 'cal-123', booking_start: '2027-01-10T08:00:00Z', booking_status: 'active' })], [ev()])).toEqual([]);
  });
  it('supprimé ou refusé : annulé, à relancer', () => {
    expect(plan([booked()], [ev({ cancelled: true, start: null, guests: [] })])).toEqual([{
      id: 'l1', seen: { stage: 'rdv_pris', booking_uid: 'gcal:e1' }, kind: 'rdv_annule', detail: 'Rendez-vous du 14/01/2027 11:00 (heure de Dubaï) supprimé, d’après l’agenda de Clément', set: { booking_status: 'cancelled', stage: 'contacte' },
    }]);
    expect(plan([booked()], [ev({ guests: [{ email: 'julien@resto.test', declined: true }] })])[0]).toMatchObject({ kind: 'rdv_annule', set: { stage: 'contacte' } });
    expect(plan([booked({ stage: 'proposition' })], [ev({ cancelled: true })])[0].set).toEqual({ booking_status: 'cancelled' });
  });
  it('absent de la lecture, ou passé : on n’en déduit rien', () => {
    expect(plan([booked()], [])).toEqual([]);
    expect(plan([booked({ booking_start: '2026-12-22T11:00:00Z' })], [ev({ cancelled: true })])).toEqual([]);
    expect(plan([lead()], [ev({ start: '2026-12-22T11:00:00.000Z' })])).toEqual([]);
  });
});
