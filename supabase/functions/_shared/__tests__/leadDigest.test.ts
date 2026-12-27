import { describe, expect, it } from 'vitest';
import { buildDigest, draftFor, phoneCheck, renderDigest, type DigestLead } from '../leadDigest.ts';
import { isDue } from '../leadFollowUp.ts';

const NOW = new Date('2026-12-28T04:00:00Z');   // lundi, 8 h à Dubaï
const lead = (o: Partial<DigestLead> = {}): DigestLead => ({
  id: 'l1', name: 'Carlos', company: 'Casa', city: 'Portugal', phone: '+351 912 345 678', email: 'c@x.test', origin: 'ebook-10-chiffres', stage: 'nouveau',
  created_at: '2026-12-26T09:00:00Z', last_contact_at: null, contact_count: 0, awaiting_reply: false, next_action: null, next_action_at: null, booking_start: null, booking_status: null, ...o,
});
const waiting = (o: Partial<DigestLead> = {}) => lead({ stage: 'contacte', awaiting_reply: true, contact_count: 1, last_contact_at: '2026-12-23T11:00:00Z', ...o });
const build = (l: DigestLead[], now = NOW) => buildDigest(l, 'suivi@daftime.test', now);

describe('qui est dans le mail du matin', () => {
  it('sépare les retards de la veille et ce qui tombe aujourd’hui, le plus en retard en tête', () => {
    const d = build([lead({ id: 'jour' }), waiting({ id: 'vieux', last_contact_at: '2026-12-15T08:00:00Z' }), lead({ id: 'retard', created_at: '2026-12-24T10:00:00Z' }), waiting({ id: 'relance' }), waiting({ id: 'plus-tard', last_contact_at: '2026-12-27T08:00:00Z' })]);
    expect(d.late.map((i) => i.id)).toEqual(['vieux', 'retard']);
    expect(d.today.map((i) => i.id)).toEqual(['jour', 'relance']);
    expect(d.late[0].why).toBe('10 jours de retard. Dernier contact le 15/12');
    expect(d.late[1].why).toBe('3 jours de retard. Premier contact, arrivé le 24/12');
  });
  it('mêmes leads que « À recontacter » sur l’écran, rendez-vous du jour à part', () => {
    const all = [lead({ id: 'a' }), waiting({ id: 'b' }), lead({ id: 'c', stage: 'rdv_fait', next_action: 'Le recontacter en janvier', next_action_at: '2027-01-04' }), lead({ id: 'd', stage: 'gagne' }), lead({ id: 'e', stage: 'perdu' })];
    const d = build(all);
    expect([...d.late, ...d.today].map((i) => i.id).sort()).toEqual(all.filter((l) => isDue(l, NOW)).map((l) => l.id).sort());
  });
  it('rendez-vous du jour, rendez-vous passé sans réponse, lead sans aucune date', () => {
    const rdv = { stage: 'rdv_pris', booking_status: 'active', awaiting_reply: false };
    const d = build([lead({ id: 'auj', ...rdv, booking_start: '2026-12-28T08:00:00Z', next_action: 'RDV présentation', next_action_at: '2026-12-28' }), lead({ id: 'passe', ...rdv, booking_start: '2026-12-22T11:00:00Z' }), lead({ id: 'rien', name: 'Swan', stage: 'rdv_fait' })]);
    expect(d.meetings.map((i) => [i.id, i.why, i.what])).toEqual([['auj', 'Aujourd\'hui à 12 h 00 (Dubaï)', 'RDV présentation.']]);
    expect(d.confirm.map((i) => i.id)).toEqual(['passe']);
    expect(d.idle).toEqual(['Swan']); expect(d.today).toEqual([]);
  });
});

