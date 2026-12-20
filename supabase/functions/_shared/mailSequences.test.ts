import { describe, expect, it } from 'vitest';
import { SEQUENCES } from './mailSequenceContent';
import {
  ALL_SEGMENTS, OFFER_NOTE, SEQUENCE_KEYS, bookingUrl, contentHash, countryOf, entryOf, firstNameOf, langOf, nextWindow,
  renderMail, sectorOf, sendAtFor, stopReasonOf, textProblems, type EntryState, type LeadLite,
} from './mailSequences';

const NOW = new Date('2026-12-21T10:00:00Z'); // un lundi
const lead = (over: Partial<LeadLite> = {}): LeadLite => ({
  id: 'l1', email: 'karim@exemple.com', name: 'karim BEN ALI', kind: 'Restaurant', city: 'Émirats', source: 'ebook',
  origin: 'ebook-10-chiffres', variant: 'ae', stage: 'nouveau', booking_start: null, booking_status: null, client_id: null,
  next_action_at: null, last_event_at: '2026-12-14T08:00:00Z', ...over,
});
const fresh: EntryState = { now: NOW, optedOut: false, enrolledKeys: [], hasActive: false };
const dl = (ebook: string, created_at = '2026-12-14T08:00:00Z', country: string | null = 'ae') => ({ ebook, country, created_at });
const links = { booking: 'https://rdv', unsubscribe: 'https://stop' };

describe('segment d’un lead', () => {
  it('prend le pays dit dans le formulaire e-book, le plus récent d’abord', () => {
    expect(countryOf(lead({ city: 'Portugal' }), [dl('tresorerie', '2026-12-01T00:00:00Z', 'pt'), dl('10-chiffres', '2026-12-10T00:00:00Z', 'hk')])).toBe('hk');
  });
  it('sinon lit la ville de la fiche, sinon le marché de la pub', () => {
    expect(countryOf(lead({ city: 'Dubaï', variant: null }))).toBe('ae');
    expect(countryOf(lead({ city: 'Lisbonne', variant: null }))).toBe('pt');
    expect(countryOf(lead({ city: null, variant: 'hk' }))).toBe('hk');
    expect(countryOf(lead({ city: 'Montréal', variant: '3' }))).toBeNull();
  });
  it('un pays « autre » du formulaire ne choisit aucun bloc de pays', () => {
    expect(countryOf(lead({ city: 'Autre pays', variant: null }), [dl('10-chiffres', '2026-12-10T00:00:00Z', 'autre')])).toBeNull();
  });
  it('lit le secteur dans le type d’établissement, sinon dans la landing d’origine', () => {
    expect(sectorOf({ kind: 'Hôtel', origin: 'restauration' })).toBe('hotel');
    expect(sectorOf({ kind: 'Autre', origin: 'restauration' })).toBe('restaurant');
    expect(sectorOf({ kind: null, origin: 'ecommerce' })).toBe('ecommerce');
    expect(sectorOf({ kind: null, origin: 'advisory' })).toBeNull();
  });
  it('un lead de la landing anglaise est anglophone', () => {
    expect(langOf({ origin: 'restauration-en' })).toBe('en');
    expect(langOf({ origin: 'restauration' })).toBe('fr');
  });
});

