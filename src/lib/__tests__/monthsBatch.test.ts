import { describe, expect, it } from 'vitest';
import { batchCount, monthLines, readyToValidate } from '../monthsBatch';

const MONTHS = ['2025-01-01', '2025-02-01', '2025-03-01', '2025-04-01'];
const V = [
  { id: 'a', period: '2025-01-01', version: 3, meta: { validated: true, validated_by_name: 'Fabio' }, controls: [] },
  { id: 'b', period: '2025-02-01', version: 1, meta: { validation: { ok: true } }, controls: [{ label: 'Trésorerie vs banque', status: 'ecart' }, { label: 'CA', status: 'ok' }] },
  { id: 'c', period: '2025-03-01', version: 1, meta: { validation: { ok: false, blocking: ['CA absent'] } }, controls: [] },
];

describe('plusieurs mois d\'un coup', () => {
  const lines = monthLines(MONTHS, V);

  it('donne l\'état de chaque mois couvert', () => {
    expect(lines.map((l) => l.state)).toEqual(['valide', 'a_valider', 'bloque', 'non_lu']);
    expect(lines[0].validatedBy).toBe('Fabio');
    expect(lines[1].gaps).toEqual(['Trésorerie vs banque']);
    expect(lines[2].blocking).toEqual(['CA absent']);
  });

  it('ne propose à la validation que les mois lus, non validés et sans point bloquant', () => {
    expect(readyToValidate(lines).map((l) => l.period)).toEqual(['2025-02-01']);
  });

  it('compte ce qui est fait', () => {
    expect(batchCount(lines)).toEqual({ total: 4, read: 3, validated: 1, blocked: 1, ready: 1 });
  });
});
