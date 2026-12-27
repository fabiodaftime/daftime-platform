import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sequenceStats, share } from './sequenceStats';
import { SEQUENCES } from '../../../supabase/functions/_shared/mailSequenceContent';
import { BOOKED_STAGES, SEQUENCE_KEYS, bookedSince, bookingUrl } from '../../../supabase/functions/_shared/mailSequences';
import { STAGE_LABEL } from '../../../supabase/functions/_shared/ebookSheetSync';
import { STAGES } from '@/lib/leads';

const T = '2026-12-22T09:00:00Z';
/** Avant le premier mail (parti à T) et après lui. */
const BEFORE = '2026-12-22T00:15:00Z', AFTER = '2026-12-23T10:00:00Z';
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
      enrollment('a', { status: 'arretee', stop_reason: 'rdv_pris', step: 2, ended_at: AFTER }), // a réservé depuis le mail 2
      enrollment('b', { status: 'arretee', stop_reason: 'rdv_pris', step: 1, ended_at: AFTER }), // a réservé autrement (appel), après le mail 1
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
    expect(s.bookedBefore).toBe(0);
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

describe('rendez-vous d’une séquence : seulement ceux pris après un mail', () => {
  it('séquence e-book : un lead resté dans sa séquence compte si son rendez-vous vient après son premier mail', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [
      enrollment('a', { lead: { stage: 'rdv_pris' }, rdv_at: AFTER }),  // rendez-vous pris après le mail 1, séquence toujours en cours
      enrollment('b', { lead: { stage: 'rdv_fait' }, rdv_at: AFTER }),
      enrollment('c', { status: 'arretee', stop_reason: 'suite', lead: { stage: 'diagnostic' }, rdv_at: AFTER, ended_at: AFTER }),
      enrollment('d', { lead: { stage: 'nouveau' } }),
      enrollment('e', { status: 'arretee', stop_reason: 'perdu', lead: { stage: 'perdu' } }),
    ], [send('a', 1), send('b', 1), send('c', 1), send('d', 1)]);
    expect(s).toMatchObject({ booked: 3, bookedBefore: 0, active: 3 });
  });

  it('le cas du 27 déc. 2026 : rendez-vous obtenus au téléphone avant le premier mail, dits à part et non comptés', () => {
    const s = sequenceStats('ebook-10-chiffres', 8, [
      enrollment('hakim', { lead: { stage: 'rdv_pris' }, rdv_at: BEFORE }),               // étape posée par le Sheet à 0 h 15, mail parti à 9 h
      enrollment('julien', { step: 0, lead: { stage: 'rdv_pris' }, rdv_at: BEFORE }),     // aucun mail encore parti
      enrollment('sans-date', { lead: { stage: 'rdv_fait' }, rdv_at: null }),             // l'historique ne date pas le rendez-vous
      enrollment('ancienne-fonction', { lead: { stage: 'rdv_pris' } }),                   // fonction pas encore à jour : pas de date
      enrollment('autre', { lead: { stage: 'contacte' } }),
    ], [send('hakim', 1), send('sans-date', 1), send('ancienne-fonction', 1), send('autre', 1)]);
    expect(s).toMatchObject({ booked: 0, bookedFromMail: 0, bookedBefore: 4, entered: 5 });
  });

  it('un rendez-vous venu du bouton d’un mail compte toujours, même sans date dans l’historique', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [enrollment('a', { lead: { stage: 'rdv_pris' }, rdv_at: null })], [send('a', 1, { booked_at: AFTER })]);
    expect(s).toMatchObject({ booked: 1, bookedFromMail: 1, bookedBefore: 0 });
  });

  it('compare au PREMIER mail parti, et ignore un envoi en échec', () => {
    const s = sequenceStats('ebook-10-chiffres', 3, [
      enrollment('a', { step: 2, lead: { stage: 'rdv_pris' }, rdv_at: '2026-12-24T10:00:00Z' }), // entre le mail 1 et le mail 2
      enrollment('b', { step: 0, lead: { stage: 'rdv_pris' }, rdv_at: AFTER }),                  // son seul envoi a échoué
    ], [
      send('a', 2, { sent_at: '2026-12-25T09:00:00Z' }), send('a', 1),
      { ...send('b', 1), status: 'echec' as const },
    ]);
    expect(s).toMatchObject({ booked: 1, bookedBefore: 1 });
  });

  it('séquence « après rendez-vous » : l’étape de la fiche ne compte pas, seul un nouveau rendez-vous pris après un mail compte', () => {
    const seq = { sequence_key: 'apres-rdv' as const };
    const s = sequenceStats('apres-rdv', 4, [
      { ...enrollment('a', { lead: { stage: 'rdv_fait' } }), ...seq },
      { ...enrollment('b', { status: 'arretee', stop_reason: 'rdv_pris', ended_at: AFTER, lead: { stage: 'rdv_pris' }, rdv_at: BEFORE }), ...seq },
      { ...enrollment('c', { status: 'arretee', stop_reason: 'rdv_pris', step: 0, ended_at: BEFORE, lead: { stage: 'rdv_pris' } }), ...seq }, // a réservé avant tout mail
    ], [{ ...send('a', 1), ...seq }, { ...send('b', 1), ...seq }]);
    expect(s).toMatchObject({ booked: 1, bookedBefore: 1 });
  });
});

