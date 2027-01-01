import { describe, expect, it } from 'vitest';
import { STALE_MS } from '../../../supabase/functions/_shared/prospectResearch';
import { askLine, canResume, depositedCount, hasActive, pendingItems, progressLine, type SearchItem, type SearchRow } from './searchRows';

const T0 = '2027-01-02T10:00:00Z';
const item = (position: number, status: SearchItem['status'], over: Partial<SearchItem> = {}): SearchItem => ({
  id: `i${position}`, search_id: 's1', position, name: `Restaurant ${position}`, status, started_at: null, finished_at: null, updated_at: T0, prospect_id: null, detail: null, ...over,
});
const search = (over: Partial<SearchRow> = {}): SearchRow => ({
  id: 's1', created_at: T0, updated_at: T0, market: 'pt', city: 'Porto', mode: 'noms', wanted: 3, precision_note: null, status: 'en_cours', error: null, finished_at: null, items: [], ...over,
});
const at = (ms: number) => new Date(T0).getTime() + ms;

describe('une demande de recherche à l’écran', () => {
  it('dit où elle en est', () => {
    expect(progressLine(search({ status: 'recherche', mode: 'ville' }))).toBe('Recherche de candidats en cours…');
    expect(progressLine(search({ items: [item(1, 'deposee'), item(2, 'en_cours'), item(3, 'a_faire')] }))).toBe('1 sur 3 traité');
    expect(progressLine(search({ status: 'terminee', items: [item(1, 'deposee'), item(2, 'deposee'), item(3, 'ecartee'), item(4, 'echec')] }))).toBe('2 fiches déposées, 1 écarté, 1 échec');
    expect(progressLine(search({ status: 'echec', mode: 'ville' }))).toBe('Arrêtée avant le premier restaurant');
  });
  it('rappelle ce qui était demandé', () => {
    expect(askLine(search())).toBe('3 noms donnés');
    expect(askLine(search({ mode: 'ville', wanted: 1, precision_note: 'bord de mer' }))).toBe('1 restaurant à trouver (bord de mer)');
  });
  it('propose de reprendre une demande en échec, arrêtée en route ou restée sans nouvelle', () => {
    const running = search({ items: [item(1, 'en_cours'), item(2, 'a_faire')] });
    expect(canResume(running, at(60_000))).toBe(false);
    expect(canResume(running, at(STALE_MS + 1000))).toBe(true);
    expect(canResume(search({ error: 'La suite ne s’est pas lancée toute seule' }), at(1000))).toBe(true);
    expect(canResume(search({ status: 'echec' }), at(1000))).toBe(true);
    expect(canResume(search({ status: 'terminee' }), at(STALE_MS * 10))).toBe(false);
    // Un restaurant qui vient de bouger repousse le délai, même si la demande elle-même n'a pas changé.
    expect(canResume(search({ items: [item(1, 'en_cours', { updated_at: new Date(at(STALE_MS)).toISOString() })] }), at(STALE_MS + 1000))).toBe(false);
  });
  it('compte les restaurants encore à lire et les fiches déposées', () => {
    const list = [
      search({ items: [item(1, 'deposee'), item(2, 'en_cours'), item(3, 'a_faire')] }),
      search({ id: 's2', status: 'recherche', mode: 'ville', wanted: 4 }),
      search({ id: 's3', status: 'terminee', items: [item(1, 'deposee'), item(2, 'ecartee')] }),
    ];
    expect(hasActive(list)).toBe(true);
    expect(pendingItems(list)).toBe(6);
    expect(depositedCount(list)).toBe(2);
    expect(hasActive([list[2]])).toBe(false);
  });
});
