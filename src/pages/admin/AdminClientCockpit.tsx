// Cockpit d'un client générique : contexte → fichiers → charte → standardisation →
// génération dashboard → workflow de statut → chat d'itération (Phase 3, jalon de preuve).
import { AppLoading } from '@/components/layout/AppLoading';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Scale, Sigma, Sparkles, Globe, Search, FileUp, Wand2, LayoutDashboard, BookOpen, Palette, Trash2, Eye, Loader2, Check, CheckCircle2, AlertCircle, ArrowRight, Home, Activity, ChevronLeft, ChevronRight, SlidersHorizontal, Waypoints, KeyRound, CalendarRange, CalendarClock, ListOrdered, MessageSquare, LayoutTemplate, PlugZap, Mic, ShieldCheck, PencilLine, FileQuestion, Settings } from 'lucide-react';
import { FlowMapPanel } from '@/components/flows/FlowMapPanel';
import { RestaurantSetupPanel } from '@/components/generic/RestaurantSetupPanel';
import { ShopOnboardingPanel } from '@/components/generic/ShopOnboardingPanel';
import { DocRequestsPanel } from '@/components/generic/DocRequestsPanel';
import { piecesToRequest } from '../../../supabase/functions/_shared/reliability';
import { PaymentPanel } from '@/components/generic/PaymentPanel';
import { AppShell, type ShellNavItem } from '@/components/layout/AppShell';
import { StaffShell } from '@/components/layout/StaffShell';
import { PageFade } from '@/components/motion';
import { BrandPanel } from '@/components/generic/BrandPanel';
import { BenchmarksPanel } from '@/components/generic/BenchmarksPanel';
import { QualityCheck } from '@/components/generic/QualityCheck';
import { AuditDeep, type AuditPatch } from '@/components/generic/AuditDeep';
import { ChecksList } from '@/components/generic/ChecksList';
import { Segmented } from '@/components/generic/Segmented';
import { applyAuditPatch, crossChecksOf, isOpenCheck, proofOf, type AuditReview, type Row as AuditRow } from '../../../supabase/functions/_shared/audit';
import { overridesFrom, reviewFrom, type MonthDecision } from '../../../supabase/functions/_shared/decisions';
import { carryOutdated, type CarryUsed } from '../../../supabase/functions/_shared/auditPlan';
import { toast } from 'sonner';
import { RowDecision, hasDecision, primaryDecision, type DecisionMeta } from '@/components/generic/RowDecision';
import { carryDrafts, decisionKey, draftsOf, enqueueDecision, rowById, withDecisions, withInput, withSavedRow, type QueuedDecision } from '@/lib/reviewQueue';
import { ChatProposalPanel, type ChatProposal } from '@/components/generic/ChatProposalPanel';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { StandardizedTableEditor } from '@/components/generic/StandardizedTableEditor';
import { DataStepBar, SectorChecklist, StepDot } from '@/components/generic/DataGuide';
import { SourcesChangedNotice } from '@/components/generic/SourcesChangedNotice';
import { SourceDocPane, rowRefs } from '@/components/generic/SourceDocViewer';
import { currentStep, defaultView, monthGuide, monthKinds, monthThread, monthViews, needsCheck, sectorCoverage, viewOfStep, type DataViewKey, type GuideStep, type ThreadStep } from '../../../supabase/functions/_shared/dataGuide';
import { monthVerdict, type CheckCtx } from '../../../supabase/functions/_shared/verdict';
import { materialityPct } from '../../../supabase/functions/_shared/materiality';
import { StandardizedReview } from '@/components/generic/StandardizedReview';
import { DashboardChat } from '@/components/generic/DashboardChat';
import { DashboardFrame } from '@/components/generic/DashboardFrame';
import { useFitHeight } from '@/hooks/useFitHeight';
import { ForecastPanel } from '@/components/generic/ForecastPanel';
import { CashEventsPanel } from '@/components/generic/CashEventsPanel';
import { cleanEvents, type CashEvent } from '../../../supabase/functions/_shared/cashEvents';
import { ForcedWidgetsPanel } from '@/components/generic/ForcedWidgetsPanel';
import { AssistantChat } from '@/components/generic/AssistantChat';
import { ClientCallsPanel } from '@/components/calls/ClientCallsPanel';
import { MissingItemsTable } from '@/components/generic/MissingItemsTable';
import { CounterpartiesPanel, type CpOp } from '@/components/generic/CounterpartiesPanel';
import { StructuredAnswers, type CostParamsLite } from '@/components/generic/StructuredAnswers';
import { analyzeFile, analyzeStoredFiles, classifyFiles, coveredMonths, runStandardize, setFileKind, type StdProgress, lendingPeriod } from '@/lib/standardize';
import { ContextView } from '@/components/generic/ContextView';
import { FileKindSelect, kindNoteText } from '@/components/generic/FileKind';
import { lineSources, type DocKind } from '../../../supabase/functions/_shared/docKinds';
import { SourceCoverage } from '@/components/generic/SourceCoverage';
import { ConnectorsPanel } from '@/components/generic/ConnectorsPanel';
import { ClientAccessPanel } from '@/components/generic/ClientAccessPanel';
import { ReportLayoutPanel } from '@/components/generic/ReportLayoutPanel';
import { ClientRatiosPanel } from '@/components/generic/ClientRatiosPanel';
import { brandIsSet, fullSiteUrl, sameSite, siteFollowUp, type SiteSide } from '@/lib/siteLink';
import { usePageTitle } from '@/components/layout/RouteTitle';
import { ClientSettingsPanel } from '@/components/admin/ClientSettingsPanel';
import { ClientProfileNotice } from '@/components/admin/ClientProfileNotice';
import { lastStaffList } from '@/components/layout/useStaffNav';
import { invokeFn, currentPeriod, shiftPeriod, periodLabel, periodFromParam, productionPeriod, DASHBOARD_STATUSES, STATUS_LABELS, logActivity } from '@/lib/genericApi';
import { CLIENT_CATEGORIES } from '@/lib/staff';
import { extractTextFromFile } from '@/lib/extractText';
import { generationView, GENERATION_TTL_MIN, type GenerationRow } from '../../../supabase/functions/_shared/generation';
import { askConfirm } from '@/components/common/ConfirmDialog';
import { MonthsBatchPanel } from '@/components/generic/MonthsBatchPanel';
import { GroupMembersPanel } from '@/components/generic/GroupPanel';
import { YearPanel } from '@/components/generic/YearPanel';
import { ValuationPanel } from '@/components/generic/ValuationPanel';

const BUCKET = 'client-files';
// Période couverte par un fichier : « 31/07 → 20/08/26 » ou « janv. → août 2026 » pour les exports mensuels.
const fmtRange = (from: string, to?: string) => {
  const d = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  if (!to || to === from) return `${d(from)}/${from.slice(2, 4)}`;
  if (from.slice(8, 10) === '01' && to.slice(0, 7) !== from.slice(0, 7)) return `${periodLabel(`${from.slice(0, 7)}-01`)} → ${periodLabel(`${to.slice(0, 7)}-01`)}`;
  return `${d(from)} → ${d(to)}/${to.slice(2, 4)}`;
};

// Catégories de documents par activité (le moteur les mappe vers le bon traitement comptable).
const DOC_CATEGORIES: Record<string, { value: string; label: string }[]> = {
  ecommerce: [
    { value: '', label: 'Auto' },
    { value: 'shopify', label: 'Shopify / site' },
    { value: 'psp', label: 'PSP (Stripe, PayPal…)' },
    { value: 'bank', label: 'Banque' },
    { value: 'ads', label: 'Publicité (Meta, Google…)' },
    { value: 'accounting', label: 'Données comptables' },
    { value: 'ignore', label: 'Ignorer' },
  ],
  // Restauration : mêmes rôles que le moteur (revenue / psp / bank / expense…), dits avec les mots du métier.
  restaurant: [
    { value: '', label: 'Auto' },
    { value: 'revenue', label: 'Ventes (rapport de caisse)' },
    { value: 'psp', label: 'Encaissements (cartes, plateformes de livraison)' },
    { value: 'bank', label: 'Banque' },
    { value: 'expense', label: 'Charge (matières, paie, loyer, énergie…)' },
    { value: 'ads', label: 'Marketing' },
    { value: 'accounting', label: 'Données comptables' },
    { value: 'internal', label: 'Interne' },
    { value: 'ignore', label: 'Ignorer' },
  ],
  default: [
    { value: '', label: 'Auto' },
    { value: 'revenue', label: 'CA (facturé)' },
    { value: 'psp', label: 'Réception / PSP' },
    { value: 'bank', label: 'Banque' },
    { value: 'ads', label: 'Publicité' },
    { value: 'accounting', label: 'Données comptables' },
    { value: 'expense', label: 'Charge' },
    { value: 'internal', label: 'Interne' },
    { value: 'ignore', label: 'Ignorer' },
  ],
};

