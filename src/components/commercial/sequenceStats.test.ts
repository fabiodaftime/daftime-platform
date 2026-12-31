import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sequenceStats, share } from './sequenceStats';
import { SEQUENCES } from '../../../supabase/functions/_shared/mailSequenceContent';
import { SEQUENCE_KEYS, bookingUrl } from '../../../supabase/functions/_shared/mailSequences';

const T = '2026-12-22T09:00:00Z';
/** Après le premier mail (parti à T). */
const AFTER = '2026-12-23T10:00:00Z';
const send = (enrollment_id: string, step: number, over: Record<string, string | null> = {}) => ({
  enrollment_id, sequence_key: 'ebook-10-chiffres' as const, step, status: 'envoye' as const,
  sent_at: T, delivered_at: T, opened_at: null, clicked_at: null, bounced_at: null, booked_at: null, ...over,
});
const enrollment = (id: string, over: Record<string, unknown> = {}) => ({
  id, sequence_key: 'ebook-10-chiffres' as const, status: 'active' as const, stop_reason: null, step: 1, ...over,
});

describe('sequenceStats', () => {
  it('rend des zéros et une ligne par mail quand rien n’est parti', () => {
    const s = sequenceStats('ebook-10-chiffres', 8, [], []);
    expect(s).toMatchObject({ active: 0, entered: 0, sent: 0, opened: 0, clicked: 0, booked: 0, bookedElsewhere: 0, optouts: 0 });
    expect(s.mails.map((m) => m.step)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(s.mails.every((m) => m.sent === 0 && m.booked === 0)).toBe(true);
  });

  it('compte chaque mail à part et ignore les autres séquences et les envois en échec', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [enrollment('a', { step: 2 }), enrollment('b')], [
      send('a', 1, { opened_at: T, clicked_at: T }),
      send('a', 2, { opened_at: T }),
      send('b', 1),
      { ...send('b', 2), status: 'echec' as const },
      { ...send('z', 1, { opened_at: T }), sequence_key: 'apres-rdv' as const },
    ]);
    expect(s).toMatchObject({ active: 2, entered: 2, sent: 3, opened: 2, clicked: 1 });
    expect(s.mails[0]).toMatchObject({ step: 1, sent: 2, opened: 1, clicked: 1 });
    expect(s.mails[1]).toMatchObject({ step: 2, sent: 1, opened: 1, clicked: 0 });
    expect(s.mails[2]).toMatchObject({ step: 3, sent: 0 });
  });

  it('ne compte que les rendez-vous réservés depuis le bouton d’un mail, une fois par lead', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [
      enrollment('a', { status: 'arretee', stop_reason: 'suite', step: 2, lead: { stage: 'diagnostic' } }), // a réservé depuis le mail 2
      enrollment('b', { step: 1, lead: { stage: 'rdv_pris' } }),                  // rendez-vous obtenu par un appel, après le mail 1
      enrollment('c', { status: 'terminee', step: 3, lead: { stage: 'rdv_fait' } }), // a réservé depuis le mail 3, séquence finie
      enrollment('d'),
      enrollment('e', { step: 2, lead: { stage: 'rdv_pris' } }),                  // a réservé deux fois, depuis deux mails
    ], [
      send('a', 1), send('a', 2, { clicked_at: T, booked_at: T }),
      send('b', 1),
      send('c', 1), send('c', 2), send('c', 3, { booked_at: T }),
      send('d', 1),
      send('e', 1, { booked_at: T }), send('e', 2, { booked_at: AFTER }),
    ]);
    expect(s.booked).toBe(3);
    expect(s.bookedElsewhere).toBe(1);
    expect(s.mails.map((m) => m.booked)).toEqual([1, 2, 1]);
  });

  it('range une désinscription ou un signalement sous le dernier mail reçu', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [
      enrollment('a', { status: 'arretee', stop_reason: 'desinscrit', step: 2 }),
      enrollment('b', { status: 'arretee', stop_reason: 'signalement', step: 2 }),
      enrollment('c', { status: 'arretee', stop_reason: 'adresse_invalide', step: 1 }),
    ], [send('a', 1), send('a', 2), send('b', 1), send('b', 2), send('c', 1, { bounced_at: T })]);
    expect(s.optouts).toBe(2);
    expect(s.mails.map((m) => m.optouts)).toEqual([0, 2, 0]);
    expect(s.bounced).toBe(1);
    expect(s.mails[0].bounced).toBe(1);
  });

  it('compte à part les mails ouverts seulement par un relais, sans les ajouter aux ouverts', () => {
    const s = sequenceStats('ebook-10-chiffres', 2, [enrollment('a', { step: 2 }), enrollment('b'), enrollment('c'), enrollment('d')], [
      send('a', 1, { proxy_opened_at: T }),                    // relais seul
      send('a', 2, { opened_at: T, proxy_opened_at: T }),      // ouvert des deux façons : un ouvert, pas un relais en plus
      send('b', 1, { opened_at: T }),
      send('c', 1, { proxy_opened_at: T }),
      send('d', 1),                                            // base pas encore migrée : pas de colonne, pas d'erreur
      { ...send('z', 1, { proxy_opened_at: T }), status: 'echec' as const },
    ]);
    expect(s).toMatchObject({ sent: 5, opened: 2, proxyOnly: 2 });
    expect(s.mails.map((m) => [m.opened, m.proxyOnly])).toEqual([[1, 2], [1, 0]]);
  });

  it('share donne un pourcentage arrondi, ou un tiret sans base', () => {
    expect(share(1, 3)).toBe('33 %');
    expect(share(0, 4)).toBe('0 %');
    expect(share(0, 0)).toBe('—');
  });
});

