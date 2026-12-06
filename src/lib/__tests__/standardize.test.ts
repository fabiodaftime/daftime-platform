import { describe, expect, it, vi } from 'vitest';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

import { coveredMonths, lendingPeriod } from '../standardize';

const AUG = [
  { period: '2026-08-01', original_name: 'orders_export 2026-01-01 - 2026-08-31.csv' },
  { period: '2026-08-01', original_name: 'facture-bigblue-aout.pdf' },
];

describe('exports multi-mois', () => {
  it('liste les mois couverts par la plage du nom', () => {
    expect(coveredMonths(['orders_export 2026-06-01 - 2026-08-31.csv'])).toEqual(['2026-06-01', '2026-07-01', '2026-08-01']);
    expect(coveredMonths(['ventes_20260601-20260731.csv'])).toEqual(['2026-06-01', '2026-07-01']);
    expect(coveredMonths(['releve.pdf'])).toEqual([]);
  });

  it('retrouve le mois où est déposé l\'export qui couvre un mois sans pièce', () => {
    expect(lendingPeriod('2026-07-01', AUG)).toBe('2026-08-01');
    expect(lendingPeriod('2026-09-01', AUG)).toBeNull();
  });

  it('prend le mois le plus récent quand plusieurs exports couvrent le mois', () => {
    const files = [...AUG, { period: '2026-10-01', original_name: 'orders_export 2026-01-01 - 2026-10-31.csv' }];
    expect(lendingPeriod('2026-07-01', files)).toBe('2026-10-01');
  });

  it('garde le mois d\'origine de la dernière lecture', () => {
    expect(lendingPeriod('2026-07-01', [], '2026-08-01')).toBe('2026-08-01');
    expect(lendingPeriod('2026-07-01', AUG, '2026-07-01')).toBe('2026-08-01');
  });

  it('ignore les pièces du mois lui-même et les pièces sans plage', () => {
    expect(lendingPeriod('2026-08-01', AUG)).toBeNull();
    expect(lendingPeriod('2026-07-01', [{ period: '2026-08-01', original_name: 'releve-aout.pdf' }])).toBeNull();
  });
});
