import { describe, expect, it } from 'vitest';
import { emailDraft, money, type ProspectRow } from '../../../supabase/functions/_shared/prospects';
import {
  adjustedLines, awaitsSending, breakEvenOf, correctionsOf, draftEmail, draftOf, hasOtherDetail, unreadableKeys, inProgress, outgoingMail, paperChannel, paperGroups, paperRound, parseAmount, pilotActuals, placeLabel, reasonText, requestOf,
  subViewCounts, subViewOf, toHandle, toValidate,
} from './prospectionView';

const URL = 'https://exemple.test/analyse/jeton';

/** Le Comptoir, fiche fictive du brouillon de campagne : point mort entre 75 et 100 couverts par jour. */
function fiche(over: Partial<ProspectRow> = {}): ProspectRow {
  return {
    id: 'p1', created_at: '2027-01-01T08:00:00Z', updated_at: '2027-01-01T08:00:00Z', token: 'comptoirlisbonnedemo0000000000000001', batch: 'pilote-lisbonne',
    market: 'pt', city: 'Lisbonne', language: 'fr', restaurant: 'Le Comptoir', owner_name: 'Marc Delmas', owner_first_name: 'Marc', email: 'marc.delmas@example.com',
    email_kind: 'patron', phone: null, website: null, address: null, district: 'Príncipe Real',
    facts: [{ label: 'Horaires', value: 'Ouvert 6 jours sur 7', source: 'fiche Google' }],
    hypotheses: { currency: 'EUR', ticket: 32, openDays: 26, foodCostPct: 30, staff: 34000, rent: 8000, otherFixed: 8700 },
    sources: { ticket: { kind: 'vu', note: 'ta carte' }, openDays: { kind: 'vu', note: 'tes horaires' }, foodCostPct: { kind: 'repere' }, staff: { kind: 'suppose' }, rent: { kind: 'suppose' }, otherFixed: { kind: 'suppose' } },
    email_subject: null, email_body: null, status: 'a_valider', validated_at: null, validated_by: null, sent_at: null, followup_count: 0, last_email_at: null,
    expires_at: null, paper_given_at: null, opened_at: null, adjusted: null, adjusted_at: null, booking_clicked_at: null, callback_requested_at: null,
    callback_phone: null, deposit_at: null, pdf_requested_at: null, pdf_email: null, replied_at: null, unsubscribed_at: null, handled_at: null, handled_by: null, lead_id: null, notes: null,
    ...over,
  };
}

