import { describe, expect, it } from 'vitest';
import { COUNTRY_DEFAULTS, deducedZone, profileIssues } from '../clientProfile';
import { currencyLabel, formatMoney } from '../format';

describe('profil du dossier (écran)', () => {
  it('signale la devise et le fuseau manquants, du plus grave au moins grave', () => {
    const i = profileIssues({ currency: null, timezone: null, location: 'dubai' });
    expect(i.map((x) => [x.key, x.tone])).toEqual([['currency', 'bad'], ['timezone', 'warn']]);
    expect(i[1].text).toContain('Dubaï');
  });

  it("dit une devise ou un fuseau inhabituels pour le pays, sans bloquer", () => {
    const i = profileIssues({ currency: 'EUR', timezone: 'Europe/Paris', location: 'hong_kong' });
    expect(i.map((x) => [x.key, x.tone])).toEqual([['currency_country', 'info'], ['timezone_country', 'info']]);
    expect(i[0].title).toBe('Devise EUR pour un dossier implanté à Hong Kong');
  });

  it('accepte le dollar US à Dubaï et à Hong Kong, et un profil complet ne dit rien', () => {
    expect(profileIssues({ currency: 'USD', timezone: 'Asia/Dubai', location: 'dubai' })).toEqual([]);
    expect(profileIssues({ currency: 'HKD', timezone: 'Asia/Hong_Kong', location: 'hong_kong' })).toEqual([]);
    expect(profileIssues({ currency: 'EUR', timezone: 'Europe/Lisbon', location: 'portugal' })).toEqual([]);
  });

  it('propose la devise et le fuseau de chaque pays', () => {
    expect(COUNTRY_DEFAULTS.hong_kong).toEqual({ currency: 'HKD', timezone: 'Asia/Hong_Kong' });
    expect(deducedZone({ location: 'portugal' }).zone).toBe('Europe/Lisbon');
    expect(deducedZone({ location: 'ailleurs', currency: 'HKD' }).zone).toBe('Asia/Hong_Kong');
    expect(deducedZone({ location: null, currency: 'EUR' }).zone).toBe('UTC');
  });

  it("n'affiche aucune unité quand la devise manque (jamais l'euro supposé)", () => {
    expect(currencyLabel(null)).toBe('');
    expect(formatMoney(1200, null)).toBe((1200).toLocaleString('fr-FR'));
    expect(formatMoney(1200, 'EUR')).toBe(`${(1200).toLocaleString('fr-FR')} €`);
    expect(formatMoney(1200, 'HKD')).toBe(`${(1200).toLocaleString('fr-FR')} HKD`);
  });
});