describe('ce qu’il faut envoyer', () => {
  it('un appel puis le WhatsApp déjà rédigé ; l’e-mail quand il n’y a pas de numéro', () => {
    const [i] = build([lead()]).today;
    expect(i.what).toBe('Appelle. Pas de réponse : envoie le WhatsApp.');
    expect(decodeURIComponent(i.whatsapp!)).toBe("https://wa.me/351912345678?text=Bonjour Carlos, c'est Clément de Daftime. Tu as téléchargé notre e-book sur les 10 chiffres du restaurateur : as-tu 10 minutes cette semaine pour qu'on regarde tes chiffres ensemble ?");
    const [m] = build([waiting({ phone: null, auto_today: true })]).today;
    expect(m.what).toBe("Envoie l'e-mail."); expect(m.whatsapp).toBeNull();
    expect(m.mail).toMatch(/^https:\/\/mail\.google\.com\/mail\/u\/suivi%40daftime\.test\/\?view=cm&fs=1&to=c%40x\.test&su=Carlos/);
    expect(m.alerts.join()).toMatch(/mail automatique/);
  });
  it('le message change au fil des relances, et ne dépend que de ce qu’on sait', () => {
    expect(draftFor(waiting())!.text).toMatch(/Je reviens vers toi au sujet de notre e-book/);
    expect(draftFor(waiting({ contact_count: 3 }))!.text).toMatch(/dis-moi simplement quand te recontacter/);
    expect(draftFor(lead({ origin: 'restauration' }))!.text).toMatch(/Tu nous as contactés/);
    expect(draftFor(lead({ stage: 'rdv_fait' }))).toBeNull(); expect(draftFor(lead({ origin: 'restauration-en' }))).toBeNull();
    for (const l of [lead(), waiting(), waiting({ contact_count: 3 }), waiting({ origin: null })]) expect(`${draftFor(l)!.subject} ${draftFor(l)!.text}`).not.toMatch(/\bvous\b|\bvotre\b|—/i);
  });
  it('adresse rejetée ou désinscrite : plus de lien e-mail ; numéro trop court signalé', () => {
    const [i] = build([waiting({ optout: 'adresse_invalide', phone: '+35191431789' })]).today;
    expect(i.mail).toBeNull(); expect(i.alerts).toHaveLength(2); expect(i.alerts[0]).toMatch(/numéro à vérifier/); expect(i.what).toMatch(/^Injoignable/);
    expect(build([waiting({ phone: '+35191431789' })]).today[0]).toMatchObject({ what: 'Rappelle. Pas de réponse : envoie le WhatsApp.' });
    expect(build([waiting({ optout: 'desinscrit', phone: null })]).today[0].what).toMatch(/autre moyen/);
    expect(phoneCheck('+852 9691 0050')).toEqual({ digits: '85296910050', odd: false });
    expect(phoneCheck('+971501234567').odd).toBe(false); expect(phoneCheck(null)).toEqual({ digits: '', odd: false });
  });
});

describe('le mail', () => {
  it('objet chiffré, sections, consigne de fin', () => {
    const m = renderDigest(build([lead({ id: 'j' }), lead({ id: 'r', created_at: '2026-12-22T10:00:00Z' })]), 'Clément');
    expect(m.subject).toBe("Tes leads du lundi 28 décembre : 1 en retard, 1 à contacter aujourd'hui");
    expect(m.text).toMatch(/il te reste 1 lead en retard/); expect(m.text).toMatch(/72 h plus tard/); expect(m.html).toContain('En retard (1)');
  });
  it('part aussi quand tout est à jour, et le dit', () => {
    const m = renderDigest(build([]), 'Clément');
    expect(m.subject).toBe('Tes leads du lundi 28 décembre : rien en retard'); expect(m.text).toMatch(/tu es à jour/);
  });
  it('échappe ce que le prospect a saisi', () => {
    const m = renderDigest(build([lead({ name: '<img src=x>', company: '"><b>' })]), 'Clément');
    expect(m.html).not.toContain('<img src=x>'); expect(m.html).not.toContain('"><b>');
  });
});
