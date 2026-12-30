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
  it('lit la plage d\'un nom à tirets bas et écarte une plage reconnue à tort', () => {
    expect(coveredMonths(['Shop_Total_sales_over_time_2026-10-01_2026-12-29.csv'])).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    // Reconnaissance fautive déjà enregistrée (montants pris pour des mois) : elle n'ouvre aucun mois.
    expect(coveredMonths([{ original_name: 'pnl.xlsx', detected: { from: '1212-02-01', to: '9697-06-30', by_month: true } }])).toEqual([]);
    expect(coveredMonths([
      { original_name: 'pnl.xlsx', detected: { from: '1212-02-01', to: '9697-06-30', by_month: true } },
      { original_name: 'Shop_Total_sales_over_time_2026-11-01_2026-12-29.csv' },
    ])).toEqual(['2026-11-01', '2026-12-01']);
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

describe('pièces ventilées par mois (compte de résultat annuel)', () => {
  const PNL = { period: '2025-12-01', original_name: 'P&L annuel.xlsx', detected: { from: '2025-01-01', to: '2025-12-31', by_month: true } };

  it('ouvre la lecture de tous les mois que la pièce couvre', () => {
    expect(coveredMonths([PNL])).toHaveLength(12);
    expect(coveredMonths([PNL])[0]).toBe('2025-01-01');
  });

  it('une pièce datée mais non ventilée par mois (relevé) n\'ouvre rien', () => {
    expect(coveredMonths([{ original_name: 'releve.csv', detected: { from: '2025-01-03', to: '2025-06-28' } }])).toEqual([]);
  });

  it('réunit la plage du nom et celle du contenu', () => {
    expect(coveredMonths([{ original_name: 'ventes 2025-03-01 - 2025-08-31.csv' }, { original_name: 'pnl.xlsx', detected: { from: '2025-01-01', to: '2025-06-30', by_month: true } }]))
      .toHaveLength(8);
  });

  it('prête la pièce aux mois qu\'elle couvre', () => {
    expect(lendingPeriod('2025-04-01', [PNL])).toBe('2025-12-01');
    expect(lendingPeriod('2026-01-01', [PNL])).toBeNull();
  });
});
