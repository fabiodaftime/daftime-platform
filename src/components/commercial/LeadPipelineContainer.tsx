// Suivi commercial : branchement de LeadPipeline sur Supabase (tables leads et lead_events, phase 48).
// Les leads arrivent tout seuls : rendez-vous cal.com (edge function lead-intake, appelée par Make) et
// envois de documents (trigger sur prospect_submissions). Ici on les lit, on les fait avancer d'étape,
// on note ce qui est prévu. Chaque changement d'étape laisse une ligne dans l'historique.
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { useAuth } from '@/hooks/useAuth';
import { stageLabel, type Lead, type LeadEvent, type LeadPatch, type NewLead } from '@/lib/leads';
import { LeadPipeline } from './LeadPipeline';

// Tables hors des types générés : accès non typé, résultats recastés (convention du repo).
/* eslint-disable @typescript-eslint/no-explicit-any */
const leadsTable = () => supabase.from('leads' as any);
const eventsTable = () => supabase.from('lead_events' as any);

export function LeadPipelineContainer() {
  const navigate = useNavigate();
  const { user, isSuperAdmin, seesAllClients } = useAuth();
  const [leads, setLeads] = useState<Lead[]>([]);
  const [eventsByLead, setEventsByLead] = useState<Record<string, LeadEvent[] | undefined>>({});
  const [advisors, setAdvisors] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [{ data: ld, error: err }, { data: ad }] = await Promise.all([
        leadsTable().select('*').order('last_event_at', { ascending: false }).limit(1000),
        supabase.from('advisors' as any).select('id, name').order('name'),
      ]);
      setError(err ? `Lecture des leads impossible : ${err.message}` : null);
      setLeads(((ld as any[]) ?? []) as Lead[]);
      setAdvisors(((ad as any[]) ?? []) as { id: string; name: string }[]);
      setLoading(false);
    })();
  }, []);

  const loadEvents = useCallback(async (id: string) => {
    const { data } = await eventsTable().select('*').eq('lead_id', id).order('created_at', { ascending: false }).limit(100);
    setEventsByLead((cur) => ({ ...cur, [id]: ((data as any[]) ?? []) as LeadEvent[] }));
  }, []);

  const addEvent = useCallback(async (id: string, kind: string, detail: string) => {
    const { data, error: err } = await eventsTable().insert({ lead_id: id, kind, detail, author_id: user?.id }).select('*').single();
    if (err) { setError(`Historique non enregistré : ${err.message}`); return false; }
    setEventsByLead((cur) => ({ ...cur, [id]: [data as any as LeadEvent, ...(cur[id] ?? [])] }));
    return true;
  }, [user?.id]);

  const update = useCallback(async (id: string, patch: LeadPatch) => {
    const before = leads.find((l) => l.id === id);
    if (!before) return;
    const stageChanged = patch.stage !== undefined && patch.stage !== before.stage;
    const full = { ...patch, ...(stageChanged ? { last_event_at: new Date().toISOString() } : {}) };
    setLeads((cur) => cur.map((l) => (l.id === id ? { ...l, ...full } : l))); // optimiste
    const { error: err } = await leadsTable().update(full).eq('id', id);
    if (err) {
      setError(`Modification non enregistrée : ${err.message}`);
      setLeads((cur) => cur.map((l) => (l.id === id ? before : l)));
      return;
    }
    setError(null);
    if (stageChanged) await addEvent(id, 'etape', `Étape : ${stageLabel(before.stage)} → ${stageLabel(patch.stage!)}`);
  }, [leads, addEvent]);

  // Renvoie false si la note n'est pas enregistrée : le champ garde alors le texte (il était vidé quand même).
  const note = useCallback(async (id: string, text: string) => {
    if (!(await addEvent(id, 'note', text))) return false;
    const now = new Date().toISOString();
    setLeads((cur) => cur.map((l) => (l.id === id ? { ...l, last_event_at: now } : l)));
    const { error: err } = await leadsTable().update({ last_event_at: now }).eq('id', id);
    if (err) console.warn('leads.last_event_at', err);
    return true;
  }, [addEvent]);

  const create = useCallback(async (input: NewLead): Promise<string | null> => {
    const row = { email: input.email, name: input.name.trim() || null, company: input.company.trim() || null, phone: input.phone.trim() || null, origin: input.origin, source: 'manuel', stage: 'nouveau' };
    const { data, error: err } = await leadsTable().insert(row).select('*').single();
    if (err) return err.code === '23505' ? 'Un lead existe déjà avec cet e-mail.' : `Ajout impossible : ${err.message}`;
    const lead = data as any as Lead;
    setLeads((cur) => [lead, ...cur]);
    await addEvent(lead.id, 'creation', 'Lead ajouté à la main');
    return null;
  }, [addEvent]);

  const remove = useCallback(async (id: string) => {
    const { error: err } = await leadsTable().delete().eq('id', id);
    if (err) { setError(`Suppression impossible : ${err.message}`); return; }
    setLeads((cur) => cur.filter((l) => l.id !== id));
  }, []);

  // Dossier essai (phase 58) : créé avec ses fichiers et ses calls, puis ouvert pour préparer le dashboard test.
  const prepareTrial = useCallback(async (id: string): Promise<string | null> => {
    try {
      const res = await invokeFn<{ client_id: string }>('prospect-trial', { lead_id: id }, 120_000);
      setLeads((cur) => cur.map((l) => (l.id === id ? { ...l, client_id: res.client_id } : l)));
      navigate(`/admin/clients/${res.client_id}`);
      return null;
    } catch (e) {
      return `Dossier non créé : ${e instanceof Error ? e.message : String(e)}`;
    }
  }, [navigate]);

  return (
    <LeadPipeline
      leads={leads}
      eventsByLead={eventsByLead}
      advisors={advisors}
      loading={loading}
      error={error}
      canDelete={isSuperAdmin}
      onOpen={(id) => { if (eventsByLead[id] === undefined) loadEvents(id); }}
      onUpdate={update}
      onNote={note}
      onCreate={create}
      onDelete={remove}
      onOpenDocuments={seesAllClients ? () => navigate('/admin/prospects') : undefined}
      onPrepareTrial={prepareTrial}
      onOpenClient={(clientId) => navigate(`/admin/clients/${clientId}`)}
    />
  );
}
