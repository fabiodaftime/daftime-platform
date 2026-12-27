// Suivi commercial : les leads, par étape. Composant de PRÉSENTATION : il ne parle pas à Supabase
// (voir LeadPipelineContainer), ce qui permet de l'afficher avec des données d'exemple.
//
// Mise en page (refonte déc. 2026, alignée sur le pipeline du hub Portugal) :
//  - cinq repères en tête (en cours, à recontacter, rendez-vous à venir, rien de prévu, gagnés) ;
//  - la vue « Contrôle » (LeadControl.tsx, ou ?view=commercial&vue=controle) : contactés ou pas, sur une période ;
//  - deux vues de travail : « Tableau » (une colonne par étape, on déplace une carte en la glissant) et « Liste »
//    (une ligne par lead, filtrable par étape), le choix est retenu d'une visite à l'autre ;
//  - la fiche d'un lead s'ouvre dans un volet à droite : la vue d'ensemble reste visible derrière.
// Sur téléphone, les colonnes défilent à l'horizontale et la liste devient une pile de cartes.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarClock, ClipboardCheck, FileText, KanbanSquare, LayoutDashboard, List, Mail, MessageCircle, Phone, PhoneMissed, Plus, RefreshCw, Search, Trash2, TriangleAlert, Video, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useGmailCompose } from '@/lib/gmail';
import {
  CLOSED, EBOOK_SHEET_URL, STAGES, SOURCE_LABEL, adLabel, bookingToConfirm, followUp, followUpLabel, hasUpcomingBooking, isDue, isLate, nothingPlanned, originLabel, relativeDay, sheetSyncLabel, sortLeads, stageLabel,
  type ContactChannel, type Lead, type LeadEvent, type LeadPatch, type LeadStage, type NewLead, type SheetSync,
} from '@/lib/leads';
import { rowAction } from '@/lib/a11y';
import { LeadControl } from './LeadControl';

type Filter = 'ouverts' | 'tous' | LeadStage;
type View = 'controle' | 'tableau' | 'liste';
const VIEWS: readonly string[] = ['controle', 'tableau', 'liste'];
/** Filtre d'origine « Tous les e-books » : les deux e-books ensemble. */
const ALL_EBOOKS = 'source:ebook';
const VIEW_KEY = 'daftime.leads.view';
/** Hauteur plancher du tableau : sur un écran très bas, la page défile un peu plutôt que d'écraser les colonnes. */
const BOARD_MIN_HEIGHT = 380;

const STAGE_TONE: Record<LeadStage, string> = {
  nouveau: 'bg-warn/15 text-warn',
  contacte: 'bg-warn/10 text-foreground',
  rdv_pris: 'bg-info/10 text-info',
  rdv_fait: 'bg-info/25 text-info',
  diagnostic: 'bg-primary/10 text-primary',
  proposition: 'bg-primary text-primary-foreground',
  gagne: 'bg-good/15 text-good',
  perdu: 'bg-muted text-muted-foreground',
};
const STAGE_DOT: Record<LeadStage, string> = {
  nouveau: 'bg-warn', contacte: 'bg-warn/50', rdv_pris: 'bg-info/50', rdv_fait: 'bg-info', diagnostic: 'bg-primary/60',
  proposition: 'bg-primary', gagne: 'bg-good', perdu: 'bg-muted-foreground/50',
};
// Deux gabarits de champ : `field` dans les formulaires, `tool` (plus bas, sur fond de carte) dans la barre d'outils.
// Séparés plutôt que surchargés : deux classes Tailwind de hauteur ou de largeur sur un même élément ne se départagent pas par l'ordre d'écriture.
const fieldBase = 'rounded-lg border px-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25';
const field = `${fieldBase} h-10 w-full bg-background`;
const tool = `${fieldBase} h-9 bg-card`;
const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const leadTitle = (l: Lead) => l.company || l.name || l.email;

