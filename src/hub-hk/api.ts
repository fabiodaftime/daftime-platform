// Données du hub Hong Kong (hk_leads, hk_lead_events : phase 72). Chaque écriture est optimiste : en cas de refus,
// la fiche revient à son état d'avant et l'erreur s'affiche.
import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { hkStageLabel, type HkEvent, type HkLead, type HkPatch } from '@/lib/hkLeads';
import { sameProspect, type HkImportRow } from '@/lib/hkImport';

// Tables hors des types générés : accès non typé, résultats recastés (convention du repo).
/* eslint-disable @typescript-eslint/no-explicit-any */
const leadsTable = () => supabase.from('hk_leads' as any);
const eventsTable = () => supabase.from('hk_lead_events' as any);
const LEADS = ['hub-hk', 'leads'];
const eventsKey = (id: string) => ['hub-hk', 'events', id];

export function useHkLeads() {
  return useQuery({
    queryKey: LEADS,
    queryFn: async (): Promise<HkLead[]> => {
      const { data, error } = await leadsTable().select('*').order('last_event_at', { ascending: false }).limit(1000);
      if (error) throw error;
      return (data ?? []) as any as HkLead[];
    },
  });
}
export function useHkEvents(id: string) {
  return useQuery({
    queryKey: eventsKey(id),
    queryFn: async (): Promise<HkEvent[]> => {
      const { data, error } = await eventsTable().select('*').eq('lead_id', id).order('created_at', { ascending: false }).limit(200);
      if (error) throw error;
      return (data ?? []) as any as HkEvent[];
    },
  });
}

export type ImportResult = { added: number; updated: number; failed: string[] };

export function useHkActions() {
  const qc = useQueryClient();
  const { user } = useAuth();

  const log = useCallback(async (id: string, kind: string, detail: string) => {
    const { error } = await eventsTable().insert({ lead_id: id, kind, detail, author_id: user?.id });
    if (error) { toast.error('Historique non enregistré', { description: error.message }); return false; }
    void qc.invalidateQueries({ queryKey: eventsKey(id) });
    return true;
  }, [qc, user?.id]);

  const update = useCallback(async (lead: HkLead, patch: HkPatch) => {
    const moved = patch.stage !== undefined && patch.stage !== lead.stage;
    const full = moved ? { ...patch, last_event_at: new Date().toISOString() } : patch;
    const set = (next: Partial<HkLead>) => qc.setQueryData<HkLead[]>(LEADS, (cur) => cur?.map((l) => (l.id === lead.id ? { ...l, ...next } : l)));
    set(full);
    const { error } = await leadsTable().update(full).eq('id', lead.id);
    if (error) {
      // Seuls les champs de cet envoi reviennent en arrière : une autre saisie en cours n'est pas perdue.
      set(Object.fromEntries(Object.keys(full).map((k) => [k, lead[k as keyof HkLead]])));
      toast.error('Modification non enregistrée', { description: error.code === '23505' ? 'Un autre lead porte déjà cet e-mail.' : error.message });
      return false;
    }
    if (moved) await log(lead.id, 'etape', `Étape : ${hkStageLabel(lead.stage)} → ${hkStageLabel(patch.stage!)}${patch.lost_reason ? ` (${patch.lost_reason})` : ''}`);
    return true;
  }, [qc, log]);

  // Une note = un échange : elle met à jour le dernier mouvement de la fiche.
  const note = useCallback(async (lead: HkLead, text: string) =>
    (await log(lead.id, 'note', text)) && update(lead, { last_event_at: new Date().toISOString() }), [log, update]);

  const create = useCallback(async (row: HkPatch): Promise<{ id: string } | { error: string }> => {
    const { data, error } = await leadsTable().insert(row).select('*').single();
    if (error) return { error: error.code === '23505' ? 'Un lead existe déjà avec cet e-mail.' : `Ajout impossible : ${error.message}` };
    const lead = data as any as HkLead;
    qc.setQueryData<HkLead[]>(LEADS, (cur) => [lead, ...(cur ?? [])]);
    await log(lead.id, 'creation', 'Lead ajouté à la main');
    return { id: lead.id };
  }, [qc, log]);

  const remove = useCallback(async (id: string) => {
    const { error } = await leadsTable().delete().eq('id', id);
    if (error) { toast.error('Suppression impossible', { description: error.message }); return; }
    qc.setQueryData<HkLead[]>(LEADS, (cur) => cur?.filter((l) => l.id !== id));
  }, [qc]);

  // Reprise du Sheet : les nouveaux sont ajoutés ; les fiches déjà là ne changent que si c'est demandé, et une cellule
  // vide du Sheet n'efface jamais ce qui est dans le hub.
  const importRows = useCallback(async (rows: HkImportRow[], existing: readonly HkLead[], overwrite: boolean): Promise<ImportResult> => {
    const out: ImportResult = { added: 0, updated: 0, failed: [] };
    for (const row of rows) {
      const label = row.name ?? row.company ?? row.email ?? 'Sans nom';
      const twin = existing.find((l) => sameProspect(l, row));
      if (twin && !overwrite) continue;
      if (twin) {
        const patch = Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null && k !== 'created_at' && k !== 'email'));
        const { error } = await leadsTable().update({ ...patch, ...(twin.email ? {} : { email: row.email }) }).eq('id', twin.id);
        if (error) { out.failed.push(`${label} : ${error.message}`); continue; }
        out.updated += 1;
        await log(twin.id, 'import', 'Fiche mise à jour depuis le Google Sheet');
      } else {
        const { data, error } = await leadsTable().insert(row).select('id').single();
        if (error) { out.failed.push(`${label} : ${error.message}`); continue; }
        out.added += 1;
        await log((data as any).id, 'import', 'Fiche reprise du Google Sheet');
      }
    }
    await qc.invalidateQueries({ queryKey: LEADS });
    return out;
  }, [qc, log]);

  return { update, note, create, remove, importRows };
}
