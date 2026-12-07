import { describe, expect, it } from 'vitest';
import { changedSources, sourceTitle } from '@/lib/sourceChanges';

describe('sources modifiées depuis la dernière lecture', () => {
  it('nomme la source comme le catalogue des connexions', () => {
    expect(sourceTitle('zoho_books_api')).toBe('Comptabilité · Zoho Books');
    expect(sourceTitle('finverse_api')).toBe('Banque en direct · Hong Kong (Finverse)');
    expect(sourceTitle('loyverse_api')).toBe('Caisse · Loyverse');
    expect(sourceTitle('inconnue_api')).toBe('inconnue_api');
  });

  it('ne garde que les changements postérieurs à la lecture, regroupés par source', () => {
    const readAt = '2026-12-07T10:00:00Z';
    const rows = [
      { source: 'zoho_books_api', kind: 'banque' as const, changed_at: '2026-12-07T22:31:00Z' },
      { source: 'zoho_books_api', kind: 'faits' as const, changed_at: '2026-12-07T22:31:00Z' },
      { source: 'xero_api', kind: 'faits' as const, changed_at: '2026-12-07T09:00:00Z' }, // avant la lecture
      { source: 'xero_api', kind: 'banque' as const, changed_at: readAt },              // à la même seconde : déjà lu
    ];
    expect(changedSources(rows, readAt)).toEqual(['Comptabilité · Zoho Books (chiffres du mois, mouvements bancaires)']);
  });

  it('rien de modifié : liste vide (pas d\'avis)', () => {
    expect(changedSources([], '2026-12-07T10:00:00Z')).toEqual([]);
  });
});