describe('vues de l’onglet', () => {
  const rows = [
    fiche({ id: 'a', restaurant: 'Zinc', batch: 'pilote-lisbonne' }),
    fiche({ id: 'b', restaurant: 'Abri', batch: 'pilote-dubai', market: 'ae', city: 'Dubaï' }),
    fiche({ id: 'c', status: 'valide', validated_at: '2027-01-02T09:00:00Z', district: 'Alfama' }),
    fiche({ id: 'd', status: 'envoye', sent_at: '2027-01-03T09:00:00Z', opened_at: '2027-01-04T09:00:00Z', district: 'Alfama', restaurant: 'Abri du port' }),
    fiche({ id: 'e', status: 'envoye', sent_at: '2027-01-03T09:00:00Z', callback_requested_at: '2027-01-05T09:00:00Z' }),
    fiche({ id: 'f', status: 'envoye', sent_at: '2027-01-03T09:00:00Z', deposit_at: '2027-01-04T09:00:00Z', callback_requested_at: '2027-01-04T10:00:00Z' }),
    fiche({ id: 'g', status: 'envoye', sent_at: '2027-01-03T09:00:00Z', deposit_at: '2027-01-04T09:00:00Z', handled_at: '2027-01-05T09:00:00Z', market: 'hk', city: 'Hong Kong' }),
    fiche({ id: 'h', status: 'ecarte' }),
  ];

  it('range chaque fiche dans une seule liste de travail', () => {
    expect(toValidate(rows).map((p) => p.id)).toEqual(['b', 'a']);            // par lot, puis par nom
    expect(inProgress(rows).map((p) => p.id)).toEqual(['g', 'd', 'c']);       // dernier mouvement en premier
    expect(toHandle(rows).map((p) => p.id)).toEqual(['f', 'e']);              // la demande la plus ancienne en premier
  });

  it('donne sous chaque onglet le nombre de lignes de sa liste', () => {
    expect(subViewCounts(rows)).toEqual({ recherche: 0, 'a-valider': 2, 'en-cours': 3, 'a-traiter': 2, tournee: 5, resultats: 8 });
    expect(subViewCounts(rows, 3).recherche).toBe(3);
  });

  it('prépare la tournée d’une ville par quartier puis par restaurant, fiches validées ou envoyées seulement', () => {
    expect(paperRound(rows, 'pt').map((p) => p.id)).toEqual(['d', 'c', 'e', 'f']);
    expect(paperRound(rows, 'hk').map((p) => p.id)).toEqual(['g']);
    expect(paperRound(rows, 'ae')).toEqual([]);
  });

  it('sépare dans la tournée les fiches que seul le papier peut joindre de celles que le mail a jointes', () => {
    const sansAdresse = fiche({ id: 'i', status: 'valide', email: null, district: 'Baixa', restaurant: 'Sans adresse' });
    const adresseVide = fiche({ id: 'j', status: 'valide', email: '  ', district: 'Alfama', restaurant: 'Adresse vide' });
    const g = paperGroups([...rows, sansAdresse, adresseVide], 'pt');
    expect(g.only.map((p) => p.id)).toEqual(['j', 'i']);            // par quartier, comme la tournée
    expect(g.also.map((p) => p.id)).toEqual(['d', 'c', 'e', 'f']);  // mail parti, ou à envoyer d'abord
    expect(paperChannel(sansAdresse)).toBe('papier-seul');
    expect(paperChannel(rows[3])).toBe('mail-envoye');
    expect(paperChannel(rows[2])).toBe('mail-a-envoyer');
    // Une fiche sans adresse déjà notée comme partie (saisie à la main) reste rangée avec les mails partis.
    expect(paperChannel({ email: null, sent_at: '2027-01-03T09:00:00Z' })).toBe('mail-envoye');
    // Les deux listes font la tournée entière, sans doublon.
    expect(g.only.length + g.also.length).toBe(paperRound([...rows, sansAdresse, adresseVide], 'pt').length);
  });

  it('dit la demande du patron et sa date', () => {
    expect(requestOf(rows[4])).toEqual({ label: 'Rappel demandé', at: '2027-01-05T09:00:00Z' });
    expect(requestOf(rows[5])).toEqual({ label: 'Rappel demandé et Z déposé', at: '2027-01-04T10:00:00Z' });
    expect(requestOf(rows[6]).label).toBe('Z déposé');
  });

  it('compte le réalisé du pilote sur les fiches parties', () => {
    expect(pilotActuals(rows)).toEqual({ sent: 4, opened: 1, adjusted: 0, converted: 2 });
    expect(pilotActuals([fiche()])).toEqual({ sent: 0, opened: 0, adjusted: 0, converted: 0 });
    // Une analyse remise en main propre compte comme partie ; ajuster, c'est aussi avoir ouvert.
    expect(pilotActuals([fiche({ status: 'valide', paper_given_at: '2027-01-03T15:00:00Z', adjusted_at: '2027-01-04T09:00:00Z', adjusted: { covers: 80 } })]))
      .toEqual({ sent: 1, opened: 1, adjusted: 1, converted: 0 });
  });

  it('lit la vue demandée dans l’adresse, « à valider » par défaut', () => {
    expect(subViewOf('a-traiter')).toBe('a-traiter');
    expect(subViewOf('controle')).toBe('a-valider');
    expect(subViewOf(null)).toBe('a-valider');
  });
});