describe('entrée dans une séquence', () => {
  it('un téléchargement d’e-book fait entrer, avec l’accord du formulaire', () => {
    const e = entryOf('ebook-10-chiffres', lead(), [dl('10-chiffres')], fresh);
    expect(e).toMatchObject({ ok: true, consent: 'Formulaire e-book du 14/12/2026' });
  });
  it('deux e-books : le premier téléchargé décide', () => {
    const both = [dl('tresorerie', '2026-12-10T00:00:00Z'), dl('10-chiffres', '2026-12-12T00:00:00Z')];
    expect(entryOf('ebook-tresorerie', lead(), both, fresh).ok).toBe(true);
    expect(entryOf('ebook-10-chiffres', lead(), both, fresh)).toEqual({ ok: false, why: 'a d’abord téléchargé l’autre e-book' });
    expect(entryOf('ebook-10-chiffres', lead(), both, { ...fresh, enrolledKeys: ['ebook-tresorerie'] }).ok).toBe(false);
  });
  it('rien ne part vers un désinscrit, un client, un perdu, un dossier ouvert ou un rendez-vous à venir', () => {
    const d = [dl('10-chiffres')];
    expect(entryOf('ebook-10-chiffres', lead(), d, { ...fresh, optedOut: true })).toEqual({ ok: false, why: 'désinscrit' });
    expect(entryOf('ebook-10-chiffres', lead({ stage: 'gagne' }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ stage: 'perdu' }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ client_id: 'c1' }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ booking_status: 'active', booking_start: '2026-12-23T09:00:00Z' }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ email: null }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ origin: 'restauration-en' }), d, fresh).ok).toBe(false);
  });
  it('un lead déjà en échange avec l’équipe ne reçoit pas la séquence e-book', () => {
    expect(entryOf('ebook-10-chiffres', lead({ stage: 'rdv_fait' }), [dl('10-chiffres')], fresh)).toEqual({ ok: false, why: 'déjà en échange avec l’équipe' });
  });
  it('une seule séquence à la fois, et jamais deux fois la même', () => {
    expect(entryOf('ebook-10-chiffres', lead(), [dl('10-chiffres')], { ...fresh, hasActive: true }).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead(), [dl('10-chiffres')], { ...fresh, enrolledKeys: ['ebook-10-chiffres'] }).ok).toBe(false);
  });
  it('après un rendez-vous : seulement après 10 jours sans mouvement et sans action prévue', () => {
    const rdv = lead({ source: 'rdv', origin: 'restauration', stage: 'rdv_fait', last_event_at: '2026-12-05T10:00:00Z' });
    expect(entryOf('apres-rdv', rdv, [], fresh)).toMatchObject({ ok: true, consent: 'Rendez-vous fait (dernier échange le 05/12/2026)' });
    expect(entryOf('apres-rdv', { ...rdv, last_event_at: '2026-12-15T10:00:00Z' }, [], fresh).ok).toBe(false);
    expect(entryOf('apres-rdv', { ...rdv, next_action_at: '2026-12-22' }, [], fresh)).toEqual({ ok: false, why: 'prochaine action prévue par l’équipe' });
    expect(entryOf('apres-rdv', { ...rdv, next_action_at: '2026-12-10' }, [], fresh).ok).toBe(true);
    expect(entryOf('apres-rdv', { ...rdv, stage: 'rdv_pris' }, [], fresh)).toEqual({ ok: false, why: 'pas de rendez-vous fait' });
  });
});

describe('arrêt d’une séquence', () => {
  it('s’arrête au rendez-vous pris, au client, au perdu, au dossier ouvert, à la désinscription', () => {
    expect(stopReasonOf(lead(), NOW, false)).toBeNull();
    expect(stopReasonOf(lead({ booking_status: 'active', booking_start: '2026-12-23T09:00:00Z' }), NOW, false)).toBe('rdv_pris');
    expect(stopReasonOf(lead({ stage: 'gagne' }), NOW, false)).toBe('client');
    expect(stopReasonOf(lead({ stage: 'perdu' }), NOW, false)).toBe('perdu');
    expect(stopReasonOf(lead({ client_id: 'c1' }), NOW, false)).toBe('dossier');
    expect(stopReasonOf(lead(), NOW, true)).toBe('desinscrit');
    expect(stopReasonOf(null, NOW, false)).toBe('manuel');
  });
  it('un rendez-vous passé ou annulé n’arrête rien', () => {
    expect(stopReasonOf(lead({ booking_status: 'active', booking_start: '2026-12-01T09:00:00Z' }), NOW, false)).toBeNull();
    expect(stopReasonOf(lead({ booking_status: 'cancelled', booking_start: '2026-12-23T09:00:00Z' }), NOW, false)).toBeNull();
  });
});

