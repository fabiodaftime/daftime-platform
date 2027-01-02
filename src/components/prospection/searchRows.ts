// Vue « Recherche » de l'onglet Prospection (phase 96) : ce que l'écran dit d'une demande de recherche. Fonctions
// pures, sans accès à la base (testées dans searchRows.test.ts).
import { STALE_MS, type SearchItemStatus, type SearchMode, type SearchStatus } from '../../../supabase/functions/_shared/prospectResearch';
import type { ProspectMarket } from '../../../supabase/functions/_shared/prospects';
import type { Tone } from '@/components/common/StatusBadge';

export interface SearchItem {
  id: string; search_id: string; position: number; name: string; status: SearchItemStatus;
  started_at: string | null; finished_at: string | null; updated_at: string;
  /** La fiche déposée. */
  prospect_id: string | null;
  /** Déposée : points à contrôler ; écartée ou échec : la raison. */
  detail: string | null;
}
export interface SearchRow {
  id: string; created_at: string; updated_at: string; market: ProspectMarket; city: string; mode: SearchMode; wanted: number;
  precision_note: string | null; status: SearchStatus; error: string | null; finished_at: string | null;
  items: SearchItem[];
}

export const ITEM_STATUS_LABEL: Record<SearchItemStatus, string> = {
  a_faire: 'En attente', en_cours: 'Lecture du web en cours', deposee: 'Fiche déposée', ecartee: 'Écarté', echec: 'Échec',
};
export const ITEM_TONE: Record<SearchItemStatus, Tone> = {
  a_faire: 'neutral', en_cours: 'info', deposee: 'good', ecartee: 'warn', echec: 'bad',
};

/** La demande tourne encore (liste de candidats ou restaurants en cours). */
export const isActive = (s: Pick<SearchRow, 'status'>) => s.status === 'recherche' || s.status === 'en_cours';
export const hasActive = (list: SearchRow[]) => list.some(isActive);

/** Dernier mouvement de la demande : la sienne ou celle d'un de ses restaurants. */
export const lastMove = (s: SearchRow) => Math.max(new Date(s.updated_at).getTime(), ...s.items.map((i) => new Date(i.updated_at).getTime()));

/**
 * « Reprendre » se propose quand la demande a échoué, quand sa suite ne s'est pas lancée, ou quand plus rien n'a
 * bougé depuis assez longtemps pour que le restaurant en cours soit tenu pour interrompu.
 */
export function canResume(s: SearchRow, now: number): boolean {
  if (s.status === 'echec') return true;
  if (!isActive(s)) return false;
  return !!s.error || now - lastMove(s) > STALE_MS;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** « Recherche de candidats… », « 2 sur 5 traités », « 3 fiches déposées, 1 écarté, 1 échec ». */
export function progressLine(s: SearchRow): string {
  if (s.status === 'recherche') return 'Recherche de candidats en cours…';
  const done = s.items.filter((i) => i.status === 'deposee' || i.status === 'ecartee' || i.status === 'echec').length;
  if (s.status === 'en_cours') return `${done} sur ${s.items.length} ${done > 1 ? 'traités' : 'traité'}`;
  if (s.status === 'echec' && !s.items.length) return 'Arrêtée avant le premier restaurant';
  const n = (st: SearchItemStatus) => s.items.filter((i) => i.status === st).length;
  const parts = [
    n('deposee') ? plural(n('deposee'), 'fiche déposée', 'fiches déposées') : '',
    n('ecartee') ? plural(n('ecartee'), 'écarté') : '',
    n('echec') ? plural(n('echec'), 'échec') : '',
    n('a_faire') + n('en_cours') ? `${n('a_faire') + n('en_cours')} non traités` : '',
  ].filter(Boolean);
  return parts.join(', ') || 'Aucun restaurant traité';
}

/** Ce que la demande portait : « 3 noms donnés », « 4 restaurants à trouver (bord de mer) ». */
export function askLine(s: Pick<SearchRow, 'mode' | 'wanted' | 'precision_note'>): string {
  if (s.mode === 'noms') return plural(s.wanted, 'nom donné', 'noms donnés');
  return `${plural(s.wanted, 'restaurant')} à trouver${s.precision_note ? ` (${s.precision_note})` : ''}`;
}

/** Restaurants encore à lire, toutes demandes actives confondues : le chiffre de la vue. */
export const pendingItems = (list: SearchRow[]) =>
  list.filter(isActive).reduce((n, s) => n + (s.status === 'recherche' ? s.wanted : s.items.filter((i) => i.status === 'a_faire' || i.status === 'en_cours').length), 0);

/** Fiches déposées par les demandes : sert à recharger « À valider » quand il en arrive une. */
export const depositedCount = (list: SearchRow[]) => list.reduce((n, s) => n + s.items.filter((i) => i.status === 'deposee').length, 0);