describe('affichage d’une fiche', () => {
  it('nomme la ville, sans répéter le marché', () => {
    expect(placeLabel({ market: 'pt', city: 'Lisbonne' })).toBe('Portugal · Lisbonne');
    expect(placeLabel({ market: 'ae', city: 'Dubaï' })).toBe('Émirats · Dubaï');
    expect(placeLabel({ market: 'ae', city: 'Abu Dhabi' })).toBe('Émirats · Abu Dhabi');
    expect(placeLabel({ market: 'hk', city: 'Hong Kong' })).toBe('Hong Kong');
  });

  it('donne le point mort, ou ce qui empêche de le calculer', () => {
    expect(breakEvenOf(fiche())).toEqual({ ok: true, text: 'entre 75 et 100 couverts par jour', reason: null });
    const blocked = breakEvenOf(fiche({ hypotheses: { ...fiche().hypotheses, openDays: 0 } }));
    expect(blocked).toEqual({ ok: false, text: 'Hypothèse à corriger', reason: "jours d'ouverture hors de 1 à 31" });
  });

  it('recalcule avec les chiffres du patron : loyer et salaires donnés, la fourchette se referme', () => {
    const p = fiche({ adjusted: { covers: 90, rent: 8000, staff: 34000 } });
    expect(breakEvenOf(p).text).toBe('87 couverts par jour');
    expect(adjustedLines(p)).toEqual(['90 couverts par jour', `Loyer ${money(8000, 'EUR')}`, `Salaires ${money(34000, 'EUR')}`]);
  });

  it('remplace la clé d’une hypothèse par son libellé dans un refus de calcul', () => {
    expect(reasonText('hypothèse manquante ou négative : openDays')).toBe('hypothèse manquante ou négative : jours ouverts');
    expect(reasonText('ticket moyen nul')).toBe('ticket moyen nul');
  });
});

describe('brouillon d’une fiche', () => {
  it('lit un nombre saisi à la française', () => {
    expect(parseAmount('8 700')).toBe(8700);
    expect(parseAmount('30,5')).toBe(30.5);
    expect(parseAmount('')).toBeNaN();
    expect(parseAmount('abc')).toBeNaN();
  });

  it('ne voit aucune correction sur une fiche qu’on vient d’ouvrir', () => {
    const p = fiche();
    expect(correctionsOf(p, draftOf(p, URL), URL)).toEqual({});
    // Une fiche sans provenance enregistrée : « supposé » par défaut n'est pas une correction.
    const bare = fiche({ sources: {} });
    expect(correctionsOf(bare, draftOf(bare, URL), URL)).toEqual({});
  });

  it('propose le mail du module partagé, et le fait suivre les hypothèses corrigées', () => {
    const p = fiche();
    const d = draftOf(p, URL);
    expect(d.emailAuto).toBe(true);
    expect(draftEmail(p, d, URL)).toEqual(emailDraft(p, URL));
    const cheaper = { ...d, values: { ...d.values, rent: '4 000' } };
    expect(draftEmail(p, cheaper, URL)?.subject).toBe('Le Comptoir : 70 à 90 couverts par jour ?');
    const patch = correctionsOf(p, cheaper, URL);
    expect(patch).toEqual({ hypotheses: { ...p.hypotheses, rent: 4000 } });     // le mail proposé n'est pas stocké
  });

  it('garde un mail retouché à la main, même si les hypothèses changent', () => {
    const p = fiche();
    const d = { ...draftOf(p, URL), emailAuto: false, subject: 'Un mot sur Le Comptoir', body: 'Bonjour Marc,' };
    expect(draftEmail(p, { ...d, values: { ...d.values, rent: '4 000' } }, URL)).toEqual({ subject: 'Un mot sur Le Comptoir', body: 'Bonjour Marc,' });
    expect(correctionsOf(p, d, URL)).toEqual({ email_subject: 'Un mot sur Le Comptoir', email_body: 'Bonjour Marc,' });
    // Rouverte, la fiche retrouve son texte saisi, sans correction en attente.
    const saved = fiche({ email_subject: 'Un mot sur Le Comptoir', email_body: 'Bonjour Marc,' });
    expect(draftOf(saved, URL).emailAuto).toBe(false);
    expect(correctionsOf(saved, draftOf(saved, URL), URL)).toEqual({});
  });

  it('note une provenance, un fait ou un prénom corrigés', () => {
    const p = fiche();
    const d = draftOf(p, URL);
    const patch = correctionsOf(p, {
      ...d, owner_first_name: 'Marco', sources: { ...d.sources, rent: { kind: 'vu', note: 'annonce du bail' } },
      facts: [{ label: 'Horaires', value: 'Ouvert 7 jours sur 7', source: 'fiche Google' }],
    }, URL);
    expect(patch.owner_first_name).toBe('Marco');
    expect(patch.sources?.rent).toEqual({ kind: 'vu', note: 'annonce du bail' });
    expect(patch.sources?.ticket).toEqual({ kind: 'vu', note: 'ta carte' });
    expect(patch.facts).toEqual([{ label: 'Horaires', value: 'Ouvert 7 jours sur 7', source: 'fiche Google' }]);
    expect(patch.hypotheses).toBeUndefined();
  });
});