describe('calendrier d’envoi', () => {
  it('envoie à 9 h, heure du pays du lead', () => {
    expect(nextWindow(new Date('2026-12-21T02:00:00Z'), 'ae').toISOString()).toBe('2026-12-21T05:00:00.000Z'); // 9 h à Dubaï
    expect(nextWindow(new Date('2026-12-21T00:30:00Z'), 'hk').toISOString()).toBe('2026-12-21T01:00:00.000Z'); // 9 h à Hong Kong
    expect(nextWindow(new Date('2026-12-21T02:00:00Z'), 'pt').toISOString()).toBe('2026-12-21T09:00:00.000Z'); // 9 h à Lisbonne
    expect(nextWindow(new Date('2026-12-21T02:00:00Z'), null).toISOString()).toBe('2026-12-21T08:00:00.000Z'); // 9 h à Paris
    expect(nextWindow(new Date('2026-07-06T02:00:00Z'), 'fr').toISOString()).toBe('2026-07-06T07:00:00.000Z'); // heure d'été
  });
  it('heure passée : le lendemain ; jamais le week-end', () => {
    expect(nextWindow(new Date('2026-12-21T06:00:00Z'), 'ae').toISOString()).toBe('2026-12-22T05:00:00.000Z');
    expect(nextWindow(new Date('2026-12-18T12:00:00Z'), 'fr').toISOString()).toBe('2026-12-21T08:00:00.000Z'); // vendredi midi → lundi
    expect(nextWindow(new Date('2026-12-19T03:00:00Z'), 'ae').toISOString()).toBe('2026-12-21T05:00:00.000Z'); // samedi → lundi
  });
  it('respecte le délai de chaque mail, et ne programme jamais dans le passé', () => {
    const def = SEQUENCES['ebook-10-chiffres'];
    // Téléchargé il y a longtemps : le premier mail part au prochain créneau.
    expect(sendAtFor(def, 1, new Date('2026-12-01T08:00:00Z'), 'fr', NOW)!.toISOString()).toBe('2026-12-22T08:00:00.000Z');
    // Téléchargé à l'instant : 2 jours plus tard.
    expect(sendAtFor(def, 1, NOW, 'fr', NOW)!.toISOString()).toBe('2026-12-24T08:00:00.000Z');
    // Mail 2 : 3 jours après le premier (mardi 22 → vendredi 25 à 9 h).
    expect(sendAtFor(def, 2, new Date('2026-12-22T08:00:00Z'), 'fr')!.toISOString()).toBe('2026-12-25T08:00:00.000Z');
    expect(sendAtFor(def, def.mails.length + 1, NOW, 'fr')).toBeNull();
  });
});

