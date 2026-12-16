// Suivi des leads Hong Kong : tableau par étape (glisser-déposer) ou liste, fiche dans un volet à droite. La fiche
// ouverte est dans l'adresse (?lead=…) : un lien vers un lead se partage et le retour du navigateur la referme.
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardPaste, KanbanSquare, List, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { rowAction } from '@/lib/a11y';
import { relativeDay } from '@/lib/leads';
import { HK_CLOSED, HK_STAGES, hkTitle, isDue, isIdle, isOpen, needsOutcome, sortHk, stagePatch, type HkLead, type HkStage } from '@/lib/hkLeads';
import { useHkActions, useHkLeads } from './api';
import { LeadPanel } from './LeadPanel';
import { AddDialog, ImportDialog, LostDialog } from './dialogs';
import { PageHead, Signals, STAGE_DOT, StageBadge, tool } from './ui';

type View = 'tableau' | 'liste';
type Focus = '' | 'trancher' | 'relances' | 'sans-date';
const VIEW_KEY = 'daftime.hk.view';
const FOCUS: [Focus, string, (l: HkLead) => boolean][] = [
  ['', 'Tous', () => true],
  ['trancher', 'Calls à trancher', (l) => needsOutcome(l)],
  ['relances', 'Relances dues', (l) => isDue(l)],
  ['sans-date', 'Sans date de relance', (l) => isIdle(l)],
];