describe('envoi depuis la boîte Gmail de l’équipe', () => {
  it('attend l’envoi : fiche validée, avec une adresse, pas encore partie', () => {
    expect(awaitsSending(fiche({ status: 'valide' }))).toBe(true);
    expect(awaitsSending(fiche({ status: 'a_valider' }))).toBe(false);                                  // pas encore relue
    expect(awaitsSending(fiche({ status: 'valide', email: ' ' }))).toBe(false);                           // sans adresse : papier seulement
    expect(awaitsSending(fiche({ status: 'valide', email: null }))).toBe(false);
    expect(awaitsSending(fiche({ status: 'envoye', sent_at: '2027-01-03T09:00:00Z' }))).toBe(false);      // déjà partie
    expect(awaitsSending(fiche({ status: 'valide', paper_given_at: '2027-01-03T09:00:00Z' }))).toBe(true); // remise en papier : le mail peut encore partir
    expect(awaitsSending(fiche({ status: 'ecarte' }))).toBe(false);
  });
  it('part avec le texte figé à la validation, sinon avec le texte proposé', () => {
    const frozen = outgoingMail(fiche({ status: 'valide', email_subject: ' Objet relu ', email_body: ' Texte relu ' }), URL);
    expect(frozen).toEqual({ subject: 'Objet relu', body: 'Texte relu' });
    const proposed = outgoingMail(fiche({ status: 'valide' }), URL)!;
    expect(proposed.subject).toContain('Le Comptoir');
    expect(proposed.body).toContain(URL);
    expect(proposed.body.startsWith('Bonjour Marc,')).toBe(true);
    // Un objet relu seul garde le texte proposé.
    expect(outgoingMail(fiche({ email_subject: 'Objet relu' }), URL)).toEqual({ subject: 'Objet relu', body: proposed.body });
  });
  it('ne prépare aucun mail quand le calcul est impossible', () => {
    expect(outgoingMail(fiche({ hypotheses: { currency: 'EUR', ticket: 32, openDays: 40, foodCostPct: 30, staff: 34000, rent: 8000, otherFixed: 8700 } }), URL)).toBeNull();
  });
});