// lead-intake est volontairement autonome (aucun import partagé) : ces contrôles lisent son texte pour garantir
// qu'elle reconnaît bien le lien des boutons et qu'elle nomme les séquences comme l'écran.
describe('lead-intake reconnaît le mail d’origine d’un rendez-vous', () => {
  const src = readFileSync(resolve(__dirname, '../../../supabase/functions/lead-intake/index.ts'), 'utf8');

  it('connaît le nom de chaque séquence', () => {
    for (const key of SEQUENCE_KEYS) expect(src).toContain(`"${key}": ${JSON.stringify(SEQUENCES[key].name)}`);
  });

  it('lit le lien tel que le bouton des mails le construit', () => {
    const campaign = new RegExp(/const key = \/(.+?)\/\.exec\(utm\.utm_campaign/.exec(src)![1]);
    const content = new RegExp(/const step = Number\(\/(.+?)\/\.exec\(utm\.utm_content/.exec(src)![1]);
    for (const key of SEQUENCE_KEYS) {
      SEQUENCES[key].mails.forEach((_, i) => {
        const q = new URL(bookingUrl(key, i + 1, 'restaurant')).searchParams;
        expect(campaign.exec(q.get('utm_campaign')!)?.[1]).toBe(key);
        expect(Number(content.exec(q.get('utm_content')!)?.[1])).toBe(i + 1);
      });
    }
  });
});

describe('rendez-vous d’une séquence : seulement ceux réservés depuis un mail', () => {
  it('le cas du 31 déc. 2026 : rendez-vous posé par l’équipe et fiche passée à « Proposition », dits à part et non comptés', () => {
    const s = sequenceStats('ebook-10-chiffres', 8, [
      enrollment('jean-roch', { status: 'arretee', stop_reason: 'desinscrit', lead: { stage: 'rdv_pris' } }), // rendez-vous posé par Clément après le mail 1
      enrollment('farah', { status: 'arretee', stop_reason: 'suite', lead: { stage: 'proposition' } }),       // aucun rendez-vous, étape posée à la main
      enrollment('alejandro', { step: 2, lead: { stage: 'rdv_fait' } }),                                    // rendez-vous obtenu avant le premier mail
      enrollment('julien', { step: 0, lead: { stage: 'rdv_pris' } }),                                       // aucun mail encore parti
      enrollment('autre', { lead: { stage: 'contacte' } }),
      enrollment('perdu', { status: 'arretee', stop_reason: 'perdu', lead: { stage: 'perdu' } }),
    ], [send('jean-roch', 1, { opened_at: T }), send('farah', 1), send('alejandro', 1), send('alejandro', 2), send('autre', 1)]);
    expect(s).toMatchObject({ booked: 0, bookedElsewhere: 4, entered: 6, clicked: 0 });
    expect(s.mails.every((m) => m.booked === 0)).toBe(true);
  });

  it('un rendez-vous venu du bouton d’un mail compte, quelle que soit l’étape de la fiche', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [enrollment('a', { lead: { stage: 'contacte' } })], [send('a', 1, { booked_at: AFTER })]);
    expect(s).toMatchObject({ booked: 1, bookedElsewhere: 0 });
  });

  it('ignore la réservation rattachée à un envoi en échec ou à une autre séquence', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [enrollment('a'), enrollment('b')], [
      { ...send('a', 1, { booked_at: AFTER }), status: 'echec' as const },
      { ...send('b', 1, { booked_at: AFTER }), sequence_key: 'apres-rdv' as const },
    ]);
    expect(s).toMatchObject({ booked: 0, bookedElsewhere: 0 });
  });

  it('séquence « après rendez-vous » : l’étape de la fiche ne dit rien, un nouveau rendez-vous ne compte que s’il vient d’un mail', () => {
    const seq = { sequence_key: 'apres-rdv' as const };
    const s = sequenceStats('apres-rdv', 4, [
      { ...enrollment('a', { lead: { stage: 'rdv_fait' } }), ...seq },                                              // en séquence, rien de neuf
      { ...enrollment('b', { status: 'arretee', stop_reason: 'rdv_pris', lead: { stage: 'rdv_pris' } }), ...seq },   // a repris rendez-vous depuis le mail 1
      { ...enrollment('c', { status: 'arretee', stop_reason: 'rdv_pris', lead: { stage: 'rdv_pris' } }), ...seq },   // a repris rendez-vous par téléphone
    ], [{ ...send('a', 1), ...seq }, { ...send('b', 1, { booked_at: AFTER }), ...seq }, { ...send('c', 1), ...seq }]);
    expect(s).toMatchObject({ booked: 1, bookedElsewhere: 1 });
  });
});
