import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sequenceStats, share } from './sequenceStats';
import { SEQUENCES } from '../../../supabase/functions/_shared/mailSequenceContent';
import { SEQUENCE_KEYS, bookingUrl } from '../../../supabase/functions/_shared/mailSequences';

const T = '2026-12-22T09:00:00Z';
const send = (enrollment_id: string, step: number, over: Record<string, string | null> = {}) => ({
  enrollment_id, sequence_key: 'ebook-10-chiffres' as const, step, status: 'envoye' as const,
  delivered_at: T, opened_at: null, clicked_at: null, bounced_at: null, booked_at: null, ...over,
});
const enrollment = (id: string, over: Record<string, unknown> = {}) => ({
  id, sequence_key: 'ebook-10-chiffres' as const, status: 'active' as const, stop_reason: null, step: 1, ...over,
});

describe('sequenceStats', () => {
  it('rend des zéros et une ligne par mail quand rien n’est parti', () => {
    const s = sequenceStats('ebook-10-chiffres', 8, [], []);
    expect(s).toMatchObject({ active: 0, entered: 0, sent: 0, opened: 0, clicked: 0, booked: 0, bookedFromMail: 0, optouts: 0 });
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

  it('rattache un rendez-vous au mail dont le lien a servi, sans le compter deux fois', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [
      enrollment('a', { status: 'arretee', stop_reason: 'rdv_pris', step: 2 }), // a réservé depuis le mail 2
      enrollment('b', { status: 'arretee', stop_reason: 'rdv_pris', step: 1 }), // a réservé autrement (appel)
      enrollment('c', { status: 'terminee', step: 3 }),                          // a réservé depuis le mail 3, séquence finie
      enrollment('d'),
    ], [
      send('a', 1), send('a', 2, { clicked_at: T, booked_at: T }),
      send('b', 1),
      send('c', 1), send('c', 2), send('c', 3, { booked_at: T }),
      send('d', 1),
    ]);
    expect(s.booked).toBe(3);
    expect(s.bookedFromMail).toBe(2);
    expect(s.mails.map((m) => m.booked)).toEqual([0, 1, 1]);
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
  it('séquence e-book : un lead resté dans sa séquence après son rendez-vous compte parmi les rendez-vous', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [
      enrollment('a', { lead: { stage: 'rdv_pris' } }),  // rendez-vous pris, séquence toujours en cours
      enrollment('b', { lead: { stage: 'rdv_fait' } }),
      enrollment('c', { status: 'arretee', stop_reason: 'suite', lead: { stage: 'diagnostic' } }),
      enrollment('d', { lead: { stage: 'nouveau' } }),
      enrollment('e', { status: 'arretee', stop_reason: 'perdu', lead: { stage: 'perdu' } }),
    ], []);
    expect(s.booked).toBe(3);
    expect(s.active).toBe(3);
  });
  it('séquence « après rendez-vous » : l’étape de la fiche ne compte pas, seul un nouveau rendez-vous compte', () => {
    const s = sequenceStats('apres-rdv', 4, [
      { ...enrollment('a', { lead: { stage: 'rdv_fait' } }), sequence_key: 'apres-rdv' as const },
      { ...enrollment('b', { status: 'arretee', stop_reason: 'rdv_pris', lead: { stage: 'rdv_fait' } }), sequence_key: 'apres-rdv' as const },
    ], []);
    expect(s.booked).toBe(1);
  });
});
