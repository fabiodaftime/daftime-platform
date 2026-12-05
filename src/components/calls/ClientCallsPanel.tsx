// Onglet « Calls » d'un dossier (phase 57) : ce que le client a dit, et ce que ça change à ses rapports.
//   - à gauche, les RETOURS DU CLIENT relevés dans ses calls : appliqués à chaque génération tant qu'ils sont actifs ;
//     l'équipe en corrige le texte, en écarte un, ou marque « fait » une donnée obtenue / un chiffre vérifié ;
//   - à droite, les CALLS du dossier (arrivés seuls depuis Plaud, ou ajoutés à la main), leur analyse, et l'ajout d'un call.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { extractTextFromFile } from '@/lib/extractText';
import { Button } from '@/components/ui/button';
import { Check, ChevronDown, Loader2, MessageSquareQuote, Mic, Plus, RotateCcw, Undo2, X } from 'lucide-react';
import {
  CALL_COLUMNS, CATEGORY_LABELS, KIND_LABELS, KIND_SHORT, STATUS_INFO, fmtClock, fmtDay, fmtDuration, isPending, staffNames,
  type CallKind, type CallRow, type FeedbackItem,
} from '@/lib/calls';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- tables de la phase 57, absentes des types générés
const sb = supabase as any;

export function ClientCallsPanel({ clientId, period }: { clientId: string; period: string }) {
  const [calls, setCalls] = useState<CallRow[]>([]);
  const [items, setItems] = useState<FeedbackItem[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [openCall, setOpenCall] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    const [c, f] = await Promise.all([
      sb.from('client_calls').select(CALL_COLUMNS).eq('client_id', clientId).order('started_at', { ascending: false, nullsFirst: false }).limit(100),
      sb.from('client_call_feedback').select('*').eq('client_id', clientId).order('created_at', { ascending: false }).limit(400),
    ]);
    const rows = (c.data ?? []) as CallRow[];
    setCalls(rows); setItems((f.data ?? []) as FeedbackItem[]); setLoaded(true);
    setNames(await staffNames(rows.map((r) => r.recorded_by)));
  }, [clientId]);
  useEffect(() => { load(); }, [load]);
  // Une analyse tourne : on relit toutes les 8 secondes jusqu'à ce qu'elle finisse.
  const pending = calls.some(isPending);
  useEffect(() => { if (!pending) return; const t = setInterval(load, 8000); return () => clearInterval(t); }, [pending, load]);

  const callById = useMemo(() => Object.fromEntries(calls.map((c) => [c.id, c])), [calls]);
  const active = items.filter((i) => i.status === 'actif');
  const others = items.filter((i) => i.status !== 'actif');

  const setStatus = async (it: FeedbackItem, status: FeedbackItem['status']) => {
    const { error } = await sb.from('client_call_feedback').update({ status, updated_at: new Date().toISOString() }).eq('id', it.id);
    if (error) { toast.error(error.message); return; }
    setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, status } : x)));
  };
  const saveText = async (it: FeedbackItem, request: string) => {
    if (!request.trim() || request.trim() === it.request) return;
    const { error } = await sb.from('client_call_feedback').update({ request: request.trim(), updated_at: new Date().toISOString() }).eq('id', it.id);
    if (error) { toast.error(error.message); return; }
    setItems((xs) => xs.map((x) => (x.id === it.id ? { ...x, request: request.trim() } : x)));
    toast.success('Retour corrigé : la prochaine génération prendra ce texte.');
  };

  return (
    <div className="grid gap-5 items-start xl:grid-cols-[minmax(0,1fr)_minmax(380px,520px)]">
      {/* ── Retours du client ── */}
      <section className="surface p-5 sm:p-6 min-w-0">
        <div className="flex items-start gap-2.5 mb-4 flex-wrap">
          <span className="h-8 w-8 grid place-items-center rounded-lg bg-muted text-primary shrink-0"><MessageSquareQuote className="w-4 h-4" /></span>
          <div className="flex-1 min-w-[200px]">
            <h2 className="font-semibold leading-8">Retours du client appliqués à ses rapports</h2>
            <p className="text-xs text-muted-foreground leading-snug">
              Relevés par l'IA dans la transcription complète de chaque call, avec les mots du client. Chaque retour actif est suivi à
              <strong> chaque génération</strong> du rapport ; un retour plus récent qui le contredit le remplace.
            </p>
          </div>
          <span className="text-sm text-muted-foreground num">{active.length} actif{active.length > 1 ? 's' : ''}</span>
        </div>
        {!loaded ? <p className="text-sm text-muted-foreground">Chargement…</p>
          : !active.length ? (
            <p className="text-sm text-muted-foreground rounded-lg border border-dashed p-4">
              Aucun retour pour l'instant. Ils apparaissent ici après l'analyse d'un call : premier call de présentation, puis chaque call mensuel de rendu.
            </p>
          ) : (
            <ul className="divide-y">
              {active.map((it) => <FeedbackLine key={it.id} it={it} call={it.call_id ? callById[it.call_id] : undefined} onStatus={setStatus} onText={saveText} />)}
            </ul>
          )}
        {others.length > 0 && (
          <div className="mt-4">
            <button className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1" onClick={() => setShowAll((v) => !v)}>
              <ChevronDown className={`w-3.5 h-3.5 transition ${showAll ? 'rotate-180' : ''}`} />
              {showAll ? 'Masquer' : 'Voir'} les retours écartés, remplacés ou faits ({others.length})
            </button>
            {showAll && (
              <ul className="divide-y mt-2 opacity-75">
                {others.map((it) => <FeedbackLine key={it.id} it={it} call={it.call_id ? callById[it.call_id] : undefined} onStatus={setStatus} onText={saveText} />)}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* ── Calls du dossier ── */}
      <section className="surface p-5 sm:p-6 min-w-0">
        <div className="flex items-start gap-2.5 mb-4">
          <span className="h-8 w-8 grid place-items-center rounded-lg bg-muted text-primary shrink-0"><Mic className="w-4 h-4" /></span>
          <div className="flex-1">
            <h2 className="font-semibold leading-8">Calls du client</h2>
            <p className="text-xs text-muted-foreground leading-snug">Les enregistrements Plaud arrivent seuls ; un call enregistré autrement s'ajoute à la main.</p>
          </div>
          <Button size="sm" variant={adding ? 'secondary' : 'outline'} onClick={() => setAdding((v) => !v)}>
            {adding ? <X className="w-3.5 h-3.5 mr-1" /> : <Plus className="w-3.5 h-3.5 mr-1" />}{adding ? 'Fermer' : 'Ajouter'}
          </Button>
        </div>
        {adding && <AddCallForm clientId={clientId} period={period} onAdded={() => { setAdding(false); load(); }} />}
        {!loaded ? null : !calls.length ? (
          <p className="text-sm text-muted-foreground rounded-lg border border-dashed p-4">Aucun call pour ce dossier.</p>
        ) : (
          <ul className="space-y-2">
            {calls.map((c) => (
              <CallLine key={c.id} c={c} by={c.recorded_by ? names[c.recorded_by] : undefined} open={openCall === c.id}
                count={items.filter((i) => i.call_id === c.id && i.status === 'actif').length}
                onToggle={() => setOpenCall((o) => (o === c.id ? null : c.id))} onChanged={load} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function FeedbackLine({ it, call, onStatus, onText }: {
  it: FeedbackItem; call?: CallRow; onStatus: (it: FeedbackItem, s: FeedbackItem['status']) => void; onText: (it: FeedbackItem, t: string) => void;
}) {
  const [text, setText] = useState(it.request);
  useEffect(() => setText(it.request), [it.request]);
  const oneShot = it.category === 'donnee' || it.category === 'correction';
  return (
    <li className="py-3 flex gap-3">
      <span className="mt-0.5 shrink-0 rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground h-fit w-[118px] text-center">{CATEGORY_LABELS[it.category] ?? it.category}</span>
      <div className="min-w-0 flex-1">
        {it.status === 'actif'
          ? <textarea value={text} onChange={(e) => setText(e.target.value)} onBlur={() => onText(it, text)} rows={1}
              className="w-full resize-none bg-transparent text-sm font-medium leading-snug outline-none focus:bg-muted/40 rounded px-1 -mx-1 [field-sizing:content]" />
          : <p className="text-sm font-medium leading-snug line-through decoration-muted-foreground/50">{it.request}</p>}
        {it.quote && <p className="mt-1 text-xs text-muted-foreground italic leading-snug">« {it.quote} »</p>}
        <p className="mt-1 text-[11px] text-muted-foreground">
          {call ? `${KIND_SHORT[call.kind ?? 'autre']} du ${fmtDay(call.started_at)}` : fmtDay(it.created_at)}{it.at_s != null ? ` · à ${fmtClock(it.at_s)}` : ''}
          {it.status !== 'actif' ? ` · ${it.status === 'ecarte' ? 'écarté' : it.status === 'remplace' ? 'remplacé par un retour plus récent' : 'fait'}` : ''}
        </p>
      </div>
      <div className="flex items-start gap-1 shrink-0">
        {it.status === 'actif' ? (
          <>
            {oneShot && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" title={it.category === 'donnee' ? 'La donnée est obtenue ou branchée' : 'Le chiffre est vérifié'} onClick={() => onStatus(it, 'fait')}><Check className="w-3.5 h-3.5 mr-1" />Fait</Button>}
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" title="Ne plus appliquer ce retour" onClick={() => onStatus(it, 'ecarte')}><X className="w-3.5 h-3.5 mr-1" />Écarter</Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => onStatus(it, 'actif')}><Undo2 className="w-3.5 h-3.5 mr-1" />Réactiver</Button>
        )}
      </div>
    </li>
  );
}

function CallLine({ c, by, open, count, onToggle, onChanged }: { c: CallRow; by?: string; open: boolean; count: number; onToggle: () => void; onChanged: () => void }) {
  const st = STATUS_INFO[c.status];
  const [busy, setBusy] = useState(false);
  const act = async (body: Record<string, unknown>, ok: string) => {
    setBusy(true);
    try { await invokeFn('calls', { call_id: c.id, ...body }); toast.success(ok); onChanged(); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <li className="rounded-lg border">
      <button className="w-full text-left p-3 flex items-start gap-3" onClick={onToggle}>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium truncate">{c.title || 'Call sans titre'}</div>
          <div className="text-xs text-muted-foreground mt-0.5">
            {fmtDay(c.started_at)}{c.duration_s ? ` · ${fmtDuration(c.duration_s)}` : ''}{by ? ` · ${by}` : ''} · {KIND_SHORT[c.kind ?? 'autre']}
            {c.status === 'analyse' ? ` · ${count} retour${count > 1 ? 's' : ''}` : ''}
          </div>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium inline-flex items-center gap-1 ${st.tone}`}>
          {isPending(c) && <Loader2 className="w-3 h-3 animate-spin" />}{st.label}
        </span>
      </button>
      {open && (
        <div className="border-t p-3 space-y-3 text-sm">
          {c.status === 'erreur' && <p className="text-red-700 text-xs">{c.error}</p>}
          {c.analysis?.summary && <p className="text-muted-foreground leading-relaxed">{c.analysis.summary}</p>}
          {c.analysis?.context && c.analysis.context !== 'ok' && <p className="text-xs text-amber-700">Contexte du client {c.analysis.context}</p>}
          {c.analysis?.docs?.error && <p className="text-xs text-amber-700">Données attendues non relevées : {c.analysis.docs.error}</p>}
          {!!c.analysis?.docs?.proposed && (
            <p className="text-xs text-violet-700">{c.analysis.docs.proposed} donnée{c.analysis.docs.proposed > 1 ? 's' : ''} proposée{c.analysis.docs.proposed > 1 ? 's' : ''} d'après ce call : à accepter ou écarter dans l'onglet Données.</p>
          )}
          {c.status === 'analyse' && (
            <p className="text-xs text-muted-foreground">
              {c.analysis.notes_only ? 'Notes Gemini seules, la transcription n\'était pas activée sur ce call' : 'Transcription lue en entier'} ({(c.analysis.chars ?? 0).toLocaleString('fr-FR')} caractères{(c.analysis.parts ?? 1) > 1 ? `, en ${c.analysis.parts} parties` : ''}) ·
              {' '}{c.analysis.items ?? 0} retour{(c.analysis.items ?? 0) > 1 ? 's' : ''} relevé{(c.analysis.items ?? 0) > 1 ? 's' : ''}{c.analysis.confirmed ? `, ${c.analysis.confirmed} déjà connu${c.analysis.confirmed > 1 ? 's' : ''} confirmé${c.analysis.confirmed > 1 ? 's' : ''}` : ''} · contexte du client mis à jour.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select value={c.kind ?? 'autre'} disabled={busy} onChange={(e) => act({ action: 'assign', kind: e.target.value }, 'Type corrigé : le call est relu.')}
              className="border rounded-md bg-background px-2 py-1 text-xs">
              {(Object.keys(KIND_LABELS) as CallKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
            </select>
            <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy || isPending(c)} onClick={() => act({ action: 'analyze' }, 'Analyse relancée.')}>
              <RotateCcw className="w-3.5 h-3.5 mr-1" />Relancer l'analyse
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

function AddCallForm({ clientId, period, onAdded }: { clientId: string; period: string; onAdded: () => void }) {
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [kind, setKind] = useState<CallKind | ''>('');
  const [busy, setBusy] = useState<'file' | 'send' | null>(null);
  const attach = async (f?: File | null) => {
    if (!f) return;
    setBusy('file');
    try { const t = await extractTextFromFile(f); if (!t) throw new Error('Aucun texte dans ce fichier.'); setText(t); if (!title) setTitle(f.name.replace(/\.[a-z0-9]+$/i, '')); }
    catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  const send = async () => {
    setBusy('send');
    try {
      await invokeFn('calls', { action: 'add', client_id: clientId, text, title, started_at: date ? `${date}T12:00:00Z` : undefined, kind: kind || undefined, period });
      toast.success('Call ajouté : l\'analyse tourne (une à deux minutes).');
      onAdded();
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };
  return (
    <div className="mb-4 rounded-lg border bg-muted/30 p-3 space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Intitulé du call" className="col-span-2 border rounded-md bg-background px-2.5 py-1.5 text-sm" />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="border rounded-md bg-background px-2.5 py-1.5 text-sm" />
        <select value={kind} onChange={(e) => setKind(e.target.value as CallKind | '')} className="border rounded-md bg-background px-2 py-1.5 text-sm">
          <option value="">Type : deviné</option>
          {(Object.keys(KIND_LABELS) as CallKind[]).map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
        </select>
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder="Colle la transcription COMPLÈTE du call (pas le résumé)…"
        className="w-full border rounded-md bg-background p-2 text-sm" />
      <div className="flex items-center gap-3">
        <Button size="sm" onClick={send} disabled={!!busy || text.trim().length < 100}>
          {busy === 'send' ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />Envoi…</> : 'Analyser ce call'}
        </Button>
        <label className="text-sm">
          <input type="file" accept=".txt,.md,.docx,.pdf" className="hidden" onChange={(e) => { attach(e.target.files?.[0]); e.currentTarget.value = ''; }} />
          <span className="underline cursor-pointer text-muted-foreground">{busy === 'file' ? 'Lecture…' : 'joindre un fichier'}</span>
        </label>
      </div>
    </div>
  );
}