describe('rendu des mails', () => {
  it('chaque mail de chaque séquence rappelle le directeur financier, porte un seul bouton et un lien de désinscription', () => {
    for (const key of SEQUENCE_KEYS) {
      const def = SEQUENCES[key];
      expect(def.mails.length).toBeGreaterThanOrEqual(4);
      def.mails.forEach((m, i) => {
        for (const seg of ALL_SEGMENTS) {
          const ctx = { prenom: 'Karim', ...seg };
          const r = renderMail(def, i + 1, ctx, links);
          expect(r.text).toContain(OFFER_NOTE);
          expect(r.html).toContain('directeur financier sans dashboard');
          expect(r.html.split('https://rdv').length - 1).toBe(1);
          expect(m.body(ctx).filter((b) => typeof b === 'object' && 'cta' in b)).toHaveLength(1);
          expect(r.html).toContain('href="https://stop"');
          expect(r.text).toContain('https://stop');
          expect(r.text.startsWith('Bonjour Karim,')).toBe(true);
          expect(r.subject.length).toBeGreaterThan(5);
          expect(r.preheader.length).toBeGreaterThan(10);
        }
      });
    }
  });
  it('aucun tiret long, aucun vouvoiement, aucun objet trop long', () => {
    for (const key of SEQUENCE_KEYS) expect(textProblems(SEQUENCES[key])).toEqual([]);
  });
  it('les montants suivent la devise du pays', () => {
    const def = SEQUENCES['ebook-tresorerie'];
    expect(renderMail(def, 1, { prenom: '', country: 'ae', sector: 'restaurant' }, links).subject).toBe('160 000 AED en banque, 800 AED en février');
    expect(renderMail(def, 1, { prenom: '', country: 'hk', sector: 'restaurant' }, links).subject).toContain('HKD');
    expect(renderMail(def, 1, { prenom: '', country: 'pt', sector: 'restaurant' }, links).subject).toBe('38 000 € en banque, 200 € en février');
    expect(renderMail(def, 2, { prenom: '', country: 'pt', sector: 'restaurant' }, links).text).toContain('subsídio de Natal');
    expect(renderMail(def, 2, { prenom: '', country: 'hk', sector: 'restaurant' }, links).text).toContain('Nouvel An chinois');
  });
  it('les blocs suivent le secteur', () => {
    const def = SEQUENCES['apres-rdv'];
    expect(renderMail(def, 2, { prenom: '', country: null, sector: 'hotel' }, links).text).toContain('taux d’occupation');
    expect(renderMail(def, 2, { prenom: '', country: null, sector: 'ecommerce' }, links).text).toContain('par commande');
    expect(renderMail(def, 2, { prenom: '', country: null, sector: 'restaurant' }, links).text).toContain('food cost');
    expect(renderMail(def, 2, { prenom: '', country: null, sector: null }, links).text).toContain('marge réelle');
  });
  it('sans prénom lisible, la salutation reste propre ; le texte est échappé', () => {
    expect(firstNameOf('karim BEN ALI')).toBe('Karim');
    expect(firstNameOf('  ')).toBe('');
    expect(firstNameOf('<script>')).toBe('');
    const r = renderMail(SEQUENCES['apres-rdv'], 1, { prenom: '', country: null, sector: null }, links);
    expect(r.text.startsWith('Bonjour,')).toBe(true);
    const bold = renderMail(SEQUENCES['apres-rdv'], 2, { prenom: '', country: null, sector: null }, links);
    expect(bold.html).toContain('<strong>trois points à regarder, une ligne chacun</strong>');
    expect(bold.html).not.toContain('**');
    expect(bold.text).not.toContain('**');
  });
  it('le lien vers l’autre e-book est cliquable et garde le marché du lecteur', () => {
    const r = renderMail(SEQUENCES['ebook-10-chiffres'], 5, { prenom: '', country: 'hk', sector: 'restaurant' }, links);
    expect(r.html).toContain('href="https://www.daftime-advisory-platform.com/ebook/tresorerie?m=hk&amp;utm_source=email&amp;utm_medium=sequence"');
    expect(r.text).toContain('Trésorerie à 3 mois (https://www.daftime-advisory-platform.com/ebook/tresorerie?m=hk&utm_source=email&utm_medium=sequence)');
  });
  it('le bouton mène à la landing du secteur, ouverte sur son calendrier, avec la séquence en utm', () => {
    expect(bookingUrl('ebook-tresorerie', 3, 'restaurant')).toBe('https://www.daftime-advisory-platform.com/restauration?utm_source=email&utm_medium=sequence&utm_campaign=seq-ebook-tresorerie&utm_content=mail-3#reserver');
    expect(bookingUrl('apres-rdv', 1, 'ecommerce')).toMatch(/\/consultation-ecommerce\?utm_source=email.*#reserver$/);
    expect(bookingUrl('apres-rdv', 1, null)).toContain('/restauration?');
  });
});

describe('empreinte du texte', () => {
  it('est stable, et change au moindre mot ou délai modifié', async () => {
    const def = SEQUENCES['apres-rdv'];
    const h = await contentHash(def);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(await contentHash(def)).toBe(h);
    const mails = def.mails.map((m, i) => (i === 0 ? { ...m, subject: () => 'Autre objet' } : m));
    expect(await contentHash({ ...def, mails })).not.toBe(h);
    expect(await contentHash({ ...def, mails: def.mails.map((m, i) => (i === 1 ? { ...m, delayDays: m.delayDays + 1 } : m)) })).not.toBe(h);
    expect(await contentHash(SEQUENCES['ebook-10-chiffres'])).not.toBe(h);
  });
});