export function Leads() {
  const q = useHkLeads();
  const { update } = useHkActions();
  const leads = useMemo(() => q.data ?? [], [q.data]);
  const [params, setParams] = useSearchParams();
  const opened = leads.find((l) => l.id === params.get('lead')) ?? null;
  const open = (id: string | null) => setParams(id ? { lead: id } : {}, { replace: !!opened });

  const [view, setView] = useState<View>(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === 'liste' || saved === 'tableau') return saved;
    } catch { /* stockage indisponible */ }
    return window.matchMedia('(max-width: 767px)').matches ? 'liste' : 'tableau';
  });
  const chooseView = (v: View) => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* stockage indisponible */ } };
  const [focus, setFocus] = useState<Focus>('');
  const [closed, setClosed] = useState(false);
  const [needle, setNeedle] = useState('');
  const [dialog, setDialog] = useState<'add' | 'import' | null>(null);
  const [losing, setLosing] = useState<HkLead | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<HkStage | null>(null);

  const matching = useMemo(() => {
    const n = needle.trim().toLowerCase();
    const keep = FOCUS.find(([k]) => k === focus)![2];
    // Une recherche par nom trouve aussi les dossiers clos.
    return sortHk(leads.filter((l) => (closed || n || isOpen(l)) && keep(l) &&
      (!n || [l.name, l.company, l.email, l.phone, l.source, ...(l.alt_emails ?? [])].some((v) => v?.toLowerCase().includes(n)))));
  }, [leads, needle, focus, closed]);
  const columns = HK_STAGES.filter((s) => closed || !HK_CLOSED.includes(s.key) || matching.some((l) => l.stage === s.key));

  // Perdu : le motif d'abord, le dossier ne bouge qu'une fois la fenêtre validée.
  const move = (l: HkLead, stage: HkStage) => {
    if (l.stage === stage) return;
    if (stage === 'perdu') setLosing(l); else void update(l, stagePatch(l, stage));
  };
  const drop = (stage: HkStage, id: string | null) => {
    const l = leads.find((x) => x.id === id);
    if (l) move(l, stage);
    setDragId(null); setOver(null);
  };
  const viewBtn = (v: View, label: string, Icon: typeof List) => (
    <button type="button" onClick={() => chooseView(v)} aria-pressed={view === v} className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm transition ${view === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
      <Icon className="h-4 w-4" /> {label}
    </button>
  );

  return (
    <>
      <PageHead group="Commercial" title="Suivi des leads" intro="Les prospects Hong Kong, du call réservé à la signature.">
        <Button variant="outline" size="sm" className="h-9" onClick={() => setDialog('import')}><ClipboardPaste className="mr-1.5 h-4 w-4" /> Reprendre le Google Sheet</Button>
        <Button size="sm" className="h-9" onClick={() => setDialog('add')}><Plus className="mr-1.5 h-4 w-4" /> Ajouter un lead</Button>
      </PageHead>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border bg-card p-0.5">{viewBtn('tableau', 'Tableau', KanbanSquare)}{viewBtn('liste', 'Liste', List)}</div>
        <div className="relative min-w-[11rem] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={needle} onChange={(e) => setNeedle(e.target.value)} placeholder="Nom, société, e-mail…" aria-label="Rechercher un lead" className={`${tool} w-full pl-9`} />
        </div>
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          {FOCUS.map(([k, label, keep]) => {
            const n = leads.filter((l) => isOpen(l) && keep(l)).length;
            return (
              <button key={k} type="button" aria-pressed={focus === k} onClick={() => setFocus(k)} className={`whitespace-nowrap rounded-full border px-3 py-1 text-[13px] transition ${focus === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>
                {label} <span className={`num ml-1 ${focus === k ? 'opacity-80' : 'text-muted-foreground'}`}>{n}</span>
              </button>
            );
          })}
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> Gagnés et perdus
        </label>
      </div>

      {q.isLoading && <p className="text-sm text-muted-foreground">Chargement…</p>}
      {q.error && <p className="text-sm text-destructive">Lecture des leads impossible : {(q.error as Error).message}</p>}
      {q.data && !leads.length && <p className="surface p-6 text-sm text-muted-foreground">Aucun lead pour le moment. « Reprendre le Google Sheet » ajoute d’un coup tous ceux du suivi actuel.</p>}

      {leads.length > 0 && view === 'tableau' && (
        <div className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-3 sm:mx-0 sm:px-0 md:snap-none">
          {columns.map((s) => {
            const col = matching.filter((l) => l.stage === s.key);
            const hot = over === s.key && dragId !== null;
            return (
              <section key={s.key} aria-label={s.label}
                onDragOver={(e) => { if (dragId) { e.preventDefault(); if (over !== s.key) setOver(s.key); } }}
                onDrop={(e) => { e.preventDefault(); drop(s.key, dragId); }}
                className={`flex w-[272px] shrink-0 snap-start flex-col rounded-xl border bg-muted/40 transition-colors md:w-auto md:min-w-[200px] md:flex-1 md:basis-0 ${hot ? 'bg-primary/5 ring-2 ring-primary/40' : ''}`}>
                <header className="flex items-center justify-between gap-2 px-3 pb-2 pt-3" title={s.hint}>
                  <span className="flex min-w-0 items-center gap-2 text-sm font-medium"><span className={`h-2 w-2 shrink-0 rounded-full ${STAGE_DOT[s.key]}`} /><span className="truncate">{s.label}</span></span>
                  <span className="num rounded-full border bg-card px-2 py-0.5 text-xs text-muted-foreground">{col.length}</span>
                </header>
                <div className="no-scrollbar max-h-[calc(100vh-290px)] min-h-[96px] flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                  {col.map((l) => (
                    <article key={l.id} draggable {...rowAction(() => open(l.id))} role="button" aria-label={`Ouvrir ${hkTitle(l)}`}
                      onDragStart={(e) => { e.dataTransfer.setData('text/plain', l.id); e.dataTransfer.effectAllowed = 'move'; setDragId(l.id); }}
                      onDragEnd={() => { setDragId(null); setOver(null); }}
                      className={`surface surface-hover cursor-pointer select-none p-3 text-sm ${dragId === l.id ? 'opacity-40' : ''} ${needsOutcome(l) || isDue(l) ? 'border-l-4 border-l-warn' : ''} ${opened?.id === l.id ? 'ring-2 ring-primary/40' : ''}`}>
                      <div className="truncate font-medium">{hkTitle(l)}</div>
                      {l.company && l.name && <div className="truncate text-xs text-muted-foreground">{l.company}</div>}
                      <div className="mt-2 flex flex-col gap-1 text-[12px]"><Signals lead={l} clamp /></div>
                      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        {l.source && <span className="min-w-0 truncate rounded-full bg-muted px-2 py-0.5" title={l.source}>{l.source}</span>}
                        <span className="ml-auto shrink-0" title="Dernier mouvement">{relativeDay(l.last_event_at)}</span>
                      </div>
                    </article>
                  ))}
                  {!col.length && <p className="px-2 py-5 text-center text-xs text-muted-foreground">{hot ? 'Déposer ici' : 'Aucun lead'}</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {leads.length > 0 && view === 'liste' && (!matching.length ? <p className="surface p-6 text-sm text-muted-foreground">Aucun lead ne correspond à ce filtre.</p> : (
        <div className="surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="hidden md:table-header-group"><tr className="border-b bg-muted/40 text-left">
              {['Lead', 'Étape', 'Ce qui est prévu', 'Offre posée', 'Source', 'Dernier contact'].map((h) => <th key={h} className="eyebrow px-4 py-2.5 font-normal">{h}</th>)}
            </tr></thead>
            <tbody>
              {matching.map((l) => (
                <tr key={l.id} {...rowAction(() => open(l.id))} className={`cursor-pointer border-b align-top transition-colors last:border-0 hover:bg-muted/40 max-md:block max-md:px-4 max-md:py-3 ${opened?.id === l.id ? 'bg-muted/60' : ''}`}>
                  <td className="max-w-[16rem] px-4 py-3 max-md:block max-md:max-w-none max-md:p-0"><div className="truncate font-medium">{hkTitle(l)}</div><div className="truncate text-xs text-muted-foreground">{(l.name && l.company) || l.email}</div></td>
                  <td className="px-4 py-3 max-md:block max-md:p-0 max-md:pt-1.5"><StageBadge stage={l.stage} /></td>
                  <td className="min-w-[14rem] max-w-[24rem] px-4 py-3 max-md:block max-md:max-w-none max-md:p-0 max-md:pt-1.5"><div className="flex flex-col gap-0.5 text-[13px]"><Signals lead={l} clamp /></div></td>
                  <td className="max-w-[24rem] px-4 py-3 text-[13px] text-muted-foreground max-md:hidden"><span className="line-clamp-2">{l.offer ?? '—'}</span></td>
                  <td className="max-w-[12rem] truncate px-4 py-3 text-muted-foreground max-md:hidden">{l.source ?? '—'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-muted-foreground max-md:hidden">{l.last_contact_on ? relativeDay(l.last_contact_on) : '—'}{l.channel ? ` · ${l.channel}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <LeadPanel lead={opened} onClose={() => open(null)} onMove={move} />
      <AddDialog open={dialog === 'add'} onClose={() => setDialog(null)} onCreated={(id) => { setDialog(null); open(id); }} />
      <ImportDialog open={dialog === 'import'} onClose={() => setDialog(null)} leads={leads} />
      <LostDialog lead={losing} onClose={() => setLosing(null)} onConfirm={(l, reason) => { setLosing(null); void update(l, stagePatch(l, 'perdu', reason)); }} />
    </>
  );
}
