// Requêtes de Commercial → Publicités (phase 56). Les statistiques sont lues dans ad_insight_daily (écrite par l'edge
// function meta-ads-sync) ; le compte dans meta_ad_account (le jeton est dans une autre table, jamais lisible ici) ;
// les leads dans leads (même droit que le suivi des leads).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { InsightRow, Level } from '../../../supabase/functions/_shared/metaAds';
import type { AdLead } from '@/lib/adLeads';
import type { AdsHub } from './adsHub';

// Tables hors des types générés : accès non typé, résultats recastés (convention du repo).
/* eslint-disable @typescript-eslint/no-explicit-any */
const table = (name: string) => supabase.from(name as any);

export interface MetaAccount {
  id: string; ad_account_id: string; name: string | null; currency: string | null; timezone: string | null;
  campaign_filter: string | null; status: string; last_error: string | null; last_sync_at: string | null;
}

const KEY = ['commercial', 'ads'] as const;

export function useMetaAccount(hub: AdsHub) {
  return useQuery({
    queryKey: [...KEY, 'account', hub.key],
    queryFn: async (): Promise<MetaAccount | null> => {
      const { data, error } = await table('meta_ad_account').select('id, ad_account_id, name, currency, timezone, campaign_filter, status, last_error, last_sync_at').eq('hub', hub.key).maybeSingle();
      if (error) throw error;
      return (data as unknown as MetaAccount | null) ?? null;
    },
  });
}

// Toutes les lignes de la période, par pages de 1000 (une ligne par publicité et par jour).
export function useAdInsights(range: { since: string; until: string }, accountId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'rows', accountId, range.since, range.until], enabled: Boolean(accountId),
    queryFn: async (): Promise<InsightRow[]> => {
      const out: InsightRow[] = [];
      for (let from = 0; from < 20000; from += 1000) {
        const { data, error } = await table('ad_insight_daily')
          .select('day, campaign_id, campaign_name, adset_id, adset_name, ad_id, ad_name, objective, spend, impressions, clicks, link_clicks, actions, currency')
          .eq('account_id', accountId!).gte('day', range.since).lte('day', range.until).order('day').order('ad_id').range(from, from + 999);
        if (error) throw error;
        for (const r of (data ?? []) as unknown as InsightRow[]) out.push({ ...r, spend: Number(r.spend) || 0, actions: (r.actions && typeof r.actions === 'object' && !Array.isArray(r.actions) ? r.actions : {}) as Record<string, number> });
        if ((data ?? []).length < 1000) break;
      }
      return out;
    },
  });
}

// Toutes les campagnes, ensembles et publicités jamais relevés (identifiants et noms) : un lead se rattache à une
// campagne suivie même si elle n'a rien dépensé pendant la période affichée.
export type Entities = Record<Level, { id: string; name: string | null }[]>;
export function useAdEntities(accountId: string | undefined) {
  return useQuery({
    queryKey: [...KEY, 'entities', accountId], enabled: Boolean(accountId), staleTime: 5 * 60_000,
    queryFn: async (): Promise<Entities> => {
      const maps: Record<Level, Map<string, string | null>> = { campaign: new Map(), adset: new Map(), ad: new Map() };
      for (let from = 0; from < 50000; from += 1000) {
        const { data, error } = await table('ad_insight_daily').select('campaign_id, campaign_name, adset_id, adset_name, ad_id, ad_name').eq('account_id', accountId!).order('day', { ascending: false }).range(from, from + 999);
        if (error) throw error;
        for (const r of (data ?? []) as any[]) {
          if (!maps.campaign.has(r.campaign_id)) maps.campaign.set(r.campaign_id, r.campaign_name);
          if (r.adset_id && !maps.adset.has(r.adset_id)) maps.adset.set(r.adset_id, r.adset_name);
          if (!maps.ad.has(r.ad_id)) maps.ad.set(r.ad_id, r.ad_name);
        }
        if ((data ?? []).length < 1000) break;
      }
      const list = (m: Map<string, string | null>) => [...m.entries()].map(([id, name]) => ({ id, name }));
      return { campaign: list(maps.campaign), adset: list(maps.adset), ad: list(maps.ad) };
    },
  });
}

export function useRecentLeads(hub: AdsHub, since: string, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, 'leads', hub.key, since], enabled,
    queryFn: async (): Promise<AdLead[]> => {
      // Une journée de marge : la période est en jours de Dubaï, created_at en UTC.
      const from = new Date(Date.parse(`${since}T00:00:00Z`) - 86_400_000).toISOString();
      const { data, error } = await table(hub.leadsTable).select(hub.leadColumns).gte('created_at', from).order('created_at', { ascending: false }).limit(2000);
      if (error) throw error;
      return (data ?? []) as unknown as AdLead[];
    },
  });
}

type ReachEntry = { id: string; reach: number; frequency: number | null };
type Reply = { ok?: boolean; reason?: string; message?: string; name?: string | null; rows?: number; skipped?: string; levels?: Partial<Record<Level, ReachEntry[]>> };
// Erreur du relevé : `message` est la raison (clé de libellé), `detail` la phrase exacte de Meta quand il y en a une.
export class MetaAdsError extends Error {
  detail: string | null;
  constructor(reason: string, detail?: string | null) { super(reason); this.detail = detail ?? null; }
}
async function call(body: Record<string, unknown>): Promise<Reply> {
  const { data, error } = await supabase.functions.invoke('meta-ads-sync', { body });
  const r = (data ?? null) as Reply | null;
  if (error || !r?.ok) throw new MetaAdsError(r?.reason ?? error?.message ?? 'meta_error', r?.message);
  return r;
}

export function useSaveMetaAccount(hub: AdsHub) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { ad_account_id: string; access_token: string; campaign_filter: string }) => call({ action: 'save_account', hub: hub.key, ...v }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
export function useSyncMeta(hub: AdsHub) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => call({ action: 'sync', hub: hub.key }), onSettled: () => void qc.invalidateQueries({ queryKey: KEY }) });
}
export function useDeleteMetaAccount(hub: AdsHub) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => call({ action: 'delete_account', hub: hub.key }), onSettled: () => void qc.invalidateQueries({ queryKey: KEY }) });
}

// Portée et répétition de la période : Meta les calcule sur la période entière, elles sont lues chez lui à la demande.
// Clé : `<niveau>:<identifiant>`.
export type ReachMap = Record<string, { reach: number; frequency: number | null }>;
export function useAdReach(hub: AdsHub, range: { since: string; until: string }, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, 'reach', hub.key, range.since, range.until], enabled, staleTime: 10 * 60_000, retry: false,
    queryFn: async (): Promise<ReachMap> => {
      const r = await call({ action: 'reach', hub: hub.key, since: range.since, until: range.until });
      const out: ReachMap = {};
      for (const [level, rows] of Object.entries(r.levels ?? {})) for (const x of rows ?? []) out[`${level}:${x.id}`] = { reach: x.reach, frequency: x.frequency };
      return out;
    },
  });
}