// Bloc de travail. `step` : numéro d'ordre (remplace l'icône) quand l'onglet se lit comme une suite d'étapes ;
// `hint` : une ligne qui dit quoi faire dans ce bloc.
function Section({ icon, title, children, action, step, hint, className = '', id }: { icon?: ReactNode; title: string; children: ReactNode; action?: ReactNode; step?: number; hint?: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`surface p-5 sm:p-6 min-w-0 scroll-mt-24 transition-shadow ${className}`}>
      <div className="flex items-start gap-x-2.5 gap-y-3 mb-4 flex-wrap">
        <span className={`h-8 w-8 grid place-items-center rounded-lg shrink-0 ${step ? 'bg-primary text-primary-foreground text-sm font-semibold num' : 'bg-muted text-primary'}`}>{step ?? icon}</span>
        <div className="flex-1 min-w-[160px]">
          <h2 className="font-semibold leading-8">{title}</h2>
          {hint && <p className="text-xs text-muted-foreground leading-snug">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

// En-tête d'onglet, le même partout : ce qu'on fait ici (une phrase), et les actions de l'onglet à droite.
function TabHead({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-x-6 gap-y-3 flex-wrap">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {hint && <p className="text-sm text-muted-foreground mt-0.5 max-w-3xl">{hint}</p>}
      </div>
      {children && <div className="flex items-center gap-2 flex-wrap">{children}</div>}
    </div>
  );
}

const KEEP_NOTICE = '__keep_notice__';

// Onglet Dashboard : UNE page. Le rapport à gauche, UN panneau à droite ; un sélecteur en haut du panneau fait passer
// de l'assistant aux 3 points et à la mise en page (les réglages sont derrière l'icône, à droite du sélecteur).
type DashView = 'read' | 'layout' | 'settings';
const DASH_VIEWS: { key: DashView; label: string; icon: typeof MessageSquare; hint: string }[] = [
  { key: 'read', label: 'Assistant', icon: MessageSquare, hint: 'Pose une question sur les chiffres ou demande un ajustement du rapport.' },
  { key: 'layout', label: '3 points et mise en page', icon: LayoutTemplate, hint: 'Les 3 points du mois, les pages, les blocs et les titres : à la main, sans IA.' },
];
// Rapport à gauche (collé en haut quand on descend), panneau de l'outil à droite : la colonne de droite garde la même
// largeur, le rapport ne bouge donc pas quand on change d'outil. L'un sous l'autre sous 1280 px.
const WORK_GRID = 'grid gap-5 items-start xl:grid-cols-[minmax(0,1fr)_440px] 2xl:grid-cols-[minmax(0,1fr)_500px] min-[2200px]:grid-cols-[minmax(0,1fr)_620px]';
const SIDE_FRAME = 'h-[70vh] xl:h-[calc(100vh-7rem)] min-h-[520px]';
// Rapport calé sur l'écran : il finit au bas de la fenêtre, quelle que soit la hauteur de ce qui le précède.
const STICK_TOP = 80; // px : où une colonne collante se fige sous l'en-tête (classe top-20)
const FIT_SIDE = { minWidth: 1280, stickyTop: STICK_TOP }; // rapport à côté de l'outil de la vue (colonne collante, dès xl)

export default function AdminClientCockpit() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, isSuperAdmin, seesAllClients } = useAuth();

  const [client, setClient] = useState<any>(null);
  const [clientMissing, setClientMissing] = useState<string | null>(null);
  // Période réelle de la base de valorisation, donnée par l'onglet (un dossier de 9 mois ne dit pas « sur les 12 mois »).
  const [valuationSpan, setValuationSpan] = useState<string | null>(null);
  // Mois ouvert : celui de l'adresse (`mois=2026-11`, posé par l'accueil et la production), sinon le mois à produire
  // (le mois précédent). Avant, le dossier s'ouvrait sur le dernier mois ayant des données : en début de mois, on
  // tombait sur le mois déjà publié au lieu du mois à commencer.
  const moisFromUrl = periodFromParam(new URLSearchParams(window.location.search).get('mois'));
  const [period, setPeriodState] = useState(() => moisFromUrl ?? productionPeriod());
  const periodPicked = useRef(!!moisFromUrl);   // mois choisi (adresse ou geste) : plus de choix automatique
  const setPeriod = (p: string) => { periodPicked.current = true; setPeriodState(p); };
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([]);
  const [periodsLoaded, setPeriodsLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [showPay, setShowPay] = useState(false);   // panneau « Lien de paiement » d'un dossier essai (phase 60)
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'running' | 'success' | 'error'; text: string } | null>(null);
  const [missingReply, setMissingReply] = useState<string | null>(null);   // réponse de l'IA aux « pièces manquantes »
  const [stdProgress, setStdProgress] = useState<StdProgress | null>(null);
  const [genActive, setGenActive] = useState(false); // génération en cours (tâche de fond) → on bloque un nouveau clic

  const [contextText, setContextText] = useState('');
  const [siteUrl, setSiteUrl] = useState('');
  // Assistant du dashboard : à droite du rapport sur grand écran (on lit les chiffres en posant la question), ou en dessous.
  const [dashView, setDashView] = useState<DashView>('read');
  const [cashEvents, setCashEvents] = useState<CashEvent[]>([]); // échéances notées au dossier (onglet Prévisionnel)
  const [previewPage, setPreviewPage] = useState<string | null>(null);
  const [currentContext, setCurrentContext] = useState<any>(null);
  const [files, setFiles] = useState<any[]>([]);
  const [sd, setSd] = useState<any>(null);
  // Pièces prêtées par un autre mois (export multi-mois déposé une seule fois) : mois d'origine et ses fichiers.
  const [lent, setLent] = useState<{ from: string; files: any[] } | null>(null);
  const [editData, setEditData] = useState<any>({ sections: [] });
  const [selRow, setSelRow] = useState<{ id: string; ref: number } | null>(null);   // Données › Vérifier : chiffre ouvert à côté
  const [figFilter, setFigFilter] = useState<'check' | 'gaps' | 'ia' | 'all'>('check');
  // Ce que l'assistant de standardisation propose, en attente de confirmation (rien n'est enregistré avant).
  const [chatProposal, setChatProposal] = useState<ChatProposal | null>(null);
  // Vérifier › « Corriger la lecture » : le volet s'ouvre sur ce chiffre, qui reste ouvert derrière.
  const [fixRow, setFixRow] = useState<{ id: string; label: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [dash, setDash] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  // Version publiée que le client voit pour ce mois (la plus récente) : peut être plus ancienne que la version affichée ici.
  const [clientSees, setClientSees] = useState<{ id: string; version: number } | null>(null);
  const [guidanceText, setGuidanceText] = useState('');
  const [prevMonths, setPrevMonths] = useState<{ period: string; data: any }[]>([]); // Contrôle qualité : 3 mois précédents
  const [forecastMonth, setForecastMonth] = useState<Record<string, number> | null>(null); // Audit approfondi : le prévu du mois
  // Mois pour lequel les mois précédents et le prévu ont été chargés : à l'ouverture, la page part du mois courant avant
  // d'aller sur le mois demandé ; tant que ce n'est pas le bon mois, on n'affiche pas le contrôle (sinon faux écarts).
  const [qcInputsFor, setQcInputsFor] = useState<string | null>(null);
  const [auditLocal, setAuditLocal] = useState<AuditReview | null | undefined>(undefined); // notes affichées avant la fin de l'enregistrement
  const auditQueue = useRef<Promise<void>>(Promise.resolve());
  const auditPending = useRef(0);
  // Données › Vérifier : décisions affichées tout de suite, en attente d'envoi (un seul envoi, une seule relecture du mois),
  // motif de chaque valeur tapée, et chiffres « à vérifier » vus depuis l'ouverture (un chiffre tranché reste dans la liste).
  const [queue, setQueue] = useState<QueuedDecision[]>([]);
  const queueRef = useRef<QueuedDecision[]>([]);
  queueRef.current = queue;
  const [queueError, setQueueError] = useState<string | null>(null);
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [checkSeen, setCheckSeen] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] });
  // Demandes de pièces du dossier (Données attendues) : leur réception compte dans l'étape « Rassembler ».
  const [docReqs, setDocReqs] = useState<{ required: boolean | null; status: string | null; label: string | null }[]>([]);
  // Onglet actif stocké dans l'URL (?tab=…) : le bouton « retour » du navigateur restaure
  // l'onglet où l'on était (ex. Audit) au lieu de repartir sur Home.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = (searchParams.get('tab') ?? 'home') as 'home' | 'data' | 'audit' | 'context' | 'calls' | 'flows' | 'custom' | 'forecast' | 'year' | 'valuation' | 'dashboard' | 'shop' | 'sources' | 'access' | 'settings';
  const setTab = (t: 'home' | 'data' | 'audit' | 'context' | 'calls' | 'flows' | 'custom' | 'forecast' | 'year' | 'valuation' | 'dashboard' | 'shop' | 'sources' | 'access' | 'settings') =>
    setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('tab', t); return p; }, { replace: true });

  // Libellés lisibles des opérations (pour le bandeau d'état).
  const OP_LABELS: Record<string, string> = {
    standardize: 'Lecture des pièces', generate: 'Génération du rapport', validate: 'Validation du mois',
    'save-sd': 'Enregistrement', 'save-corrections': 'Enregistrement des corrections', status: 'Changement de statut',
    files: 'Mise à jour des fichiers', classify: 'Classement des fichiers', decide: 'Enregistrement de tes décisions', 'answer-missing': 'Mise à jour des données', counterparties: 'Qualification des contreparties', structured: 'Enregistrement des réponses',
    guidance: 'Enregistrement des consignes', ingest: 'Analyse de la transcription',
    'extract-file': 'Extraction du fichier', context: 'Lecture du contexte', 'context-site': 'Lecture du site du client', 'brand-site': 'Analyse de la charte du site', 'context-web': 'Recherche sur le web',
  };

  // Extrait le texte d'un fichier joint (txt/md/docx/pdf) et l'ajoute au champ cible.
  const attachToField = (file: File | null | undefined, setter: (updater: (prev: string) => string) => void) =>
    run('extract-file', async () => {
      if (!file) return;
      const txt = await extractTextFromFile(file);
      if (!txt) throw new Error('Aucun texte extrait de ce fichier.');
      setter((prev) => (prev && prev.trim() ? prev + '\n\n' : '') + txt);
    });

  // fn peut renvoyer un message de succès (ex. résumé de ce que l'IA a compris et appliqué),
  // ou KEEP_NOTICE quand l'opération continue en arrière-plan (le bandeau « en cours » doit rester).
  const run = async (key: string, fn: () => Promise<void | string>) => {
    const label = OP_LABELS[key] ?? key;
    setBusy(key); setError(null);
    setNotice({ kind: 'running', text: `${label} en cours…` });
    try {
      const out = await fn();
      if (out === KEEP_NOTICE) return;
      setNotice({ kind: 'success', text: typeof out === 'string' && out ? out : `${label} : terminé.` });
      window.setTimeout(() => setNotice((n) => (n?.kind === 'success' ? null : n)), typeof out === 'string' && out ? 10000 : 4000);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      setNotice({ kind: 'error', text: `${label} : échec — ${msg}` });
    } finally { setBusy(null); }
  };

  const loadClient = useCallback(async () => {
    const { data, error: cErr } = await supabase.from('clients' as any).select('*, activity_types:activity_type_id(slug, name)').eq('id', id).maybeSingle();
    // Dossier introuvable ou hors de son périmètre : on le dit, au lieu d'un chargement sans fin.
    if (!data) setClientMissing(cErr ? `Lecture impossible : ${cErr.message}` : 'Dossier introuvable, ou réservé à un autre conseiller.');
    setClient(data);
  }, [id]);

  const loadContext = useCallback(async () => {
    const { data } = await supabase.from('contexts' as any).select('*').eq('client_id', id).eq('is_current', true).maybeSingle();
    setCurrentContext(data);
  }, [id]);

  // Fichiers dont le contenu n'existe plus dans le stockage (à redéposer) — signalés dans la liste.
  const [missingContent, setMissingContent] = useState<Set<string>>(new Set());
  const loadFiles = useCallback(async () => {
    const { data } = await supabase.from('files' as any).select('*').eq('client_id', id).eq('period', period).order('created_at');
    const rows = (data as any[]) ?? [];
    setFiles(rows);
    supabase.from('client_doc_requests' as any).select('required, status, label').eq('client_id', id)
      .then(({ data: reqs }) => setDocReqs(((reqs as any[]) ?? [])));
    const { data: objs } = await supabase.storage.from(BUCKET).list(`${id}/${period}`, { limit: 1000 });
    if (objs) {
      const present = new Set(objs.map((o) => `${id}/${period}/${o.name}`));
      setMissingContent(new Set(rows.filter((r) => r.storage_path && !present.has(r.storage_path)).map((r) => r.id)));
    }
  }, [id, period]);

  // Décisions du mois (chiffres tranchés, revues et notes d'audit) : journal month_decisions, la plus récente fait foi.
  const [monthDecisions, setMonthDecisions] = useState<MonthDecision[]>([]);
  const loadDecisions = useCallback(async () => {
    const { data, error } = await supabase.from('month_decisions_current' as any).select('*').eq('client_id', id).eq('period', period);
    if (error) { setNotice({ kind: 'error', text: `Décisions du mois illisibles : ${error.message}` }); return; }
    setMonthDecisions(((data as unknown) as MonthDecision[]) ?? []);
  }, [id, period]);

  // Le mois affiché et les derniers chiffres chargés pour lui : une relecture qui se termine après un changement de mois
  // n'écrase pas l'écran, et les valeurs en cours de saisie sont reposées sur les chiffres relus.
  const shownKey = useRef('');
  shownKey.current = `${id}|${period}`;
  const savedRef = useRef<{ key: string; data: any } | null>(null);
  const loadStandardized = useCallback(async () => {
    const key = `${id}|${period}`;
    const { data } = await supabase.from('standardized_data' as any).select('*').eq('client_id', id).eq('period', period).eq('is_current', true).maybeSingle();
    if (shownKey.current !== key) return;
    const fresh = (data as any)?.data ?? { sections: [] };
    const before = savedRef.current;
    savedRef.current = data ? { key, data: (data as any).data } : null;
    setSd(data);
    setEditData((prev: any) => (before?.key === key && prev?.meta?.template && fresh?.meta?.template ? carryDrafts(fresh, draftsOf(prev, before.data)) : fresh));
  }, [id, period]);

  const loadDashboard = useCallback(async () => {
    const { data } = await supabase.from('dashboards' as any).select('*').eq('client_id', id).eq('period', period).eq('is_current', true).maybeSingle();
    setDash(data);
    const { data: pub } = await supabase.from('dashboards' as any).select('id, version')
      .eq('client_id', id).eq('period', period).eq('status', 'publie').order('version', { ascending: false }).limit(1).maybeSingle();
    setClientSees((pub as any) ?? null);
    if (data) {
      const { data: h } = await supabase.from('dashboard_status_history' as any).select('*').eq('dashboard_id', (data as any).id).order('created_at', { ascending: false });
      setHistory((h as any[]) ?? []);
    } else { setHistory([]); }
  }, [id, period]);

  useEffect(() => { loadClient(); loadContext(); }, [loadClient, loadContext]);
  useEffect(() => { loadFiles(); loadStandardized(); loadDashboard(); loadDecisions(); }, [loadFiles, loadStandardized, loadDashboard, loadDecisions]);
  useEffect(() => { setGuidanceText(client?.dashboard_guidance ?? ''); }, [client]);
  // Adresse du site : une par dossier. Celle déjà lue pour le contexte, sinon celle donnée pour la charte graphique.
  useEffect(() => { setSiteUrl(''); }, [id]);
  useEffect(() => { setSiteUrl((u) => u || (currentContext as any)?.data?.site?.url || (client as any)?.brand?.site_url || ''); }, [client, currentContext]);
  // La génération écrit sa note d'adaptation dans le contexte → rechargé à chaque nouvelle version du dashboard.
  useEffect(() => { if (dash?.id) loadContext(); }, [dash?.id, loadContext]);

  // Reprise d'une tâche de fond : si une standardisation/génération a été lancée puis la page quittée,
  // on retrouve le marqueur au retour et on suit jusqu'à l'apparition du résultat.
  useEffect(() => {
    if (!id || !period) return;
    const key = `cockpit:job:${id}:${period}`;
    const raw = localStorage.getItem(key);
    if (!raw) return;
    let job: { op: string; at: number };
    try { job = JSON.parse(raw); } catch { localStorage.removeItem(key); return; }
    if (Date.now() - job.at > 5 * 60 * 1000) { localStorage.removeItem(key); return; } // marqueur périmé
    const label = job.op === 'generate' ? 'Génération du rapport' : 'Lecture des pièces';
    setNotice({ kind: 'running', text: `${label} en cours en arrière-plan…` });
    if (job.op === 'generate') setGenActive(true);
    let stop = false;
    const check = async () => {
      const table = job.op === 'generate' ? 'dashboards' : 'standardized_data';
      const { data } = await supabase.from(table as any).select('created_at')
        .eq('client_id', id).eq('period', period).eq('is_current', true)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      const done = data && new Date((data as any).created_at).getTime() > job.at - 3000;
      if (done && !stop) {
        localStorage.removeItem(key);
        if (job.op === 'generate') { setGenActive(false); await loadDashboard(); } else await loadStandardized();
        setNotice({ kind: 'success', text: `${label} terminé.` });
        window.setTimeout(() => setNotice((n) => (n?.kind === 'success' ? null : n)), 4000);
        return true;
      }
      return false;
    };
    const iv = window.setInterval(async () => { if (await check()) clearInterval(iv); }, 4000);
    check().then((d) => { if (d) clearInterval(iv); });
    return () => { stop = true; clearInterval(iv); };
  }, [id, period, loadStandardized, loadDashboard]);

  // À l'ouverture d'un client : lister les mois travaillés (dashboards + données) et se placer sur le plus récent.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Les mois où des fichiers attendent comptent aussi : un dossier essai s'ouvre sur le mois de ses documents.
      const [{ data: dRows }, { data: sRows }, { data: fRows }] = await Promise.all([
        supabase.from('dashboards' as any).select('period').eq('client_id', id),
        supabase.from('standardized_data' as any).select('period').eq('client_id', id),
        supabase.from('files' as any).select('period').eq('client_id', id),
      ]);
      if (cancelled) return;
      const periods = [...new Set([...((dRows as any[]) ?? []), ...((sRows as any[]) ?? []), ...((fRows as any[]) ?? [])].map((r) => r.period).filter(Boolean))]
        .sort((a, b) => (a < b ? 1 : -1)); // décroissant (plus récent d'abord)
      setAvailablePeriods(periods);
      setPeriodsLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [id]);
  // Dossier hors production (test, ponctuel…) sans rien pour le mois à produire : on ouvre son dernier mois travaillé.
  useEffect(() => {
    if (periodPicked.current || !client || !periodsLoaded) return;
    periodPicked.current = true;
    if (client.category !== 'production' && availablePeriods.length && !availablePeriods.includes(productionPeriod())) setPeriodState(availablePeriods[0]);
  }, [client, periodsLoaded, availablePeriods]);
  // Le mois suit l'adresse : recharger la page ou revenir d'un autre écran garde le mois travaillé.
  useEffect(() => {
    setSearchParams((prev) => {
      if (prev.get('mois') === period.slice(0, 7)) return prev;
      const n = new URLSearchParams(prev); n.set('mois', period.slice(0, 7)); return n;
    }, { replace: true });
  }, [period]); // eslint-disable-line react-hooks/exhaustive-deps

  // Liste du choix du mois : mois travaillés + mois à produire + mois en cours + mois affiché, du plus récent au plus ancien.
  const monthOptions = useMemo(
    () => [...new Set([...availablePeriods, productionPeriod(), currentPeriod(), period])].sort((a, b) => (a < b ? 1 : -1)),
    [availablePeriods, period],
  );

  // --- actions ---
  const extractContext = () => run('context', async () => {
    if (!contextText.trim()) throw new Error('Collez du texte de contexte (ou importez un .txt/.md).');
    const res = await invokeFn<{ summary?: string }>('extract-context', { client_id: id, text: contextText });
    setContextText('');
    await loadContext();
    return res?.summary;
  });
  // Le site du client sert deux fois : au contexte (ce qu'il dit de lui) et à la charte graphique (Personnalisation).
  // Une seule adresse pour le dossier : donnée d'un côté, elle lance aussi l'autre s'il n'a pas encore été fait.
  const siteState = { brand: client?.brand, contextSiteUrl: (currentContext as any)?.data?.site?.url as string | undefined };
  const siteOther = (from: SiteSide) => siteFollowUp(from, siteUrl, siteState);
  const runSite = (from: SiteSide) => run(from === 'context' ? 'context-site' : 'brand-site', async () => {
    const url = fullSiteUrl(siteUrl);
    if (!url) throw new Error('Adresse du site invalide (exemple : https://site-du-client.com).');
    setSiteUrl(url);
    const other = siteFollowUp(from, url, siteState);
    const readForContext = async () => {
      const res = await invokeFn<{ summary?: string }>('extract-context', { client_id: id, url });
      await loadContext();
      return res?.summary || 'Site lu pour le contexte.';
    };
    const readForBrand = async () => {
      const res = await invokeFn<{ brand: Record<string, unknown> }>('extract-brand', { client_id: id, url });
      setClient((c) => (c ? { ...c, brand: res.brand } : c));
      return 'Charte graphique déduite du site.';
    };
    const job = (side: SiteSide) => (side === 'context' ? readForContext() : readForBrand());
    // Les deux lectures sont indépendantes (contexte d'un côté, charte de l'autre) : lancées ensemble.
    const [main, side] = await Promise.allSettled([job(from), other ? job(other) : Promise.resolve('')]);
    const why = (r: PromiseRejectedResult) => (r.reason instanceof Error ? r.reason.message : String(r.reason));
    const otherName = other === 'brand' ? 'La charte graphique' : 'Le contexte';
    if (main.status === 'rejected') throw new Error(why(main) + (other && side.status === 'fulfilled' ? ` En revanche : ${side.value}` : ''));
    if (!other) return `${main.value} ${from === 'context' ? 'Charte graphique déjà en place : non modifiée.' : 'Ce site était déjà lu pour le contexte.'}`;
    return side.status === 'fulfilled' ? `${main.value} ${side.value}` : `${main.value} ${otherName} n'a pas suivi : ${why(side)}`;
  });
  const searchWeb = () => run('context-web', async () => {
    const res = await invokeFn<{ summary?: string }>('extract-context', { client_id: id, search: true });
    await loadContext();
    return res?.summary;
  });

  const uploadFiles = (fileList: FileList) => run('files', async () => {
    for (const f of Array.from(fileList)) {
      const path = `${id}/${period}/${f.name}`;
      const up = await supabase.storage.from(BUCKET).upload(path, f, { upsert: true, contentType: f.type || undefined });
      if (up.error) throw up.error;
      // Même nom = même objet de stockage : on MET À JOUR la ligne existante au lieu d'en créer une 2e
      // (sinon supprimer l'ancienne effaçait l'objet partagé et laissait la nouvelle sans contenu).
      const { data: existing, error: exErr } = await supabase.from('files' as any).select('id').eq('client_id', id).eq('storage_path', path);
      if (exErr) throw exErr;
      // Sans fiche, la pièce est dans le stockage mais invisible pour la lecture : un refus doit se voir.
      const rec = (existing as any[])?.length
        ? await supabase.from('files' as any).update({ original_name: f.name, status: 'uploaded', updated_at: new Date().toISOString() }).eq('client_id', id).eq('storage_path', path)
        : await supabase.from('files' as any).insert({
          client_id: id, period, original_name: f.name, storage_path: path, status: 'uploaded', uploaded_by: user?.id ?? null,
        });
      if (rec.error) throw new Error(`${f.name} : pièce envoyée mais non enregistrée au dossier (${rec.error.message}).`);
      // Reconnaissance immédiate (source, période couverte) — un échec n'empêche jamais le dépôt.
      const { data: row } = await supabase.from('files' as any).select('id, original_name, storage_path, detected').eq('client_id', id).eq('storage_path', path).order('updated_at', { ascending: false }).limit(1).maybeSingle();
      if (row) { try { await analyzeFile(f, row as any, client?.activity_types?.slug); } catch (e) { console.warn('reconnaissance', f.name, e); } }
    }
    await loadFiles();
  });
  const analyzeMissing = () => run('files', async () => {
    const todo = files.filter((f: any) => !f.detected && !missingContent.has(f.id));
    const n = await analyzeStoredFiles(todo, (d, t) => setNotice({ kind: 'running', text: `Reconnaissance des fichiers (${d}/${t})…` }), client?.activity_types?.slug);
    await loadFiles();
    return `${n} fichier(s) reconnu(s).`;
  });
  // Classement préalable : chaque fichier reçoit sa nature (nom, contenu, puis IA) avant toute lecture de chiffres.
  const classify = () => run('classify', async () => {
    const r = await classifyFiles(id!, period, files.filter((f: any) => !missingContent.has(f.id)), client?.activity_types?.slug, (step) => setNotice({ kind: 'running', text: step }));
    await loadFiles();
    if (!r.total) return 'Tous les fichiers sont déjà classés à la main ou par l\'IA.';
    return `${r.total - r.unknown} fichier(s) classé(s) sur ${r.total}${r.byAi ? `, dont ${r.byAi} par l'IA` : ''}${r.unknown ? ` — ${r.unknown} à classer à la main` : ''}. Vérifie la nature de chacun, puis lance la lecture.`;
  });
  const changeKind = (f: any, v: DocKind | 'ignore' | null) => run('files', async () => {
    if (v === 'ignore') { const r = await supabase.from('files' as any).update({ doc_role: 'ignore' }).eq('id', f.id); if (r.error) throw r.error; }
    else {
      if (f.doc_role === 'ignore') { const r = await supabase.from('files' as any).update({ doc_role: null }).eq('id', f.id); if (r.error) throw r.error; }
      await setFileKind(f, v);
    }
    await loadFiles();
  });

  const deleteFile = async (f: any) => {
    if (!(await askConfirm({ title: `Supprimer « ${f.original_name ?? 'cette pièce'} » du dossier ?`, description: 'La pièce est effacée et ne compte plus dans la lecture du mois.', confirmLabel: 'Supprimer la pièce', danger: true }))) return;
    return run('files', async () => {
      // La fiche d'abord : si elle est refusée, la pièce reste entière (avant, l'objet était effacé quand même).
      // L'objet n'est effacé que si AUCUNE autre ligne ne le référence (anciens doublons).
      const { data: others, error: oErr } = await supabase.from('files' as any).select('id').eq('client_id', id).eq('storage_path', f.storage_path ?? '').neq('id', f.id);
      if (oErr) throw oErr;
      const del = await supabase.from('files' as any).delete().eq('id', f.id).select('id');
      if (del.error) throw del.error;
      if (!(del.data as any[])?.length) throw new Error('Suppression refusée : cette pièce ne peut pas être supprimée avec ton accès.');
      if (f.storage_path && !((others as any[])?.length)) {
        const rm = await supabase.storage.from(BUCKET).remove([f.storage_path]);
        if (rm.error) console.warn('stockage', f.storage_path, rm.error);
      }
      await loadFiles();
    });
  };

  // Triage manuel : rôle comptable imposé + commentaire de contexte par fichier.
  const setFileMeta = (f: any, patch: { doc_role?: string | null; doc_note?: string | null }) => run('files', async () => {
    const r = await supabase.from('files' as any).update(patch).eq('id', f.id);
    if (r.error) throw r.error;
    await loadFiles();
  });

  // Marqueur de tâche de fond (survit à la navigation) : permet de retrouver "en cours" au retour.
  const bgKey = () => (id && period ? `cockpit:job:${id}:${period}` : '');
  const markBg = (op: string) => { const k = bgKey(); if (k) localStorage.setItem(k, JSON.stringify({ op, at: Date.now() })); };
  const clearBg = () => { const k = bgKey(); if (k) localStorage.removeItem(k); };

  // Suivi actif d'une génération lancée en tâche de fond : la fonction écrit son état dans dashboard_generations (en
  // cours, échouée avec sa cause, terminée). On le relit jusqu'au bout : la cause d'un échec s'affiche telle quelle.
  const pollGenerate = (since: number, generationId?: string | null) => {
    const key = bgKey();
    const end = (notice: { kind: 'success' | 'error'; text: string }) => {
      if (key) localStorage.removeItem(key);
      setGenActive(false);
      setNotice(notice);
      if (notice.kind === 'success') window.setTimeout(() => setNotice((n) => (n?.kind === 'success' ? null : n)), 6000);
    };
    const iv = window.setInterval(async () => {
      const cols = 'id, status, error, started_at, expires_at, finished_at, dashboard_id, ai_calls';
      const { data } = generationId
        ? await supabase.from('dashboard_generations' as any).select(cols).eq('id', generationId).maybeSingle()
        : await supabase.from('dashboard_generations' as any).select(cols).eq('client_id', id).eq('period', period)
            .gte('started_at', new Date(since - 2 * 60 * 1000).toISOString()).order('started_at', { ascending: false }).limit(1).maybeSingle();
      if (!data) {
        if (Date.now() - since > GENERATION_TTL_MIN * 60 * 1000) { clearInterval(iv); end({ kind: 'error', text: 'La génération n\'a laissé aucune trace : relance-la.' }); }
        return;
      }
      const view = generationView(data as unknown as GenerationRow);
      if (view.state === 'done') { clearInterval(iv); await loadDashboard(); end({ kind: 'success', text: view.text }); }
      else if (view.state === 'failed') { clearInterval(iv); end({ kind: 'error', text: view.text }); }
      else setNotice({ kind: 'running', text: view.text });
    }, 4000);
  };

  // PIÈCES D'UN AUTRE MOIS : un export multi-mois (janv. → août) se dépose une seule fois, sur un mois ; les autres mois
  // qu'il couvre n'ont aucune pièce à eux. On leur montre celles du mois d'origine, et la lecture les reprend. L'origine
  // est celle de la dernière lecture ; pour un mois jamais lu, le mois le plus récent dont un export couvre celui-ci.
  const filesOrigin = (sd as any)?.data?.meta?.files_period as string | undefined;
  useEffect(() => {
    let gone = false;
    setLent(null);
    if (!id || files.length) return;
    (async () => {
      let from = lendingPeriod(period, [], filesOrigin);
      if (!from) {
        const { data } = await supabase.from('files' as any).select('period, original_name, detected').eq('client_id', id).neq('period', period);
        from = lendingPeriod(period, (data as any[]) ?? []);
      }
      if (!from || gone) return;
      const { data: rows } = await supabase.from('files' as any).select('*').eq('client_id', id).eq('period', from).order('created_at');
      if (!gone && (rows as any[] | null)?.length) setLent({ from, files: rows as any[] });
    })().catch(() => {});
    return () => { gone = true; };
  }, [id, period, files.length, filesOrigin]);
  // Les pièces dont le mois est lu : les siennes, sinon celles prêtées par le mois d'origine.
  const pieces = useMemo<any[]>(() => (files.length ? files : lent?.files ?? []), [files, lent]);
  // Sources connectées actives (Connexions) : le moteur les lit à chaque lecture, même sans pièce déposée.
  const [liveSources, setLiveSources] = useState<string[]>([]);
  useEffect(() => {
    if (!id) return;
    let gone = false;
    const NAMES: Record<string, string> = { lean: 'Lean', finverse: 'Finverse', airwallex: 'Airwallex', xero: 'Xero', quickbooks: 'QuickBooks', 'zoho-books': 'Zoho Books',
      pennylane: 'Pennylane', shopify: 'Shopify', foodics: 'Foodics', eats365: 'Eats365', loyverse: 'Loyverse', cloudbeds: 'Cloudbeds',
      vendus: 'Vendus', invoicexpress: 'InvoiceXpress', qonto: 'Qonto', enablebanking: 'Banque (Portugal)' };
    supabase.from('src_connections' as never).select('provider').eq('client_id', id).eq('status', 'active')
      .then(({ data }) => { if (!gone) setLiveSources([...new Set(((data ?? []) as { provider: string }[]).map((c) => NAMES[c.provider] ?? c.provider))]); });
    return () => { gone = true; };
  }, [id, tab]);
  // Sans type d'activité, rien n'est lu (audit C20) : pas de structure de compte de résultat, donc ni calcul ni contrôle.
  // Dossier « groupe » : pas de pièces à lui, son mois est la somme de ses dossiers membres (consolidation).
  const isGroup = !!(client as any)?.is_group;
  const canRead = !!client?.activity_types?.slug && (isGroup || pieces.length > 0 || liveSources.length > 0);
  const lentFrom = !files.length && lent ? lent.from : null;
  // Mois où sont déposés les fichiers que la lecture reprend.
  const stdFilesPeriod = () => (files.length ? period : lent?.from ?? filesOrigin ?? period);
  const onStdProgress = (prefix: string) => (p: StdProgress) => {
    setStdProgress(p);
    setNotice({ kind: 'running', text: `${prefix}${p.step} (${p.done}/${p.total} fichiers)…` });
  };
  // refresh : l'IA relit les fichiers au lieu de reprendre sa lecture précédente (utile si une lecture paraît fausse).
  const standardize = (refresh = false) => run('standardize', async () => {
    markBg('standardize');
    try {
      const res = await runStandardize(id!, period, { filesPeriod: stdFilesPeriod(), onProgress: onStdProgress('Lecture — '), refresh });
      await loadStandardized();
      if (res?.warning) return res.warning;
    } finally { clearBg(); setStdProgress(null); }
  });
  // Tous les mois couverts par les exports déposés (1 import multi-mois → N mois standardisés).
  // Les pièces peuvent être celles d'un autre mois (prêtées) : le panneau « Plusieurs mois » s'affiche aussi là.
  const [batchTick, setBatchTick] = useState(0);
  // Groupe : les mois à consolider sont ceux que ses dossiers membres ont de lus.
  const [groupMonths, setGroupMonths] = useState<string[]>([]);
  useEffect(() => {
    if (!isGroup || !id) { setGroupMonths([]); return; }
    let off = false;
    (async () => {
      const { data: m } = await supabase.from('clients' as any).select('id').eq('parent_id', id);
      const ids = ((m as any[]) ?? []).map((x) => x.id as string);
      if (!ids.length) { if (!off) setGroupMonths([]); return; }
      const { data: sdm } = await supabase.from('standardized_data' as any).select('period').in('client_id', ids).eq('is_current', true);
      if (!off) setGroupMonths([...new Set(((sdm as any[]) ?? []).map((x) => String(x.period).slice(0, 10)))].sort());
    })();
    return () => { off = true; };
  }, [isGroup, id, batchTick]);
  const months = isGroup ? groupMonths : coveredMonths(pieces);
  const standardizeAll = (only?: string[]) => run('standardize', async () => {
    const list = only?.length ? only : months.length ? months : [period];
    const from = stdFilesPeriod();
    try {
      for (const [i, m] of list.entries())
        await runStandardize(id!, m, { filesPeriod: from, onProgress: onStdProgress(`Mois ${i + 1}/${list.length} (${periodLabel(m)}) — `) });
    } finally { setStdProgress(null); setBatchTick((t) => t + 1); }
    setAvailablePeriods((prev) => [...new Set([...prev, ...list])].sort((a, b) => (a < b ? 1 : -1)));
    await loadStandardized();
    return `${list.length} mois lus (${periodLabel(list[0])} → ${periodLabel(list[list.length - 1])}).`;
  });
  // Réponses / corrections en langage naturel → règles + corrections mémorisées → re-standardisation.
  // L'assistant PROPOSE (chiffres contrôlés, proposition signée) ; le conseiller confirme ce qu'il garde (audit C19).
  const applyAnswer = async (message: string, history?: any[]) => {
    const res = await invokeFn<{ summary: string; proposal?: { items: ChatProposal['items'] }; signature?: string | null }>('chat-standardize', { client_id: id, period, message, history });
    setChatProposal(res?.proposal?.items?.length ? { items: res.proposal.items, signature: res.signature ?? null } : null);
    return res?.summary || 'Rien à modifier.';
  };
  const applyChatProposal = (keep: string[]) => run('chat-apply', async () => {
    if (!chatProposal) return 'Rien à appliquer.';
    const res = await invokeFn<{ summary: string; rerun?: boolean; rerun_periods?: string[] }>('chat-standardize',
      { client_id: id, period, mode: 'apply', proposal: { items: chatProposal.items }, signature: chatProposal.signature, keep });
    setChatProposal(null);
    if (res?.rerun) {
      // Mois touchés par la réponse (ex. trésorerie de juillet donnée depuis août → juillet ET août),
      // limités aux mois déjà travaillés : on ne crée jamais un mois « fantôme ».
      const known = new Set([...availablePeriods, period]);
      const list = (res.rerun_periods?.length ? res.rerun_periods : [period]).filter((p) => known.has(p));
      try {
        for (const [i, p] of list.entries())
          await runStandardize(id!, p, { filesPeriod: stdFilesPeriod(), onProgress: onStdProgress(list.length > 1 ? `Mise à jour ${i + 1}/${list.length} (${periodLabel(p)}) — ` : 'Mise à jour — ') });
      } finally { setStdProgress(null); }
    }
    await Promise.all([loadStandardized(), loadDecisions()]);
    return res?.summary || 'Données mises à jour.';
  });

  // Réponses structurées (soldes par compte, coûts produit) → onboarding → re-standardisation du mois.
  const saveStructured = (next: CostParamsLite, summary: string) => run('structured', async () => {
    const { error } = await supabase.from('clients' as any).update({ cost_params: next } as any).eq('id', id);
    if (error) throw error;
    setClient((c: any) => (c ? { ...c, cost_params: next } : c));
    try { await runStandardize(id!, period, { filesPeriod: stdFilesPeriod(), onProgress: onStdProgress('Mise à jour — ') }); }
    finally { setStdProgress(null); }
    await loadStandardized();
    return `${summary} Ce mois est recalculé ; « Tous les mois » applique aussi aux autres mois.`;
  });

  // Revue des contreparties bancaires : décision → règle du dossier → re-standardisation du mois.
  const applyCpOps = (ops: CpOp[]) => run('counterparties', async () => {
    const res = await invokeFn<{ rerun?: boolean }>('bank-rules', { client_id: id, ops });
    await loadContext();
    if (res?.rerun && sd) {
      try { await runStandardize(id!, period, { filesPeriod: stdFilesPeriod(), onProgress: onStdProgress('Mise à jour — ') }); }
      finally { setStdProgress(null); }
      await loadStandardized();
    }
    if (ops.length === 1 && ops[0].op === 'validate_shared') return 'Entrée commune validée : elle s\'applique désormais à tous les dossiers.';
    if (ops.length === 1 && ops[0].op === 'refuse_shared') return 'Proposition écartée : elle reste propre à chaque dossier.';
    return ops.length > 1 ? `${ops.length} contreparties qualifiées.` : 'Contrepartie mise à jour.';
  });

  // Enregistrer (mois sans modèle) et Valider : gestes du serveur (fonctions save_standardized_month et
  // validate_standardized_month). La base crée la nouvelle version en une seule transaction et refuse si la version
  // courante n'est plus celle que l'écran a chargée (relue, tranchée ou validée ailleurs entre-temps).
  const monthOnServer = async (fn: 'save_standardized_month' | 'validate_standardized_month', args: Record<string, unknown>) => {
    const { data, error } = await supabase.rpc(fn as any, { _client_id: id, _period: period, _seen_id: sd?.id ?? null, ...args } as any);
    if (error) throw Object.assign(new Error(error.message), { code: (error as { code?: string }).code });
    return data as { id: string; version: number; already?: boolean } | null;
  };
  const isStale = (e: unknown) => (e as { code?: string } | null)?.code === 'PT409';

  const saveStandardized = () => run('save-sd', async () => {
    if (!(editData?.sections?.length)) throw new Error('Aucune donnée à enregistrer.');
    // En cas de refus (version périmée), les modifications restent à l'écran : le message dit quoi faire.
    await monthOnServer('save_standardized_month', { _data: editData });
    await loadStandardized();
  });

  // Édition d'un input (template) : maj de la valeur + marquage "manuel".
  const setInputValue = (rowId: string, value: number | null) => setEditData((d: any) => withInput(d, rowId, value));

  // Trancher un poste (Données › Vérifier, ou « Annuler » dans le journal du Contrôle qualité) : la valeur choisie, la
  // valeur du moteur confirmée, ou le retour au choix automatique (value null). La décision s'affiche tout de suite et
  // attend dans une file : elle part avec les suivantes, en un seul envoi suivi d'une seule relecture du mois (avant,
  // chaque clic relisait le mois et bloquait l'écran). Les lectures de l'IA sont reprises telles quelles.
  const myName = (user?.user_metadata as { full_name?: string } | undefined)?.full_name || user?.email?.split('@')[0];
  const decideValue = (lineId: string, value: number | null, source: string) => {
    setQueueError(null);
    const d: QueuedDecision = { id: lineId, value, source, period, filesPeriod: stdFilesPeriod(), at: new Date().toISOString(), ...(myName ? { by: myName } : {}) };
    setQueue((cur) => enqueueDecision(cur, d, rowById(sd?.data, lineId)));
  };
  // Envoi de la file : toutes les décisions du mois en un appel, puis le mois est relu une fois. Une décision déjà reçue
  // par le serveur n'est pas renvoyée si la relecture échoue ; celles prises pendant l'envoi partent au passage suivant.
  const flushDecisions = () => run('decide', async () => {
    const all = queueRef.current;
    if (!all.length) return '';
    const p = all[0].period, fp = all[0].filesPeriod;
    const batch = all.filter((d) => d.period === p);
    const keys = new Set(batch.map(decisionKey));
    const toSend = batch.filter((d) => !d.sent);
    try {
      if (toSend.length) {
        await invokeFn('standardize-data', { client_id: id, period: p, files_period: fp, mode: 'decide',
          decisions: toSend.map((d) => ({ id: d.id, value: d.value, source: d.source })) });
        setQueue((cur) => cur.map((d) => (keys.has(decisionKey(d)) ? { ...d, sent: true } : d)));
      }
      try { await runStandardize(id!, p, { filesPeriod: fp, onProgress: onStdProgress('Mise à jour — ') }); } finally { setStdProgress(null); }
      await Promise.all([loadStandardized(), loadDecisions()]);
    } catch (e) { setQueueError(e instanceof Error ? e.message : String(e)); throw e; }
    setQueue((cur) => cur.filter((d) => !keys.has(decisionKey(d))));
    if (batch.length > 1) return `${batch.length} décisions enregistrées : chiffres recalculés, à revalider.`;
    return batch[0].value == null ? 'Choix automatique rétabli pour ce poste.' : 'Décision enregistrée : le chiffre garde ta valeur pour ce mois.';
  });
  // Changement de mois ou de dossier, ou sortie de la fiche : ce qui attend encore part en arrière-plan pour son mois.
  useEffect(() => () => {
    const left = queueRef.current.filter((d) => !d.sent);
    setQueue([]); setQueueError(null); setDraftNotes({});
    if (!left.length) return;
    const p = left[0].period, fp = left[0].filesPeriod;
    void (async () => {
      try {
        await invokeFn('standardize-data', { client_id: id, period: p, files_period: fp, mode: 'decide',
          decisions: left.filter((d) => d.period === p).map((d) => ({ id: d.id, value: d.value, source: d.source })) });
        await runStandardize(id!, p, { filesPeriod: fp });
      } catch (e) { toast.error(`Décisions de ${periodLabel(p)} non enregistrées : ${e instanceof Error ? e.message : String(e)}`); }
    })();
  }, [id, period]);

  // Une valeur tapée dans le tableau s'enregistre sur place, avec son motif : elle devient une décision du mois (journal
  // month_decisions) et survit donc à toute relecture. Vider une case = revenir à la valeur lue dans les pièces.
  const commitDraft = (rowId: string) => {
    const d = pendingEdits.find((e) => e.id === rowId);
    if (!d) return;
    decideValue(rowId, d.value, (draftNotes[rowId] ?? '').trim() || 'saisie dans la relecture');
    dropDraft(rowId);
  };
  const dropDraft = (rowId: string) => {
    setEditData((e: any) => withSavedRow(e, sd?.data, rowId));
    setDraftNotes(({ [rowId]: _gone, ...rest }) => rest);
  };
  const commitAllDrafts = () => pendingEdits.forEach((d) => commitDraft(d.id));

  // Valider = porte de confiance : le serveur crée, à partir de la version courante relue en base, une version marquée
  // « validée » avec la personne qui valide et l'heure. Il refuse si les chiffres ont changé depuis l'ouverture de
  // l'écran : ils sont alors rechargés, à relire avant de valider.
  const validate = () => run('validate', async () => {
    if (!sd || !(editData?.sections?.length)) throw new Error("Aucun chiffre lu à valider : lance d'abord la lecture (Données › Lecture).");
    if (queueRef.current.length) throw new Error('Tes dernières décisions sont en cours d\'enregistrement : valide dès que les chiffres sont recalculés.');
    if (pendingEdits.length) throw new Error(`${pendingEdits.length} correction${pendingEdits.length > 1 ? 's' : ''} non enregistrée${pendingEdits.length > 1 ? 's' : ''} : enregistre-${pendingEdits.length > 1 ? 'les' : 'la'} d'abord sous ${pendingEdits.length > 1 ? 'leur' : 'sa'} ligne (les ratios seront recalculés).`);
    const v = sd?.data?.meta?.validation;
    if (v && v.ok === false) throw new Error(`Validation impossible, il reste des points bloquants : ${(v.blocking ?? []).join(' · ')}`);
    // Seuls les écarts encore à traiter font hésiter : un écart expliqué, négligeable ou mineur ne demande plus de confirmation.
    const gaps = openChecks;
    if (gaps.length && !(await askConfirm({ title: `Valider le mois malgré ${gaps.length > 1 ? `${gaps.length} écarts` : 'un écart'} à traiter ?`, description: <><p>{gaps.map((c) => c.label).join(', ')}.</p><p>Tu peux les trancher ou les expliquer dans Vérifier, onglet Écarts.</p></>, confirmLabel: 'Valider quand même' }))) return KEEP_NOTICE;
    try { await monthOnServer('validate_standardized_month', {}); }
    catch (e) { if (isStale(e)) await loadStandardized(); throw e; }
    await loadStandardized();
  });

  const generate = () => run('generate', async () => {
    if (genActive) return; // déjà en cours
    markBg('generate');
    setGenActive(true);
    const since = Date.now();
    let res: { dashboard?: any; status?: string; generation_id?: string } | null = null;
    // Génération refusée (mois non validé, données absentes, génération du même mois déjà en cours, lancée ailleurs) ou
    // appel en échec : rien ne tourne de notre fait, le bouton redevient cliquable et la raison s'affiche.
    try { res = await invokeFn<{ dashboard?: any; status?: string; generation_id?: string }>('generate-dashboard', { client_id: id, period }); }
    catch (e) {
      // Refus parce qu'une génération du mois tourne déjà (autre onglet, autre personne) : son marqueur de reprise reste.
      if (!/déjà en cours/.test(e instanceof Error ? e.message : String(e))) clearBg();
      setGenActive(false);
      throw e;
    }
    if (res?.status === 'processing') {
      // tâche de fond : on suit son état jusqu'au bout (marqueur conservé pour reprise au retour).
      setNotice({ kind: 'running', text: 'Génération du rapport en cours en arrière-plan (≈ 1 min) : tu peux quitter la page.' });
      pollGenerate(since, res.generation_id);
      return KEEP_NOTICE; // sinon « terminé » s'affichait alors que la génération tournait encore
    }
    // chemin synchrone (dev local)
    if (res?.dashboard) setDash(res.dashboard);
    else await loadDashboard();
    clearBg();
    setGenActive(false);
  });

  // Le client voit une version publiée plus ancienne que celle affichée ici (brouillon ou revue en cours).
  const olderLive = clientSees && dash && clientSees.id !== dash.id ? clientSees : null;
  const changeStatus = async (to: string) => {
    // Publier = le client le voit tout de suite : on demande confirmation (c'était un simple changement de liste). Rien
    // ne bloque, mais la confirmation dit ce qui n'est pas prêt : mois non validé, rapport plus ancien que les chiffres,
    // relecture du Contrôle qualité pas encore au vert.
    if (to === 'publie') {
      const warns = [
        isTemplate && !validated ? `les chiffres ${/^[aeiouyhàâéèêîôû]/i.test(periodLabel(period)) ? "d'" : 'de '}${periodLabel(period)} ne sont pas validés (Données › Vérifier et valider)` : '',
        threadStep('report')?.state === 'warn' ? 'ce rapport a été généré avant la dernière version des chiffres' : '',
        threadStep('qc')?.state === 'warn' ? `le contrôle qualité dit : ${threadStep('qc')!.detail.replace(/\.$/, '').toLowerCase()}` : '',
      ].filter(Boolean);
      const sees = `Le client le verra immédiatement dans son espace${olderLive ? `, à la place de la version ${olderLive.version}` : ''}.`;
      if (!(await askConfirm({
        title: warns.length ? 'Publier quand même ?' : 'Publier ce rapport ?',
        description: warns.length ? <><p>Attention : {warns.join(' ; ')}.</p><p>{sees}</p></> : sees,
        confirmLabel: warns.length ? 'Publier quand même' : 'Publier',
      }))) return;
    }
    // Dépublier = le client n'a plus de rapport pour ce mois.
    if (dash.status === 'publie' && to !== 'publie' && !(await askConfirm({
      title: 'Retirer ce rapport de l\'espace client ?',
      description: 'Le client ne verra plus de rapport pour ce mois tant qu\'il n\'est pas republié.',
      confirmLabel: 'Retirer le rapport',
      danger: true,
    }))) return;
    return changeStatusNow(to);
  };
  // Publier, dépublier, changer le statut : un seul geste côté serveur (fonction set_dashboard_status). Elle vérifie
  // l'accès au dossier, retire l'ancienne version publiée du mois (une seule version publiée par mois, garantie par la
  // base : dépublier ne fait pas réapparaître une ancienne version) et tient l'historique, dans la même transaction.
  const setStatusOnServer = async (dashboardId: string, to: string, note?: string) => {
    const { error } = await supabase.rpc('set_dashboard_status' as any, { _dashboard_id: dashboardId, _status: to, _note: note ?? null } as any);
    if (error) throw new Error(error.message);
  };
  const changeStatusNow = (to: string) => run('status', async () => {
    await setStatusOnServer(dash.id, to);
    if (to === 'publie') await logActivity(id!, 'dashboard_published', { entity_type: 'dashboard', entity_id: dash.id });
    await loadDashboard();
  });

  // Retirer de l'espace client la version publiée encore en ligne pendant qu'une version plus récente est en préparation.
  const withdrawLive = async () => {
    if (!olderLive) return;
    if (!(await askConfirm({
      title: `Retirer la version ${olderLive.version} de l'espace client ?`,
      description: 'Le client ne verra plus de rapport pour ce mois tant que la nouvelle version n\'est pas publiée.',
      confirmLabel: 'Retirer cette version',
      danger: true,
    }))) return;
    return run('status', async () => { await setStatusOnServer(olderLive.id, 'valide', 'Retirée de l\'espace client'); await loadDashboard(); });
  };

  // Consignes de l'équipe (reprises chaque mois) : édition directe. Les retours relevés dans les calls vivent dans l'onglet Calls.
  const saveGuidance = () => run('guidance', async () => {
    const up = await supabase.from('clients' as any).update({ dashboard_guidance: guidanceText }).eq('id', id);
    if (up.error) throw up.error;
    await loadClient();
  });

  // Dossier essai (phase 58) : le prospect signe → le dossier passe en production, et son lead en « gagné ».
  const markSigned = () => run('essai', async () => {
    if (!(await askConfirm({ title: `${client.name} a signé ?`, description: 'Le dossier passe en production (suivi mensuel) et le prospect en « gagné ».', confirmLabel: 'Oui, il a signé' }))) return;
    const { data: ld, error: lErr } = await supabase.from('leads' as any).select('id, stage').eq('client_id', id);
    if (lErr) throw lErr;
    const leadFails: string[] = [];
    for (const l of (ld as any[]) ?? []) {
      if (l.stage === 'gagne') continue;
      const up = await supabase.from('leads' as any).update({ stage: 'gagne', last_event_at: new Date().toISOString() }).eq('id', l.id);
      if (up.error) { leadFails.push(up.error.message); continue; }
      const ev = await supabase.from('lead_events' as any).insert({ lead_id: l.id, kind: 'etape', detail: 'Étape : → Gagné (depuis le dossier)', author_id: user?.id ?? null });
      if (ev.error) console.warn('lead_events', ev.error);
    }
    const { error: e } = await supabase.from('clients' as any).update({ category: 'production' }).eq('id', id);
    if (e) throw e;
    await loadClient();
    return leadFails.length
      ? `Dossier passé en production, mais le prospect n'a pas été passé en « gagné » dans le suivi des leads (${leadFails[0]}) : fais-le à la main.`
      : 'Dossier passé en production.';
  });

  const docCats = DOC_CATEGORIES[client?.activity_types?.slug as string] ?? DOC_CATEGORIES.default;
  const isResto = ['restaurant', 'restauration'].includes(client?.activity_types?.slug as string);
  // Paramètres shop (SKU, logistique, stock…) : propres au e-commerce. Autres activités : seulement la trésorerie.
  const isEcom = String(client?.activity_types?.slug ?? '').startsWith('ecommerce');
  // Secteur doté d'une table « poste → sources » : les fichiers se classent par NATURE (rapport de caisse, inventaire…).
  const hasKinds = !!lineSources(client?.activity_types?.slug as string);
  // Dossier sous supervision : seul un manager ou un super admin publie (le bouton « Publier » est déjà caché,
  // la liste de statut ne doit pas le rouvrir). Le statut publié reste affiché s'il est déjà en place.
  const statuses = DASHBOARD_STATUSES.filter((s) => (s !== 'supervision' || client?.requires_supervision)
    && (s !== 'publie' || !client?.requires_supervision || seesAllClients || dash?.status === 'publie'));
  const missing: string[] = sd?.missing_items ?? [];
  const isTemplate = !!editData?.meta?.template;
  // Corrections saisies mais pas encore enregistrées (postes saisis dont la valeur diffère de la version en base).
  const pendingEdits = useMemo(() => (isTemplate && sd?.data ? draftsOf(editData, sd.data) : []), [isTemplate, sd, editData]);
  // Guide du mois : les 4 étapes de la page Données et celle à faire maintenant.
  const activitySlug = (client as any)?.activity_types?.slug as string | undefined;
  // Sans type d'activité, pas de structure sectorielle : la lecture du mois ne se lance pas (audit C20). Avant, l'IA
  // écrivait seule tout le compte de résultat à partir des pièces, sans calcul ni contrôle. On le dit et on propose le choix.
  const noActivity = client && !activitySlug ? (
    <div className="surface border-warn/40 bg-warn/[0.07] p-4 mb-4 flex flex-wrap items-start gap-3">
      <AlertCircle className="w-5 h-5 text-warn shrink-0 mt-0.5" />
      <div className="flex-1 min-w-[220px] text-sm">
        <p className="font-medium">Aucun type d'activité sur ce dossier</p>
        <p className="text-muted-foreground mt-0.5">Sans elle, le mois n'a ni structure de compte de résultat, ni calcul, ni contrôle : la lecture ne se lance pas et le mois en base ne bouge pas. Tu peux déjà déposer les pièces ; choisis l'activité du dossier, puis lance la lecture.</p>
      </div>
      <Button size="sm" variant="outline" className="shrink-0" onClick={() => setTab('settings')}>Choisir l'activité</Button>
    </div>
  ) : null;
  // Vue Vérifier : les postes du mois tels qu'ils seront une fois les décisions de la file enregistrées, avec par-dessus
  // les valeurs en cours de saisie ; ceux à vérifier (un chiffre tranché reste dans la liste, pour ne pas disparaître
  // sous la main), le chiffre ouvert à côté et le suivant à vérifier.
  const viewData = useMemo(() => (isTemplate && sd?.data && queue.length ? carryDrafts(withDecisions(sd.data, queue, period), pendingEdits) : editData),
    [isTemplate, sd, queue, period, pendingEdits, editData]);
  const pendingIds = useMemo(() => new Set(queue.filter((d) => d.period === period).map((d) => d.id)), [queue, period]);
  const draftById = useMemo(() => Object.fromEntries(pendingEdits.map((d) => [d.id, d])), [pendingEdits]);
  const reviewRows = useMemo(() => ((viewData?.sections ?? []) as any[]).flatMap((s) => (s.rows ?? []) as any[]), [viewData]);
  // Chiffres lus par l'IA dans une seule pièce, pas encore confirmés : marqués « lu par l'IA » dans le rapport (audit C33).
  const iaIds = useMemo(() => new Set<string>(((sd?.data?.sections ?? []) as any[]).flatMap((s) => (s.rows ?? []) as any[])
    .filter((r) => !r.derived && proofOf(r as AuditRow) === 'lu_ia').map((r) => r.id)), [sd]);
  const sectorRows = useMemo(() => sectorCoverage(activitySlug, monthKinds(pieces)), [activitySlug, pieces]);
  const missingEssential = (sectorRows ?? []).filter((r) => r.essential && r.state === 'missing').length;
  const selected = selRow ? reviewRows.find((r) => r.id === selRow.id) ?? null : null;
  const selectedRefs = useMemo(() => (selected ? rowRefs(selected, pieces) : []), [selected, pieces]);
  // Décisions du mois (journal month_decisions) : qui a tranché, quand, pourquoi ; revues et notes de l'audit.
  const decisionsMeta = useMemo(() => (overridesFrom(monthDecisions)[`${period.slice(0, 7)}-01`] ?? {}) as Record<string, DecisionMeta>, [monthDecisions, period]);
  // Dans Vérifier, les décisions de la file comptent déjà (qui, quand, pourquoi), avant d'être dans le journal.
  const reviewMeta = useMemo(() => {
    const out: Record<string, DecisionMeta> = { ...decisionsMeta };
    for (const d of queue) {
      if (d.period !== period) continue;
      if (d.value == null) delete out[d.id]; else out[d.id] = { by: d.by, at: d.at, source: d.source };
    }
    return out;
  }, [decisionsMeta, queue, period]);
  const ctxAudit = useMemo(() => reviewFrom(monthDecisions, period), [monthDecisions, period]);
  const auditReview = auditLocal !== undefined ? auditLocal : ctxAudit;
  // Verdict unique du mois (audit C28) : seuil du dossier, notes et décisions de l'équipe, contrôles rangés par le
  // moteur. Le fil du mois, Vérifier, le Contrôle qualité et l'audit approfondi lisent tous celui-ci.
  const matPct = materialityPct(client?.cost_params);
  const verdictInput = useMemo(() => ({
    review: auditReview, pct: matPct, currency: client?.currency ?? '', period,
    // Mois précédents et échéances du mois affiché seulement (pas ceux du mois quitté, le temps du chargement).
    prev: qcInputsFor === period ? prevMonths.map((m) => m.data) : [], cashEvents,
    // Pièces déposées du mois et leur type : un mois lu avant le 8 déc. 2026 nomme ainsi les pièces de chaque contrôle (C31).
    pieces: (pieces as { original_name?: string | null; detected?: { kind?: string | null } | null; doc_role?: string | null }[])
      .filter((f) => f.original_name && f.doc_role !== 'ignore').map((f) => ({ file: f.original_name as string, kind: f.detected?.kind ?? (f.doc_role === 'bank' ? 'bank' : null) })),
  }), [auditReview, matPct, client?.currency, period, prevMonths, cashEvents, qcInputsFor, pieces]);
  const verdict = useMemo(() => (sd?.data ? monthVerdict(sd.data, verdictInput) : null), [sd?.data, verdictInput]);
  // Les contrôles du mois, mis en forme une fois : la même liste dans Vérifier (onglet Écarts), la relecture et l'audit.
  const monthChecks = useMemo(() => (verdict ? crossChecksOf(verdict.checks, client?.currency ?? '') : []), [verdict, client?.currency]);
  const openChecks = useMemo(() => monthChecks.filter(isOpenCheck), [monthChecks]);
  const checkCtx: CheckCtx | null = verdict?.materiality ? { currency: client?.currency ?? '', performance: verdict.materiality.performance } : null;
  // Chiffres « à vérifier » du mois : ceux du verdict, plus ceux vus depuis l'ouverture (tranchés depuis, ils restent listés).
  const seenKey = sd && (sd as any).period === period ? `${id}|${period}` : '';
  useEffect(() => {
    const ids = verdict?.toCheck ?? [];
    if (!seenKey) return;
    setCheckSeen((cur) => {
      const base = cur.key === seenKey ? cur.ids : [];
      const add = ids.filter((x) => !base.includes(x));
      return add.length || cur.key !== seenKey ? { key: seenKey, ids: [...base, ...add] } : cur;
    });
  }, [seenKey, verdict]);
  const checkIds = useMemo(() => new Set<string>([...(checkSeen.key === seenKey ? checkSeen.ids : []), ...(verdict?.toCheck ?? [])]), [checkSeen, seenKey, verdict]);
  const toCheckRows = reviewRows.filter((r) => needsCheck(r, checkCtx));
  const liveToCheck = toCheckRows.length;
  // Le prochain chiffre encore à vérifier après celui qui est ouvert (on repart du début en fin de liste).
  const nextToCheck = useMemo(() => {
    const left = reviewRows.filter((r) => r.id !== selRow?.id && needsCheck(r, checkCtx));
    if (!left.length) return null;
    const at = reviewRows.findIndex((r) => r.id === selRow?.id);
    return left.find((r) => reviewRows.indexOf(r) > at) ?? left[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewRows, selRow, checkCtx?.performance, checkCtx?.currency]);
  // Le filtre du tableau et, dans l'ordre affiché, les lignes que les flèches du clavier parcourent.
  const figShown = (figFilter === 'check' && !checkIds.size) || (figFilter === 'ia' && !iaIds.size) || (figFilter === 'gaps' && !monthChecks.length) ? 'all' : figFilter;
  const onlyIds = figShown === 'check' ? checkIds : figShown === 'ia' ? iaIds : null;
  const guideSteps = useMemo(() => monthGuide({
    activity: activitySlug, files: pieces, hasKinds: !!lineSources(activitySlug), requests: docReqs,
    sd: sd ? { created_at: (sd as any).created_at } : null, missingCount: (sd?.missing_items ?? []).length,
    isTemplate, validated: !!editData?.meta?.validated, blocking: (sd?.data?.meta?.validation?.blocking ?? []) as string[],
    // Seuls les écarts encore à traiter (au-dessus du seuil, à trancher, variations) : un écart expliqué ou négligeable n'est plus cité.
    gaps: openChecks.map((c) => c.label),
    pendingEdits: pendingEdits.length, toCheck: liveToCheck, liveSources: activitySlug ? liveSources : [], group: isGroup,
  }), [activitySlug, pieces, docReqs, sd, isTemplate, editData, pendingEdits, liveToCheck, liveSources, isGroup, openChecks]);
  // Bouton « à faire maintenant » du guide : lance l'action de l'étape quand elle est évidente, sinon y mène.
  const dataViews = useMemo(() => monthViews(guideSteps), [guideSteps]);
  const nowStep = currentStep(guideSteps);
  const stepParam = searchParams.get('step');
  const dataView: DataViewKey = stepParam === 'pieces' || stepParam === 'read' || stepParam === 'review' ? stepParam : defaultView(guideSteps);
  const setDataView = (v: DataViewKey) => setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('step', v); return p; }, { replace: true });
  const qcView = (searchParams.get('qc') === 'deep' ? 'deep' : 'check') as 'check' | 'deep';
  const setQcView = (v: 'check' | 'deep') => setSearchParams((prev) => { const p = new URLSearchParams(prev); if (v === 'deep') p.set('qc', 'deep'); else p.delete('qc'); return p; }, { replace: true });
  // Audit approfondi : les notes de l'équipe (revue des postes, explications, avis), gardées avec le mois. Aucun chiffre
  // ne change. La note s'affiche tout de suite ; l'enregistrement part en arrière-plan, un à la fois, dans l'ordre où
  // l'équipe les a notées (une ligne par décision). En cas d'échec, l'écran revient à l'état enregistré.
  const saveAudit = (patch: AuditPatch) => {
    const stamp = { by: (user?.user_metadata as { full_name?: string } | undefined)?.full_name || user?.email?.split('@')[0], at: new Date().toISOString() };
    // Seuil du dossier (clients.cost_params.materiality) : affiché tout de suite, enregistré par le serveur.
    if (patch.materiality_pct !== undefined) {
      const pct = patch.materiality_pct;
      setClient((c: any) => (c ? { ...c, cost_params: { ...(c.cost_params ?? {}), materiality: pct == null ? null : { pct, by: stamp.by, at: stamp.at } } } : c));
    }
    setAuditLocal((prev) => applyAuditPatch(prev !== undefined ? prev : ctxAudit, patch, stamp));
    auditPending.current += 1;
    const p = period, fp = stdFilesPeriod();
    auditQueue.current = auditQueue.current.then(async () => {
      try { await invokeFn('standardize-data', { client_id: id, period: p, files_period: fp, mode: 'audit', patch }); }
      catch (e) { setNotice({ kind: 'error', text: `Enregistrement de l'audit : échec — ${e instanceof Error ? e.message : String(e)}` }); }
      finally {
        auditPending.current -= 1;
        if (!auditPending.current) { await loadDecisions(); setAuditLocal(undefined); }
      }
    });
  };
  // Trancher depuis Vérifier : la décision s'affiche, et le chiffre suivant à vérifier s'ouvre aussitôt.
  const showRow = (rowId: string) => {
    setSelRow({ id: rowId, ref: 0 });
    window.requestAnimationFrame(() => document.querySelector(`[data-row="${window.CSS.escape(rowId)}"]`)?.scrollIntoView({ block: 'nearest' }));
  };
  const decideInReview = (lineId: string, value: number | null, source: string) => {
    const next = value != null && selRow?.id === lineId ? nextToCheck : null;
    decideValue(lineId, value, source);
    if (draftById[lineId]) dropDraft(lineId); // une valeur en cours de saisie sur ce poste ne recouvre pas la décision
    if (next) showRow(next.id);
  };
  // La file part seule : après un court répit dans Vérifier (les décisions prises à la suite partent ensemble), tout de
  // suite ailleurs. Rien ne part pendant une autre opération, ni après un échec (bouton « Réessayer »).
  const inReview = tab === 'data' && dataView === 'review';
  useEffect(() => {
    if (!queue.length || busy || queueError) return;
    const t = window.setTimeout(() => { void flushDecisions(); }, inReview ? 2500 : 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, busy, queueError, inReview]);
  // Fermer l'onglet avec des décisions en route ou des valeurs tapées non enregistrées : le navigateur demande confirmation.
  const unsaved = queue.length + pendingEdits.length > 0;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);
  // Clavier dans Vérifier : ↑ ↓ changent de chiffre, Entrée lance le geste principal du chiffre ouvert (confirmer, garder
  // ma valeur). Choisir entre deux pièces reste un clic : un chiffre tapé hors d'une case ne doit rien trancher.
  // Sans effet dans un champ de saisie ou une fenêtre ouverte.
  const onReviewKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onReviewKey.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    const t = e.target instanceof HTMLElement ? e.target : null;
    if (t?.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (figFilter === 'gaps') return; // la liste des écarts n'est pas le tableau des chiffres
      const ids = reviewRows.filter((r) => !onlyIds || onlyIds.has(r.id)).map((r) => r.id as string);
      if (!ids.length) return;
      const at = ids.indexOf(selRow?.id ?? '');
      e.preventDefault();
      showRow(ids[at < 0 ? 0 : Math.min(ids.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))]);
      return;
    }
    if (!selected) return;
    if (e.key !== 'Enter' || t?.closest('button, a, summary, [role="tab"]')) return;
    const choice = primaryDecision(selected, reviewMeta[selected.id]);
    if (!choice) return;
    e.preventDefault();
    decideInReview(selected.id, choice.value, choice.source);
  };
  const reviewKeys = inReview && isTemplate && !!sd;
  useEffect(() => {
    if (!reviewKeys) return;
    const onKey = (e: KeyboardEvent) => onReviewKey.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reviewKeys]);
  // Contrôle qualité → le chiffre dans Données › Vérifier, ouvert à côté de sa pièce.
  // Pièces à demander au client pour justifier les chiffres fragiles du mois (même règle que les marques du rapport).
  const pieceAsks = useMemo(
    () => (sd?.data ? piecesToRequest(sd.data, client?.currency ?? '', auditReview, periodLabel(period), matPct) : []),
    [sd?.data, client?.currency, auditReview, period, matPct],
  );
  const [asksFocus, setAsksFocus] = useState(false);
  const asksShown = useCallback(() => setAsksFocus(false), []);
  const goAsks = () => {
    setAsksFocus(true);
    setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('tab', 'data'); p.set('step', 'pieces'); return p; }, { replace: true });
  };
  const openRow = (rowId: string, file?: string) => {
    // file : la pièce à montrer à côté du chiffre (un recoupement renvoie vers la pièce à l'origine de l'écart).
    const row = file ? reviewRows.find((r) => r.id === rowId) : null;
    const at = row ? rowRefs(row, pieces).findIndex((x) => x.file === file) : -1;
    // Depuis les écarts de Vérifier, la liste reste en place : le chiffre et sa pièce s'ouvrent à côté.
    setFigFilter((f) => (f === 'gaps' && tab === 'data' && dataView === 'review' ? f : 'all')); setSelRow({ id: rowId, ref: Math.max(at, 0) });
    setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('tab', 'data'); p.set('step', 'review'); return p; }, { replace: true });
  };
  const goCheck = () => {
    setFigFilter('check'); setSelRow(null);
    setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('tab', 'data'); p.set('step', 'review'); return p; }, { replace: true });
  };
  // Report d'audit (C27) : ce que le mois précédent laisse à celui-ci (paiements en transit, dettes, stock de fin…). S'il a
  // été relu depuis et que son report a changé, ce mois le dit et propose de relancer sa lecture.
  const carryFrom = ((sd as any)?.data?.meta?.audit_carry_used ?? null) as CarryUsed | null;
  const [carryStale, setCarryStale] = useState(false);
  useEffect(() => {
    setCarryStale(false);
    if (!id || !carryFrom?.from) return;
    let gone = false;
    supabase.from('standardized_data' as any).select('audit_carry:data->audit_carry').eq('client_id', id).eq('period', carryFrom.from).eq('is_current', true).maybeSingle()
      .then(({ data, error }) => { if (!gone && !error) setCarryStale(!!carryOutdated(carryFrom, data ? { data } : null)); });
    return () => { gone = true; };
  }, [id, (sd as any)?.id, carryFrom?.from, carryFrom?.sig]); // eslint-disable-line react-hooks/exhaustive-deps
  const carryNotice = carryStale && carryFrom && busy !== 'standardize' ? (
    <div className="mb-4 rounded-lg border border-warn/30 bg-warn/[0.04] px-4 py-3 text-sm flex items-center gap-x-4 gap-y-2 flex-wrap">
      <AlertCircle className="w-4 h-4 text-warn shrink-0" />
      <p className="min-w-[200px] flex-1">
        <b>{periodLabel(carryFrom.from)} a été relu depuis la lecture de ce mois</b> : ce qu'il laisse à ce mois a changé
        <span className="text-muted-foreground"> (paiements en transit, dettes fournisseurs, stock de fin, paie à verser…). Relance la lecture pour que les contrôles en tiennent compte.</span>
      </p>
      <Button size="sm" variant="outline" onClick={() => standardize()} disabled={!!busy}><Wand2 className="w-3.5 h-3.5 mr-1.5" />Relancer la lecture</Button>
    </div>
  ) : null;

  // Les trois mois précédents déjà lus (variations, recoupements d'un mois à l'autre), le prévisionnel et les échéances :
  // chargés pour tout le dossier, car le fil du mois lit le même verdict que le Contrôle qualité.
  useEffect(() => {
    if (!id) return;
    let gone = false;
    (async () => {
      const { data } = await supabase.from('standardized_data' as any).select('period, data').eq('client_id', id).eq('is_current', true)
        .lt('period', period).order('period', { ascending: false }).limit(3);
      if (!gone) setPrevMonths(((data ?? []) as any[]).map((r) => ({ period: r.period, data: r.data })));
      // Audit approfondi : le prévisionnel du mois et les échéances notées au dossier (loyer payé d'avance…).
      const [fc, ev] = await Promise.all([
        supabase.from('client_forecasts' as never).select('values').eq('client_id', id).eq('period', `${period.slice(0, 7)}-01`).maybeSingle(),
        supabase.from('client_cash_events' as never).select('id, label, amount, direction, first_date, every_months, until_date, spread_months, note').eq('client_id', id),
      ]);
      if (gone) return;
      const vals = ((fc.data as { values?: Record<string, unknown> } | null)?.values ?? null);
      setForecastMonth(vals ? Object.fromEntries(Object.entries(vals).filter(([, x]) => typeof x === 'number' && isFinite(x as number))) as Record<string, number> : null);
      if (!ev.error) setCashEvents(cleanEvents(ev.data ?? []));
    })().catch(() => {}).finally(() => { if (!gone) setQcInputsFor(period); });
    return () => { gone = true; };
  }, [id, period, sd]);
  // À l'ouverture de Vérifier : le premier chiffre à vérifier (sinon le premier) s'ouvre à côté.
  useEffect(() => {
    if (dataView !== 'review' || selected || !reviewRows.length) return;
    const first = toCheckRows[0] ?? reviewRows.find((r) => checkIds.has(r.id)) ?? reviewRows.find((r) => !r.derived) ?? reviewRows[0];
    setSelRow({ id: first.id, ref: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataView, selected, reviewRows, checkIds]);
  useEffect(() => { setSelRow(null); setFigFilter('check'); setAuditLocal(undefined); setChatProposal(null); setMissingReply(null); }, [period]);
  // L'action d'une étape de Données, quand elle est évidente (classer, lire, enregistrer les corrections) ; sinon la vue suffit.
  const runGuideStep = (st: GuideStep) => {
    if (busy) return;
    if (st.key === 'classify' && st.state !== 'done' && hasKinds && files.length) return classify();
    if (st.key === 'read' && canRead && (!sd || st.cta === 'Relancer la lecture')) return standardize();
  };
  // Le geste de l'étape « Vérifier et valider », le même pour le bouton du fil (en haut) et celui du bas de l'écran :
  // enregistrer les corrections tapées, aller au chiffre suivant à vérifier, ou valider le mois.
  const reviewBlocked = sd?.data?.meta?.validation?.ok === false;
  const reviewAct = () => {
    if (busy || queue.length) return;
    if (pendingEdits.length) return commitAllDrafts();
    if (validated) return goStep(reportStep, true);
    if (reviewBlocked) return document.getElementById('points-bloquants')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const to = nextToCheck ?? toCheckRows[0];
    if (to) { setFigFilter('check'); return showRow(to.id); }
    return validate();
  };
  const validated = !!editData?.meta?.validated;
  // Qui a validé, et quand (versions validées par le serveur depuis le 7 déc. 2026).
  const validatedBy = validated ? String(sd?.data?.meta?.validated_by_name ?? '') : '';
  const validatedWhen = validated && sd?.data?.meta?.validated_at
    ? new Date(sd.data.meta.validated_at).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '';
  const published = dash?.status === 'publie';
  // Synthèse pour la page d'accueil de la fiche.
  const charteSet = brandIsSet(client?.brand);
  // Le fil du mois : un seul fil, les mêmes mots partout (bandeau du dossier, Accueil, barre de Données) : Pièces,
  // Lecture, Vérifier et valider, Contrôle qualité (consultatif), Rapport, Publication. Une seule « étape suivante ».
  type Tab = typeof tab;
  const thread = monthThread({
    steps: guideSteps, qc: verdict ? { ready: verdict.ready, issues: verdict.issues } : null, published, liveVersion: olderLive?.version ?? null,
    // Rapport plus ancien que la version courante des chiffres (relus, corrigés ou validés depuis) : à régénérer.
    report: dash ? { version: dash.version, stale: !!sd && String((sd as any).created_at ?? '') > String(dash.created_at ?? '') } : null,
  });
  function threadStep(k: ThreadStep['key']) { return thread.steps.find((x) => x.key === k); }
  const nextStep = thread.next;
  const DATA_KEYS: ThreadStep['key'][] = ['pieces', 'read', 'review'];
  const tabOfStep = (k: ThreadStep['key']): Tab => (DATA_KEYS.includes(k) ? 'data' : k === 'qc' ? 'audit' : 'dashboard');
  // Le rapport se génère dès que les chiffres le permettent (validés, ou dossier sans modèle) : la génération n'attend
  // pas que les alertes des pièces soient levées.
  const canGenerate = !!sd && (!isTemplate || validated);
  // Aller à une étape (un seul changement d'adresse : deux à la suite, le second effacerait le premier) ; avec `act`,
  // lancer en plus son action : classer, lire, enregistrer, générer le rapport en un clic.
  const goStep = (st: ThreadStep, act = false) => {
    const inData = DATA_KEYS.includes(st.key);
    setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('tab', tabOfStep(st.key)); if (inData) p.set('step', st.key); return p; }, { replace: true });
    if (!act || busy) return;
    if (inData) {
      // Déjà sur Vérifier : le bouton agit (avant, il menait à l'écran où l'on était et ne faisait rien).
      if (st.key === 'review') { if (inReview && nowStep?.key === 'review') reviewAct(); return; }
      if (nowStep && viewOfStep(nowStep.key) === st.key) runGuideStep(nowStep);
      return;
    }
    if (st.key === 'report' && st.state !== 'done' && canGenerate && !genActive) generate();
  };
  const reportStep = threadStep('report')!;
  const reportCta = reportStep.state === 'done' ? 'Voir le rapport' : reportStep.cta;
  // Menu du dossier, rangé dans l'ordre du travail, en groupes courts (jamais une longue liste) : la production du
  // mois (données, contrôle, rapport), ce qu'on sait du client, ce qui se lit au-delà du mois, puis ce qui se règle
  // une fois pour le dossier, replié tant qu'on n'y est pas. Coche = étape terminée, point = étape où reprendre.
  const G_CLIENT = 'Le client', G_BEYOND = 'Au-delà du mois', G_SETUP = 'Réglages';
  const dataDone = thread.dataDone;
  const shellNav: ShellNavItem[] = [
    { key: 'home', label: 'Accueil', icon: Home },
    { key: 'data', label: 'Données', icon: Wand2, group: 'Production du mois', done: dataDone, badge: !!nextStep && tabOfStep(nextStep.key) === 'data' },
    { key: 'audit', label: 'Contrôle qualité', short: 'Contrôle', icon: ShieldCheck, group: 'Production du mois', done: threadStep('qc')?.state === 'done' },
    { key: 'dashboard', label: 'Rapport', icon: LayoutDashboard, group: 'Production du mois', done: published, badge: !!nextStep && tabOfStep(nextStep.key) === 'dashboard' },
    { key: 'context', label: 'Contexte', icon: BookOpen, group: G_CLIENT },
    { key: 'calls', label: 'Calls', icon: Mic, group: G_CLIENT },
    { key: 'flows', label: 'Flux', icon: Waypoints, group: G_BEYOND },
    { key: 'year', label: "Vue d'année", short: 'Année', icon: Sigma, group: G_BEYOND },
    { key: 'forecast', label: 'Prévisionnel', short: 'Prévu', icon: CalendarRange, group: G_BEYOND },
    { key: 'valuation', label: 'Valorisation', short: 'Valo', icon: Scale, group: G_BEYOND },
    ...(isResto ? [{ key: 'shop', label: 'Établissement', short: 'Salle', icon: SlidersHorizontal, group: G_SETUP, fold: true }]
      : isEcom ? [{ key: 'shop', label: 'Paramètres shop', short: 'Shop', icon: SlidersHorizontal, group: G_SETUP, fold: true }]
      : activitySlug ? [{ key: 'shop', label: 'Paramètres', short: 'Param.', icon: SlidersHorizontal, group: G_SETUP, fold: true }] : []) as ShellNavItem[],
    { key: 'custom', label: 'Personnalisation', short: 'Perso', icon: Palette, group: G_SETUP, fold: true },
    { key: 'sources', label: 'Connexions', short: 'Connexions', icon: PlugZap, group: G_SETUP, fold: true },
    { key: 'access', label: 'Accès client', short: 'Accès', icon: KeyRound, group: G_SETUP, fold: true },
    { key: 'settings', label: 'Réglages du dossier', short: 'Réglages', icon: Settings, group: G_SETUP, fold: true },
  ];
  const findRow = (id: string) => { for (const sec of editData?.sections ?? []) { const r = (sec.rows ?? []).find((x: any) => x.id === id); if (r) return r; } return null; };
  const homeKpis = ['ca', 'ebitda', 'resultat_net', 'cash_end'].map(findRow).filter(Boolean) as any[];
  const fmtV = (r: any) => { const v = r?.value; if (typeof v !== 'number') return '—'; const u = r.unit; if (u === '%') return v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %'; if (u === 'x') return v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + '×'; return v.toLocaleString('fr-FR', { maximumFractionDigits: 0 }) + (u ? ` ${u}` : ''); };

  // Colonne de l'outil (assistant, 3 points, mise en page, réglages), à droite du rapport dès 1280 px : elle a la
  // hauteur du rapport et défile À L'INTÉRIEUR d'elle-même. La page ne s'allonge donc jamais quand on change de vue :
  // pas de barre de défilement qui apparaît, donc pas de rapport qui rétrécit de 15 px et dont les mots se décalent.
  // Sa propre barre de défilement a toujours sa place réservée (scrollbar-gutter) : son contenu ne bouge pas non plus.
  const toolRef = useRef<HTMLDivElement>(null);
  const toolH = useFitHeight(toolRef, { enabled: tab === 'dashboard' && !!dash, minWidth: 1280, stickyTop: STICK_TOP });

  // Données › Vérifier : la pièce ouverte à côté finit au-dessus de la barre du bas (Valider), quel que soit ce qui
  // est au-dessus d'elle ; collante, elle suit le défilement du tableau.
  const docRef = useRef<HTMLElement>(null);
  const docH = useFitHeight(docRef, { enabled: tab === 'data' && dataView === 'review' && !!sd && isTemplate, minWidth: 1280, stickyTop: STICK_TOP, min: 420 });

  // Titre d'onglet : nom du dossier et vue ouverte (plusieurs dossiers ouverts en onglets restent lisibles). Avant tout
  // retour anticipé : un hook appelé après « dossier introuvable » ferait planter la page (nombre de hooks différent).
  usePageTitle(client?.name, tab === 'home' ? null : shellNav.find((n) => n.key === tab)?.label);
  if (!client && clientMissing) return (
    <StaffShell title="Dossier" maxWidth="max-w-3xl" onBack={() => navigate(lastStaffList('/?view=clients'))}>
      <div className="surface px-5 py-4 text-sm">{clientMissing}</div>
    </StaffShell>
  );
  if (!client) return <AppLoading nav />;

  // Données disponibles pour les graphiques obligatoires : celles du mois STANDARDISÉ (dispo avant toute
  // génération), complétées par celles du dashboard (répartitions dérivées à la génération).
  const forcedData = (() => {
    const labels: Record<string, string> = {};
    for (const s of (sd as any)?.data?.sections ?? []) for (const r of s.rows ?? []) if (typeof r.value === 'number') labels[r.id] = r.label;
    return {
      breakdowns: { ...((sd as any)?.data?.breakdowns ?? {}), ...((dash?.data_json as any)?.breakdowns ?? {}) },
      history: { labels: { ...labels, ...((dash?.data_json as any)?.history?.labels ?? {}) } },
    };
  })();

  // Réglages du rapport : la même section avec ou sans rapport généré (vue « Réglages » de l'onglet Dashboard).
  const reportSettings = (bare = false) => (
    <Section icon={<SlidersHorizontal className="w-4 h-4" />} title="Réglages du rapport" hint="Repris à chaque génération."
      className={bare ? '!border-0 !shadow-none !bg-transparent !rounded-none' : ''}>
      <details open={!dash}>
        <summary className="cursor-pointer text-sm font-medium text-muted-foreground hover:text-foreground">Graphiques obligatoires (toujours inclus)</summary>
        <div className="mt-2">
          <ForcedWidgetsPanel
            clientId={id!}
            dataJson={forcedData}
            initial={(client?.forced_widgets ?? []) as never}
            onChange={(fw) => setClient((c: any) => (c ? { ...c, forced_widgets: fw } : c))}
          />
        </div>
      </details>
      {(() => {
        // Contrôle des chiffres des lectures de l'IA (audit C36) : ce qui a été retiré à la génération de cette version.
        const note = history.find((h) => h.to_status === 'draft_ia' && typeof h.note === 'string' && h.note.includes('Contrôle des chiffres'))?.note as string | undefined;
        return note ? <p className="mt-3 rounded-md border border-warn/40 bg-warn/[0.07] px-3 py-2 text-xs">{note.slice(note.indexOf('Contrôle des chiffres'))}</p> : null;
      })()}
      {history.length > 0 && (
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer">Historique du workflow ({history.length})</summary>
          <ul className="mt-2 space-y-1">
            {history.map((h) => <li key={h.id}>{STATUS_LABELS[h.from_status] ?? '—'} → {STATUS_LABELS[h.to_status]} · {new Date(h.created_at).toLocaleString()}{h.note ? ` · ${h.note}` : ''}</li>)}
          </ul>
        </details>
      )}
    </Section>
  );

  return (
    <AppShell
      title={client.name}
      maxWidth="max-w-none"
      nav={shellNav}
      active={tab}
      onNav={(k) => setTab(k as typeof tab)}
      // Retour = la dernière liste de l'équipe ouverte (Portefeuille, Production…), jamais « page précédente » :
      // venant de l'aperçu client, l'historique renvoyait à la vue client, dont « Retour au dossier » ramenait ici.
      onBack={() => navigate(lastStaffList())}
      actions={
        <>
          <Button variant="ghost" size="sm" onClick={() => navigate(`/client/${id}`, { state: { fromCockpit: true } })} className="text-primary-foreground hover:bg-white/10">
            <Eye className="w-4 h-4 mr-1" /> Aperçu
          </Button>
          {/* Choix du mois : visible aussi sur téléphone (rangée d'actions sous la barre du haut). */}
          <div className="flex items-center gap-1.5">
            <Button variant="ghost" size="icon" onClick={() => setPeriod(shiftPeriod(period, -1))} aria-label="Mois précédent" className="text-primary-foreground hover:bg-white/10 h-8 w-8">
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="h-8 rounded-md bg-background text-foreground px-2 text-sm font-medium min-w-[150px]"
              title="Mois du dossier : les mois déjà travaillés, le mois à produire et le mois en cours"
            >
              {monthOptions.map((p) => <option key={p} value={p}>{periodLabel(p)}{p === productionPeriod() ? ' · à produire' : ''}</option>)}
            </select>
            <Button variant="ghost" size="icon" onClick={() => setPeriod(shiftPeriod(period, 1))} aria-label="Mois suivant" className="text-primary-foreground hover:bg-white/10 h-8 w-8">
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </>
      }
    >
      <div className="space-y-5">
        {(client.category === 'essai' || client.category === 'perdu') && (
          <div className={`surface px-4 sm:px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-l-4 ${client.category === 'essai' ? 'border-l-info' : 'border-l-muted-foreground/40'}`}>
            <div className="flex-1 min-w-0 text-sm">
              <span className="font-medium">{client.category === 'essai' ? 'Dossier essai' : 'Prospect perdu'}</span>
              <span className="text-muted-foreground">
                {client.category === 'essai'
                  ? ' : rapport d\'essai d\'un prospect, ouvert à toute l\'équipe et hors du suivi mensuel. Ses fichiers et ses calls arrivent ici seuls.'
                  : ' : ce dossier essai ne compte plus nulle part. Il redevient un essai si le prospect est rouvert dans le suivi commercial.'}
              </span>
            </div>
            {client.category === 'essai' && (
              <Button size="sm" variant="outline" className="rounded-xl" onClick={() => setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('tab', 'data'); p.set('step', 'pieces'); return p; }, { replace: true })}>Données attendues</Button>
            )}
            {client.category === 'essai' && (
              <Button size="sm" variant={showPay ? 'default' : 'outline'} className="rounded-xl" onClick={() => setShowPay((v) => !v)}>Lien de paiement</Button>
            )}
            {client.category === 'essai' && (
              <Button size="sm" variant="outline" className="rounded-xl" disabled={busy === 'essai'} onClick={markSigned}>
                <CheckCircle2 className="w-4 h-4 mr-1.5" /> Le prospect a signé
              </Button>
            )}
          </div>
        )}
        {client.category === 'essai' && showPay && <PaymentPanel clientId={id!} clientName={client.name} userId={user?.id ?? null} canSend />}
        {/* Fil du mois : où on en est, et l'étape où reprendre. Sur tous les onglets sauf Données (sa barre reprend le même
            fil) et l'Accueil (qui le détaille). */}
        {tab !== 'data' && tab !== 'home' && <div className="surface px-4 sm:px-5 py-3 flex items-center gap-x-5 gap-y-3 flex-wrap">
          <div className="shrink-0" title="Tout est enregistré automatiquement. Tu peux fermer et revenir plus tard pour finaliser : pense à sélectionner le bon mois.">
            <div className="eyebrow">Mois en production</div>
            <div className="font-semibold capitalize leading-tight">{periodLabel(period)}</div>
          </div>
          <ol className="flex items-center gap-x-1 gap-y-1.5 flex-wrap flex-1 min-w-0" aria-label="Étapes du mois">
            {thread.steps.map((s, i) => {
              const cur = nextStep?.key === s.key;
              return (
                <li key={s.key} className="flex items-center gap-1">
                  {i > 0 && <span className="hidden 2xl:block w-3 h-px bg-border" aria-hidden />}
                  <button onClick={() => goStep(s)} title={`${s.detail}${s.optional ? ' Étape consultative.' : ''}`} aria-current={cur ? 'step' : undefined}
                    className={`flex items-center gap-1.5 px-1.5 sm:pr-2.5 py-1 rounded-full text-[13px] transition-colors ${cur ? 'bg-primary/10 text-primary font-medium' : s.state === 'done' ? 'text-[hsl(var(--good))] hover:bg-muted' : s.state === 'warn' || s.state === 'blocked' ? 'text-warn hover:bg-muted' : 'text-muted-foreground hover:bg-muted'}`}>
                    <StepDot state={s.state} n={i + 1} strong={cur} small />
                    {/* Téléphone : seule l'étape en cours garde son libellé, les autres restent des pastilles. */}
                    <span className={cur ? '' : 'hidden sm:inline'}>{s.title}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          {nextStep
            ? nextStep.key === 'publish' && tab === 'dashboard'
              ? <span className="text-xs text-muted-foreground">À faire ici : <span className="text-foreground font-medium">{nextStep.cta}</span></span>
              : <Button size="sm" onClick={() => goStep(nextStep, true)} disabled={nextStep.key === 'report' && (genActive || !!busy)}>{nextStep.cta}<ArrowRight className="w-3.5 h-3.5 ml-1.5" /></Button>
            : <span className="text-xs inline-flex items-center gap-1.5 text-[hsl(var(--good))] font-medium"><CheckCircle2 className="w-4 h-4" />Mois publié</span>}
        </div>}

        {notice && (
          <div className={
            // Collé SOUS le header sticky (h-16 = 4 rem) et sous son z-index ; fonds OPAQUES (teinte posée sur du blanc) :
            // un fond translucide laissait lire le tableau et les titres de la page à travers le message. z-20 : il
            // passe devant les autres barres collées de la page (barre de validation, en-tête de l'audit).
            'sticky top-[4.5rem] z-20 rounded-lg px-4 py-3 text-sm flex items-start gap-2 shadow-md border bg-white ' +
            (notice.kind === 'running' ? 'text-primary border-primary/30'
              : notice.kind === 'success' ? 'bg-[linear-gradient(hsl(var(--good)/0.08),hsl(var(--good)/0.08))] text-good border-good/30'
              : 'bg-[linear-gradient(hsl(var(--bad)/0.08),hsl(var(--bad)/0.08))] text-destructive border-destructive/40')
          }>
            {notice.kind === 'running' ? <Loader2 className="w-4 h-4 mt-0.5 animate-spin shrink-0" />
              : notice.kind === 'success' ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
              : <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />}
            <span className="flex-1 min-w-0">{notice.text}
              {notice.kind === 'running' && <span className="block text-xs opacity-70 mt-0.5">Tu peux changer de page, le traitement continue — tu retrouveras l'état ici.</span>}
            </span>
            {notice.kind !== 'running' && (
              <Button variant="link" className="h-auto p-0 mt-0.5 text-xs shrink-0 text-current" onClick={() => { setNotice(null); setError(null); }}>Fermer</Button>
            )}
          </div>
        )}
        {error && !notice && <div className="border border-destructive text-destructive rounded-lg px-4 py-2 text-sm">{error}</div>}
        {/* Devise ou fuseau du dossier non choisis (plus d'euro supposé, audit C21) : dit sur chaque onglet sauf les réglages. */}
        {tab !== 'settings' && <ClientProfileNotice client={client} onSettings={() => setTab('settings')} />}

        <div className="min-w-0">
          <PageFade id={tab} className="space-y-5">

        {tab === 'home' && (
          <>
            <TabHead title={client.name}
              hint={`${client.activity_types?.name ?? 'Activité non renseignée'} · ${client.currency || 'devise à choisir'}${client.category ? ` · ${CLIENT_CATEGORIES.find((c) => c.key === client.category)?.label ?? client.category}` : ''}`} />

            {homeKpis.length > 0 && (
              <div className={`grid grid-cols-2 gap-3 ${{ 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4' }[homeKpis.length] ?? 'md:grid-cols-4'}`}>
                {homeKpis.map((r, i) => (
                  <div key={i} className="surface p-4">
                    <div className="text-xs text-muted-foreground">{r.label}</div>
                    <div className="text-xl font-semibold mt-1 num">{fmtV(r)}</div>
                  </div>
                ))}
              </div>
            )}

            <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start">
              <Section icon={<ListOrdered className="w-4 h-4" />} title={`Les étapes ${/^[aeiouyhàâéèêîôû]/i.test(periodLabel(period)) ? "d'" : 'de '}${periodLabel(period)}`}
                hint="Le même fil que dans chaque onglet du mois. Le bouton plein est l'étape où reprendre ; le contrôle qualité est consultatif.">
                <ol className="divide-y -my-2">
                  {thread.steps.map((s, i) => {
                    const cur = nextStep?.key === s.key;
                    return (
                      <li key={s.key} className="flex items-center gap-x-3 gap-y-2 py-3 flex-wrap">
                        <StepDot state={s.state} n={i + 1} strong={cur} />
                        <div className="flex-1 min-w-[180px]">
                          <div className={`text-sm ${cur ? 'font-semibold' : 'font-medium'}`}>{s.title}{s.optional && <span className="ml-1.5 text-xs font-normal text-muted-foreground">consultatif</span>}</div>
                          <div className={`text-xs ${s.state === 'warn' || s.state === 'blocked' ? 'text-warn' : 'text-muted-foreground'}`}>{s.detail}</div>
                        </div>
                        <Button size="sm" variant={cur ? 'default' : 'ghost'} onClick={() => goStep(s, cur)} disabled={cur && s.key === 'report' && (genActive || !!busy)}>
                          {cur ? <>{s.cta}<ArrowRight className="w-3.5 h-3.5 ml-1.5" /></> : 'Ouvrir'}
                        </Button>
                      </li>
                    );
                  })}
                </ol>
              </Section>

              <Section icon={<Activity className="w-4 h-4" />} title="À surveiller sur le dossier" hint="Ce qui se règle une fois et sert à tous les mois.">
                <div className="text-sm divide-y -my-2">
                  {([
                    ['Pièces manquantes', missing.length ? `${missing.length} à traiter` : 'aucune', missing.length ? 'warn' : 'ok', 'data'],
                    ['Contexte client', currentContext?.data ? 'renseigné' : 'à renseigner', currentContext?.data ? 'ok' : 'todo', 'context'],
                    ['Charte graphique', charteSet ? 'définie' : 'à définir', charteSet ? 'ok' : 'todo', 'custom'],
                    ['Consignes du rapport', guidanceText.trim() ? 'renseignées' : 'à ajouter', guidanceText.trim() ? 'ok' : 'todo', 'custom'],
                    ['Rapport du mois', dash ? (STATUS_LABELS[dash.status] ?? dash.status) : 'pas encore généré', published ? 'ok' : 'plain', 'dashboard'],
                    ['Accès du client', 'gérer les invitations', 'plain', 'access'],
                  ] as [string, string, 'ok' | 'warn' | 'todo' | 'plain', Tab][]).map(([label, value, tone, to]) => (
                    <button key={label} onClick={() => setTab(to)} className="w-full flex items-center justify-between gap-3 py-2.5 text-left hover:text-foreground group">
                      <span className="text-muted-foreground group-hover:text-foreground transition-colors">{label}</span>
                      <span className={`flex items-center gap-1.5 ${tone === 'ok' ? 'text-[hsl(var(--good))]' : tone === 'warn' ? 'text-[hsl(var(--warn))] font-medium' : tone === 'todo' ? 'text-primary underline underline-offset-2' : ''}`}>
                        {value}<ChevronRight className="w-3.5 h-3.5 text-muted-foreground/60" />
                      </span>
                    </button>
                  ))}
                </div>
              </Section>
            </div>
          </>
        )}

        {tab === 'data' && (
          <>
            {noActivity}
            {/* Une barre : le mois, les 3 vues, l'action à faire maintenant. Une vue à la fois, sur toute la largeur. */}
            <DataStepBar month={periodLabel(period)} views={dataViews} active={dataView} onPick={setDataView}
              after={thread.steps.filter((x) => !DATA_KEYS.includes(x.key))} onOpen={(x) => goStep(x)}
              next={nextStep} onNext={() => nextStep && goStep(nextStep, true)} />
            {/* Sources connectées relues (synchro de nuit) et modifiées depuis la dernière lecture du mois : la lecture n'est
                jamais relancée toute seule, l'équipe le voit ici (chantier connecteurs, lot 7). */}
            <SourcesChangedNotice clientId={id!} period={period} refreshKey={sd?.id ?? null} onRead={() => setDataView('read')} />

            {dataView === 'pieces' && isGroup && (
              <GroupMembersPanel clientId={id!} currency={client?.currency ?? null} period={period} refreshKey={`${sd?.id ?? ''}-${batchTick}`}
                onChanged={() => setBatchTick((t) => t + 1)} />
            )}
            {dataView === 'pieces' && !isGroup && (
              <>
                <div className="grid gap-5 items-start xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_400px]">
                  <section className={`surface p-5 min-w-0 transition-shadow ${dragging ? 'ring-2 ring-primary/40' : ''}`}
                    onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
                    onDrop={(e) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files); }}>
                    <div className="flex items-center gap-2 flex-wrap mb-3">
                      <h2 className="font-semibold mr-auto">Pièces de {periodLabel(period)} <span className="text-muted-foreground font-normal">({lentFrom ? `${pieces.length}, déposées sur ${periodLabel(lentFrom)}` : files.length})</span></h2>
                      {files.some((f: any) => !f.detected && !missingContent.has(f.id)) && (
                        <Button size="sm" variant="ghost" onClick={analyzeMissing} disabled={!!busy}>Reconnaître ({files.filter((f: any) => !f.detected && !missingContent.has(f.id)).length})</Button>
                      )}
                      {hasKinds && files.length > 0 && (
                        <Button size="sm" variant="outline" onClick={classify} disabled={!!busy}
                          title="Donne à chaque fichier sa nature (rapport de caisse, inventaire, paie…) avant la lecture">
                          {busy === 'classify' ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />Classement…</> : <><ListOrdered className="w-3.5 h-3.5 mr-1.5" />Classer avec l'IA</>}
                        </Button>
                      )}
                      <label>
                        <input type="file" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) uploadFiles(e.target.files); e.currentTarget.value = ''; }} />
                        <span className={`inline-flex items-center h-9 px-3 text-sm font-medium rounded-md cursor-pointer transition-colors ${files.length ? 'border bg-card hover:bg-muted' : 'bg-primary text-primary-foreground hover:bg-primary/90'}`}>
                          <FileUp className="w-3.5 h-3.5 mr-1.5" />{busy === 'files' ? 'Envoi…' : 'Déposer des fichiers'}
                        </span>
                      </label>
                    </div>
                    {lentFrom ? (
                      <div>
                        <div className="mb-3 rounded-md bg-warn/[0.07] border border-warn/30 px-3 py-2.5 text-sm text-warn">
                          <p className="font-medium">Ce mois est lu depuis les {pieces.length} pièce{pieces.length > 1 ? 's' : ''} déposée{pieces.length > 1 ? 's' : ''} sur {periodLabel(lentFrom)}.</p>
                          <p className="text-xs mt-1">Un export qui couvre plusieurs mois se dépose une seule fois. Pour changer la nature d'une pièce ou en retirer une, ouvre {periodLabel(lentFrom)}. Si tu déposes une pièce ici, ce mois ne sera plus lu que depuis les pièces déposées ici.</p>
                          <Button size="sm" variant="outline" className="mt-2 bg-white" onClick={() => setPeriod(lentFrom)}>Ouvrir {periodLabel(lentFrom)}</Button>
                        </div>
                        <div className="border rounded-lg overflow-hidden">
                          <table className="w-full text-sm table-fixed">
                            <colgroup><col /><col className="w-64" /></colgroup>
                            <thead className="bg-muted/40">
                              <tr className="text-[11px] text-muted-foreground border-b">
                                <th className="text-left px-3 py-1.5 font-medium">Fichier</th>
                                <th className="text-left px-3 py-1.5 font-medium">Reconnu comme</th>
                              </tr>
                            </thead>
                            <tbody>
                              {pieces.map((f) => (
                                <tr key={f.id} className="border-b last:border-0 align-middle">
                                  <td className="px-3 py-1.5 truncate" title={f.original_name}>
                                    <span className={f.doc_role === 'ignore' ? 'line-through text-muted-foreground' : 'font-medium'}>{f.original_name}</span>
                                  </td>
                                  <td className="px-3 py-1.5 text-xs text-muted-foreground truncate">
                                    {f.doc_role === 'ignore' ? 'ignoré' : [f.detected?.label, f.detected?.from ? fmtRange(f.detected.from, f.detected.to) : null].filter(Boolean).join(' · ') || 'non reconnu'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : files.length === 0
                      ? <div className="rounded-lg border-2 border-dashed p-8 text-center text-sm text-muted-foreground">Glisse ici les exports et pièces de {periodLabel(period)}, ou clique sur « Déposer des fichiers ». Chaque pièce est reconnue dès le dépôt.</div>
                      : (
                        <div className="border rounded-lg overflow-hidden">
                          <table className="w-full text-sm table-fixed">
                            <colgroup><col /><col className="w-52" /><col className="w-48 hidden lg:table-column" /><col className="w-10" /></colgroup>
                            <thead className="bg-muted/40">
                              <tr className="text-[11px] text-muted-foreground border-b">
                                <th className="text-left px-3 py-1.5 font-medium">Fichier</th>
                                <th className="text-left px-3 py-1.5 font-medium">Nature</th>
                                <th className="text-left px-3 py-1.5 font-medium hidden lg:table-cell">Commentaire</th>
                                <th className="sr-only">Supprimer</th>
                              </tr>
                            </thead>
                            <tbody>
                              {files.map((f) => (
                                <tr key={f.id} className="border-b last:border-0 align-middle hover:bg-muted/30" title={hasKinds ? kindNoteText(f.detected, f.doc_role === 'ignore') : undefined}>
                                  <td className="px-3 py-1.5 min-w-0">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className={`truncate ${f.doc_role === 'ignore' ? 'line-through text-muted-foreground' : 'font-medium'}`} title={f.original_name}>{f.original_name}</span>
                                      {f.detected && (f.detected.label || f.detected.from) && (
                                        <span className={`ml-auto shrink-0 inline-flex items-center gap-1.5 text-[11px] whitespace-nowrap ${f.detected.recognized ? 'text-muted-foreground' : 'text-warn'}`}
                                          title={`${f.detected.label ?? ''} : ${f.detected.recognized ? 'lu par un lecteur dédié (chiffres exacts)' : 'format non reconnu, lu par l\'IA de secours (à vérifier)'}`}>
                                          <span className={`w-1.5 h-1.5 rounded-full ${f.detected.recognized ? 'bg-good' : 'bg-warn'}`} />
                                          {hasKinds ? '' : `${f.detected.label} · `}{f.detected.from ? fmtRange(f.detected.from, f.detected.to) : f.detected.label}
                                        </span>
                                      )}
                                    </div>
                                    {missingContent.has(f.id) && <span className="block text-xs font-medium text-destructive" title="La ligne existe mais le fichier n'est plus dans le stockage : il ne sera pas lu.">Contenu manquant : redépose-le</span>}
                                  </td>
                                  <td className="px-3 py-1.5">
                                    {hasKinds && <FileKindSelect detected={f.detected} ignored={f.doc_role === 'ignore'} disabled={!!busy} onChange={(v) => changeKind(f, v)} />}
                                    {!hasKinds && (!f.detected?.recognized || f.doc_role)
                                      ? <select value={f.doc_role ?? ''} title="Catégorie du document (format non reconnu)"
                                          onChange={(e) => setFileMeta(f, { doc_role: e.target.value || null })}
                                          className="text-xs border rounded px-1 py-0.5 bg-background max-w-full">
                                          {docCats.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                                        </select>
                                      : !hasKinds && <span className="text-xs text-muted-foreground">reconnu</span>}
                                  </td>
                                  <td className="px-3 py-1.5 hidden lg:table-cell">
                                    <input defaultValue={f.doc_note ?? ''} placeholder="ajouter un commentaire"
                                      onBlur={(e) => { const v = e.target.value || null; if (v !== (f.doc_note ?? null)) setFileMeta(f, { doc_note: v }); }}
                                      className="w-full text-xs border border-transparent hover:border-border focus:border-border rounded px-1.5 py-1 bg-transparent focus:bg-background outline-none" />
                                  </td>
                                  <td className="px-1 py-1.5 text-center">
                                    <button className="h-7 w-7 inline-grid place-items-center rounded text-muted-foreground hover:text-destructive hover:bg-muted" onClick={() => deleteFile(f)} disabled={busy === 'files'}
                                      title="Supprimer ce fichier" aria-label={`Supprimer ${f.original_name}`}>
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    {!lentFrom && <p className="mt-2 text-xs text-muted-foreground">Glisse d'autres fichiers ici pour les ajouter. Survole une ligne pour voir ce que le moteur fera de la pièce. Une source branchée dans <button type="button" className="underline hover:text-foreground" onClick={() => setTab('sources')}>Connecteurs</button> remplace l'export correspondant.</p>}
                  </section>

                  <aside className="surface p-5 min-w-0 xl:sticky xl:top-20">
                    <h2 className="font-semibold mb-1">Ce qui manque</h2>
                    {(() => { const waiting = docReqs.filter((r) => r.required && (r.status === 'attendu' || r.status === 'a_refaire')); return waiting.length > 0 && (
                      <div className="mb-3 rounded-md bg-warn/[0.07] border border-warn/30 px-3 py-2 text-xs text-warn">
                        <b>Demandé au client, pas encore reçu :</b> {waiting.map((r) => r.label).join(', ')}.
                      </div>
                    ); })()}
                    {sectorRows
                      ? <SectorChecklist rows={sectorRows} />
                      : <p className="text-sm text-muted-foreground">Pas de liste de pièces type pour cette activité : suis les demandes au client, en dessous.</p>}
                    <details className="mt-3 border-t pt-2">
                      <summary className="cursor-pointer text-xs text-muted-foreground">Couverture des sources sur 6 mois</summary>
                      <SourceCoverage clientId={id!} period={period} activity={(client as any)?.activity_types?.slug} refreshKey={files} />
                    </details>
                  </aside>
                </div>
                {/* Demandes au client (phase 59), repliées : la liste, le lien de dépôt et les relances. */}
                <DocRequestsPanel collapsible clientId={id!} clientName={client.name} activitySlug={(client as any)?.activity_types?.slug} userId={user?.id ?? null} onChange={loadFiles}
                  asks={pieceAsks} asksMonth={periodLabel(period)} focusAsks={asksFocus} onAsksShown={asksShown} />
              </>
            )}

            {dataView === 'read' && (
              <div className={`grid gap-5 items-start ${isGroup ? '' : 'xl:grid-cols-[minmax(0,1fr)_420px] 2xl:grid-cols-[minmax(0,1fr)_500px]'}`}>
                <section className="surface p-5 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-3">
                    <h2 className="font-semibold mr-auto">{isGroup ? 'Consolidation du groupe' : "Lecture par l'IA"}</h2>
                    {hasKinds && sd && !isGroup && (
                      <Button size="sm" variant="ghost" onClick={() => standardize(true)} disabled={!!busy}
                        title="Un fichier déjà lu n'est pas relu : la même pièce donne toujours les mêmes chiffres. Ce bouton force une nouvelle lecture de tous les fichiers.">
                        Relancer une lecture complète
                      </Button>
                    )}
                    <Button size="sm" variant={sd ? 'outline' : 'default'} onClick={() => standardize()} disabled={!!busy || !canRead}
                      title={lentFrom ? `Lecture de ${periodLabel(period)} depuis les pièces déposées sur ${periodLabel(lentFrom)}` : undefined}>
                      {busy === 'standardize' ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{isGroup ? 'Consolidation…' : 'Lecture…'}</>
                        : <><Wand2 className="w-3.5 h-3.5 mr-1.5" />{isGroup ? (sd ? 'Relancer la consolidation' : 'Consolider le mois') : sd ? 'Relancer la lecture' : 'Lancer la lecture'}</>}
                    </Button>
                  </div>
                  <MonthsBatchPanel clientId={id!} months={months} current={period} origin={stdFilesPeriod()} busy={!!busy} canRead={canRead} group={isGroup}
                    refreshKey={`${sd?.id ?? ''}-${batchTick}`} onReadAll={(only) => standardizeAll(only)} onOpen={setPeriod} onChanged={loadStandardized} />
                  {carryNotice}
                  {(busy === 'standardize' || stdProgress) && (
                    <div className="mb-3">
                      <p className="text-sm text-primary flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />
                        {stdProgress ? `${stdProgress.step} : ${stdProgress.done}/${stdProgress.total} fichiers (les fichiers déjà lus sont gardés en mémoire).` : 'Le moteur lit tes documents et reconstitue les chiffres…'}
                      </p>
                      {stdProgress && stdProgress.total > 0 && (
                        <div className="mt-1.5 h-1.5 rounded-full bg-muted overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${Math.round((stdProgress.done / stdProgress.total) * 100)}%` }} /></div>
                      )}
                    </div>
                  )}
                  {isGroup && (
                    <p className="text-sm text-muted-foreground mb-4">
                      Le mois du groupe est la somme de ses dossiers, convertis en {client?.currency ?? 'devise à choisir'} au cours du mois : aucune pièce n'est lue ici.
                      Une correction se fait dans le dossier concerné, puis tu relances la consolidation. Les ventes d'un dossier à un autre ne sont pas retirées.
                      {sd && <> <Button variant="link" className="h-auto p-0 text-[length:inherit]" onClick={() => setDataView('review')}>Vérifier les chiffres du groupe</Button></>}
                    </p>
                  )}
                  {!isGroup && !sd && busy !== 'standardize' && (
                    <p className="text-sm text-muted-foreground mb-4">{canRead
                      ? `${pieces.length ? 'Les pièces sont là' : `Sources connectées (${liveSources.join(', ')})`} : lance la lecture. Les questions de l'IA (pièces manquantes, soldes, contreparties à qualifier) s'afficheront ici.`
                      : !activitySlug ? 'Choisis d\'abord le type d\'activité du dossier : sans lui, la lecture ne se lance pas.'
                      : 'Dépose d\'abord les pièces du mois, puis lance la lecture.'}</p>
                  )}
                  {sd && !isGroup && missing.length === 0 && (
                    <p className="text-sm text-[hsl(var(--good))] flex items-center gap-1.5 mb-4"><CheckCircle2 className="w-4 h-4" />Lecture faite, aucune question en attente.
                      <Button variant="link" className="ml-1 h-auto p-0 text-[length:inherit] text-current underline" onClick={() => setDataView('review')}>Vérifier les chiffres</Button></p>
                  )}
                  {sd && !isGroup && (
                    <StructuredAnswers
                      key={`${period}-${(sd as any)?.id ?? ''}`}
                      period={period}
                      accounts={((sd as any)?.data?.meta?.bank_accounts ?? []) as string[]}
                      costParams={(client?.cost_params ?? null) as CostParamsLite | null}
                      missingProducts={((sd as any)?.data?.meta?.cogs_missing_products ?? []) as { title: string; lines: number }[]}
                      askCash={!((sd as any)?.data?.sections ?? []).some((s: any) => (s.rows ?? []).some((r: any) => r.id === 'cash_end' && typeof r.value === 'number'))
                        || ((sd as any)?.data?.controls ?? []).some((c: any) => (c.id === 'cash' || c.id === 'bank_roll') && c.status === 'ecart')}
                      busy={busy === 'structured'}
                      onSave={saveStructured}
                    />
                  )}
                  {!isGroup && <MissingItemsTable
                    items={missing}
                    busy={busy === 'answer-missing'}
                    reply={missingReply}
                    onDismissReply={() => setMissingReply(null)}
                    onSubmit={(qa) => run('answer-missing', async () => {
                      const msg = 'Réponses aux pièces manquantes :\n' + qa.map((x) => `- ${x.question}\n  → ${x.answer}`).join('\n');
                      // La réponse de l'IA reste affichée sous les réponses, là où la question a été posée : longue,
                      // elle n'a pas sa place dans le bandeau collé en haut de page, qui disparaît au bout de 10 s.
                      setMissingReply(null);
                      setMissingReply(await applyAnswer(msg));
                      return 'L\'IA a répondu : sa réponse est sous tes réponses.';
                    })}
                  />}
                  {!isGroup && <CounterpartiesPanel context={(currentContext as any)?.data} busy={busy === 'counterparties'} onApply={applyCpOps} />}
                </section>
                {!isGroup && <aside className="surface p-5 min-w-0 xl:sticky xl:top-20">
                  <h2 className="font-semibold">Préciser ou corriger en langage naturel</h2>
                  <p className="text-xs text-muted-foreground mb-3">Pour ce que les questions ne couvrent pas. L'IA te propose les modifications ; rien n'est enregistré avant que tu confirmes.</p>
                  <AssistantChat
                    placeholder="Ex : « le CA de mars ne sera pas dispo », « ajoute une ligne marge brute = 5000 », « regroupe les charges »…"
                    onSend={async (message, history) => applyAnswer(message, history)}
                  />
                  {chatProposal && (
                    <ChatProposalPanel key={chatProposal.signature ?? 'p'} proposal={chatProposal} busy={busy === 'chat-apply'}
                      onApply={applyChatProposal} onDismiss={() => setChatProposal(null)} />
                  )}
                </aside>}
              </div>
            )}

            {dataView === 'review' && isGroup && sd && (
              <p className="text-sm rounded-md border bg-card px-4 py-2.5">
                Chiffres du groupe : somme de ses dossiers, convertis en {client?.currency ?? 'devise à choisir'}. Le détail par dossier est sous chaque chiffre (« d'où vient ce chiffre »).
                Une correction faite ici serait effacée à la prochaine consolidation : corrige dans le dossier concerné, puis relance.
              </p>
            )}
            {dataView === 'review' && (
              !sd ? (
                <div className="surface p-8 text-center text-sm text-muted-foreground">
                  Les chiffres de {periodLabel(period)} s'afficheront ici après la lecture.
                  <div className="mt-3"><Button size="sm" onClick={() => setDataView(canRead ? 'read' : 'pieces')}>{canRead ? 'Aller à la lecture' : 'Déposer les pièces'}</Button></div>
                </div>
              ) : !isTemplate ? (
                <section className="surface p-5 min-w-0"><StandardizedTableEditor value={editData} onChange={setEditData} /></section>
              ) : (
                <div className="grid gap-5 items-start xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] min-[2200px]:grid-cols-[minmax(0,1fr)_960px]">
                  <section className="surface p-5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-3">
                      <h2 className="font-semibold mr-auto">Chiffres de {periodLabel(period)}</h2>
                      <Segmented<'check' | 'gaps' | 'ia' | 'all'> label="Filtre des chiffres" value={figShown} onPick={setFigFilter}
                        options={[
                          ...(checkIds.size > 0 ? [['check', `À vérifier (${liveToCheck})`, liveToCheck < checkIds.size ? `${checkIds.size - liveToCheck} déjà tranché${checkIds.size - liveToCheck > 1 ? 's' : ''} : ils restent dans la liste` : undefined] as const] : []),
                          ...(monthChecks.length > 0 ? [['gaps', `Écarts (${openChecks.length})`, 'Les contrôles du mois : écarts entre les pièces à trancher ou à expliquer'] as const] : []),
                          ...(iaIds.size > 0 ? [['ia', `Lus par l'IA (${iaIds.size})`, "Chiffres lus par l'IA dans une seule pièce : le rapport les marque « lu par l'IA » tant que tu ne les as pas confirmés."] as const] : []),
                          ['all', `Tous (${reviewRows.length})`] as const,
                        ]} />
                    </div>
                    {sd?.data?.meta?.validation?.ok === false && (
                      <p id="points-bloquants" className="mb-3 text-xs rounded-md border border-bad/30 bg-bad/[0.07] text-bad px-3 py-2">
                        Validation bloquée tant que ces points ne sont pas réglés : {(sd.data.meta.validation.blocking ?? []).join(' · ')}
                      </p>)}
                    {checkIds.size > 0 && liveToCheck === 0 && !validated && !reviewBlocked && (
                      <p className="mb-3 text-sm rounded-md border border-good/30 bg-good/[0.07] text-good px-3 py-2 flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />Tous les chiffres à vérifier sont tranchés : tu peux valider le mois.
                      </p>)}
                    {figShown === 'gaps' && (
                      <ChecksList key={period} embedded checks={monthChecks} review={auditReview} busy={!!busy} onSave={saveAudit} onOpenRow={openRow} onAsk={goAsks} files={pieces}
                        coverage={sd?.data?.audit_coverage} />
                    )}
                    {figShown !== 'gaps' && <>
                    <p className="hidden lg:block mb-2 text-xs text-muted-foreground">
                      Au clavier : <kbd className="px-1 rounded border">↑</kbd> <kbd className="px-1 rounded border">↓</kbd> changent de chiffre, <kbd className="px-1 rounded border">Entrée</kbd> confirme le chiffre ouvert.
                    </p>
                    <StandardizedReview data={viewData} onInputChange={setInputValue} files={pieces} checkCtx={checkCtx}
                      onlyIds={onlyIds} pendingIds={pendingIds}
                      drafts={draftById} notes={draftNotes} onDraftNote={(rowId, text) => setDraftNotes((n) => ({ ...n, [rowId]: text }))}
                      onDraftSave={commitDraft} onDraftCancel={dropDraft}
                      selectedId={selRow?.id ?? null}
                      onSelect={(r) => setSelRow((cur) => (cur?.id === r.id ? cur : { id: r.id, ref: 0 }))}
                      onOpenSource={(r, _refs, i) => setSelRow({ id: r.id, ref: i })} />
                    </>}
                  </section>
                  <aside ref={docRef} className="surface min-w-0 overflow-hidden xl:sticky xl:top-20 h-[70vh] min-h-[420px] flex flex-col"
                    style={docH ? { height: docH - 72 } : undefined}>
                    {selected && hasDecision(selected) && (
                      <div className="shrink-0 max-h-[55%] overflow-y-auto">
                        <RowDecision key={selected.id} row={selected} activity={activitySlug} pending={pendingIds.has(selected.id)} onDecide={decideInReview} meta={reviewMeta[selected.id]} />
                      </div>
                    )}
                    {selected
                      ? <SourceDocPane className="flex-1" refs={selectedRefs} index={selRow?.ref ?? 0} title={selected.label}
                          value={typeof selected.value === 'number' ? selected.value : null} unit={selected.unit ?? null}
                          empty={selected.derived
                            ? <>Chiffre calculé : son détail est dans le tableau, sous « voir le calcul ».</>
                            : <>Ce chiffre ne vient pas d'une pièce{selected.source ? <> : <b className="text-foreground">{selected.source}</b></> : ''}. Corrige-le dans le tableau si besoin.</>}
                          actions={(
                            <div className="flex flex-wrap items-center gap-1.5">
                              {nextToCheck && <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => showRow(nextToCheck.id)}>
                                Chiffre suivant à vérifier : {nextToCheck.label}<ArrowRight className="w-3.5 h-3.5 ml-1.5" />
                              </Button>}
                              {/* Depuis l'onglet Écarts, le tableau est masqué : ce geste y ramène, sur ce chiffre, curseur dans son montant. */}
                              {figShown === 'gaps' && !selected.derived && <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => {
                                const rowId = selected.id;
                                setFigFilter('all'); setSelRow({ id: rowId, ref: 0 });
                                window.setTimeout(() => {
                                  const tr = document.querySelector(`[data-row="${window.CSS.escape(rowId)}"]`);
                                  tr?.scrollIntoView({ block: 'center' });
                                  tr?.querySelector<HTMLInputElement>('input')?.focus();
                                }, 80);
                              }}>
                                <PencilLine className="w-3.5 h-3.5 mr-1.5" />Modifier ce montant
                              </Button>}
                              {!selected.derived && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setFixRow({ id: selected.id, label: selected.label })}
                                title="Dis à l'IA comment lire ce chiffre (ex. « prends la colonne Net ») : elle propose la correction, tu confirmes">
                                <Sparkles className="w-3.5 h-3.5 mr-1.5" />Corriger la lecture
                              </Button>}
                            </div>
                          )} />
                      : <div className="p-6 text-sm text-muted-foreground">Clique sur un chiffre : sa pièce s'ouvre ici, à l'endroit d'où il vient.</div>}
                  </aside>
                </div>
              )
            )}

            {/* Corriger la lecture d'un chiffre en langage naturel, sans quitter Vérifier ni perdre le chiffre ouvert. */}
            <Sheet open={!!fixRow && dataView === 'review'} onOpenChange={(o) => { if (!o) { setFixRow(null); setChatProposal(null); } }}>
              <SheetContent side="right" className="w-full sm:max-w-[min(34rem,92vw)] overflow-y-auto">
                <SheetHeader>
                  <SheetTitle>Corriger la lecture : {fixRow?.label}</SheetTitle>
                  <SheetDescription>Dis à l'IA ce qui ne va pas. Elle propose la correction ; rien n'est enregistré avant que tu confirmes.</SheetDescription>
                </SheetHeader>
                <div className="mt-4">
                  {fixRow && <AssistantChat key={fixRow.id}
                    placeholder={`Ex : « pour ${fixRow.label}, prends la colonne Net », « ce montant est TTC », « la pièce couvre deux mois »…`}
                    onSend={async (message, history) => applyAnswer(`À propos du poste « ${fixRow.label} » : ${message}`, history)} />}
                  {chatProposal && (
                    <ChatProposalPanel key={chatProposal.signature ?? 'p'} proposal={chatProposal} busy={busy === 'chat-apply'}
                      onApply={applyChatProposal} onDismiss={() => setChatProposal(null)} />
                  )}
                </div>
              </SheetContent>
            </Sheet>

            {/* Bas de page toujours visible dans Vérifier : où on en est, et Valider. */}
            {dataView === 'review' && sd && (
              <div className="sticky bottom-0 z-20 surface px-4 py-3 flex items-center gap-x-4 gap-y-2 flex-wrap shadow-[0_-6px_16px_-8px_rgba(0,0,0,0.15)]">
                <span className="text-sm text-muted-foreground mr-auto">
                  <b className="text-foreground num">{reviewRows.filter((r: any) => !r.derived && !needsCheck(r, checkCtx)).length}</b> chiffres sûrs
                  {' · '}<b className={liveToCheck ? 'text-warn num' : 'text-foreground num'}>{liveToCheck}</b> à vérifier
                  {missingEssential > 0 && <> · <Button variant="link" className="h-auto p-0 text-[length:inherit] text-destructive underline" onClick={() => setDataView('pieces')}>{missingEssential} pièce{missingEssential > 1 ? 's' : ''} essentielle{missingEssential > 1 ? 's' : ''} manquante{missingEssential > 1 ? 's' : ''}</Button></>}
                </span>
                {isTemplate && pendingEdits.length > 0 && (
                  <span className="text-xs text-warn" title={pendingEdits.map((e) => e.label).join(', ')}>{pendingEdits.length} correction{pendingEdits.length > 1 ? 's' : ''} à enregistrer</span>
                )}
                {/* Décisions affichées, en route vers le serveur : elles partent ensemble, le mois est relu une fois. */}
                {queue.length > 0 && (queueError
                  ? <span className="text-xs text-bad inline-flex items-center gap-2" title={queueError}>
                      <AlertCircle className="w-3.5 h-3.5" />{queue.length} décision{queue.length > 1 ? 's' : ''} non enregistrée{queue.length > 1 ? 's' : ''}
                      <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={!!busy} onClick={() => { setQueueError(null); void flushDecisions(); }}>Réessayer</Button>
                    </span>
                  : <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />{queue.length} décision{queue.length > 1 ? 's' : ''} en cours d'enregistrement
                    </span>)}
                {validated && <span className="text-xs inline-flex items-center gap-1 px-2 py-1 rounded-full bg-good/15 text-good" title={validatedWhen ? `Validé le ${validatedWhen}` : undefined}><Check className="w-3 h-3" />Validé{validatedBy ? ` par ${validatedBy}` : ''}</span>}
                <Button size="sm" variant="ghost" onClick={() => setTab('audit')} title="Fiabilité, contrôles croisés, variations et décisions du mois, avant d'envoyer au client">
                  <ShieldCheck className="w-3.5 h-3.5 mr-1.5" />Contrôle qualité
                </Button>
                {/* Un seul bouton plein, le même geste que le bouton du fil en haut : enregistrer les corrections, aller au
                    chiffre suivant à vérifier, valider, puis le rapport. Valider reste possible sans avoir tout vérifié. */}
                {isTemplate && !validated && !pendingEdits.length && !reviewBlocked && liveToCheck > 0 && (
                  <Button size="sm" variant="outline" onClick={validate} disabled={!!busy || queue.length > 0}
                    title={`${liveToCheck} chiffre${liveToCheck > 1 ? 's' : ''} encore à vérifier : tu peux valider quand même`}>Valider le mois</Button>
                )}
                {isTemplate
                  ? <Button size="sm" onClick={reviewAct}
                      disabled={queue.length > 0 || (validated ? reportStep.state !== 'done' && (genActive || !!busy) : !!busy)}
                      title={reviewBlocked && !pendingEdits.length && !validated ? `Points bloquants : ${(sd?.data?.meta?.validation?.blocking ?? []).join(' · ')}` : undefined}>
                      {busy === 'validate' || busy === 'decide' || (queue.length > 0 && !queueError)
                        ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />{busy === 'validate' ? 'Validation…' : 'Enregistrement…'}</>
                        : <>{validated ? reportCta : threadStep('review')?.cta ?? 'Valider le mois'}<ArrowRight className="w-3.5 h-3.5 ml-1.5" /></>}
                    </Button>
                  : <Button size="sm" onClick={saveStandardized} disabled={!!busy}>
                      {busy === 'save-sd' ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />…</> : 'Enregistrer'}
                    </Button>}
              </div>
            )}
          </>
        )}

        {tab === 'audit' && (
          <>
            <TabHead title="Contrôle qualité"
              hint={qcView === 'deep'
                ? "La vérification interne, comme un auditeur. Elle ne bloque pas l'envoi du rapport."
                : "La relecture avant d'envoyer le rapport. Un écart s'explique ici ; un chiffre se corrige dans Données, où chaque point te mène."} />
            <Segmented<'check' | 'deep'> className="mb-4" label="Vue du contrôle qualité" value={qcView} onPick={setQcView}
              options={[['check', 'Relecture avant envoi'], ['deep', `Audit approfondi${auditReview?.conclusion ? ' ✓' : ''}`]]} />
            {carryNotice}
            {/* Dans la relecture, les pièces à demander sont une ligne du verdict ; ici, l'audit n'a pas de verdict : le rappel reste. */}
            {qcView === 'deep' && pieceAsks.length > 0 && (
              <div className="mb-4 rounded-lg border border-warn/30 bg-warn/[0.04] px-4 py-3 text-sm flex items-center gap-x-4 gap-y-2 flex-wrap">
                <FileQuestion className="w-4 h-4 text-warn shrink-0" />
                <p className="min-w-[200px] flex-1">
                  <b>{pieceAsks.length} pièce{pieceAsks.length > 1 ? 's' : ''} à demander au client</b> pour {periodLabel(period)}
                  <span className="text-muted-foreground"> : chiffres fragiles (estimés, déclarés ou sans pièce) et contrôles qui n'ont pas pu tourner.</span>
                </p>
                <Button size="sm" variant="outline" onClick={goAsks}>Voir les pièces à demander<ArrowRight className="w-3.5 h-3.5 ml-1.5" /></Button>
              </div>
            )}
            <div className={`grid gap-5 items-start ${qcView === 'deep' ? '' : 'xl:grid-cols-[minmax(0,1fr)_320px]'}`}>
              <div className="min-w-0">
                {sd?.data && (qcInputsFor !== period || String((sd as any).period ?? period).slice(0, 7) !== period.slice(0, 7))
                  ? (
                    <div className="surface p-8 text-sm text-muted-foreground flex items-center gap-3">
                      <Loader2 className="w-4 h-4 animate-spin" />Chargement des mois précédents et du prévisionnel…
                    </div>
                  )
                  : sd?.data && qcView === 'deep'
                  ? <AuditDeep data={sd.data} period={period} prevMonths={prevMonths} activity={activitySlug} currency={client?.currency ?? ''}
                      forecast={forecastMonth} cashEvents={cashEvents} benchOverrides={(client as any)?.benchmarks ?? {}} review={auditReview} pct={matPct}
                      files={pieces} busy={!!busy} onSave={saveAudit} onOpenRow={openRow} onAsk={goAsks} />
                  : sd?.data
                  ? <QualityCheck data={sd.data} period={period} prevMonths={prevMonths} decisions={decisionsMeta} activity={activitySlug} files={pieces} verdict={verdict} checks={monthChecks} review={auditReview} asks={pieceAsks.length}
                      busy={!!busy} onOpenRow={openRow} onRevert={(rowId) => decideValue(rowId, null, '')} onGoCheck={goCheck} onSaveAudit={saveAudit} onAsk={goAsks} />
                  : (
                    <div className="surface p-8 text-sm text-muted-foreground flex items-center gap-3 flex-wrap">
                      <span>Rien à contrôler pour ce mois : les pièces ne sont pas encore lues.</span>
                      <Button size="sm" variant="outline" onClick={() => setTab('data')}>Ouvrir les données</Button>
                    </div>
                  )}
              </div>
              {qcView === 'check' && <aside className="space-y-5 xl:sticky xl:top-20 min-w-0">
                <Section icon={<ArrowRight className="w-4 h-4" />} title="Ensuite">
                  <div className="space-y-2">
                    <Button size="sm" variant="outline" className="w-full justify-start" onClick={() => setTab('data')}><Wand2 className="w-4 h-4 mr-2" />Revenir aux données</Button>
                    {isTemplate && !validated && sd && (
                      <Button size="sm" className="w-full justify-start" onClick={validate} disabled={!!busy || pendingEdits.length > 0 || sd?.data?.meta?.validation?.ok === false}
                        title={pendingEdits.length ? 'Enregistre d\'abord tes corrections dans Données' : sd?.data?.meta?.validation?.ok === false ? `Points bloquants : ${(sd.data.meta.validation.blocking ?? []).join(' · ')}` : undefined}>
                        {busy === 'validate' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Check className="w-4 h-4 mr-2" />}Valider le mois
                      </Button>
                    )}
                    {(!isTemplate || validated) && (
                      <Button size="sm" className="w-full justify-start" onClick={() => goStep(reportStep, true)} disabled={!sd || (reportStep.state !== 'done' && (genActive || !!busy))}><LayoutDashboard className="w-4 h-4 mr-2" />{reportCta}</Button>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-3">Un chiffre faux ou à trancher se règle dans Données › Vérifier, à côté de sa pièce. Une lecture à refaire : Données › Lecture, en langage naturel.</p>
                </Section>
              </aside>}
            </div>
          </>
        )}

        {tab === 'context' && (
          <>
            <TabHead title="Contexte client"
              hint="Ce que l'on sait du client. L'IA s'en sert pour lire les fichiers et rédiger le rapport : à alimenter à l'ouverture du dossier, puis après chaque call." />
            <div className="grid gap-5 items-start xl:grid-cols-[minmax(340px,440px)_minmax(0,1fr)]">
              <div className="space-y-5 min-w-0">
                <Section step={1} title="Ajouter du contexte" hint="Transcription d'un call, notes, document."
                  action={<Button size="sm" onClick={extractContext} disabled={busy === 'context'}>{busy === 'context' ? 'Extraction…' : 'Extraire'}</Button>}>
                  <textarea className="w-full h-40 border rounded-md p-2 text-sm bg-background" placeholder="Colle ici le contexte (ou joins un .txt/.md/.docx/.pdf)…"
                    value={contextText} onChange={(e) => setContextText(e.target.value)} />
                  <label className="inline-block mt-2 text-sm">
                    <input type="file" accept=".txt,.md,.docx,.pdf" className="hidden"
                      onChange={(e) => { attachToField(e.target.files?.[0], setContextText); e.currentTarget.value = ''; }} />
                    <span className="underline cursor-pointer text-muted-foreground">{busy === 'extract-file' ? 'Extraction…' : 'joindre un .txt / .md / .docx / .pdf'}</span>
                  </label>
                </Section>
                <Section step={2} title="Compléter depuis le web" hint="Sans attendre le client : son site, puis ce qui se dit de lui.">
                  <div className="space-y-3">
                    <div className="rounded-lg border p-3">
                      <div className="flex items-center gap-1.5 text-sm font-medium"><Globe className="w-4 h-4 text-primary" />Site web du client</div>
                      <p className="text-xs text-muted-foreground mt-1">La page d'accueil et quelques pages utiles (à propos, carte, contact) sont lues : adresse, horaires, offre, prix affichés.</p>
                      <div className="mt-2 flex gap-2">
                        <input value={siteUrl} onChange={(e) => setSiteUrl(e.target.value)} placeholder="https://site-du-client.com"
                          className="flex-1 min-w-0 bg-background border rounded px-2.5 py-1.5 text-sm outline-none focus:ring-2 focus:ring-primary/30" />
                        <Button size="sm" variant="outline" onClick={() => runSite('context')} disabled={!!busy || !siteUrl.trim()}>
                          {busy === 'context-site' ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />Lecture…</> : 'Lire le site'}
                        </Button>
                      </div>
                      {!!siteUrl.trim() && (
                        <p className="text-xs text-muted-foreground mt-2">
                          {siteOther('context') === 'brand'
                            ? <>Même adresse que dans <button type="button" className="underline hover:text-foreground" onClick={() => setTab('custom')}>Personnalisation</button> : la charte graphique sera déduite du site en même temps.</>
                            : brandIsSet(client?.brand)
                              ? <>Même adresse que dans <button type="button" className="underline hover:text-foreground" onClick={() => setTab('custom')}>Personnalisation</button> : {sameSite(client?.brand?.site_url, siteUrl) ? 'la charte graphique vient déjà de ce site.' : 'la charte graphique est déjà en place, elle ne sera pas modifiée.'}</>
                              : null}
                        </p>
                      )}
                    </div>
                    <div className="rounded-lg border p-3">
                      <div className="flex items-center gap-1.5 text-sm font-medium"><Search className="w-4 h-4 text-primary" />Recherche sur le web</div>
                      <p className="text-xs text-muted-foreground mt-1">Avis, presse, annuaires, à partir du nom du client. Chaque information garde sa source.</p>
                      <Button size="sm" variant="outline" className="mt-2" onClick={searchWeb} disabled={!!busy || !client?.name}>
                        {busy === 'context-web' ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />Recherche…</> : `Chercher « ${client?.name ?? ''} »`}
                      </Button>
                    </div>
                  </div>
                </Section>
              </div>
              <Section icon={<BookOpen className="w-4 h-4" />} title="Ce que l'on sait du client" hint="Le contexte en vigueur, tel que l'IA le lit." className="[&>div:last-child]:!mt-0 [&>p:last-child]:!mt-0">
                <ContextView data={(currentContext as any)?.data} />
              </Section>
            </div>
          </>
        )}

        {tab === 'calls' && (
          <>
            <TabHead title="Calls"
              hint="Chaque call avec le client, lu en entier : le premier nourrit son contexte, les calls mensuels font évoluer son rapport. Ses retours s'appliquent tout seuls aux générations suivantes." />
            <ClientCallsPanel clientId={id!} period={period} />
          </>
        )}

        {tab === 'flows' && (
          <div className="space-y-5">
            <TabHead title="Flux" hint="La carte de l'argent du dossier : qui est qui, où il arrive, où il repart. L'IA rédige un brouillon, tu le corriges, puis tu le publies dans l'espace client." />
            <FlowMapPanel clientId={id!} currency={client?.currency} />
          </div>
        )}

        {tab === 'custom' && (
          <>
            <TabHead title="Personnalisation" hint="La forme du rapport pour ce client : sa charte, ses repères, et les consignes reprises à chaque génération." />
            <div className="grid gap-5 items-start 2xl:grid-cols-2">
              <div className="space-y-5 min-w-0">
                <Section icon={<Palette className="w-4 h-4" />} title="Charte graphique">
                  <BrandPanel clientId={id!} brand={client.brand} onChange={(b) => setClient({ ...client, brand: b })}
                    siteUrl={siteUrl} onSiteUrl={setSiteUrl} onAnalyzeSite={() => runSite('brand')} siteBusy={busy === 'brand-site'} locked={!!busy}
                    siteHint={!siteUrl.trim() ? null : siteOther('brand') === 'context'
                      ? <>Même adresse que dans <button type="button" className="underline hover:text-foreground" onClick={() => setTab('context')}>Contexte</button> : le site sera lu en même temps pour compléter ce que l'on sait du client.</>
                      : <>Même adresse que dans <button type="button" className="underline hover:text-foreground" onClick={() => setTab('context')}>Contexte</button> : ce site y est déjà lu.</>} />
                </Section>
                <Section icon={<BookOpen className="w-4 h-4" />} title="Consignes du rapport (reprises chaque mois)">
                  <p className="text-sm text-muted-foreground mb-3">
                    Ces consignes sont appliquées à <strong>chaque génération</strong>, et la <strong>forme du mois précédent est conservée</strong>.
                    Les retours du client relevés dans ses calls s'y ajoutent tout seuls : ils se gèrent dans l'onglet{' '}
                    <button type="button" className="underline text-foreground" onClick={() => setTab('calls')}>Calls</button>.
                  </p>
                  <div>
                      <div className="text-xs font-medium mb-1">Consignes de l'équipe (éditables)</div>
                      <textarea value={guidanceText} onChange={(e) => setGuidanceText(e.target.value)} rows={6}
                        placeholder="Les consignes reprises chaque mois apparaissent ici. Tu peux les corriger à la main."
                        className="w-full text-sm border rounded p-2 bg-background" />
                      <Button size="sm" className="mt-2" onClick={saveGuidance} disabled={!!busy}>
                        {busy === 'guidance' ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />…</> : 'Enregistrer les consignes'}
                      </Button>
                  </div>
                </Section>
                <Section icon={<Sigma className="w-4 h-4" />} title="Ratios du dossier et indicateurs épinglés">
                  <ClientRatiosPanel clientId={id!} period={period} currency={client.currency ?? ''}
                    rows={(((sd?.data?.sections ?? []) as any[]).flatMap((s) => (s.rows ?? []))
                      .filter((r: any) => r?.id && typeof r.value === 'number')
                      .map((r: any) => ({ id: r.id as string, label: (r.label as string) ?? r.id, value: r.value as number, unit: r.unit as string | undefined })))}
                    ratios={(((currentContext as any)?.data?.custom_ratios ?? []) as any[])}
                    onSaved={loadContext} />
                </Section>
              </div>
              <Section icon={<Activity className="w-4 h-4" />} title="Repères & verdicts (bon / moyen / alerte)">
                <BenchmarksPanel
                  clientId={id!}
                  activity={(client as any)?.activity_types?.slug}
                  metrics={(((sd?.data?.sections ?? []) as any[]).flatMap((s) => (s.rows ?? []))
                    .filter((r: any) => r?.id && typeof r.value === 'number')
                    .map((r: any) => ({ id: r.id as string, label: (r.label as string) ?? r.id })))}
                  benchmarks={(client as any)?.benchmarks ?? {}}
                  dashboardId={dash?.id}
                  onApplied={() => { loadDashboard(); }}
                />
              </Section>
            </div>
          </>
        )}

        {tab === 'shop' && isResto && (
          <Section icon={<SlidersHorizontal className="w-4 h-4" />} title="Paramètres de l'établissement (onboarding)" className="max-w-[1600px]">
            <RestaurantSetupPanel
              clientId={id!}
              currency={client?.currency ?? ''}
              initialCosts={(client?.cost_params ?? {}) as never}
              bankAccounts={((sd as any)?.data?.meta?.bank_accounts ?? []) as string[]}
              context={(currentContext as any)?.data}
              rows={(((sd as any)?.data?.sections ?? []) as any[]).flatMap((x) => x.rows ?? [])}
              period={period}
              onSaved={(cp) => setClient((c: any) => (c ? { ...c, cost_params: cp } : c))}
            />
          </Section>
        )}

        {tab === 'shop' && !isResto && !activitySlug && noActivity}
        {tab === 'shop' && !isResto && !!activitySlug && (
          <Section icon={<SlidersHorizontal className="w-4 h-4" />} title={isEcom ? 'Paramètres du shop (onboarding)' : 'Paramètres du dossier'} className="max-w-[1600px]">
            <ShopOnboardingPanel
              clientId={id!}
              initialProfile={(client?.shop_profile ?? {}) as never}
              initialCosts={(client?.cost_params ?? {}) as never}
              productSeed={(((dash?.data_json as any)?.breakdowns?.products_catalog?.rows ?? (dash?.data_json as any)?.breakdowns?.top_products?.rows ?? []) as any[]).map((r) => r?.label).filter(Boolean)}
              bankAccounts={((sd as any)?.data?.meta?.bank_accounts ?? []) as string[]}
              onSaved={(sp, cp) => setClient((c: any) => (c ? { ...c, shop_profile: sp, cost_params: cp } : c))}
              treasuryOnly={!isEcom}
            />
          </Section>
        )}

        {tab === 'forecast' && (
          <div className="grid gap-5 items-start min-[2400px]:grid-cols-[minmax(0,1fr)_minmax(640px,780px)]">
            <Section icon={<CalendarRange className="w-4 h-4" />} title="Prévisionnel">
              <ForecastPanel clientId={id!} currency={client?.currency ?? ''} activity={client?.activity_types?.slug} period={period} events={cashEvents} />
            </Section>
            <Section icon={<CalendarClock className="w-4 h-4" />} title="Échéances ponctuelles et non mensuelles"
              hint="Loyer payé à l'année, assurance, impôt, achat de matériel, échéance d'emprunt : notés une fois, repris dans la trésorerie du prévisionnel et du rapport.">
              <CashEventsPanel clientId={id!} currency={client?.currency ?? ''} period={period} onChange={setCashEvents} />
            </Section>
          </div>
        )}

        {tab === 'year' && (
          <div className="space-y-5">
            <TabHead title="Vue d'année"
              hint={`Les 12 mois jusqu'à ${periodLabel(period)}, côte à côte, et le total de l'année recalculé. Change le mois en haut de page pour déplacer la fenêtre.`} />
            {activitySlug
              ? <YearPanel clientId={id!} currency={client?.currency ?? ''} period={period} onOpenMonth={(p) => { setPeriod(p); setTab('data'); }} />
              : noActivity}
          </div>
        )}

        {tab === 'valuation' && (
          <div className="space-y-5">
            <TabHead title="Valorisation"
              hint={`Trois méthodes croisées, choisies selon le secteur et la situation du dossier${valuationSpan ? `, sur les ${valuationSpan}` : ''}. Les repères du secteur sont cités avec leur source.`} />
            {activitySlug
              ? <ValuationPanel clientId={id!} clientName={client.name} currency={client?.currency ?? ''} activity={activitySlug} location={(client as any)?.location ?? null} period={period}
                  brand={(client as any)?.brand ?? null} logoUrl={(client as any)?.logo_url ?? null} onOpenBrand={() => setTab('custom')} isGroup={isGroup} onSpan={setValuationSpan} />
              : noActivity}
          </div>
        )}

        {tab === 'dashboard' && (
          <>
            <TabHead title="Rapport"
              hint="Génère le rapport, relis-le, ajuste-le avec l'assistant, puis publie-le : le client ne le voit qu'une fois publié.">
              {dash && (
                <label className="flex items-center gap-2 text-sm text-muted-foreground">Statut
                  <select className="h-9 rounded-md border bg-card px-2 text-foreground" value={dash.status} onChange={(e) => changeStatus(e.target.value)} disabled={busy === 'status'}>
                    {statuses.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
                  </select>
                  <span className="text-xs num">v{dash.version}</span>
                </label>
              )}
              <Button size="sm" variant={dash ? 'outline' : 'default'} onClick={generate} disabled={!!busy || genActive || !canGenerate}
                title={sd && !canGenerate ? 'Valide d\'abord les chiffres du mois (Données › Vérifier et valider).' : undefined}>
                {(busy === 'generate' || genActive) ? <><Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />Génération…</> : dash ? 'Régénérer le rapport' : 'Générer le rapport'}
              </Button>
              {dash && !published && !client?.requires_supervision && (
                <Button size="sm" onClick={() => changeStatus('publie')} disabled={!!busy}>Publier</Button>
              )}
            </TabHead>
            {olderLive && (
              <div className="text-sm text-muted-foreground flex items-center gap-3 flex-wrap">
                <span>Le client voit toujours la <b className="text-foreground">version {olderLive.version}</b> de ce rapport, déjà publiée. Celle-ci (v{dash.version}) ne la remplacera qu'une fois publiée.</span>
                <Button size="sm" variant="outline" onClick={withdrawLive} disabled={!!busy}>Retirer de l'espace client</Button>
              </div>
            )}
            {genActive && <p className="text-sm text-primary flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />L'IA construit le rapport et rédige l'analyse (≈ 1 min). Tu peux quitter la page, il se chargera tout seul.</p>}
            {!sd && (
              <div className="text-sm text-muted-foreground flex items-center gap-3 flex-wrap">
                <span>Lance d'abord la lecture des pièces du mois (Données › Lecture) pour générer le rapport.</span>
                <Button size="sm" variant="outline" onClick={() => setTab('data')}>Ouvrir les données</Button>
              </div>
            )}

            {dash ? (
              <>
                <TailoringNote note={(currentContext as any)?.data?.dashboard_tailoring?.[period]} />

                {/* Une seule page : le rapport à gauche, UN panneau à droite. Le rapport est un seul cadre qui reste en place
                    quand on change d'outil : il ne change ni de côté ni de taille, et il n'est pas rechargé (pas d'éclair
                    blanc). Le sélecteur du panneau reste en haut ; seul son contenu défile. */}
                <div className={WORK_GRID}>
                  <div className="min-w-0 xl:sticky xl:top-20">
                    <DashboardFrame html={dash.html ?? ''} className={SIDE_FRAME} page={dashView === 'layout' ? previewPage : null} fit={FIT_SIDE} />
                  </div>

                  <div ref={toolRef} className="surface min-w-0 flex flex-col xl:sticky xl:top-20 xl:overflow-hidden" style={toolH ? { height: toolH } : undefined}>
                    <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2.5">
                      <div className="inline-flex min-w-0 rounded-lg bg-muted p-0.5" role="tablist" aria-label="Outil à côté du rapport">
                        {DASH_VIEWS.map((v) => (
                          <button key={v.key} type="button" role="tab" aria-selected={dashView === v.key} onClick={() => setDashView(v.key)}
                            className={`inline-flex min-w-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${dashView === v.key ? 'bg-card font-medium text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}>
                            <v.icon className="h-4 w-4 shrink-0" /><span className="truncate">{v.label}</span>
                          </button>
                        ))}
                      </div>
                      <span className="flex-1" />
                      <button type="button" aria-pressed={dashView === 'settings'} title="Réglages du rapport" aria-label="Réglages du rapport"
                        onClick={() => setDashView(dashView === 'settings' ? 'read' : 'settings')}
                        className={`grid h-8 w-8 shrink-0 place-items-center rounded-md transition ${dashView === 'settings' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
                        <SlidersHorizontal className="h-4 w-4" />
                      </button>
                    </div>

                    <div data-scroll-col className="min-h-0 flex-1 xl:overflow-y-auto xl:[scrollbar-gutter:stable]">
                      {/* L'assistant reste monté quand on change d'outil : la conversation en cours n'est pas perdue. */}
                      <aside className={dashView === 'read' ? 'flex flex-col p-4 sm:p-5 xl:h-full' : 'hidden'}>
                        <p className="mb-3 text-xs text-muted-foreground">{DASH_VIEWS[0].hint}</p>
                        <DashboardChat key={dash.id} dashboardId={dash.id} onUpdated={(d) => { setDash(d); loadDashboard(); }}
                          className="h-80 xl:h-auto xl:flex-1"
                          suggestions={isResto
                            ? ['Affiche le compte de résultat détaillé', 'Ajoute un graphique du chiffre d\'affaires par jour', 'Pourquoi le résultat d\'exploitation bouge ce mois-ci ?', 'Compare le coût matière au mois dernier']
                            : ['Quelle est la marge nette ce mois-ci ?', 'Ajoute un graphique des ventes par pays', 'Pourquoi l\'EBITDA bouge ce mois-ci ?']} />
                      </aside>

                      {dashView === 'layout' && (
                        <div className="p-4 sm:p-5">
                          <p className="mb-3 text-xs text-muted-foreground">{DASH_VIEWS[1].hint} La mise en page est reprise d'un mois sur l'autre si tu le décides.</p>
                          <ReportLayoutPanel clientId={id!} dash={dash} onSaved={(d) => { setDash(d); loadDashboard(); }} onPage={setPreviewPage} />
                        </div>
                      )}

                      {dashView === 'settings' && reportSettings(true)}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="surface p-8 text-center text-sm text-muted-foreground">Aucun rapport généré pour {periodLabel(period)}.</div>
                <div className="max-w-3xl">{reportSettings()}</div>
              </>
            )}
          </>
        )}

        {tab === 'sources' && (
          <div className="space-y-5">
            <TabHead title="Connexions"
              hint="Les sources du client branchées en direct, en lecture seule, rangées par famille. Chaque carte a son guide : qui fait quoi, côté cabinet et côté client. Une source synchronisée remplace l'export correspondant ; relance ensuite la lecture du mois dans Données." />
            <Section icon={<PlugZap className="w-4 h-4" />} title="Sources connectées">
              <ConnectorsPanel clientId={id!} />
            </Section>
          </div>
        )}

        {tab === 'settings' && (
          <ClientSettingsPanel clientId={id!} canDelete={isSuperAdmin}
            onSaved={() => { loadClient(); }}
            onDeleted={() => navigate(lastStaffList())} />
        )}
        {tab === 'access' && (
          <div className="space-y-5 max-w-5xl">
            <TabHead title="Accès client"
              hint="Invite une personne du client (fondateur, associé…) : un lien d'accès à usage unique est créé, tu le lui envoies toi-même. Elle choisit son mot de passe et arrive sur l'espace de ce dossier, et seulement celui-ci." />
            <PaymentPanel clientId={id!} clientName={client.name} userId={user?.id ?? null} canSend={false} />
            <ClientAccessPanel clientId={id!} published={published || !!clientSees} />
          </div>
        )}
          </PageFade>
        </div>
      </div>
    </AppShell>
  );
}

// Note d'adaptation du dernier dashboard généré (équipe uniquement) : blocs ajoutés d'après les consignes / le
// contexte, et demandes du client que les données ne permettent pas encore de servir.
const EXTRA_LABELS: Record<string, string> = {
  par_commande: 'Par commande', brut_net: 'CA brut → net', jusqu_ebitda: "Cascade jusqu'à l'EBITDA",
  structure_couts: 'Structure de coûts', stock: 'Stock',
};
function TailoringNote({ note }: { note?: { extras?: string[]; kpis?: string[]; unmet?: { demande: string; raison: string }[]; source?: string } }) {
  if (!note || (!note.extras?.length && !note.unmet?.length)) return null;
  const unmet = note.unmet ?? [];
  return (
    // Repliée à l'arrivée : la ligne dit déjà combien de demandes ne sont pas servies, et le rapport garde la hauteur de l'écran.
    <details className="mb-3 rounded-md border bg-muted/30 px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">
        Adapté au dossier{note.source === 'ia' ? '' : ' (mots-clés)'} : {note.extras?.length ? note.extras.map((x) => EXTRA_LABELS[x] ?? x).join(' · ') : 'aucun bloc ajouté'}
        {unmet.length > 0 && <span className="text-warn"> — {unmet.length} demande{unmet.length > 1 ? 's' : ''} non servie{unmet.length > 1 ? 's' : ''}</span>}
      </summary>
      {unmet.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
          {unmet.map((u, i) => <li key={i}><span className="text-foreground">{u.demande}</span>{u.raison ? ` — ${u.raison}` : ''}</li>)}
        </ul>
      )}
      <p className="mt-2 text-xs text-muted-foreground">Visible uniquement par l'équipe (non publié au client).</p>
    </details>
  );
}