export function LeadPipeline({
  leads, eventsByLead, advisors, loading, error, canDelete,
  onOpen, onUpdate, onNote, onContact, onOutcome, onCreate, onDelete, onOpenDocuments, onPrepareTrial, onOpenClient, sheetSync, onSyncSheet,
}: {
  leads: Lead[];
  /** Historique chargé à l'ouverture d'un lead (absent = pas encore chargé). */
  eventsByLead: Record<string, LeadEvent[] | undefined>;
  advisors: { id: string; name: string }[];
  loading?: boolean;
  error?: string | null;
  canDelete?: boolean;
  onOpen: (id: string) => void;
  onUpdate: (id: string, patch: LeadPatch) => Promise<void> | void;
  onNote: (id: string, text: string) => Promise<boolean | void> | boolean | void;
  /** Note un contact resté sans réponse (appel, WhatsApp, e-mail) : le lead revient dans 72 h. */
  onContact?: (id: string, channel: ContactChannel) => Promise<void> | void;
  /** Après un rendez-vous : le prospect est venu, ou pas. */
  onOutcome?: (id: string, came: boolean) => Promise<void> | void;
  onCreate: (lead: NewLead) => Promise<string | null> | string | null; // renvoie un message d'erreur, ou null
  onDelete: (id: string) => Promise<void> | void;
  /** Absent quand l'utilisateur n'a pas accès aux fichiers des prospects (un collaborateur). */
  onOpenDocuments?: () => void;
  /** Dossier essai du prospect (dashboard test) : crée ou complète le dossier ; renvoie un message d'erreur, ou null. */
  onPrepareTrial?: (id: string) => Promise<string | null>;
  onOpenClient?: (clientId: string) => void;
  /** Accord avec le Google Sheet des leads e-books (statut, prochaine étape, notes) : état du dernier passage. */
  sheetSync?: SheetSync;
  onSyncSheet?: () => void;
}) {
  // Sans choix mémorisé : liste sur téléphone (le tableau en colonnes y défile mal), tableau ailleurs.
  const [view, setView] = useState<View>(() => {
    try {
      // Un lien direct (favori sur l'écran d'accueil du téléphone) l'emporte sur le dernier choix.
      const asked = new URLSearchParams(window.location.search).get('vue');
      if (asked && VIEWS.includes(asked)) return asked as View;
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved && VIEWS.includes(saved)) return saved as View;
      return window.matchMedia('(max-width: 767px)').matches ? 'liste' : 'tableau';
    } catch { return 'tableau'; }
  });
  const gmail = useGmailCompose();   // e-mails de l'équipe : rédaction Gmail plutôt qu'Apple Mail
  const [filter, setFilter] = useState<Filter>('ouverts');   // vue Liste
  const [showClosed, setShowClosed] = useState(false);       // vue Tableau : colonnes Gagné / Perdu
  const [only, setOnly] = useState<'due' | 'idle' | null>(null);   // repères cliquables : à recontacter, rien de prévu
  const [origin, setOrigin] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<NewLead>({ email: '', name: '', company: '', phone: '', origin: 'restauration' });
  const [addError, setAddError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [logging, setLogging] = useState<ContactChannel | null>(null);
  const logContact = async (id: string, channel: ContactChannel) => {
    if (!onContact || logging) return;
    setLogging(channel);
    try { await onContact(id, channel); } finally { setLogging(null); }
  };
  const [preparing, setPreparing] = useState<string | null>(null);
  const [trialError, setTrialError] = useState<string | null>(null);
  const prepareTrial = async (id: string) => {
    if (!onPrepareTrial) return;
    setPreparing(id); setTrialError(null);
    const err = await onPrepareTrial(id);
    setPreparing(null); setTrialError(err);
  };
  const [dragId, setDragId] = useState<string | null>(null);
  const [overStage, setOverStage] = useState<LeadStage | null>(null);

  const chooseView = (v: View) => { setView(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* stockage indisponible */ } };

  // Recherche et origine d'abord : tous les chiffres de l'écran (repères, étapes, bilan) portent sur ces leads-là.
  const scoped = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return sortLeads(leads.filter((l) =>
      (!origin || (origin === ALL_EBOOKS ? l.source === 'ebook' : l.origin === origin)) &&
      (!needle || [l.name, l.company, l.email, l.phone, l.city, ...(l.alt_emails ?? [])].some((v) => v?.toLowerCase().includes(needle))),
    ));
  }, [leads, origin, q]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { ouverts: 0, tous: scoped.length };
    for (const s of STAGES) c[s.key] = 0;
    for (const l of scoped) { c[l.stage]++; if (!CLOSED.includes(l.stage)) c.ouverts++; }
    return c;
  }, [scoped]);
  const origins = useMemo(() => [...new Set(leads.map((l) => l.origin).filter(Boolean) as string[])].sort(), [leads]);
  const upcoming = scoped.filter((l) => hasUpcomingBooking(l)).length;
  const idle = scoped.filter((l) => nothingPlanned(l)).length;
  const due = scoped.filter((l) => isDue(l)).length;
  const late = scoped.filter((l) => isLate(l)).length;
  const advisorName = (id: string | null) => advisors.find((a) => a.id === id)?.name ?? null;

  // Repère touché (« à recontacter », « rien de prévu ») ; l'étape se filtre par vue.
  const matching = useMemo(
    () => (only ? scoped.filter((l) => (only === 'due' ? isDue(l) : nothingPlanned(l))) : scoped),
    [scoped, only],
  );
  const listed = useMemo(
    () => matching.filter((l) => (filter === 'tous' ? true : filter === 'ouverts' ? !CLOSED.includes(l.stage) : l.stage === filter)),
    [matching, filter],
  );
  const columns = STAGES.filter((s) => showClosed || !CLOSED.includes(s.key));
  const shownCount = view === 'controle' ? scoped.length : view === 'liste' ? listed.length : matching.filter((l) => showClosed || !CLOSED.includes(l.stage)).length;

  // Vue Tableau : le tableau occupe exactement la place qui reste à l'écran sous l'en-tête de la page, et ce sont
  // les colonnes qui défilent, pas la page. La hauteur se mesure (haut du tableau, marges du cadre en dessous) :
  // elle suit la taille de la fenêtre et ce qui s'ouvre au-dessus (formulaire d'ajout, message d'erreur).
  const rootRef = useRef<HTMLDivElement>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const [boardHeight, setBoardHeight] = useState<number | null>(null);
  const boardShown = view === 'tableau' && leads.length > 0;
  const measureBoard = useCallback(() => {
    const board = boardRef.current;
    if (!board) { setBoardHeight(null); return; }
    const top = board.getBoundingClientRect().top + window.scrollY;
    let below = 0;   // marges basses du cadre de la page (dont la place de la barre de navigation sur téléphone)
    for (let n = board.parentElement; n && n !== document.body; n = n.parentElement) below += parseFloat(getComputedStyle(n).paddingBottom) || 0;
    setBoardHeight(Math.max(BOARD_MIN_HEIGHT, Math.floor(window.innerHeight - top - below)));
  }, []);
  // Après chaque rendu (un formulaire ouvert au-dessus déplace le tableau), puis à chaque changement de taille.
  useLayoutEffect(() => { measureBoard(); });
  useEffect(() => {
    if (!boardShown) return;
    window.addEventListener('resize', measureBoard);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measureBoard);
    if (rootRef.current) ro?.observe(rootRef.current);
    return () => { window.removeEventListener('resize', measureBoard); ro?.disconnect(); };
  }, [boardShown, measureBoard]);

  const opened = openId ? leads.find((l) => l.id === openId) ?? null : null;
  const open = (id: string) => { setNote(''); setConfirmDelete(false); setOpenId(id); onOpen(id); };
  const close = () => setOpenId(null);
  useEffect(() => {
    if (!openId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenId(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openId]);

  const create = async () => {
    const email = draft.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { setAddError('Un e-mail valide est nécessaire : c’est lui qui identifie le lead.'); return; }
    const err = await onCreate({ ...draft, email });
    if (err) { setAddError(err); return; }
    setAddError(null);
    setAdding(false);
    setDraft({ email: '', name: '', company: '', phone: '', origin: draft.origin });
  };
  const drop = (stage: LeadStage, id: string | null) => {
    const lead = id ? leads.find((l) => l.id === id) : null;
    if (lead && lead.stage !== stage) onUpdate(lead.id, { stage });
    setDragId(null); setOverStage(null);
  };

  // Ce qui est prévu pour un lead : rendez-vous, jour où le recontacter, prochaine action, ou « rien de prévu ».
  const signals = (l: Lead, compact = false) => {
    const plan = followUpLabel(l);
    return (
      <>
        {hasUpcomingBooking(l) && (
          <span className="inline-flex items-center gap-1 font-medium text-info" title={dateTime(l.booking_start!)}>
            <CalendarClock className="h-3.5 w-3.5 shrink-0" /> RDV {relativeDay(l.booking_start!)}{compact ? '' : `, ${dateTime(l.booking_start!)}`}
          </span>
        )}
        {l.booking_status === 'cancelled' && !CLOSED.includes(l.stage) && <span className="text-warn">Rendez-vous annulé</span>}
        {plan && <span className={isLate(l) ? 'font-medium text-destructive' : isDue(l) ? 'font-medium text-warn' : 'text-foreground'}>{plan}</span>}
        {l.next_action && <span className="text-foreground">{l.next_action}</span>}
        {bookingToConfirm(l) && <span className="font-medium text-warn">RDV passé {relativeDay(l.booking_start!)} : a-t-il eu lieu ?</span>}
        {nothingPlanned(l) && !l.next_action && !bookingToConfirm(l) && (
          <span className="inline-flex items-center gap-1 text-warn"><TriangleAlert className="h-3.5 w-3.5 shrink-0" /> Rien de prévu</span>
        )}
      </>
    );
  };

  // Vue Tableau : chiffres sur une ligne (le détail en infobulle), pour laisser la hauteur de l'écran aux colonnes.
  const compact = view === 'tableau';
  // `minor` : repère masqué sur téléphone, où les trois qui appellent une action tiennent sur une ligne, sans leur
  // précision (sauf un retard, qui reste écrit).
  const stat = (label: string, value: number, sub: string, tone = '', onClick?: () => void, pressed?: boolean, minor = false) => {
    const body = compact ? (
      <span className="flex items-baseline gap-2">
        <span className={`num text-xl font-semibold ${tone}`}>{value}</span>
        <span className="truncate text-xs text-muted-foreground">{label}</span>
      </span>
    ) : (
      <>
        <span className={`num text-2xl font-semibold leading-none sm:text-3xl ${tone}`}>{value}</span>
        <span className="mt-1.5 text-xs leading-tight">{label}</span>
        <span className={`mt-0.5 text-[11px] leading-tight text-muted-foreground sm:text-xs ${sub.startsWith('dont ') ? '' : 'hidden sm:block'}`}>{sub}</span>
      </>
    );
    const box = compact ? `px-4 py-2.5 ${minor ? 'hidden sm:block' : ''}` : `${minor ? 'hidden sm:flex' : 'flex'} flex-col items-start p-3 sm:p-4`;
    return onClick
      ? <button onClick={onClick} aria-pressed={pressed} title={compact ? sub : undefined} className={`surface surface-hover ${box} text-left ${pressed ? 'ring-2 ring-primary/40' : ''}`}>{body}</button>
      : <div title={compact ? sub : undefined} className={`surface ${box}`}>{body}</div>;
  };
  const chip = (key: Filter, label: string, title?: string) => (
    <button key={key} title={title} onClick={() => setFilter(key)} aria-pressed={filter === key}
      className={`whitespace-nowrap rounded-full border px-3 py-1 text-[13px] transition ${filter === key ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>
      {label} <span className={`ml-1 tabular-nums ${filter === key ? 'opacity-80' : 'text-muted-foreground'}`}>{counts[key] ?? 0}</span>
    </button>
  );
  const viewBtn = (v: View, label: string, Icon: typeof List) => (
    <button onClick={() => chooseView(v)} aria-pressed={view === v}
      className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm transition ${view === v ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
      <Icon className="h-4 w-4" /> {label}
    </button>
  );

  return (
    <div ref={rootRef} className={compact ? 'space-y-4' : 'space-y-5'}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="eyebrow">Commercial</span>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Suivi des leads</h1>
          {!compact && <p className="hidden text-sm text-muted-foreground sm:block">Rendez-vous pris, documents envoyés depuis une landing, et leads ajoutés à la main.</p>}
          {sheetSync && (
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <a href={EBOOK_SHEET_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">Sheet des leads e-books</a>
              <span className={sheetSync.state === 'error' ? 'text-warn' : ''} title={sheetSync.detail ?? undefined}>{sheetSyncLabel(sheetSync)}</span>
              {onSyncSheet && (
                <button type="button" title="Relit le Sheet, et les rendez-vous de nos leads dans l’agenda de Clément" onClick={onSyncSheet} disabled={sheetSync.state === 'running'}
                  className="inline-flex items-center gap-1 rounded hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/25 disabled:opacity-60">
                  <RefreshCw className={`h-3.5 w-3.5 ${sheetSync.state === 'running' ? 'animate-spin' : ''}`} /> Synchroniser
                </button>
              )}
            </p>
          )}
        </div>
        <div className={`flex-wrap gap-2 ${view === 'controle' ? 'hidden sm:flex' : 'flex'}`}>
          {onOpenDocuments && <Button variant="outline" size="sm" className="h-9" onClick={onOpenDocuments}><FileText className="mr-1.5 h-4 w-4" /> Envois de documents</Button>}
          <Button size="sm" className="h-9" onClick={() => { setAdding((v) => !v); setAddError(null); }}><Plus className="mr-1.5 h-4 w-4" /> Ajouter un lead</Button>
        </div>
      </div>

      {/* Mêmes repères, mêmes chiffres et même place dans les trois vues : ils portent sur tous les leads. */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-5">
        {stat('Leads en cours', counts.ouverts, 'ni gagnés ni perdus', '', undefined, undefined, true)}
        {stat('À recontacter', due, late ? `dont ${late} en retard` : only === 'due' ? 'filtre actif, cliquer pour l’enlever' : 'aujourd’hui : premiers contacts et relances à 72 h', late ? 'text-destructive' : due ? 'text-warn' : '', () => setOnly((v) => (v === 'due' ? null : 'due')), only === 'due')}
        {stat('Rendez-vous à venir', upcoming, 'avec une date enregistrée', upcoming ? 'text-info' : '')}
        {stat('Rien de prévu', idle, only === 'idle' ? 'filtre actif, cliquer pour l’enlever' : 'sans rendez-vous ni date pour le recontacter', idle ? 'text-warn' : '', () => setOnly((v) => (v === 'idle' ? null : 'idle')), only === 'idle')}
        {stat('Gagnés', counts.gagne, `${counts.perdu} perdu${counts.perdu > 1 ? 's' : ''}`, counts.gagne ? 'text-good' : '', undefined, undefined, true)}
      </div>

      {adding && (
        <div className="surface p-4 sm:p-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <input className={field} placeholder="E-mail *" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
            <input className={field} placeholder="Nom" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <input className={field} placeholder="Établissement / société" value={draft.company} onChange={(e) => setDraft({ ...draft, company: e.target.value })} />
            <input className={field} placeholder="Téléphone / WhatsApp" value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} />
            <select className={field} value={draft.origin} onChange={(e) => setDraft({ ...draft, origin: e.target.value })} aria-label="Origine">
              {['restauration', 'advisory', 'ecommerce', 'hong-kong', 'autre'].map((o) => <option key={o} value={o}>{originLabel(o)}</option>)}
            </select>
          </div>
          {addError && <p className="mt-3 text-sm text-destructive">{addError}</p>}
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={create}>Ajouter</Button>
            <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>Annuler</Button>
          </div>
        </div>
      )}

      {/* Barre d'outils : vue, recherche, filtres */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border bg-card p-0.5">
          {viewBtn('controle', 'Contrôle', ClipboardCheck)}
          {viewBtn('tableau', 'Tableau', KanbanSquare)}
          {viewBtn('liste', 'Liste', List)}
        </div>
        <div className="relative min-w-[11rem] flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, établissement, e-mail…" className={`${tool} w-full pl-9`} />
        </div>
        {origins.length > 1 && (
          <select className={tool} value={origin} onChange={(e) => setOrigin(e.target.value)} aria-label="Filtrer par origine">
            <option value="">Toutes les origines</option>
            {leads.some((l) => l.source === 'ebook') && <option value={ALL_EBOOKS}>Tous les e-books</option>}
            {origins.map((o) => <option key={o} value={o}>{originLabel(o)}</option>)}
          </select>
        )}
        {view === 'tableau' && (
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Gagnés et perdus
          </label>
        )}
        <span className={`num ml-auto text-xs text-muted-foreground ${view === 'controle' ? 'hidden sm:inline' : ''}`}>{shownCount} lead{shownCount > 1 ? 's' : ''}</span>
      </div>
      {view === 'liste' && (
        <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {chip('ouverts', 'En cours', 'Tous les leads ni gagnés ni perdus')}
          {STAGES.map((s) => chip(s.key, s.label, s.hint))}
          {chip('tous', 'Tous')}
        </div>
      )}

      {error && <div className="rounded-lg border border-destructive px-4 py-2 text-sm text-destructive">{error}</div>}
      {!loading && leads.length === 0 && (
        <p className="surface p-6 text-sm text-muted-foreground">
          Aucun lead pour le moment. Ils arrivent ici dès qu’un prospect prend rendez-vous ou envoie ses documents depuis une landing.
        </p>
      )}

      {view === 'controle' && leads.length > 0 && <LeadControl leads={scoped} only={only} onClearOnly={() => setOnly(null)} onOpen={open} openId={openId} />}

      {/* ───────── Vue Tableau : une colonne par étape ───────── */}
      {boardShown && (
        <div ref={boardRef} style={boardHeight ? { height: boardHeight } : undefined}
          className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0 md:snap-none">
          {columns.map((s) => {
            const col = matching.filter((l) => l.stage === s.key);
            const over = overStage === s.key && dragId !== null;
            return (
              <section key={s.key} aria-label={s.label}
                onDragOver={(e) => { if (dragId) { e.preventDefault(); if (overStage !== s.key) setOverStage(s.key); } }}
                onDrop={(e) => { e.preventDefault(); drop(s.key, e.dataTransfer.getData('text/plain') || dragId); }}
                className={`flex min-h-0 w-[272px] shrink-0 snap-start flex-col rounded-xl border bg-muted/40 transition-colors md:w-auto md:min-w-[168px] md:flex-1 md:basis-0 md:shrink ${over ? 'bg-primary/5 ring-2 ring-primary/40' : ''} ${CLOSED.includes(s.key) ? 'opacity-80' : ''}`}>
                <header className="flex items-center justify-between gap-2 px-3 pb-2 pt-3" title={s.hint}>
                  <span className="flex min-w-0 items-center gap-2 text-sm font-medium"><span className={`h-2 w-2 shrink-0 rounded-full ${STAGE_DOT[s.key]}`} /><span className="leading-tight">{s.label}</span></span>
                  <span className="num rounded-full border bg-card px-2 py-0.5 text-xs text-muted-foreground">{col.length}</span>
                </header>
                <div className={`min-h-[96px] flex-1 space-y-2 overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-width:thin] ${boardHeight ? '' : 'max-h-[calc(100vh-330px)]'}`}>
                  {col.map((l) => {
                    const ad = adLabel(l);
                    const stale = isDue(l) || nothingPlanned(l);
                    return (
                      <article key={l.id} draggable
                        onDragStart={(e) => { e.dataTransfer.setData('text/plain', l.id); e.dataTransfer.effectAllowed = 'move'; setDragId(l.id); }}
                        onDragEnd={() => { setDragId(null); setOverStage(null); }}
                        onClick={() => open(l.id)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(l.id); } }}
                        tabIndex={0} role="button" aria-label={`Ouvrir ${leadTitle(l)}`}
                        className={`surface surface-hover cursor-pointer select-none p-3 text-sm ${dragId === l.id ? 'opacity-40' : ''} ${isLate(l) ? 'border-l-4 border-l-destructive' : stale ? 'border-l-4 border-l-warn' : ''} ${openId === l.id ? 'ring-2 ring-primary/40' : ''}`}>
                        <div className="truncate font-medium">{leadTitle(l)}</div>
                        {l.company && l.name && <div className="truncate text-xs text-muted-foreground">{l.name}</div>}
                        <div className="mt-2 flex flex-col gap-1 text-[12px]">{signals(l, true)}</div>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span className="rounded-full bg-muted px-2 py-0.5">{originLabel(l.origin)}</span>
                          {ad && <span className="max-w-full truncate rounded-full bg-muted px-2 py-0.5" title={`Pub « ${ad} »`}>{ad}</span>}
                          {l.submission_id && <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5"><FileText className="h-3 w-3" /> Documents</span>}
                          {l.client_id && <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-primary"><LayoutDashboard className="h-3 w-3" /> Dossier essai</span>}
                          <span className="ml-auto">{relativeDay(l.last_event_at)}</span>
                        </div>
                      </article>
                    );
                  })}
                  {!col.length && <p className="px-2 py-5 text-center text-xs text-muted-foreground">{over ? 'Déposer ici' : 'Aucun lead'}</p>}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* ───────── Vue Liste ───────── */}
      {view === 'liste' && leads.length > 0 && (
        listed.length === 0 ? <p className="surface p-6 text-sm text-muted-foreground">Aucun lead ne correspond à ce filtre.</p> : (
          <>
            <div className="surface hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left">
                    {['Lead', 'Étape', 'Origine', 'Ce qui est prévu', 'Suivi par', 'Dernier mouvement'].map((h) => <th key={h} className="eyebrow px-4 py-2.5 font-normal">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {listed.map((l) => {
                    const ad = adLabel(l);
                    return (
                      <tr key={l.id} {...rowAction(() => open(l.id))} className={`cursor-pointer border-b transition-colors last:border-0 hover:bg-muted/40 ${openId === l.id ? 'bg-muted/60' : ''}`}>
                        <td className="max-w-[22rem] px-4 py-3">
                          <div className="truncate font-medium">{leadTitle(l)}</div>
                          <div className="truncate text-xs text-muted-foreground">{[l.company && l.name ? l.name : null, l.kind, l.city].filter(Boolean).join(' · ') || l.email}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGE_TONE[l.stage]}`}>{stageLabel(l.stage)}</span></td>
                        <td className="px-4 py-3 text-muted-foreground">
                          <div className="whitespace-nowrap">{originLabel(l.origin)} · {SOURCE_LABEL[l.source]}</div>
                          {ad && <div className="truncate text-xs">pub « {ad} »</div>}
                        </td>
                        <td className="px-4 py-3"><div className="flex flex-col gap-0.5 text-[13px]">{signals(l)}{l.submission_id && <span className="inline-flex items-center gap-1 text-muted-foreground"><FileText className="h-3.5 w-3.5" /> Documents reçus</span>}</div></td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{advisorName(l.advisor_id) ?? '—'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{relativeDay(l.last_event_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="space-y-2 md:hidden">
              {listed.map((l) => (
                <button key={l.id} onClick={() => open(l.id)} className="surface w-full p-3 text-left">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{leadTitle(l)}</div>
                      <div className="truncate text-xs text-muted-foreground">{[l.company && l.name ? l.name : null, originLabel(l.origin)].filter(Boolean).join(' · ')}</div>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGE_TONE[l.stage]}`}>{stageLabel(l.stage)}</span>
                  </div>
                  <div className="mt-2 flex flex-col gap-0.5 text-[13px]">{signals(l)}</div>
                </button>
              ))}
            </div>
          </>
        )
      )}

      {/* ───────── Fiche du lead : volet à droite ───────── */}
      <AnimatePresence>
        {opened && (
          <>
            <motion.div key="voile" className="fixed inset-0 z-40 !mt-0 bg-black/25" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
            <motion.aside key={opened.id} role="dialog" aria-modal="true" aria-label={`Fiche de ${leadTitle(opened)}`}
              className="fixed inset-y-0 right-0 z-50 !mt-0 flex w-full max-w-[520px] flex-col border-l bg-background shadow-2xl"
              initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}>
              {(() => {
                const l = opened;
                const ad = adLabel(l);
                const events = eventsByLead[l.id];
                const tel = l.phone?.replace(/[^0-9]/g, '');
                return (
                  <>
                    <header className="flex items-start gap-3 border-b px-5 py-4">
                      <div className="min-w-0 flex-1">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STAGE_TONE[l.stage]}`}>{stageLabel(l.stage)}</span>
                        <h2 className="mt-2 truncate text-lg font-semibold tracking-tight">{leadTitle(l)}</h2>
                        <p className="truncate text-sm text-muted-foreground">
                          {[l.company && l.name ? l.name : null, SOURCE_LABEL[l.source], originLabel(l.origin), ad ? `pub « ${ad} »` : null, l.kind, l.city].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <button onClick={close} aria-label="Fermer la fiche" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-4 w-4" /></button>
                    </header>

                    <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
                      <div className="flex flex-col gap-2 text-sm">
                        <a href={gmail({ to: l.email })} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-primary hover:underline"><Mail className="h-4 w-4 shrink-0" /> <span className="truncate">{l.email}</span></a>
                        {(l.alt_emails ?? []).map((alt) => (
                          <a key={alt} href={gmail({ to: alt })} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-primary hover:underline"><Mail className="h-4 w-4 shrink-0" /> <span className="truncate">{alt}</span></a>
                        ))}
                        {l.phone && (
                          <span className="flex flex-wrap items-center gap-x-5 gap-y-2">
                            <a href={`tel:+${tel}`} className="inline-flex items-center gap-2 text-primary hover:underline"><Phone className="h-4 w-4 shrink-0" /> {l.phone}</a>
                            <a href={`https://wa.me/${tel}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-primary hover:underline"><MessageCircle className="h-4 w-4 shrink-0" /> WhatsApp</a>
                          </span>
                        )}
                      </div>

                      {onOutcome && bookingToConfirm(l) && (
                        <div className="surface space-y-3 p-3.5 text-sm">
                          <div>
                            <div className="font-medium text-warn">Le rendez-vous a-t-il eu lieu ?</div>
                            <p className="mt-0.5 text-[13px] text-muted-foreground">Prévu {relativeDay(l.booking_start!)}, {dateTime(l.booking_start!)}. Sinon, le lead repart en relance.</p>
                          </div>
                          <div className="grid grid-cols-2 gap-2 sm:flex">
                            <Button size="sm" className="h-9" onClick={() => onOutcome(l.id, true)}>Oui, RDV fait</Button>
                            <Button size="sm" variant="outline" className="h-9" onClick={() => onOutcome(l.id, false)}>Non, absent</Button>
                          </div>
                        </div>
                      )}

                      {onContact && !CLOSED.includes(l.stage) && !bookingToConfirm(l) && (
                        <div className="surface space-y-3 p-3.5 text-sm">
                          <div>
                            <div className={`font-medium ${isLate(l) ? 'text-destructive' : isDue(l) ? 'text-warn' : ''}`}>{followUpLabel(l) ?? 'Pas de relance en cours'}</div>
                            <p className="mt-0.5 text-[13px] text-muted-foreground">
                              {l.last_contact_at ? `Dernier contact ${relativeDay(l.last_contact_at)}, ${dateTime(l.last_contact_at)}. ` : l.contact_count ? 'Déjà contacté, date non notée. ' : ''}
                              {followUp(l)?.why === 'date' ? 'La date choisie remplace la règle des 72 h.' : 'Pas de réponse ? Note ton contact : il revient dans 72 h, ou le lundi si ça tombe un week-end.'}
                            </p>
                          </div>
                          <div className="grid gap-2 sm:flex sm:flex-wrap">
                            {([['appel', 'Appel sans réponse', PhoneMissed], ['whatsapp', 'WhatsApp envoyé', MessageCircle], ['email', 'E-mail envoyé', Mail]] as const).map(([channel, label, Icon]) => (
                              <Button key={channel} size="sm" variant="outline" className="h-9" disabled={logging !== null} onClick={() => logContact(l.id, channel)}>
                                <Icon className="mr-1.5 h-4 w-4" /> {label}
                              </Button>
                            ))}
                          </div>
                        </div>
                      )}

                      {(hasUpcomingBooking(l) || l.submission_id || (l.booking_status === 'cancelled' && !CLOSED.includes(l.stage))) && (
                        <div className="surface space-y-2 p-3.5 text-sm">
                          {hasUpcomingBooking(l) && (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-2 font-medium text-info"><CalendarClock className="h-4 w-4" /> RDV {relativeDay(l.booking_start!)}, {dateTime(l.booking_start!)}</span>
                              {l.booking_url && <a href={l.booking_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-primary hover:underline"><Video className="h-4 w-4" /> Lien de visio</a>}
                            </div>
                          )}
                          {l.booking_status === 'cancelled' && !CLOSED.includes(l.stage) && <div className="text-warn">Rendez-vous annulé</div>}
                          {l.submission_id && (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-2 text-muted-foreground"><FileText className="h-4 w-4" /> Documents reçus</span>
                              {onOpenDocuments && <button onClick={onOpenDocuments} className="text-primary hover:underline">Voir ses documents</button>}
                            </div>
                          )}
                        </div>
                      )}

                      {(l.client_id || onPrepareTrial) && (
                        <div className="surface flex flex-col gap-3 p-3.5 text-sm sm:flex-row sm:items-center sm:justify-between">
                          <div className="min-w-0 sm:flex-1">
                            <div className="inline-flex items-center gap-2 font-medium"><LayoutDashboard className="h-4 w-4 text-primary" /> Dashboard test</div>
                            <p className="mt-0.5 text-[13px] text-muted-foreground">
                              {l.client_id
                                ? 'Son dossier essai est ouvert : ses fichiers et ses calls y arrivent seuls.'
                                : 'Ouvre son dossier essai avec les fichiers qu\'il a envoyés et ses calls, pour préparer le dashboard à lui présenter.'}
                            </p>
                            {trialError && preparing === null && <p className="mt-1 text-[13px] text-destructive">{trialError}</p>}
                          </div>
                          {l.client_id
                            ? onOpenClient && <Button size="sm" className="h-9" onClick={() => onOpenClient(l.client_id!)}>Ouvrir le dossier</Button>
                            : <Button size="sm" className="h-9" disabled={preparing === l.id} onClick={() => prepareTrial(l.id)}>{preparing === l.id ? 'Préparation…' : 'Préparer le dashboard test'}</Button>}
                        </div>
                      )}

                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-[13px] font-medium">Étape
                          <select className={`${field} mt-1`} value={l.stage} onChange={(e) => onUpdate(l.id, { stage: e.target.value as LeadStage })}>
                            {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                          </select>
                        </label>
                        <label className="text-[13px] font-medium">Suivi par
                          <select className={`${field} mt-1`} value={l.advisor_id ?? ''} onChange={(e) => onUpdate(l.id, { advisor_id: e.target.value || null })}>
                            <option value="">Personne</option>
                            {advisors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                          </select>
                        </label>
                        <label className="text-[13px] font-medium">Prochaine action
                          <input className={`${field} mt-1`} defaultValue={l.next_action ?? ''} placeholder="Relancer, envoyer la proposition…"
                            onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== l.next_action) onUpdate(l.id, { next_action: v }); }} />
                        </label>
                        <label className="text-[13px] font-medium" title="Cas particulier : cette date remplace la relance à 72 h. Vide, la règle s’applique.">À recontacter le (remplace les 72 h)
                          <input type="date" className={`${field} mt-1`} value={l.next_action_at ?? ''} onChange={(e) => onUpdate(l.id, { next_action_at: e.target.value || null })} />
                        </label>
                      </div>
                      {l.stage === 'perdu' && (
                        <label className="block text-[13px] font-medium">Raison de la perte
                          <input className={`${field} mt-1`} defaultValue={l.lost_reason ?? ''} placeholder="Trop cher, pas le bon moment, injoignable…"
                            onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== l.lost_reason) onUpdate(l.id, { lost_reason: v }); }} />
                        </label>
                      )}
                      <label className="block text-[13px] font-medium">Notes
                        <textarea className={`${field} mt-1 h-24 py-2`} defaultValue={l.notes ?? ''} placeholder="Contexte, taille de l’établissement, ce qui a été dit…"
                          onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== l.notes) onUpdate(l.id, { notes: v }); }} />
                      </label>

                      <div>
                        <p className="eyebrow">Historique</p>
                        <div className="mt-2 flex gap-2">
                          <input className={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ce qu’il a dit, une info utile…"
                            onKeyDown={async (e) => { if (e.key === 'Enter' && note.trim()) { if ((await onNote(l.id, note.trim())) !== false) setNote(''); } }} />
                          <Button variant="outline" size="sm" className="h-10" disabled={!note.trim()} onClick={async () => { if ((await onNote(l.id, note.trim())) !== false) setNote(''); }}>Ajouter</Button>
                        </div>
                        {events === undefined ? (
                          <p className="mt-3 text-sm text-muted-foreground">Chargement…</p>
                        ) : events.length === 0 ? (
                          <p className="mt-3 text-sm text-muted-foreground">Rien dans l’historique.</p>
                        ) : (
                          <ol className="mt-4 space-y-3 border-l pl-4">
                            {events.map((ev) => (
                              <li key={ev.id} className="relative text-sm">
                                <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-primary ring-4 ring-background" />
                                <div>{ev.detail ?? ev.kind}</div>
                                <div className="mt-0.5 text-xs text-muted-foreground">{dateTime(ev.created_at)}</div>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    </div>

                    {canDelete && (
                      <footer className="flex flex-wrap items-center gap-2 border-t px-5 py-3 text-sm">
                        {confirmDelete ? (
                          <>
                            <span className="text-destructive">Supprimer ce lead et son historique ?{l.submission_id ? ' Ses documents ne sont pas supprimés.' : ''}</span>
                            <Button variant="destructive" size="sm" onClick={() => { onDelete(l.id); setConfirmDelete(false); setOpenId(null); }}>Oui, supprimer</Button>
                            <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>Annuler</Button>
                          </>
                        ) : (
                          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-destructive" onClick={() => setConfirmDelete(true)}>
                            <Trash2 className="mr-1 h-4 w-4" /> Supprimer le lead
                          </Button>
                        )}
                      </footer>
                    )}
                  </>
                );
              })()}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
