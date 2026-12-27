import { describe, expect, it } from 'vitest';
import { SEQUENCES } from './mailSequenceContent';
import { blockHtml, blockText, type Block } from './mailSequenceLayout';
import {
  ALL_READERS, ALL_SEGMENTS, OFFER_NOTE, SEQUENCE_KEYS, SUBJECT_MAX, amount, bookingUrl, companyOf, contentHash, countryOf, entryOf, firstNameOf, fit, langOf,
  named, nextWindow, renderMail, sectorOf, sendAtFor, stopReasonOf, textProblems, type EntryState, type LeadLite,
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
  it('rien ne part vers un désinscrit, un client, un perdu, un dossier ouvert ou un lead anglophone', () => {
    const d = [dl('10-chiffres')];
    expect(entryOf('ebook-10-chiffres', lead(), d, { ...fresh, optedOut: true })).toEqual({ ok: false, why: 'désinscrit' });
    expect(entryOf('ebook-10-chiffres', lead({ stage: 'gagne' }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ stage: 'perdu' }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ client_id: 'c1' }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ email: null }), d, fresh).ok).toBe(false);
    expect(entryOf('ebook-10-chiffres', lead({ origin: 'restauration-en' }), d, fresh).ok).toBe(false);
  });
  it('un rendez-vous pris ou à venir n’empêche pas d’entrer dans la séquence e-book', () => {
    const d = [dl('10-chiffres')];
    expect(entryOf('ebook-10-chiffres', lead({ stage: 'rdv_pris' }), d, fresh).ok).toBe(true);
    expect(entryOf('ebook-10-chiffres', lead({ stage: 'contacte' }), d, fresh).ok).toBe(true);   // contacté par l'équipe : il y entre quand même
    expect(entryOf('ebook-10-chiffres', lead({ stage: 'rdv_pris', booking_status: 'active', booking_start: '2026-12-23T09:00:00Z' }), d, fresh).ok).toBe(true);
  });
  it('un lead dont le rendez-vous a déjà eu lieu n’entre pas dans la séquence e-book', () => {
    for (const stage of ['rdv_fait', 'diagnostic', 'proposition']) {
      expect(entryOf('ebook-10-chiffres', lead({ stage }), [dl('10-chiffres')], fresh)).toEqual({ ok: false, why: 'déjà en échange avec l’équipe' });
    }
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
    expect(entryOf('apres-rdv', { ...rdv, booking_status: 'active', booking_start: '2026-12-23T09:00:00Z' }, [], fresh)).toEqual({ ok: false, why: 'rendez-vous à venir' });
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
  it('séquence e-book : un rendez-vous pris, puis fait, ne l’arrête pas ; la suite de l’échange, si', () => {
    const k = 'ebook-10-chiffres';
    expect(stopReasonOf(lead({ booking_status: 'active', booking_start: '2026-12-23T09:00:00Z' }), NOW, false, k)).toBeNull();
    expect(stopReasonOf(lead({ stage: 'rdv_pris', booking_status: 'active', booking_start: '2026-12-23T09:00:00Z' }), NOW, false, k)).toBeNull();
    expect(stopReasonOf(lead({ stage: 'contacte' }), NOW, false, k)).toBeNull();   // contacté, à relancer : il reste dans sa séquence
    expect(stopReasonOf(lead({ stage: 'rdv_fait' }), NOW, false, 'ebook-tresorerie')).toBeNull();
    expect(stopReasonOf(lead({ stage: 'diagnostic' }), NOW, false, k)).toBe('suite');
    expect(stopReasonOf(lead({ stage: 'proposition' }), NOW, false, k)).toBe('suite');
    expect(stopReasonOf(lead({ stage: 'gagne' }), NOW, false, k)).toBe('client');
    expect(stopReasonOf(lead({ stage: 'perdu' }), NOW, false, k)).toBe('perdu');
    expect(stopReasonOf(lead({ stage: 'rdv_fait', client_id: 'c1' }), NOW, false, k)).toBe('dossier');
    expect(stopReasonOf(lead({ stage: 'rdv_pris' }), NOW, true, k)).toBe('desinscrit');
  });
  it('séquence « après rendez-vous » : un nouveau rendez-vous l’arrête, le diagnostic ou la proposition non', () => {
    expect(stopReasonOf(lead({ stage: 'rdv_fait', booking_status: 'active', booking_start: '2026-12-23T09:00:00Z' }), NOW, false, 'apres-rdv')).toBe('rdv_pris');
    expect(stopReasonOf(lead({ stage: 'diagnostic' }), NOW, false, 'apres-rdv')).toBeNull();
    expect(stopReasonOf(lead({ stage: 'proposition' }), NOW, false, 'apres-rdv')).toBeNull();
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
  it('compte le délai en jours depuis le jour du mail précédent, pas depuis son heure réelle d’envoi', () => {
    const def = SEQUENCES['ebook-10-chiffres'];
    // Le passage horaire envoie à 9 h 05 : le mail 2 part quand même le vendredi à 9 h, pas le lundi suivant.
    const sent = new Date('2026-12-22T09:05:03Z');
    expect(sendAtFor(def, 2, sent, 'pt', sent)!.toISOString()).toBe('2026-12-25T09:00:00.000Z');
    expect(sendAtFor(def, 2, new Date('2026-12-22T01:05:03Z'), 'hk')!.toISOString()).toBe('2026-12-25T01:00:00.000Z');
    // Envoi rattrapé plus tard dans la journée : même jour d'arrivée.
    expect(sendAtFor(def, 2, new Date('2026-12-22T14:05:00Z'), 'pt')!.toISOString()).toBe('2026-12-25T09:00:00.000Z');
    // Le jour dû tombe un week-end : lundi. Jeudi 24 + 3 jours = dimanche 27.
    expect(sendAtFor(def, 2, new Date('2026-12-24T09:05:03Z'), 'pt')!.toISOString()).toBe('2026-12-28T09:00:00.000Z');
    // Changement d'heure entre les deux mails (dimanche 28 mars 2027) : toujours 9 h, heure du lead.
    expect(sendAtFor(def, 2, new Date('2027-03-26T08:05:03Z'), 'fr')!.toISOString()).toBe('2027-03-29T07:00:00.000Z');
    // Les cinq premiers mails tiennent en 20 jours (2 + 3 + 4 + 5 + 7, week-ends compris), pas en 28.
    let at = sent;
    for (let step = 2; step <= 5; step++) at = new Date(sendAtFor(def, step, at, 'pt', at)!.getTime() + 5 * 60_000);
    expect(at.toISOString()).toBe('2027-01-11T09:05:00.000Z');
    // Un moteur arrêté plusieurs jours ne programme jamais dans le passé.
    expect(sendAtFor(def, 2, sent, 'pt', new Date('2027-01-06T10:00:00Z'))!.toISOString()).toBe('2027-01-07T09:00:00.000Z');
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
    expect(bold.html).toContain('<strong style="font-weight:600">trois points à regarder, une ligne chacun</strong>');
    expect(bold.html).not.toContain('**');
    expect(bold.text).not.toContain('**');
  });
  it('le lien vers l’autre e-book est cliquable et garde le marché du lecteur', () => {
    const r = renderMail(SEQUENCES['ebook-10-chiffres'], 5, { prenom: '', country: 'hk', sector: 'restaurant' }, links);
    expect(r.html).toContain('href="https://www.daftime-advisory-platform.com/ebook/tresorerie?m=hk&amp;utm_source=email&amp;utm_medium=sequence"');
    expect(r.text).toContain('Trésorerie à 3 mois (https://www.daftime-advisory-platform.com/ebook/tresorerie?m=hk&utm_source=email&utm_medium=sequence)');
  });
  it('l’objet est personnel sans être racoleur : prénom ou nom de l’établissement, jamais plus de 70 caractères', () => {
    const dix = SEQUENCES['ebook-10-chiffres'], rdv = SEQUENCES['apres-rdv'];
    const karim = { prenom: 'Karim', country: 'ae' as const, sector: 'restaurant' as const };
    expect(renderMail(dix, 1, karim, links).subject).toBe('Karim, si tu ne suis qu’un chiffre cette semaine');
    expect(renderMail(dix, 1, { ...karim, prenom: '' }, links).subject).toBe('Si tu ne suis qu’un chiffre cette semaine');
    expect(renderMail(dix, 2, { ...karim, company: 'Le Comptoir' }, links).subject).toBe('Le Comptoir : combien de couverts avant le premier euro ?');
    expect(renderMail(dix, 2, karim, links).subject).toBe('Karim, combien de couverts avant ton premier euro ?');
    // Un nom trop long pour l'objet : on revient à la version au prénom.
    expect(renderMail(dix, 2, { ...karim, company: 'Brasserie du Grand Marché Central' }, links).subject).toBe('Karim, combien de couverts avant ton premier euro ?');
    expect(renderMail(rdv, 4, karim, links).subject).toBe('Je clos ton dossier, Karim ?');
    expect(renderMail(rdv, 4, { ...karim, prenom: '' }, links).subject).toBe('Je clos ton dossier ?');
    for (const key of SEQUENCE_KEYS) SEQUENCES[key].mails.forEach((_, i) => {
      for (const ctx of ALL_READERS) {
        const subject = renderMail(SEQUENCES[key], i + 1, { ...ctx, prenom: ctx.prenom && 'Jean-Christophe', company: ctx.company && 'La Table du Vieux Port de Dubaï' }, links).subject;
        expect(subject.length).toBeLessThanOrEqual(SUBJECT_MAX);
        expect(subject).not.toMatch(/!|\b(gratuit|urgent|offre)\b/i);
        expect(subject).not.toMatch(/^[a-zàâéèêç]/);
      }
    });
  });
  it('le nom de l’établissement n’entre dans un mail que s’il est propre', () => {
    expect(companyOf('  Le   Comptoir ')).toBe('Le Comptoir');
    for (const bad of [null, '', 'x', 'N/A', 'restaurant', 'test', '12345', '<b>Chez moi</b>', 'https://resto.com', 'Un nom d’établissement beaucoup trop long pour un objet']) expect(companyOf(bad)).toBe('');
    expect(fit('a'.repeat(71), 'court')).toBe('court');
    expect(named({ prenom: 'Karim', country: null, sector: null }, 'Ton lundi')).toBe('Karim, ton lundi');
    expect(named({ prenom: '', country: null, sector: null }, 'Ton lundi')).toBe('Ton lundi');
    const sale = renderMail(SEQUENCES['ebook-10-chiffres'], 1, { prenom: 'Karim', country: null, sector: null, company: '<b>x</b>' }, links);
    expect(sale.html).not.toContain('<b>');
    expect(sale.text).toContain('Fais le calcul sur ta dernière semaine complète');
    expect(renderMail(SEQUENCES['ebook-10-chiffres'], 1, { prenom: 'Karim', country: null, sector: null, company: 'Le Comptoir' }, links).text).toContain('Fais le calcul pour Le Comptoir');
  });
  it('chaque mail porte un titre, une étiquette numérotée et au moins un schéma ou un encadré', () => {
    for (const key of SEQUENCE_KEYS) {
      const def = SEQUENCES[key];
      def.mails.forEach((m, i) => {
        for (const seg of ALL_SEGMENTS) {
          const ctx = { prenom: 'Karim', ...seg };
          const r = renderMail(def, i + 1, ctx, links);
          expect(r.html).toContain(`${def.kicker} · ${i + 1}/${def.mails.length}`);
          expect(m.title(ctx)[0].length).toBeGreaterThan(3);
          expect(r.text).toContain(m.title(ctx)[0]);
          expect(m.body(ctx).some((b) => typeof b === 'object' && !('cta' in b) && !('list' in b))).toBe(true);
          // Rien qu'une messagerie retire ou bloque : ni script, ni SVG, une seule image (le logo).
          expect(r.html).not.toMatch(/<script|<svg|<iframe|<form/i);
          expect(r.html.match(/<img /g)).toHaveLength(1);
        }
      });
    }
  });
  it('un schéma se lit aussi en texte : chaque valeur dessinée est écrite', () => {
    const barres: Block = { barres: { title: 'Repères', rows: [{ label: 'Food cost', value: '28 à 32 %', pct: 32 }, { label: 'Plein', value: '100 %', pct: 140, tone: 'sable' }], note: 'Rester **sous** 65 %.' } };
    expect(blockText(barres, 'b')).toEqual(['Repères :', '- Food cost : 28 à 32 %', '- Plein : 100 %', 'Rester sous 65 %.', '']);
    expect(blockHtml(barres, 'b')).toContain('width="32%"');
    expect(blockHtml(barres, 'b')).toContain('width="68%"');
    expect(blockHtml(barres, 'b')).toContain('width="100%" height="10"');
    const partage: Block = { partage: { title: 'Solde', parts: [{ label: 'Dû', pct: 59, tone: 'ciel' }, { label: 'Libre <b>', pct: 41, tone: 'sable', strong: true }] } };
    expect(blockText(partage, 'b')).toEqual(['Solde :', '- Dû : 59 %', '- Libre <b> : 41 %', '']);
    expect(blockHtml(partage, 'b')).toContain('Libre &lt;b&gt;');
    const courbe: Block = { courbe: { title: 'Solde', points: [{ level: 100 }, { level: 0, low: true, tick: '22/2' }], callout: 'Point bas : 200 €', legend: ['Au-dessus', 'Sous le seuil'] } };
    expect(blockText(courbe, 'b')).toEqual(['Solde : Point bas : 200 €', '']);
    expect(blockHtml(courbe, 'b')).toContain('height="112"');
    expect(blockHtml(courbe, 'b')).toContain('height="2"');
    expect(blockText({ etapes: { title: 'Calcul', items: [{ title: 'Un', text: 'premier' }, { text: 'second' }] } }, 'b')).toEqual(['Calcul :', '1. Un : premier', '2. second', '']);
    expect(blockText({ duel: { left: { label: 'À 3 mois', lines: ['Tu négocies.'] }, right: { label: 'À 3 semaines', lines: ['Tu subis.'] } } }, 'b')).toEqual(['À 3 mois : Tu négocies.', 'À 3 semaines : Tu subis.', '']);
    expect(blockText({ cta: 'Réserver', lead: 'On en parle.' }, 'https://rdv')).toEqual(['On en parle.', 'Réserver : https://rdv', '']);
    expect(blockHtml({ cta: 'Réserver' }, 'https://rdv?a=1&b=2')).toContain('href="https://rdv?a=1&amp;b=2"');
  });
  it('le graphique de trésorerie reprend l’exemple de l’e-book : quatre semaines sous le seuil, point bas le 22 février', () => {
    const body = SEQUENCES['ebook-tresorerie'].mails[0].body({ prenom: 'Karim', country: 'pt', sector: 'restaurant' });
    const courbe = body.find((b): b is Extract<Block, { courbe: unknown }> => typeof b === 'object' && 'courbe' in b)!.courbe;
    expect(courbe.points).toHaveLength(13);
    expect(courbe.points.filter((p) => p.low)).toHaveLength(4);
    expect(courbe.callout).toBe('Point bas : 200 €, le 22 février');
    const partage = SEQUENCES['ebook-tresorerie'].mails[1].body({ prenom: '', country: null, sector: null })
      .find((b): b is Extract<Block, { partage: unknown }> => typeof b === 'object' && 'partage' in b)!.partage;
    expect(partage.parts.reduce((n, x) => n + x.pct, 0)).toBe(100);
    expect(partage.parts.filter((x) => !x.strong).reduce((n, x) => n + x.pct, 0)).toBe(59);
  });
  it('séquences e-book : cinq mails sur trois semaines, puis un par mois ; seul le dernier dit « dernier mail »', () => {
    for (const key of ['ebook-10-chiffres', 'ebook-tresorerie'] as const) {
      const def = SEQUENCES[key];
      expect(def.mails.map((m) => m.delayDays)).toEqual([2, 3, 4, 5, 7, 30, 30, 30]);
      const texts = def.mails.map((_, i) => renderMail(def, i + 1, { prenom: 'Karim', country: 'fr', sector: 'restaurant' }, links));
      // Le mail 5 annonce le changement de rythme et ne promet plus de s'arrêter.
      expect(texts[4].subject).toBe('Karim, je passe à un mail par mois');
      expect(texts[4].text).toContain('un mail par mois, trois fois');
      texts.slice(0, 7).forEach((r) => expect(`${r.subject} ${r.preheader} ${r.text}`).not.toMatch(/dernier mail|je te laisse tranquille|ne t’écrirai plus/i));
      expect(texts[7].text).toContain('C’est mon dernier mail');
      expect(texts[7].text).toContain('Je ne t’écrirai plus à ce sujet');
      // Un mail qui part des mois plus tard ne parle pas comme une relance du téléchargement.
      texts.slice(5).forEach((r) => expect(r.text).not.toMatch(/Tu as téléchargé «/));
    }
    // Après un rendez-vous : inchangée, elle se clôt au quatrième mail.
    expect(SEQUENCES['apres-rdv'].mails.map((m) => m.delayDays)).toEqual([0, 5, 7, 10]);
  });
  it('les montants des e-books suivent la devise du lecteur, et un calcul posé reste juste dans chaque devise', () => {
    const ctx = (country: 'ae' | 'hk' | 'pt' | null) => ({ prenom: '', country, sector: 'restaurant' as const });
    expect(amount(ctx('pt'), 6000, true)).toBe('+ 6 000 €');
    expect(amount(ctx('ae'), -2100, true)).toBe('− 8 820 AED');
    expect(amount(ctx('hk'), 2000)).toBe('18 000 HKD');
    expect(amount(ctx(null), -80)).toBe('− 80 €');
    const num = (v: string) => Number(v.replace(/[^\d−]/g, '').replace('−', '-'));
    for (const country of ['ae', 'hk', 'pt', null] as const) {
      for (const [key, step] of [['ebook-tresorerie', 6], ['ebook-10-chiffres', 6]] as const) {
        const calcul = SEQUENCES[key].mails[step - 1].body(ctx(country))
          .find((b): b is Extract<Block, { calcul: unknown }> => typeof b === 'object' && 'calcul' in b)!.calcul;
        // Lignes signées : leur somme est le total. Lignes de retrait : la première moins les autres.
        const values = calcul.rows.map((r) => num(r.value));
        expect(values.reduce((a, b) => a + b, 0)).toBe(num(calcul.total.value));
      }
    }
    const calcul: Block = { calcul: { title: 'Un mois', rows: [{ label: 'Résultat', value: '+ 6 000 €' }, { label: 'Four <b>', value: '− 4 800 €' }], total: { label: 'Variation', value: '+ 1 200 €' }, note: 'À **suivre**.' } };
    expect(blockText(calcul, 'b')).toEqual(['Un mois :', '- Résultat : + 6 000 €', '- Four <b> : − 4 800 €', '= Variation : + 1 200 €', 'À suivre.', '']);
    expect(blockHtml(calcul, 'b')).toContain('Four &lt;b&gt;');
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
    // Le titre du bandeau et l'étiquette font partie du texte approuvé.
    expect(await contentHash({ ...def, mails: def.mails.map((m, i) => (i === 2 ? { ...m, title: () => ['Autre titre'] as [string] } : m)) })).not.toBe(h);
    expect(await contentHash({ ...def, kicker: 'Autre étiquette' })).not.toBe(h);
  });
});