describe('brouillon d’une fiche au point mort détaillé', () => {
  const detailed = () => fiche({
    hypotheses: { currency: 'EUR', ticket: 32, openDays: 26, foodCostPct: 30, staff: 34000, rent: 8000, otherFixed: 7700, energy: 3000, admin: 2000, upkeep: 1500, marketing: 1200, paymentPct: 1.5, seats: 60, ownerPay: 4000 },
    sources: {
      ticket: { kind: 'vu', note: 'ta carte' }, openDays: { kind: 'vu', note: 'tes horaires' }, foodCostPct: { kind: 'repere' }, staff: { kind: 'suppose' }, rent: { kind: 'suppose' },
      otherFixed: { kind: 'repere', note: 'détail en page 2' }, energy: { kind: 'repere', note: '4 % des ventes' }, admin: { kind: 'repere' }, upkeep: { kind: 'repere' }, marketing: { kind: 'repere' },
      paymentPct: { kind: 'repere' }, seats: { kind: 'vu', note: 'ton site' }, ownerPay: { kind: 'repere' },
    },
  });

  it('ne voit aucune correction sur une fiche détaillée qu’on vient d’ouvrir, ni sur une ancienne', () => {
    const p = detailed();
    expect(correctionsOf(p, draftOf(p, URL), URL)).toEqual({});
    expect(hasOtherDetail(draftOf(p, URL))).toBe(true);
    // Une fiche d'avant le détail : ses chiffres facultatifs restent absents, ils ne deviennent pas des zéros.
    const old = fiche();
    const d = draftOf(old, URL);
    expect(d.values.energy).toBe('');
    expect(hasOtherDetail(d)).toBe(false);
    expect(correctionsOf(old, d, URL)).toEqual({});
  });

  it('fait suivre le total des autres charges dès qu’une ligne du détail change', () => {
    const p = detailed();
    const d = draftOf(p, URL);
    const patch = correctionsOf(p, { ...d, values: { ...d.values, energy: '3 500' } }, URL);
    expect(patch.hypotheses?.energy).toBe(3500);
    expect(patch.hypotheses?.otherFixed).toBe(8200);
  });

  it('ajoute un détail à une ancienne fiche : la somme remplace le total saisi', () => {
    const old = fiche();
    const d = draftOf(old, URL);
    const next = { ...d, values: { ...d.values, energy: '3000', admin: '2000' }, sources: { ...d.sources, energy: { kind: 'repere' as const, note: '4 % des ventes' }, admin: { kind: 'repere' as const, note: '' } } };
    const patch = correctionsOf(old, next, URL);
    expect(patch.hypotheses).toEqual({ ...old.hypotheses, energy: 3000, admin: 2000, otherFixed: 5000 });
    expect(patch.sources?.energy).toEqual({ kind: 'repere', note: '4 % des ventes' });
    expect(patch.sources?.admin).toEqual({ kind: 'repere' });
    expect(patch.sources?.upkeep).toBeUndefined();
  });

  it('retire un chiffre facultatif vidé, avec sa provenance', () => {
    const p = detailed();
    const d = draftOf(p, URL);
    const patch = correctionsOf(p, { ...d, values: { ...d.values, seats: '', ownerPay: '' } }, URL);
    expect(patch.hypotheses && 'seats' in patch.hypotheses).toBe(false);
    expect(patch.hypotheses && 'ownerPay' in patch.hypotheses).toBe(false);
    expect(patch.sources && 'seats' in patch.sources).toBe(false);
    expect(patch.sources?.energy).toEqual({ kind: 'repere', note: '4 % des ventes' });
  });

  it('signale un chiffre illisible, sans exiger le total quand le détail le calcule', () => {
    const p = detailed();
    const d = draftOf(p, URL);
    expect(unreadableKeys(d)).toEqual([]);
    expect(unreadableKeys({ ...d, values: { ...d.values, otherFixed: '' } })).toEqual([]);        // le total se calcule
    expect(unreadableKeys({ ...d, values: { ...d.values, seats: 'abc', rent: '' } })).toEqual(['rent', 'seats']);
    const old = draftOf(fiche(), URL);
    expect(unreadableKeys({ ...old, values: { ...old.values, otherFixed: '' } })).toEqual(['otherFixed']);
  });

  it('liste les chiffres de « Plus de précision » donnés par le patron', () => {
    expect(adjustedLines({ adjusted: { seats: 48, otherFixed: 5200, ownerPay: 2500 }, hypotheses: fiche().hypotheses })).toEqual([
      '48 places assises', 'Autres charges 5 200 €', 'Veut se verser 2 500 € par mois',
    ]);
    expect(adjustedLines({ adjusted: { ownerPay: 0 }, hypotheses: fiche().hypotheses })).toEqual(['Ne compte pas de rémunération pour lui']);
  });
});