describe('bookedSince date le rendez-vous d’après l’historique du lead', () => {
  const e = (kind: string, detail: string, created_at: string) => ({ kind, detail, created_at });
  it('garde la première preuve : réservation cal.com ou passage à une étape de rendez-vous', () => {
    expect(bookedSince([
      e('ebook', 'E-book « Les 10 chiffres » téléchargé', '2026-12-14T11:44:00Z'),
      e('sheet', 'Notes saisies dans le Sheet : ok appelé + rdv 14 Janvier', '2026-12-22T09:10:00Z'),
      e('etape', 'Étape : Premier contact à faire → RDV pris (statut « RDV pris » dans le Sheet)', '2026-12-22T09:38:00Z'),
      e('etape', 'Étape : RDV pris → RDV fait', '2027-01-14T16:00:00Z'),
    ])).toBe('2026-12-22T09:38:00Z');
    expect(bookedSince([e('rdv_deplace', 'Rendez-vous déplacé', '2026-12-20T10:00:00Z'), e('rdv_pris', 'Rendez-vous pris : …', '2026-12-18T10:00:00Z')])).toBe('2026-12-18T10:00:00Z');
    expect(bookedSince([e('etape', 'Étape : → Gagné (paiement Stripe)', '2026-12-30T10:00:00Z')])).toBe('2026-12-30T10:00:00Z');
  });
  it('ne prend pas un recul, un autre mouvement ni une note pour un rendez-vous', () => {
    expect(bookedSince([
      e('etape', 'Étape : Proposition → Contacté, à relancer', '2026-12-22T09:38:00Z'),
      e('etape', 'Étape : Premier contact à faire → Contacté, à relancer (premier mail déjà envoyé)', '2026-12-22T10:00:00Z'),
      e('etape', 'Étape : À contacter → Perdu (statut « Pas intéressé » dans le Sheet)', '2026-12-22T11:00:00Z'),
      e('note', 'Il veut un RDV pris en janvier → RDV pris', '2026-12-22T12:00:00Z'),
      e('rdv_annule', 'Rendez-vous annulé par le prospect', '2026-12-22T13:00:00Z'),
    ])).toBeNull();
    expect(bookedSince([])).toBeNull();
  });
  it('reconnaît le libellé de chaque étape de rendez-vous, tel que l’écrivent le suivi des leads et la synchro du Sheet', () => {
    for (const stage of BOOKED_STAGES) {
      const labels = [STAGES.find((x) => x.key === stage)!.label, STAGE_LABEL[stage as keyof typeof STAGE_LABEL]];
      for (const label of labels) expect(bookedSince([e('etape', `Étape : Premier contact à faire → ${label}`, T)])).toBe(T);
    }
    for (const x of STAGES.filter((x) => !BOOKED_STAGES.includes(x.key))) expect(bookedSince([e('etape', `Étape : RDV pris → ${x.label}`, T)])).toBeNull();
  });
});
