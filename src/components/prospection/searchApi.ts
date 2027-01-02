// Vue « Recherche » de l'onglet Prospection (phase 96) : lecture des demandes (tables prospect_searches et
// prospect_search_items, en lecture seule pour l'équipe) et appels à la fonction prospect-research, seule à écrire.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import type { SearchMode } from '../../../supabase/functions/_shared/prospectResearch';
import type { ProspectMarket } from '../../../supabase/functions/_shared/prospects';
import { hasActive, type SearchItem, type SearchRow } from './searchRows';

export const SEARCHES_KEY = ['prospect-searches'] as const;

// Tables hors des types générés : accès non typé, résultats recastés (convention du repo).
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function fetchSearches(): Promise<SearchRow[]> {
  const { data, error } = await supabase.from('prospect_searches' as any)
    .select('id, created_at, updated_at, market, city, mode, wanted, precision_note, status, error, finished_at').order('created_at', { ascending: false }).limit(20);
  if (error) throw new Error(`Lecture des recherches impossible : ${error.message}`);
  const searches = ((data as any[]) ?? []) as Omit<SearchRow, 'items'>[];
  if (!searches.length) return [];
  const { data: items, error: itemsError } = await supabase.from('prospect_search_items' as any)
    .select('id, search_id, position, name, status, started_at, finished_at, updated_at, prospect_id, detail').in('search_id', searches.map((s) => s.id)).order('position', { ascending: true });
  if (itemsError) throw new Error(`Lecture des recherches impossible : ${itemsError.message}`);
  const list = ((items as any[]) ?? []) as SearchItem[];
  return searches.map((s) => ({ ...s, items: list.filter((i) => i.search_id === s.id) }));
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Relu toutes les 5 secondes tant qu'une demande tourne : c'est la fonction qui fait avancer les lignes. */
export function useSearches(enabled: boolean) {
  return useQuery({ queryKey: SEARCHES_KEY, queryFn: fetchSearches, enabled, refetchInterval: (q) => (hasActive(q.state.data ?? []) ? 5000 : false) });
}

export interface SearchRequest { market: ProspectMarket; city: string; mode: SearchMode; names: string[]; wanted: number; precision: string }

export async function startSearch(req: SearchRequest): Promise<string> {
  const res = await invokeFn<{ id: string }>('prospect-research', { action: 'start', ...req }, 30_000);
  return res.id;
}
export async function resumeSearch(id: string): Promise<void> {
  await invokeFn('prospect-research', { action: 'resume', id }, 30_000);
}
