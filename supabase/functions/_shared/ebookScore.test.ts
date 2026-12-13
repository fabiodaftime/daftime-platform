import { describe, expect, it } from 'vitest';
import { actionOf, gradeOf, intlDigits, revenueLabel, scoreLead } from './ebookScore';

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
});

describe('actionOf', () => {
  it('ne programme jamais un appel sous 24 h quand le lead veut être rappelé plus tard', () => {
    expect(actionOf('A', 'plus_tard').action).toBe('Appeler sous 72 h');
    expect(actionOf('A', 'semaine').action).toBe('Appeler sous 24 h');
    expect(actionOf('C', 'non').status).toBe('À relancer par e-mail');
  });
});
