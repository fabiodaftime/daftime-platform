// Suivi commercial : branchement de LeadPipeline sur Supabase (tables leads et lead_events, phase 48).
// Les leads arrivent tout seuls : rendez-vous cal.com (edge function lead-intake, appelée par Make) et
// envois de documents (trigger sur prospect_submissions). Ici on les lit, on les fait avancer d'étape,
// on note ce qui est prévu. Chaque changement d'étape laisse une ligne dans l'historique.
// Les leads e-books vivent aussi dans le Google Sheet de l'équipe commerciale : à l'ouverture de l'écran, on demande
// un rapprochement (edge function ebook-sheet-sync, phase 76) pour reprendre ce qui a été saisi dans le Sheet. Ce
// qui change ici part vers le Sheet tout seul, dans la minute (déclencheurs en base).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { useAuth } from '@/hooks/useAuth';
import { stageLabel, type ContactChannel, type Lead, type LeadEvent, type LeadPatch, type NewLead, type SheetSync } from '@/lib/leads';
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

  const [sheetSync, setSheetSync] = useState<SheetSync>({ state: 'idle', at: null });
  const loadedEvents = useRef<string[]>([]);

  const loadLeads = useCallback(async () => {
    const { data: ld, error: err } = await leadsTable().select('*').order('last_event_at', { ascending: false }).limit(1000);
    setError(err ? `Lecture des leads impossible : ${err.message}` : null);
    if (!err) setLeads(((ld as any[]) ?? []) as Lead[]);
  }, []);

  const loadEvents = useCallback(async (id: string) => {
    const { data } = await eventsTable().select('*').eq('lead_id', id).order('created_at', { ascending: false }).limit(100);
    if (!loadedEvents.current.includes(id)) loadedEvents.current.push(id);
    setEventsByLead((cur) => ({ ...cur, [id]: ((data as any[]) ?? []) as LeadEvent[] }));
  }, []);

  // Rapprochement avec le Sheet des leads e-books. Un échec ne gêne jamais l'écran : il s'affiche en une ligne.
  const syncSheet = useCallback(async (reason: 'ecran' | 'bouton') => {
    setSheetSync((s) => ({ ...s, state: 'running', detail: null }));
    try {
      const res = await invokeFn<{ changed?: number; last_ok_at?: string | null }>('ebook-sheet-sync', { reason }, 60_000);
      if (res.changed) {
        await loadLeads();
        await Promise.all(loadedEvents.current.map(loadEvents));
      }
      setSheetSync((s) => ({ state: 'ok', at: res.last_ok_at ?? s.at }));
    } catch (e) {
      setSheetSync((s) => ({ state: 'error', at: s.at, detail: e instanceof Error ? e.message : String(e) }));
    }
  }, [loadLeads, loadEvents]);

  // Bouton « Synchroniser » : le Sheet, et les rendez-vous de nos leads dans l'agenda de Clément (phase 84). Sinon
  // l'agenda est relu tout seul toutes les 2 heures.
  const syncAll = useCallback(async () => {
    const calendar = invokeFn<{ ok?: boolean; changed?: number; error?: string | null }>('lead-calendar-sync', {}, 60_000)
      .then(async (res) => {
        if (res.ok === false) throw new Error(res.error ?? 'lecture impossible');
        if (res.changed) { await loadLeads(); await Promise.all(loadedEvents.current.map(loadEvents)); }
      })
      .catch((e) => setError(`Agenda de Clément non lu : ${e instanceof Error ? e.message : String(e)}`));
    await Promise.all([syncSheet('bouton'), calendar]);
  }, [syncSheet, loadLeads, loadEvents]);

  useEffect(() => {
    (async () => {
      const [, { data: ad }, { data: st }] = await Promise.all([
        loadLeads(),
        supabase.from('advisors' as any).select('id, name').order('name'),
        supabase.from('ebook_sheet_sync_state' as any).select('last_ok_at').maybeSingle(),
      ]);
      setAdvisors(((ad as any[]) ?? []) as { id: string; name: string }[]);
      setSheetSync((s) => ({ ...s, at: (st as any)?.last_ok_at ?? s.at }));
      setLoading(false);
      void syncSheet('ecran');
    })();
  }, [loadLeads, syncSheet]);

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
    // La base complète certains changements d'étape (date de relance, action périmée) : on relit la fiche écrite.
    const { data: saved, error: err } = await leadsTable().update(full).eq('id', id).select('*').maybeSingle();
    if (err) {
      setError(`Modification non enregistrée : ${err.message}`);
      setLeads((cur) => cur.map((l) => (l.id === id ? before : l)));
      return;
    }
    setError(null);
    if (saved) setLeads((cur) => cur.map((l) => (l.id === id ? (saved as any as Lead) : l)));
    if (stageChanged) await addEvent(id, 'etape', `Étape : ${stageLabel(before.stage)} → ${stageLabel(patch.stage!)}`);
  }, [leads, addEvent]);

  // Appel sans réponse ou message envoyé : la fiche repart pour 72 h, une ligne s'ajoute à l'historique.
  const logContact = useCallback(async (id: string, channel: ContactChannel) => {
    const { data, error: err } = await (supabase.rpc as any)('lead_log_contact', { p_lead: id, p_channel: channel });
    if (err) { setError(`Contact non enregistré : ${err.message}`); return; }
    setError(null);
    const row = (Array.isArray(data) ? data[0] : data) as Lead | null;
    if (row) setLeads((cur) => cur.map((l) => (l.id === id ? row : l)));
    await loadEvents(id);
  }, [loadEvents]);

  // Renvoie false si la note n'est pas enregistrée : le champ garde alors le texte (il était vidé quand même).
  const note = useCallback(async (id: string, text: string) => {
    if (!(await addEvent(id, 'note', text))) return false;
    const now = new Date().toISOString();
    setLeads((cur) => cur.map((l) => (l.id === id ? { ...l, last_event_at: now } : l)));
    const { error: err } = await leadsTable().update({ last_event_at: now }).eq('id', id);
    if (err) console.warn('leads.last_event_at', err);
    return true;
  }, [addEvent]);

  // Après un rendez-vous : venu → « RDV fait » ; absent → « Contacté, à relancer », la relance reprend.
  const outcome = useCallback(async (id: string, came: boolean) => {
    const lead = leads.find((l) => l.id === id);
    if (!lead) return;
    const stage = came ? 'rdv_fait' : 'contacte';
    const { data: saved, error: err } = await leadsTable().update({ stage, last_event_at: new Date().toISOString() }).eq('id', id).select('*').maybeSingle();
    if (err || !saved) { setError(`Réponse non enregistrée${err ? ` : ${err.message}` : ''}`); return; }
    setError(null);
    setLeads((cur) => cur.map((l) => (l.id === id ? (saved as any as Lead) : l)));
    const day = lead.booking_start ? ` du ${new Date(lead.booking_start).toLocaleDateString('fr-FR')}` : '';
    await addEvent(id, 'etape', `Étape : ${stageLabel(lead.stage)} → ${stageLabel(stage)} (${came ? 'venu au' : 'absent au'} rendez-vous${day})`);
  }, [leads, addEvent]);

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
      onContact={logContact}
      onOutcome={outcome}
      onCreate={create}
      onDelete={remove}
      onOpenDocuments={seesAllClients ? () => navigate('/admin/prospects') : undefined}
      onPrepareTrial={prepareTrial}
      onOpenClient={(clientId) => navigate(`/admin/clients/${clientId}`)}
      sheetSync={sheetSync}
      onSyncSheet={() => { void syncAll(); }}
    />
  );
}
