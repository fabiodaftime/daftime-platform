import { describe, expect, it } from 'vitest';
import { actionOf, gradeOf, intlDigits, revenueLabel, scoreContactOnly, scoreLead } from './ebookScore';

describe('grille de notation des leads e-books', () => {
  it('note le lead idéal 100/100, lettre A', () => {
    const r = scoreLead({ country: 'ae', role: 'proprietaire', sites: '4+', revenue: 't4', recontact: 'semaine' });
    expect(r.score).toBe(100);
    expect(r.grade).toBe('A');
  });

  it('un propriétaire qui veut être rappelé cette semaine reste un A, même petit', () => {
    const r = scoreLead({ country: 'hk', role: 'proprietaire', sites: '1', revenue: 't1', recontact: 'semaine' });
    expect(r.score).toBe(71);
    expect(r.grade).toBe('A');
  });

  it('un gérant qui veut être rappelé plus tard est un B', () => {
    const r = scoreLead({ country: 'pt', role: 'gerant', sites: '1', revenue: 't2', recontact: 'plus_tard' });
    expect(r.score).toBe(59);
    expect(r.grade).toBe('B');
  });

  it('« Non merci » n’est jamais appelé : lettre plafonnée à C', () => {
    const r = scoreLead({ country: 'ae', role: 'proprietaire', sites: '4+', revenue: 't4', recontact: 'non' });
    expect(r.score).toBe(70);
    expect(r.grade).toBe('C');
    expect(gradeOf(20, 'non')).toBe('D');
  });

  it('un curieux hors marché est un D', () => {
    const r = scoreLead({ country: 'autre', role: 'autre', sites: 'projet', revenue: 'nsp', recontact: 'non' });
    expect(r.score).toBe(17);
    expect(r.grade).toBe('D');
  });

  it('affiche la tranche de CA dans la devise du pays', () => {
    expect(revenueLabel('ae', 't2')).toBe('120 000 à 350 000 AED');
    expect(revenueLabel('hk', 't4')).toBe('Plus de 1,8 M HKD');
    expect(revenueLabel('pt', 'nsp')).toBe('Je préfère ne pas le dire');
  });

  it('met le numéro au format international pour WhatsApp', () => {
    expect(intlDigits('+971 50 123 4567', 'ae')).toBe('971501234567');
    expect(intlDigits('050 123 4567', 'ae')).toBe('971501234567');
    expect(intlDigits('00351 912 345 678', 'pt')).toBe('351912345678');
    expect(intlDigits('9123 4567', 'hk')).toBe('85291234567');
    expect(intlDigits('12', 'pt')).toBe('');
  });

  it('retire le zéro après l’indicatif', () => {
    expect(intlDigits('+971 050 123 4567', 'ae')).toBe('971501234567');
    expect(intlDigits('+33 (0)6 12 34 56 78', 'fr')).toBe('33612345678');
  });

  it('refuse un numéro vide, réduit à l’indicatif, trop court, trop long ou fait d’un seul chiffre', () => {
    expect(intlDigits('', 'ae')).toBe('');
    expect(intlDigits('+971 ', 'ae')).toBe('');
    expect(intlDigits('+351 91234', 'pt')).toBe('');
    expect(intlDigits('+852 1111 1111', 'hk')).toBe('');
    expect(intlDigits('+971 0000000', 'ae')).toBe('');
    expect(intlDigits('+971 50 123 4567 8901 2345', 'ae')).toBe('');
  });

  it('accepte un numéro d’un autre pays que celui du restaurant', () => {
    expect(intlDigits('+33 6 12 34 56 78', 'pt')).toBe('33612345678');
    expect(intlDigits('+44 7911 123456', 'autre')).toBe('447911123456');
  });
});

describe('actionOf', () => {
  it('ne programme jamais un appel sous 24 h quand le lead veut être rappelé plus tard', () => {
    expect(actionOf('A', 'plus_tard').action).toBe('Appeler sous 72 h');
    expect(actionOf('A', 'semaine').action).toBe('Appeler sous 24 h');
    expect(actionOf('C', 'non').status).toBe('À relancer par e-mail');
  });

  it('relance par WhatsApp, sans appel, un lead C qui a laissé son numéro', () => {
    const act = actionOf('C', 'non', true);
    expect(act.action).toBe('Relance par WhatsApp');
    expect(act.status).toBe('À relancer par WhatsApp');
    expect(act.callWithinDays).toBeNull();
    expect(actionOf('C', 'semaine', true).status).toBe('À relancer par WhatsApp');
  });

  it('ne change rien aux autres notes quand le numéro est connu', () => {
    expect(actionOf('A', 'semaine', true).action).toBe('Appeler sous 24 h');
    expect(actionOf('A', 'plus_tard', true).action).toBe('Appeler sous 72 h');
    expect(actionOf('B', 'plus_tard', true).action).toBe('Appeler sous 72 h');
    expect(actionOf('D', 'non', true).status).toBe('E-book seulement');
  });

  it('note C par convention un contact qui n’a pas répondu aux questions, avec les seuls points du pays', () => {
    expect(scoreContactOnly('pt')).toEqual({ score: 10, grade: 'C', detail: { pays: 10 } });
    expect(scoreContactOnly('fr').score).toBe(6);
    expect(scoreContactOnly('autre').grade).toBe('C');
  });
});
