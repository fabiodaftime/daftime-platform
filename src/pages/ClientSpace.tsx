// Espace client (front v2) : bandeau du mois (marge après pub + les 3 points), indicateurs animés, tendance,
// rapport complet, flux, questions, envoi de document. Navigation via le shell (menu latéral / onglets mobiles).
// RLS = isolation + « publié uniquement ». Ton : tutoiement (doctrine Daftime).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useParams, useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { moneyFormatter, currencyLabel, formatCompact, deltaOf, deltaToneClass } from '@/lib/format';
import { useAuth } from '@/hooks/useAuth';
import { AppShell, type ShellNavItem } from '@/components/layout/AppShell';
import { BookingButton } from '@/components/booking/BookingButton';
import { Button } from '@/components/ui/button';
import {
  ChevronLeft, ChevronRight, UploadCloud, Activity, FileText, Clock, LayoutDashboard, FolderOpen,
  MessageCircle, Send, FileBarChart2, ArrowRight, ArrowUpRight, Mail, Phone, Sunrise, Waypoints, Sparkles, CheckCircle2, Eye, PlugZap,
  AlertCircle, Circle, MinusCircle, XCircle,
} from 'lucide-react';
import { FlowMapView } from '@/components/flows/FlowMapView';
import type { FlowMap } from '../../supabase/functions/_shared/flowMap';
import { DashboardFrame } from '@/components/generic/DashboardFrame';
import { DailyView } from '@/components/generic/DailyView';
import { KpiPins } from '@/components/generic/KpiPins';
import { latestPerPeriod } from '../../supabase/functions/_shared/publishedReport';
import { ErrorBoundary } from '@/components/generic/ErrorBoundary';
import { ConnectorsPanel } from '@/components/generic/ConnectorsPanel';
import { AppLoading } from '@/components/layout/AppLoading';
import { CountUp, GrowBar, Item, PageFade, Reveal, Shimmer, Stagger, motion } from '@/components/motion';
import { currentPeriod, shiftPeriod, periodLabel, logActivity } from '@/lib/genericApi';
import { freeFileName, isMissing, type DocStatus } from '../../supabase/functions/_shared/docRequests';
import { safeFileName } from '../../supabase/functions/_shared/trialRules';
import { ADVISOR } from '@/lib/config';

const BUCKET = 'client-files';
// Pièces demandées au dossier (phase 59), lisibles par le client depuis la phase 66, avec leur état.
type DocReq = { id: string; grp: string | null; label: string; note: string | null; required: boolean; status: DocStatus; redo_reason: string | null };
// Un fichier déjà envoyé : colonnes choisies une à une (la note interne de l'équipe, doc_note, n'est pas lue ici).
type SentFile = { id: string; original_name: string | null; storage_path: string | null; created_at: string | null; doc_role: string | null };
type UploadResult = { name: string; stored?: string; ok: boolean };
const STAFF_ROLES = ['admin', 'manager', 'collaborateur', 'super_admin'];

type TabKey = 'accueil' | 'quotidien' | 'dashboard' | 'flux' | 'documents' | 'connexions' | 'assistant' | 'activity';
const NAV: { key: TabKey; label: string; short?: string; icon: ShellNavItem['icon'] }[] = [
  { key: 'accueil', label: 'Accueil', icon: LayoutDashboard },
  { key: 'dashboard', label: 'Rapport', icon: FileBarChart2 },
  { key: 'flux', label: 'Mes flux', icon: Waypoints },
  { key: 'assistant', label: 'Questions', icon: MessageCircle },
  { key: 'quotidien', label: 'Au quotidien', short: 'Quotidien', icon: Sunrise },
  { key: 'documents', label: 'Envoyer un document', short: 'Document', icon: FolderOpen },
  { key: 'connexions', label: 'Mes connexions', short: 'Connexions', icon: PlugZap },
  { key: 'activity', label: 'Activité', icon: Activity },
];

// Questions suggérées : langage e-commerce quand la cascade de marges existe, générique sinon.
const SUGGESTIONS_ECOM = ['Combien je gagne par commande après la pub ?', 'Ma pub est-elle rentable ce mois-ci ?', 'Quand ma trésorerie sera-t-elle au plus bas ?'];
const SUGGESTIONS_RESTO = ["Que me reste-t-il sur 100 de chiffre d'affaires ?", 'Combien de couverts par jour pour couvrir mes charges ?', 'Quelles échéances tombent dans les prochaines semaines ?'];
const SUGGESTIONS_GENERIC = ["Quel est mon chiffre d'affaires ce mois-ci ?", 'Quel est mon poste de dépense le plus élevé ?', 'Comment a évolué ma marge par rapport au mois dernier ?'];

function labelActivity(a: any): string {
  if (a.action === 'file_uploaded') return `Document envoyé : ${a.metadata?.name ?? ''}`;
  if (a.action === 'dashboard_published') return 'Nouveau rapport publié';
  return a.action;
}

// Valeur d'un indicateur du rapport publié, par son IDENTIFIANT (sections[].rows[].id) — jamais par libellé.
function metricById(dataJson: any, id: string): number | null {
  for (const s of (dataJson?.sections ?? []) as { rows?: { id?: string; value?: unknown }[] }[]) {
    const r = (s.rows ?? []).find((x) => x.id === id);
    if (r && typeof r.value === 'number' && isFinite(r.value)) return r.value;
  }
  return null;
}
const TREND_IDS = ['ca', 'cm3', 'cm3_rate', 'ebitda', 'resultat_net'] as const;

// Montants et variations : module commun (src/lib/format.ts) → « 1 452 000 HKD », jamais « $US » ni « HK$ ».
const moneyFmt = (currency = 'EUR') => moneyFormatter(currency);
/** Unité de la devise du client (« € », « AED »…) : le ratio pub ne doit pas afficher € à un client en dirhams. */
const curSymbol = (currency = 'EUR') => currencyLabel(currency);
/** Montant abrégé sous les barres : « 174 k », « 1,5 M ». */
const compactNum = (v: number) => formatCompact(v);
const num1 = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const shortMonth = (p: string) => { try { return new Date(p).toLocaleDateString('fr-FR', { month: 'short' }); } catch { return p; } };

type Kpi = { key: string; label: string; raw: number; fmt: (v: number) => string; sub?: string; delta?: number | null; status?: { ok: boolean; text: string } };

// ---- Blocs ---------------------------------------------------------------------------------------------

// En-tête commun à tous les onglets : repère, titre, phrase d'explication, et les réglages de la page à droite.
function Head({ eyebrow, title, hint, children }: { eyebrow: string; title: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <span className="eyebrow">{eyebrow}</span>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight mt-1">{title}</h1>
        {hint && <p className="text-sm text-muted-foreground mt-1 max-w-3xl">{hint}</p>}
      </div>
      {children && <div className="flex items-center gap-2 flex-wrap">{children}</div>}
    </div>
  );
}

function Shortcut({ eyebrow, title, text, onClick, disabled }: { eyebrow: string; title: string; text: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className="surface surface-hover w-full text-left p-5 group disabled:opacity-60">
      <div className="flex items-center justify-between"><span className="eyebrow">{eyebrow}</span><ArrowUpRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition" /></div>
      <div className="font-semibold mt-2">{title}</div>
      <p className="text-sm text-muted-foreground mt-1">{text}</p>
    </button>
  );
}

function Delta({ d }: { d: number }) {
  const x = deltaOf(d);
  return <span className={`inline-flex items-center gap-0.5 text-[11px] font-medium ${deltaToneClass[x.tone]}`}>{x.text}</span>;
}

function KpiCard({ k }: { k: Kpi }) {
  return (
    <div className="surface surface-hover p-5 h-full flex flex-col">
      <div className="flex items-start justify-between gap-2">
        <span className="eyebrow">{k.label}</span>
      </div>
      <CountUp value={k.raw} format={k.fmt} className="num text-[28px] leading-none font-semibold mt-3" />
      {k.sub && <div className="text-xs text-muted-foreground mt-2">{k.sub}</div>}
      <div className="mt-auto pt-4 flex flex-wrap items-center gap-2">
        {k.status && (
          <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${k.status.ok ? 'text-[hsl(var(--good))] bg-[hsl(var(--good)/0.08)] border-[hsl(var(--good)/0.2)]' : 'text-[hsl(var(--warn))] bg-[hsl(var(--warn)/0.08)] border-[hsl(var(--warn)/0.25)]'}`}>{k.status.text}</span>
        )}
        {k.delta != null && <><Delta d={k.delta} /><span className="text-[11px] text-muted-foreground">vs mois précédent</span></>}
      </div>
    </div>
  );
}

// Évolution mensuelle : CA (clair) et marge (plein) par mois publié.
function MonthlyTrend({ series, currency }: { series: Array<{ period: string; values: Record<string, number | null> }>; currency: string }) {
  const pts = series.filter((s) => s.values.ca != null).slice(-12);
  if (pts.length < 2) return null;
  const mKey = pts.some((s) => s.values.cm3 != null) ? 'cm3' : pts.some((s) => s.values.ebitda != null) ? 'ebitda' : 'resultat_net';
  const mLabel = mKey === 'cm3' ? 'Marge après pub' : mKey === 'ebitda' ? "Résultat d'exploitation" : 'Résultat net';
  const max = Math.max(...pts.flatMap((s) => [Math.abs(s.values.ca ?? 0), Math.abs(s.values[mKey] ?? 0)]), 1);
  const money = moneyFmt(currency);
  return (
    <section className="surface p-5 sm:p-6 h-full flex flex-col">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div><span className="eyebrow">Tendance</span><h2 className="font-semibold mt-1">Mois après mois</h2></div>
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-primary/20" /> Chiffre d'affaires</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-primary" /> {mLabel}</span>
        </div>
      </div>
      <div className="flex items-stretch gap-2 sm:gap-4 flex-1 min-h-52 mt-6">
        {pts.map((s, i) => {
          const m = s.values[mKey] ?? 0;
          return (
            <div key={s.period} className="flex-1 flex flex-col items-center gap-2 min-w-0">
              <div className="flex-1 min-h-0 w-full flex items-end justify-center gap-1 sm:gap-1.5">
                <motion.div className="w-full max-w-7 rounded-t-md bg-primary/20" initial={{ height: 0 }} whileInView={{ height: `${Math.max(((s.values.ca ?? 0) / max) * 100, 2)}%` }} viewport={{ once: true }} transition={{ duration: 0.8, delay: i * 0.05 }} title={`CA : ${money(s.values.ca ?? 0)}`} />
                <motion.div className={`w-full max-w-7 rounded-t-md ${m >= 0 ? 'bg-primary' : 'bg-[hsl(var(--bad))]'}`} initial={{ height: 0 }} whileInView={{ height: `${Math.max((Math.abs(m) / max) * 100, 2)}%` }} viewport={{ once: true }} transition={{ duration: 0.8, delay: 0.1 + i * 0.05 }} title={`${mLabel} : ${money(m)}`} />
              </div>
              <div className="text-center leading-tight">
                <div className="text-[11px] text-muted-foreground capitalize font-mono">{shortMonth(s.period)}</div>
                <div className={`num text-[11px] font-medium mt-0.5 hidden sm:block ${m < 0 ? 'text-[hsl(var(--bad))]' : ''}`}>{compactNum(m)}</div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// Un seul mois publié : ce qu'il reste à chaque étape, du CA à la marge après pub, puis après les charges fixes
// (résultat d'exploitation) et, s'il est connu, le résultat net — la marge après pub n'est pas ce que le shop gagne.
// Restaurant : la cascade du métier — matières, personnel, frais d'exploitation, loyer.
const RESTO_STEPS = [
  { id: 'ca', label: "Chiffre d'affaires net", hint: 'hors taxes, après remises et offerts' },
  { id: 'marge_brute', label: 'Après matières', hint: 'nourriture et boissons' },
  { id: 'marge_personnel', label: 'Après personnel', hint: 'salaires, charges, extras — matières + personnel = prime cost' },
  { id: 'marge_avant_loyer', label: "Après frais d'exploitation", hint: 'commissions de livraison, frais de paiement, énergie, autres charges' },
  { id: 'ebitda', label: 'Après loyer', hint: "ton résultat d'exploitation" },
  { id: 'resultat_net', label: 'Résultat net', hint: 'après amortissements et impôts' },
];
const ECOM_STEP_IDS = ['ca', 'cm1', 'cm2', 'cm3', 'ebitda', 'resultat_net'];
function MonthCascade({ dataJson, currency, period, resto = false }: { dataJson: any; currency: string; period: string; resto?: boolean }) {
  const steps = (resto ? RESTO_STEPS : [
    { id: 'ca', label: "Chiffre d'affaires net", hint: 'ce que tu encaisses, hors taxes, remises et retours' },
    { id: 'cm1', label: 'Après coût des produits', hint: 'CM1' },
    { id: 'cm2', label: 'Après logistique & paiement', hint: 'CM2' },
    { id: 'cm3', label: 'Après pub', hint: 'CM3 — ce que tes ventes rapportent, avant tes charges fixes' },
    { id: 'ebitda', label: 'Après charges fixes', hint: "résultat d'exploitation (EBITDA) : équipe, outils, loyers, comptabilité" },
    { id: 'resultat_net', label: 'Résultat net', hint: 'après amortissements, intérêts et impôts' },
  ]).map((s) => ({ ...s, v: metricById(dataJson, s.id) })).filter((s) => s.v != null) as { id: string; label: string; hint: string; v: number }[];
  if (steps.length < 2) return null;
  const max = Math.max(...steps.map((s) => Math.abs(s.v)), 1);
  const money = moneyFmt(currency);
  return (
    <section className="surface p-5 sm:p-6 h-full">
      <span className="eyebrow">La cascade · {periodLabel(period).toLowerCase()}</span>
      <h2 className="font-semibold mt-1">Du chiffre d'affaires à ce qu'il te reste</h2>
      <div className="mt-5 space-y-4">
        {steps.map((b, i) => {
          const last = i === steps.length - 1;
          return (
            <div key={b.id}>
              <div className="flex justify-between items-baseline gap-3 text-sm mb-1.5">
                <span className="min-w-0"><span className={last ? 'font-semibold' : ''}>{b.label}</span> <span className="text-xs text-muted-foreground hidden sm:inline">· {b.hint}</span></span>
                <span className={`num shrink-0 ${last ? 'font-semibold' : 'font-medium'}`}>{money(b.v)}</span>
              </div>
              <div className="h-2.5 rounded-full bg-muted overflow-hidden">
                <GrowBar pct={(Math.abs(b.v) / max) * 100} delay={i * 0.08} className={`h-full rounded-full ${b.v < 0 ? 'bg-[hsl(var(--bad))]' : last ? 'bg-[hsl(var(--accent))]' : 'bg-primary'}`} />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ChatPanel({ chat, input, setInput, busy, onSend, suggestions, compact = false }: {
  chat: Array<{ role: 'user' | 'assistant'; content: string }>; input: string; setInput: (v: string) => void;
  busy: boolean; onSend: (q: string) => void; suggestions: string[]; compact?: boolean;
}) {
  // Le dernier message reste visible : on fait défiler la zone de discussion, pas la page.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [chat.length, busy]);
  const chips = suggestions.map((s) => (
    <button key={s} type="button" onClick={() => onSend(s)}
      className="group text-[13px] rounded-full border bg-background px-3.5 py-2 hover:border-primary/40 hover:bg-card hover:shadow-[var(--shadow-card)] transition text-left inline-flex items-center gap-1.5">
      {s} <ArrowUpRight className="w-3.5 h-3.5 shrink-0 opacity-40 group-hover:opacity-100 transition" />
    </button>
  ));
  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div ref={scroller} className={`flex-1 overflow-y-auto space-y-3 mb-3 ${compact ? 'max-h-52' : 'min-h-[240px] max-h-[55vh] lg:max-h-none lg:min-h-0'}`}>
        {chat.length === 0 ? (compact ? <div className="flex flex-wrap gap-2">{chips}</div> : (
          <div className="h-full min-h-[240px] grid place-content-center justify-items-center text-center gap-4 px-2">
            <span className="h-11 w-11 rounded-full bg-primary/10 text-primary grid place-items-center"><MessageCircle className="w-5 h-5" /></span>
            <div><div className="font-medium">Par quoi veux-tu commencer ?</div><p className="text-sm text-muted-foreground mt-1">Écris ta question en bas, ou pars d'une de ces idées.</p></div>
            <div className="flex flex-wrap justify-center gap-2 max-w-2xl">{chips}</div>
          </div>
        )) : chat.map((m, i) => (
          <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[85%] sm:max-w-[min(85%,46rem)] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap ${m.role === 'user' ? 'bg-primary text-primary-foreground rounded-br-md' : 'bg-muted text-foreground rounded-bl-md'}`}>{m.content}</div>
          </motion.div>
        ))}
        {busy && (
          <div className="flex gap-1 px-2 py-2" aria-label="Réponse en cours">
            {[0, 1, 2].map((d) => <motion.span key={d} className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" animate={{ opacity: [0.2, 1, 0.2] }} transition={{ duration: 1, repeat: Infinity, delay: d * 0.15 }} />)}
          </div>
        )}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); onSend(input); }} className="flex gap-2">
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Pose ta question sur tes chiffres…"
          className="flex-1 min-w-0 h-11 rounded-xl border bg-background px-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25 transition" />
        <Button type="submit" disabled={busy || !input.trim()} className="h-11 w-11 p-0 rounded-xl" aria-label="Envoyer"><Send className="w-4 h-4" /></Button>
      </form>
    </div>
  );
}

export default function ClientSpace() {
  const { id } = useParams<{ id: string }>();
  const { user, roles } = useAuth();
  const isStaff = (roles ?? []).some((r: { role: string }) => STAFF_ROLES.includes(r.role));
  const navigate = useNavigate();
  const location = useLocation();

  // ?tab=connexions : retour d'une connexion faite hors de la page (caisse Foodics).
  // ?tab=dashboard : lien de l'e-mail « ton rapport est prêt » (phase 67).
  const [tab, setTab] = useState<TabKey>(() => {
    const q = new URLSearchParams(window.location.search).get('tab');
    return q === 'connexions' || q === 'dashboard' ? q : 'accueil';
  });
  const [client, setClient] = useState<any>(null);
  const [clientMissing, setClientMissing] = useState(false);
  const [period, setPeriod] = useState(currentPeriod());
  const [availablePeriods, setAvailablePeriods] = useState<string[]>([]); // mois publiés, du plus récent au plus ancien
  const [periodsLoaded, setPeriodsLoaded] = useState(false);
  const [docPeriod, setDocPeriod] = useState(shiftPeriod(currentPeriod(), -1));
  const [dash, setDash] = useState<any>(null);
  const [dashLoaded, setDashLoaded] = useState(false);
  const [files, setFiles] = useState<SentFile[]>([]);
  const [docReqs, setDocReqs] = useState<DocReq[]>([]);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [hasDaily, setHasDaily] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasNew, setHasNew] = useState(false);
  const [series, setSeries] = useState<Array<{ period: string; values: Record<string, number | null> }>>([]);
  const [chat, setChat] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [flowMap, setFlowMap] = useState<FlowMap | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const sendQuestion = async (q: string) => {
    const question = q.trim();
    if (!question || chatBusy) return;
    const history = chat.map((m) => ({ role: m.role, content: m.content }));
    setChat((c) => [...c, { role: 'user', content: question }]);
    setChatInput(''); setChatBusy(true);
    try {
      const { data, error: err } = await supabase.functions.invoke('client-chat', { body: { client_id: id, question, history } });
      setChat((c) => [...c, { role: 'assistant', content: err ? "Désolé, une erreur est survenue. Réessaie ou écris à ton conseiller." : (data?.answer ?? '—') }]);
    } catch {
      setChat((c) => [...c, { role: 'assistant', content: 'Désolé, une erreur est survenue.' }]);
    } finally { setChatBusy(false); }
  };

  const loadClient = useCallback(async () => {
    const { data, error: clientErr } = await supabase.from('clients' as any)
      .select('id, name, currency, logo_url, activity_types:activity_type_id(slug, config), advisor:advisor_id(name, email, whatsapp, photo_url, booking_url)')
      .eq('id', id).maybeSingle();
    // Les anciens tableaux de bord sur mesure ont été retirés du site (7 déc. 2026) : un dossier rattaché à une ancienne
    // société s'ouvre comme les autres, au lieu de renvoyer vers une page qui n'existe plus.
    // Sans ce repli, un dossier introuvable (ou une erreur réseau) laissait l'écran de chargement tourner sans fin.
    if (clientErr || !data) { setClientMissing(true); return; }
    setClient(data);
  }, [id, navigate]);

  const loadAvailable = useCallback(async () => {
    // Tout mois qui a un rapport publié, même si une version plus récente est en préparation côté équipe.
    const { data } = await supabase.from('dashboards' as any).select('period')
      .eq('client_id', id).eq('status', 'publie').order('period', { ascending: false });
    const periods = [...new Set(((data as any[]) ?? []).map((d) => d.period as string))];
    setAvailablePeriods(periods); setPeriodsLoaded(true);
    if (periods.length) {
      setPeriod((p) => (periods.includes(p) ? p : periods[0]));
      // Mois des pièces à déposer : celui qui suit le dernier rapport, mais jamais le mois en cours ni un mois à venir
      // (un rapport publié pour le mois en cours faisait proposer le mois suivant).
      const next = shiftPeriod(periods[0], 1), lastClosed = shiftPeriod(currentPeriod(), -1);
      setDocPeriod(next < lastClosed ? next : lastClosed);
      let seen: string | null = null;
      try { seen = localStorage.getItem(`daftime_lastseen_${id}`); } catch { /* stockage indisponible */ }
      setHasNew(seen !== periods[0]);
    }
  }, [id]);

  const dashReq = useRef(0);
  const loadDashboard = useCallback(async () => {
    // Le 1er appel part avec le mois courant avant que loadAvailable ne bascule sur le dernier mois publié :
    // seule la réponse de la DERNIÈRE requête est retenue (sinon une réponse lente écrase la bonne par null).
    const req = ++dashReq.current;
    // La version publiée la plus récente du mois : un brouillon plus récent ne la masque pas.
    const { data } = await supabase.from('dashboards' as any).select('*')
      .eq('client_id', id).eq('period', period).eq('status', 'publie').order('version', { ascending: false }).limit(1).maybeSingle();
    if (req !== dashReq.current) return;
    setDash(data); setDashLoaded(true);
  }, [id, period]);

  const loadFiles = useCallback(async () => {
    const { data } = await supabase.from('files' as any).select('id, original_name, storage_path, created_at, doc_role')
      .eq('client_id', id).eq('period', docPeriod).order('created_at', { ascending: false });
    setFiles(((data as unknown as SentFile[] | null) ?? []));
  }, [id, docPeriod]);

  const loadDocReqs = useCallback(async () => {
    const { data } = await supabase.from('client_doc_requests' as any).select('id, grp, label, note, required, status, redo_reason')
      .eq('client_id', id).order('position').order('created_at');
    setDocReqs(((data as unknown as DocReq[] | null) ?? []));
  }, [id]);

  const loadActivity = useCallback(async () => {
    const { data } = await supabase.from('activity_log' as any).select('*').eq('client_id', id).order('created_at', { ascending: false }).limit(20);
    setActivity((data as any[]) ?? []);
  }, [id]);

  const loadTrend = useCallback(async () => {
    const { data } = await supabase.from('dashboards' as any).select('period, version, data_json')
      .eq('client_id', id).eq('status', 'publie');
    setSeries(latestPerPeriod((data as any[]) ?? []).reverse().map((d) => ({ period: d.period, values: Object.fromEntries(TREND_IDS.map((k) => [k, metricById(d.data_json, k)])) })));
  }, [id]);

  const loadFlowMap = useCallback(async () => {
    const { data } = await supabase.from('client_flow_maps' as any).select('data').eq('client_id', id).eq('status', 'published').maybeSingle();
    setFlowMap(((data as { data?: FlowMap } | null)?.data) ?? null);
  }, [id]);

  const loadDaily = useCallback(async () => {
    const [{ count: d }, { count: p }] = await Promise.all([
      supabase.from('daily_metrics' as any).select('day', { count: 'exact', head: true }).eq('client_id', id),
      supabase.from('client_kpi_pins' as any).select('metric_id', { count: 'exact', head: true }).eq('client_id', id),
    ]);
    setHasDaily((d ?? 0) > 0 || (p ?? 0) > 0);
  }, [id]);

  useEffect(() => { loadClient(); loadAvailable(); loadActivity(); loadTrend(); loadFlowMap(); loadDaily(); }, [loadClient, loadAvailable, loadActivity, loadTrend, loadFlowMap, loadDaily]);
  useEffect(() => { loadDashboard(); }, [loadDashboard]);
  useEffect(() => { loadFiles(); }, [loadFiles]);
  useEffect(() => { loadDocReqs(); }, [loadDocReqs]);

  useEffect(() => {
    const latest = availablePeriods[0];
    if (tab === 'dashboard' && latest && period === latest) {
      try { localStorage.setItem(`daftime_lastseen_${id}`, latest); } catch { /* stockage indisponible */ }
      setHasNew(false);
    }
  }, [tab, period, availablePeriods, id]);

  // Envoi fichier par fichier : un échec n'arrête pas les suivants, et chaque fichier dit s'il est passé.
  // Un nom déjà pris dans le mois (deuxième « IMG_0001.jpg ») reçoit « (2) » : le stockage refuse d'écraser un fichier.
  // `forReq` : dépôt fait depuis une pièce demandée, qui passe alors « reçue ».
  const upload = async (fileList: FileList, forReq?: DocReq) => {
    setBusy(true); setError(null); setSent(false); setResults([]);
    const out: UploadResult[] = [];
    const taken = new Set(files.map((f) => String(f.storage_path ?? '').split('/').pop() ?? '').filter(Boolean));
    for (const f of Array.from(fileList)) {
      let stored = freeFileName(safeFileName(f.name), taken);
      let ok = false;
      for (let attempt = 0; attempt < 4 && !ok; attempt++) {
        const path = `${id}/${docPeriod}/${stored}`;
        const up = await supabase.storage.from(BUCKET).upload(path, f, { upsert: false, contentType: f.type || undefined });
        if (up.error) {
          // Déjà pris (envoi d'un autre appareil entre-temps) : nom suivant ; toute autre erreur : on passe au fichier suivant.
          if (/exist|duplicate|409/i.test(`${up.error.message} ${(up.error as { statusCode?: string }).statusCode ?? ''}`)) { taken.add(stored); stored = freeFileName(safeFileName(f.name), taken); continue; }
          console.error('upload', f.name, up.error);
          break;
        }
        const ins = await supabase.from('files' as any).insert({ client_id: id, period: docPeriod, original_name: f.name, storage_path: path, status: 'uploaded', uploaded_by: user?.id ?? null });
        if (ins.error) { console.error('upload files', f.name, ins.error); break; } // sinon le fichier serait invisible pour ton conseiller
        taken.add(stored); ok = true;
        await logActivity(id!, 'file_uploaded', { entity_type: 'file', metadata: { name: f.name, period: docPeriod, ...(forReq ? { request: forReq.label } : {}) } });
      }
      out.push({ name: f.name, stored: ok && stored !== safeFileName(f.name) ? stored : undefined, ok });
    }
    if (forReq && out.some((r) => r.ok)) {
      const { error: markErr } = await supabase.rpc('client_mark_doc_received' as never, { _request_id: forReq.id } as never);
      if (markErr) console.error('client_mark_doc_received', markErr);
    }
    await Promise.all([loadFiles(), loadActivity(), loadDocReqs()]);
    setResults(out);
    const failed = out.filter((r) => !r.ok).length;
    if (failed) setError(`${failed === out.length ? (out.length > 1 ? "Aucun fichier n'est passé" : "Le fichier n'est pas passé") : `${failed} fichier${failed > 1 ? 's ne sont' : " n'est"} pas passé${failed > 1 ? 's' : ''}`}. Réessaie, ou envoie-${failed > 1 ? 'les' : 'le'} directement à ${client?.advisor?.name ?? ADVISOR.name}.`);
    else setSent(true);
    setBusy(false);
  };

  const dj = dash?.data_json;
  const isEcom = metricById(dj, 'cm3') != null || series.some((s) => s.values.cm3 != null);
  // Restaurant : secteur du dossier, ou rapport qui porte le prime cost (matières + personnel).
  const isResto = /^restau/.test((client as any)?.activity_types?.slug ?? '') || metricById(dj, 'prime_cost_rate') != null;

  // Indicateurs (marge d'abord) ; le 1er devient le chiffre du bandeau. Repli CA / résultat hors e-commerce.
  const kpis = useMemo<Kpi[]>(() => {
    if (!dj || !client) return [];
    const money = moneyFmt(client.currency ?? 'EUR');
    const idx = series.findIndex((s) => s.period === period);
    const prev = idx > 0 ? series[idx - 1].values : null;
    const delta = (key: string, v: number | null) => { const p = prev?.[key]; return v != null && p != null && p !== 0 ? ((v - p) / Math.abs(p)) * 100 : null; };
    const g = (k: string) => metricById(dj, k);
    const out: Kpi[] = [];
    const cm3 = g('cm3'), cm3r = g('cm3_rate'), mer = g('mer'), be = g('breakeven_roas'), cpo = g('cm3_per_order'), aov = g('aov'), cash = g('cash_end');
    if (cm3 != null) out.push({ key: 'cm3', label: 'Marge après pub', raw: cm3, fmt: money, sub: cm3r != null ? `${num1(cm3r)} % de ton chiffre d'affaires` : undefined, delta: delta('cm3', cm3) });
    if (isResto) {
      // Le résultat d'abord, puis ce que le restaurateur pilote (matières + personnel) et son remplissage vs point mort.
      const eb = g('ebitda'), ebr = g('marge_ebitda'), mal = g('marge_avant_loyer'), pc = g('prime_cost_rate'), fc = g('food_cost_rate'), pr = g('payroll_rate');
      const cpd = g('covers_per_day'), bec = g('breakeven_covers_day'), tk = g('ticket_moyen');
      if (eb != null) out.push({ key: 'ebitda', label: "Résultat d'exploitation", raw: eb, fmt: money, sub: ebr != null ? `${num1(ebr)} % de ton chiffre d'affaires, après matières, personnel et loyer` : 'après matières, personnel et loyer', delta: delta('ebitda', eb) });
      else if (mal != null) out.push({ key: 'marge_avant_loyer', label: 'Résultat avant loyer', raw: mal, fmt: money, sub: 'loyer pas encore renseigné' });
      if (pc != null) out.push({ key: 'prime_cost', label: 'Matières + personnel', raw: pc, fmt: (v) => `${num1(v)} %`,
        sub: fc != null && pr != null ? `de ton CA · matières ${num1(fc)} %, personnel ${num1(pr)} %` : "de ton chiffre d'affaires",
        status: pc <= 65 ? { ok: true, text: 'tenu' } : { ok: false, text: 'au-dessus de 65 %' } });
      if (cpd != null) out.push({ key: 'covers', label: 'Couverts par jour', raw: cpd, fmt: (v) => Math.round(v).toLocaleString('fr-FR'),
        sub: [bec != null ? `point mort à ${Math.ceil(bec)} couverts par jour` : '', tk != null ? `ticket moyen ${money(tk)}` : ''].filter(Boolean).join(' · ') || undefined,
        status: bec != null ? (cpd >= bec ? { ok: true, text: 'au-dessus du point mort' } : { ok: false, text: 'sous le point mort' }) : undefined });
    }
    const sym = curSymbol(client.currency ?? 'EUR');
    if (mer != null) out.push({ key: 'mer', label: `CA pour 1 ${sym} de pub`, raw: mer, fmt: (v) => `${num1(v)} ${sym}`, sub: be != null ? `point mort à ${num1(be)} ${sym}` : undefined,
      status: be != null ? (mer >= be ? { ok: true, text: 'au-dessus du point mort' } : { ok: false, text: 'sous le point mort' }) : undefined });
    if (cpo != null) out.push({ key: 'cpo', label: 'Marge par commande', raw: cpo, fmt: money, sub: aov != null ? `après pub, avant charges fixes · panier moyen ${money(aov)}` : 'après pub, avant charges fixes' });
    if (cash != null) {
      const low = dj?.cash_forecast?.low as { date: string; balance: number } | undefined;
      out.push({ key: 'cash', label: 'Trésorerie', raw: cash, fmt: money, sub: low ? `point bas prévu ${money(low.balance)} le ${ddmm(low.date)}` : 'fin de mois',
        status: low ? (low.balance < 0 ? { ok: false, text: 'passe sous zéro' } : low.balance < cash * 0.5 ? { ok: false, text: 'à surveiller' } : { ok: true, text: 'tient sur 3 mois' }) : undefined });
    }
    if (out.length < 2) {
      const ca = g('ca'), ebk = g('ebitda') != null ? 'ebitda' : 'resultat_net', eb = g(ebk);
      if (ca != null) out.unshift({ key: 'ca', label: "Chiffre d'affaires", raw: ca, fmt: money, delta: delta('ca', ca) });
      if (eb != null) out.push({ key: ebk, label: ebk === 'ebitda' ? "Résultat d'exploitation" : 'Résultat net', raw: eb, fmt: money, delta: delta(ebk, eb) });
    }
    return out.slice(0, 4);
  }, [dj, client, series, period]);

  if (clientMissing) return (
    <main className="v2 min-h-screen grid place-items-center p-6">
      <div className="surface max-w-md p-8 text-center">
        <h1 className="text-xl font-semibold">Espace introuvable</h1>
        <p className="text-sm text-muted-foreground mt-2">Ce lien ne correspond à aucun espace auquel tu as accès, ou la connexion a échoué.</p>
        <div className="mt-6 flex justify-center gap-2">
          <Button variant="outline" onClick={() => window.location.reload()}>Réessayer</Button>
          <Button onClick={() => navigate('/', { replace: true })}>Retour à l'accueil</Button>
        </div>
      </div>
    </main>
  );
  if (!client) return <AppLoading nav />;
  const ebitdaNow = metricById(dj, 'ebitda');

  const advisor = (client as any)?.advisor as { name: string; email?: string; whatsapp?: string; photo_url?: string; booking_url?: string } | null | undefined;
  const advisorName = advisor?.name ?? ADVISOR.name;
  const advisorInitials = advisorName.split(/\s+/).map((w: string) => w[0]).slice(0, 2).join('').toUpperCase();
  const points = ((dj?.points ?? []) as { tone?: string; text: string }[]).filter((p) => p?.text).slice(0, 3);
  const suggestions = isEcom ? SUGGESTIONS_ECOM : isResto ? SUGGESTIONS_RESTO : SUGGESTIONS_GENERIC;
  // Pièces du mois à déposer (catalogue du secteur) : un restaurant n'a pas de boutique en ligne à brancher.
  const sectorDocs = isResto ? (((client as any)?.activity_types?.config?.documents ?? []) as unknown[]).filter((d): d is string => typeof d === 'string') : [];
  const noReportYet = periodsLoaded && availablePeriods.length === 0;
  // Pièces demandées au dossier (hors « pas disponible ») : remplacent la liste générique du secteur quand il y en a.
  const askedDocs = docReqs.filter((r) => r.status !== 'non_dispo');
  const askedMissing = askedDocs.filter(isMissing);
  const showChecklist = askedDocs.length > 0 || sectorDocs.length > 0;
  const hero = kpis[0], rest = kpis.slice(1);
  // Accueil : la tendance dès deux mois publiés, et la cascade du mois affiché à côté (seule s'il n'y a qu'un mois).
  const hasTrend = series.filter((x) => x.values.ca != null).length >= 2;
  const hasCascade = (isResto ? RESTO_STEPS.map((x) => x.id) : ECOM_STEP_IDS).filter((k) => metricById(dj, k) != null).length >= 2;
  const money = moneyFmt(client.currency ?? 'EUR');

  // Restaurant : « Mes pièces » monte en 3e position, donc dans la barre du bas sur téléphone (geste de chaque mois),
  // à la place de « Mes flux » qui passe sous « Plus ». Pastille tant qu'une pièce obligatoire manque ou est à refaire.
  const FIRST: TabKey[] = ['accueil', 'dashboard', 'documents'];
  const ordered = isResto ? [...FIRST.map((k) => NAV.find((n) => n.key === k)!), ...NAV.filter((n) => !FIRST.includes(n.key))] : NAV;
  const visibleNav = ordered
    .filter((n) => (n.key === 'flux' ? !!flowMap : n.key === 'quotidien' ? hasDaily : n.key === 'activity' ? activity.length > 0 : true))
    .map((n) => ({
      ...n, ...(isResto && n.key === 'documents' ? { label: 'Mes pièces', short: 'Pièces' } : {}),
      badge: (n.key === 'dashboard' && hasNew) || (n.key === 'documents' && askedMissing.some((r) => r.required)),
    }));
  const go = (k: string) => { setTab(k as TabKey); try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch { /* */ } };

  // Navigation entre les MOIS PUBLIÉS uniquement.
  const pIdx = availablePeriods.indexOf(period);
  const older = pIdx >= 0 && pIdx < availablePeriods.length - 1 ? availablePeriods[pIdx + 1] : null;
  const newer = pIdx > 0 ? availablePeriods[pIdx - 1] : null;
  const MonthSwitch = ({ dark = false }: { dark?: boolean }) => availablePeriods.length > 0 ? (
    <div className={`inline-flex items-center rounded-full p-1 ${dark ? 'bg-white/10 ring-1 ring-white/15' : 'bg-card border shadow-[var(--shadow-card)]'}`}>
      <button onClick={() => older && setPeriod(older)} disabled={!older} aria-label="Mois précédent" className={`h-8 w-8 grid place-items-center rounded-full transition disabled:opacity-30 ${dark ? 'hover:bg-white/15' : 'hover:bg-muted'}`}><ChevronLeft className="w-4 h-4" /></button>
      <div className="relative">
        <select value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Mois"
          className={`appearance-none bg-transparent px-3 h-8 text-sm font-medium capitalize cursor-pointer focus:outline-none ${dark ? 'text-white [&>option]:text-foreground' : ''}`}>
          {availablePeriods.map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
        </select>
      </div>
      <button onClick={() => newer && setPeriod(newer)} disabled={!newer} aria-label="Mois suivant" className={`h-8 w-8 grid place-items-center rounded-full transition disabled:opacity-30 ${dark ? 'hover:bg-white/15' : 'hover:bg-muted'}`}><ChevronRight className="w-4 h-4" /></button>
    </div>
  ) : null;

  const AdvisorCard = (
    <div className="surface p-4">
      <div className="flex items-center gap-3">
        {advisor?.photo_url
          ? <img src={advisor.photo_url} alt={advisorName} className="w-10 h-10 rounded-full object-cover shrink-0 ring-2 ring-accent/40" />
          : <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground grid place-items-center shrink-0 font-semibold text-sm ring-2 ring-accent/40">{advisorInitials}</div>}
        <div className="min-w-0">
          <div className="eyebrow">Ton conseiller</div>
          <div className="font-medium text-sm leading-tight truncate mt-0.5">{advisorName}</div>
        </div>
      </div>
      {advisor?.email && (
        <a href={`mailto:${advisor.email}`} className="mt-3 text-xs flex items-center gap-2 text-muted-foreground hover:text-foreground transition truncate"><Mail className="w-3.5 h-3.5 shrink-0" /> <span className="truncate">{advisor.email}</span></a>
      )}
      {advisor?.whatsapp && (
        <a href={`https://wa.me/${advisor.whatsapp.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`Bonjour ${advisorName}, ici ${client.name} (espace Daftime).`)}`}
          target="_blank" rel="noopener noreferrer" className="w-full mt-3 inline-flex items-center justify-center gap-2 h-9 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-white text-sm font-medium transition">
          <Phone className="w-4 h-4" /> Écrire sur WhatsApp
        </a>
      )}
      <BookingButton label="Prendre rendez-vous" size="sm" variant="outline" className="w-full mt-2" url={advisor?.booking_url ?? undefined} />
    </div>
  );

  const EmptyFirstReport = (
    <Stagger className="space-y-4">
      <Item>
        <section className="brand-panel p-7 sm:p-10">
          <div className="relative z-[1] max-w-2xl">
            <span className="inline-flex items-center gap-2 text-xs font-medium px-3 py-1 rounded-full bg-white/10 ring-1 ring-white/15"><Clock className="w-3.5 h-3.5" /> Ton premier rapport est en préparation</span>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mt-4 text-balance">Bienvenue, {client.name}.</h1>
            <p className="text-white/70 mt-3 text-[15px] leading-relaxed">{isResto
              ? "Chaque mois, tu verras ici ce qu'il te reste après matières, personnel et loyer, ton point mort en couverts par jour, et les échéances qui arrivent sur ta trésorerie."
              : "Chaque mois, tu verras ici ta vraie marge, ce qu'il te reste après tes charges, si ta pub est rentable et comment évolue ta trésorerie."}</p>
          </div>
        </section>
      </Item>
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          isResto ? { t: 'Tu déposes tes pièces', d: "Rapports de caisse, relevés bancaires, factures fournisseurs, paie : dans l'onglet Documents." }
            : { t: 'On récupère tes données', d: "Shopify, banque, compta : on s'en occupe, tu n'as rien à faire." },
          { t: 'On analyse', d: `${advisorName} vérifie tout et construit ton rapport.` },
          { t: 'Tu reçois ton rapport', d: isResto ? 'Les 3 points du mois, ton prime cost, ton point mort, ta trésorerie à 13 semaines.' : 'Les 3 points du mois, tes marges, ta trésorerie.' },
        ].map((s, i) => (
          <Item key={i}>
            <div className="surface p-5 h-full">
              <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
              <div className="font-semibold mt-2">{s.t}</div>
              <p className="text-sm text-muted-foreground mt-1">{s.d}</p>
            </div>
          </Item>
        ))}
      </div>
    </Stagger>
  );

  const dot = (t?: string) => (t === 'good' ? 'bg-emerald-400' : t === 'warn' ? 'bg-amber-400' : 'bg-sky-300');
  const docPeriods = [...new Set([shiftPeriod(currentPeriod(), 0), shiftPeriod(currentPeriod(), -1), shiftPeriod(currentPeriod(), -2), shiftPeriod(currentPeriod(), -3), docPeriod, ...availablePeriods])]
    .sort((a, b) => (a < b ? 1 : -1));

  return (
    <AppShell title={client.name} nav={visibleNav} active={tab} onNav={go} aside={AdvisorCard} maxWidth="max-w-none">
      {isStaff && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-lg border border-dashed bg-muted/50 px-3.5 py-2 text-sm">
          <span className="inline-flex items-center gap-2 text-muted-foreground"><Eye className="w-4 h-4 shrink-0" /> Aperçu : tu vois l'espace tel que {client.name} le voit.</span>
          {/* Venue du dossier (bouton Aperçu) : on y revient par l'historique, sans empiler une page de plus ; sinon le
              dossier remplace la vue client, pour que son « Retour » ne ramène jamais ici. */}
          <button onClick={() => ((location.state as { fromCockpit?: boolean } | null)?.fromCockpit && (window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate(`/admin/clients/${id}`, { replace: true }))} className="inline-flex items-center gap-1 font-medium hover:underline underline-offset-4">
            <ChevronLeft className="w-4 h-4" /> Retour au dossier
          </button>
        </div>
      )}
      {error && <div className="mb-4 border border-destructive/40 bg-destructive/5 text-destructive rounded-lg px-4 py-2 text-sm">{error}</div>}

      <PageFade id={tab}>
        {tab === 'accueil' && (noReportYet ? EmptyFirstReport : !dashLoaded ? (
          <div className="space-y-5"><Shimmer className="h-64 rounded-2xl" /><div className="grid grid-cols-1 sm:grid-cols-3 gap-5"><Shimmer className="h-36" /><Shimmer className="h-36" /><Shimmer className="h-36" /></div></div>
        ) : (
          // Très grand écran : le mois à gauche, l'assistant et les raccourcis dans une colonne à droite.
          <Stagger className="grid gap-5 items-start min-[1900px]:grid-cols-[minmax(0,1fr)_minmax(440px,560px)]">
            <div className="space-y-5 min-w-0">
              {/* Bandeau du mois */}
              <Item>
                <section className="brand-panel p-6 sm:p-8">
                  <div className="relative z-[1] grid gap-8 lg:grid-cols-[1fr_1.15fr] lg:items-start">
                    <div>
                      <div className="flex flex-wrap items-center gap-3">
                        <MonthSwitch dark />
                        {hasNew && availablePeriods[0] === period && (
                          <button onClick={() => go('dashboard')} className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-[hsl(var(--accent))] text-[hsl(var(--accent-foreground))] hover:brightness-105 transition">
                            <Sparkles className="w-3.5 h-3.5" /> Nouveau rapport
                          </button>
                        )}
                      </div>
                      {hero ? (
                        <div className="mt-6">
                          <div className="text-white/60 text-sm">{hero.key === 'cm3' ? 'Ta marge après pub' : hero.label}</div>
                          <CountUp value={hero.raw} format={hero.fmt} duration={1.4} className="num block text-[40px] sm:text-6xl font-semibold tracking-tight mt-1 leading-none" />
                          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/70">
                            <span>{hero.key === 'cm3' ? 'avant tes charges fixes' : ''}{hero.sub ? `${hero.key === 'cm3' ? ' · ' : ''}${hero.sub}` : ''}</span>
                            {hero.delta != null && (() => { const x = deltaOf(hero.delta); return <span className={`font-medium ${x.tone === 'good' ? 'text-emerald-300' : x.tone === 'bad' ? 'text-rose-300' : 'text-white/70'}`}>{x.text} vs mois précédent</span>; })()}
                          </div>
                          {hero.key === 'cm3' && ebitdaNow != null && (
                            <div className="mt-4 inline-flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-lg bg-white/[0.07] ring-1 ring-white/10 px-3 py-2 text-sm">
                              <span className="text-white/65">Après tes charges fixes, il te reste</span>
                              <span className={`num font-semibold ${ebitdaNow < 0 ? 'text-rose-300' : 'text-emerald-300'}`}>{money(ebitdaNow)}</span>
                              <span className="text-white/50 text-xs">résultat d'exploitation</span>
                            </div>
                          )}
                          <button onClick={() => go('dashboard')} disabled={!dash} className="mt-6 inline-flex items-center gap-1.5 h-10 px-4 rounded-lg bg-white text-[hsl(238_58%_16%)] text-sm font-semibold hover:bg-white/90 transition disabled:opacity-60">
                            Lire le rapport complet <ArrowRight className="w-4 h-4" />
                          </button>
                        </div>
                      ) : <h1 className="mt-8 text-3xl font-semibold">{client.name}</h1>}
                    </div>
                    {points.length > 0 && (
                      <div className="rounded-xl bg-white/[0.06] ring-1 ring-white/10 p-4 sm:p-5 backdrop-blur-sm">
                        <div className="text-[10.5px] tracking-[0.12em] uppercase text-white/50 font-mono">Les 3 points du mois</div>
                        <ol className="mt-3 space-y-3">
                          {points.map((p, i) => (
                            <li key={i} className="flex gap-3 text-[14.5px] leading-snug text-white/90">
                              <span className="mt-[3px] relative flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/10 text-[11px] font-semibold font-mono">{i + 1}
                                <span className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-[hsl(238_58%_16%)] ${dot(p.tone)}`} /></span>
                              <span>{p.text}</span>
                            </li>
                          ))}
                        </ol>
                      </div>
                    )}
                  </div>
                </section>
              </Item>

              {rest.length > 0 && (
                <div className={`grid grid-cols-1 sm:grid-cols-2 ${rest.length >= 3 ? 'lg:grid-cols-3' : ''} gap-5`}>
                  {rest.map((k) => <Item key={k.key}><KpiCard k={k} /></Item>)}
                </div>
              )}

              {(hasTrend || hasCascade) && (
                <div className={`grid gap-5 ${hasTrend && hasCascade ? 'xl:grid-cols-2' : ''}`}>
                  {hasTrend && <Item className="h-full"><MonthlyTrend series={series} currency={client.currency} /></Item>}
                  {hasCascade && <Item className="h-full"><MonthCascade dataJson={dj} currency={client.currency} period={period} resto={isResto} /></Item>}
                </div>
              )}
            </div>

            <div className="grid gap-5 min-w-0 lg:grid-cols-5 min-[1900px]:grid-cols-1">
              <Reveal className="lg:col-span-3 min-[1900px]:col-span-1">
                <section className="surface p-5 sm:p-6 h-full flex flex-col">
                  <span className="eyebrow">Assistant</span>
                  <h2 className="font-semibold mt-1">Une question sur tes chiffres ?</h2>
                  <p className="text-xs text-muted-foreground mt-1 mb-4">Réponses factuelles, tirées de tes données. Pour un conseil, écris à {advisorName}.</p>
                  <ChatPanel chat={chat} input={chatInput} setInput={setChatInput} busy={chatBusy} onSend={sendQuestion} suggestions={suggestions} compact />
                </section>
              </Reveal>
              <Reveal className="lg:col-span-2 min-[1900px]:col-span-1 grid gap-4 content-start" delay={0.08}>
                <Shortcut onClick={() => go('dashboard')} disabled={!dash} eyebrow="Rapport complet" title={`Le détail de ${periodLabel(period).toLowerCase()}`}
                  text={isResto ? 'Marges, matières et personnel, point mort, trésorerie à 13 semaines.' : 'Marges, pub, produits, retours, trésorerie à 13 semaines.'} />
                {flowMap && <Shortcut onClick={() => go('flux')} eyebrow="Mes flux" title="La carte de ton argent" text="Qui te paye, qui tu payes, et depuis quel compte." />}
                <Shortcut onClick={() => go('documents')} eyebrow={isResto ? 'Tes pièces du mois' : 'Envoyer un document'}
                  title={isResto ? `Dépose les pièces de ${periodLabel(docPeriod).toLowerCase()}` : `Transmettre un document à ${advisorName}`}
                  text={isResto ? 'Caisse, relevés, factures, paie : dès qu\'elles sont prêtes.' : 'Contrat, facture, devis : en quelques secondes.'} />
              </Reveal>
            </div>
          </Stagger>
        ))}

        {tab === 'quotidien' && (
          <ErrorBoundary label="quotidien">
            <div className="space-y-5">
              <Head eyebrow="Au quotidien" title="Tes chiffres, jour après jour" hint="Ce qui s'est passé hier, où tu en es dans le mois, et les indicateurs qu'on suit ensemble." />
              <KpiPins clientId={id!} currency={client.currency} />
              <DailyView clientId={id!} currency={client.currency} resto={isResto} />
            </div>
          </ErrorBoundary>
        )}

        {tab === 'dashboard' && (noReportYet ? EmptyFirstReport : (
          <div className="space-y-4">
            <Head eyebrow="Rapport mensuel" title={<span className="capitalize">{periodLabel(period)}</span>}
              hint={<span className="hidden sm:inline">Le détail de ton mois, préparé par {advisorName}. Les boutons au-dessus du rapport l'ouvrent en grand ou le gardent en PDF.</span>}>
              <MonthSwitch />
            </Head>
            {dash ? <DashboardFrame html={dash.html ?? ''} className={`h-[78vh] min-h-[520px] ${isStaff ? 'lg:h-[calc(100vh-17.5rem)]' : 'lg:h-[calc(100vh-14rem)]'}`} fit={{ minWidth: 0, min: 380 }} />
              : !dashLoaded ? <Shimmer className="h-[70vh]" />
              : <div className="surface p-8 text-sm text-muted-foreground">Pas de rapport publié pour {periodLabel(period)}. Choisis un autre mois ci-dessus.</div>}
          </div>
        ))}

        {tab === 'flux' && flowMap && (
          <div className="space-y-5">
            <Head eyebrow="Cartographie" title="La carte de tes flux" hint={`Qui est qui, où est ton argent, d'où il vient et où il part. Préparée avec ${advisorName}.`} />
            <FlowMapView map={flowMap} currency={client?.currency} />
          </div>
        )}

        {tab === 'documents' && (
          <div className="space-y-5">
            <Head eyebrow={isResto ? 'Tes pièces du mois' : 'Envoyer un document'} title={isResto ? 'Dépose les pièces de ton mois' : "Tu n'as rien à déposer"}
              hint={isResto
                ? `Ton rapport se construit à partir de tes pièces. Dépose-les dès qu'elles sont prêtes, dans le format où tu les as (export, PDF, photo) : ${advisorName} s'occupe du reste.`
                : `On récupère nous-mêmes tes données (Shopify, banque, compta…). Ce dépôt sert seulement si tu veux transmettre un document précis à ${advisorName} : contrat, facture, devis…`}>
              <label className="inline-flex items-center gap-2 text-sm">
                <span className="text-muted-foreground">Mois concerné</span>
                <select value={docPeriod} onChange={(e) => setDocPeriod(e.target.value)} aria-label="Mois du document" className="h-9 rounded-lg border bg-card px-3 text-sm font-medium capitalize">
                  {docPeriods.map((p) => <option key={p} value={p}>{periodLabel(p)}</option>)}
                </select>
              </label>
            </Head>
            <div className={`grid gap-5 items-start xl:grid-cols-2 ${showChecklist ? 'min-[1900px]:grid-cols-3' : 'max-w-[1800px]'}`}>
              <section className="surface p-5 sm:p-6 min-w-0">
                <span className="eyebrow">Déposer</span>
                <h2 className="font-semibold mt-1">Tes fichiers de {periodLabel(docPeriod).toLowerCase()}</h2>
                <label className="block mt-4" onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => { e.preventDefault(); setDragOver(false); if (!busy && e.dataTransfer.files?.length) upload(e.dataTransfer.files); }}>
                  <input type="file" multiple disabled={busy} className="peer sr-only" onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.currentTarget.value = ''; }} />
                  <span className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-xl px-4 py-12 text-center cursor-pointer transition peer-focus-visible:ring-2 peer-focus-visible:ring-primary/40 ${dragOver ? 'border-primary bg-primary/5' : 'hover:border-primary/50 hover:bg-muted/50'}`}>
                    <UploadCloud className="w-7 h-7 text-muted-foreground" />
                    <span className="text-sm font-medium">{busy ? 'Envoi en cours…' : <><span className="hidden lg:inline">Glisse tes fichiers ici, ou clique pour les choisir</span><span className="lg:hidden">Choisis tes fichiers ou prends une photo</span></>}</span>
                    <span className="text-xs text-muted-foreground">PDF, Excel, export de caisse, photo : tous les formats passent. Plusieurs fichiers à la fois, c'est possible.</span>
                  </span>
                </label>
                {results.length > 0 && (
                  <ul className="mt-3 space-y-1 text-sm" aria-live="polite">
                    {results.map((r, i) => (
                      <li key={`${r.name}-${i}`} className={`flex items-start gap-1.5 ${r.ok ? 'text-[hsl(var(--good))]' : 'text-destructive'}`}>
                        {r.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 shrink-0" />}
                        <span className="min-w-0 break-words">{r.name}{r.ok ? (r.stored ? ` : envoyé sous le nom « ${r.stored} »` : ' : envoyé') : " : pas passé"}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {sent && <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="mt-2 text-sm text-[hsl(var(--good))] inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" /> {results.length > 1 ? 'Tout est' : 'C\'est'} bien arrivé chez {advisorName}.</motion.div>}
              </section>

              {askedDocs.length > 0 ? (
                <section className="surface p-5 sm:p-6 min-w-0">
                  <span className="eyebrow">Ce qu'on attend de toi</span>
                  <h2 className="font-semibold mt-1">{askedMissing.length ? `${askedMissing.length} pièce${askedMissing.length > 1 ? 's' : ''} à envoyer` : 'Tout est arrivé, merci'}</h2>
                  <ul className="mt-4 space-y-2">
                    {askedDocs.map((r) => (
                      <li key={r.id} className={`flex items-start gap-2.5 text-sm rounded-lg border px-3 py-2.5 ${r.status === 'a_refaire' ? 'border-rose-200 bg-rose-50/60' : 'bg-background'}`}>
                        {r.status === 'recu' ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[hsl(var(--good))]" aria-hidden />
                          : r.status === 'a_refaire' ? <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" aria-hidden />
                          : <Circle className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground/60" aria-hidden />}
                        <span className="min-w-0 flex-1">
                          <span className={r.status === 'recu' ? 'text-muted-foreground' : 'font-medium'}>{r.label}</span>
                          {!r.required && isMissing(r) && <span className="text-muted-foreground"> (si tu l'as)</span>}
                          <span className="block text-xs text-muted-foreground">
                            {r.status === 'recu' ? 'Reçue' : r.status === 'a_refaire' ? <span className="text-rose-700">À renvoyer{r.redo_reason ? ` : ${r.redo_reason}` : ''}</span> : (r.note || (r.required ? 'Attendue' : 'Facultative'))}
                          </span>
                        </span>
                        {isMissing(r) && (
                          <label className={`shrink-0 inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium cursor-pointer hover:bg-muted ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
                            <input type="file" multiple disabled={busy} className="sr-only" aria-label={`Envoyer ${r.label}`}
                              onChange={(e) => { if (e.target.files?.length) upload(e.target.files, r); e.currentTarget.value = ''; }} />
                            <UploadCloud className="w-3.5 h-3.5" aria-hidden /> Envoyer
                          </label>
                        )}
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground mt-3">Le bouton « Envoyer » d'une pièce la coche dès qu'elle est partie. Un doute sur ce qu'il faut ? Écris à {advisorName}.</p>
                </section>
              ) : sectorDocs.length > 0 && (
                <section className="surface p-5 sm:p-6 min-w-0">
                  <span className="eyebrow">Chaque mois</span>
                  <h2 className="font-semibold mt-1">Les pièces dont on a besoin</h2>
                  <ul className="mt-4 space-y-2">
                    {sectorDocs.map((d) => (
                      <li key={d} className="flex items-start gap-2.5 text-sm rounded-lg border bg-background px-3 py-2.5">
                        <FileText className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" /> <span>{d}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground mt-3">Il t'en manque une ? Dépose ce que tu as, {advisorName} te dira ce qui reste.</p>
                </section>
              )}

              <section className={`surface p-5 sm:p-6 min-w-0 ${showChecklist ? 'xl:col-span-2 min-[1900px]:col-span-1' : ''}`}>
                <span className="eyebrow">Déjà envoyés</span>
                <h2 className="font-semibold mt-1">{files.length > 0 ? `${files.length} fichier${files.length > 1 ? 's' : ''} pour ${periodLabel(docPeriod).toLowerCase()}` : `Rien pour ${periodLabel(docPeriod).toLowerCase()}, pour l'instant`}</h2>
                {files.length > 0 ? (
                  <ul className="mt-4 divide-y rounded-lg border">
                    {files.map((f) => (
                      <li key={f.id} className="text-sm flex items-center gap-2.5 px-3 py-2.5">
                        {f.doc_role === 'ignore'
                          ? <MinusCircle className="w-4 h-4 shrink-0 text-muted-foreground" aria-label="Reçu, pas retenu" />
                          : <CheckCircle2 className="w-4 h-4 shrink-0 text-[hsl(var(--good))]" aria-label="Reçu" />}
                        <span className="truncate flex-1 min-w-0">{f.original_name}</span>
                        {f.doc_role === 'ignore' && <span className="text-xs text-muted-foreground shrink-0">pas retenu pour le rapport</span>}
                        {f.created_at && <span className="text-xs text-muted-foreground font-mono shrink-0">{new Date(f.created_at).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}</span>}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-muted-foreground mt-2">Les fichiers que tu déposes s'affichent ici, pour que tu saches ce qui est bien arrivé.</p>}
              </section>
            </div>
          </div>
        )}

        {tab === 'connexions' && (
          <div className="space-y-5">
            <Head eyebrow="Mes connexions" title="Relie ta banque, ton logiciel comptable et ta caisse"
              hint={`Une fois relié, ${advisorName} lit directement tes comptes bancaires et tes ventes : plus besoin d'envoyer tes relevés ni tes rapports de caisse chaque mois. Lecture seule, tu gardes la main.`} />
            <section className="surface p-5 sm:p-6 min-w-0 max-w-[1800px]">
              <span className="eyebrow">Tes logiciels</span>
              <h2 className="font-semibold mt-1">Clique sur ceux que tu utilises</h2>
              <p className="text-sm text-muted-foreground mt-1 mb-4">Tu te connectes chez ton logiciel (ou ta caisse), tu choisis ton entreprise et tu acceptes. C'est tout.</p>
              <ConnectorsPanel clientId={id!} clientMode />
            </section>
          </div>
        )}

        {tab === 'assistant' && (
          <div className="space-y-5">
            <Head eyebrow="Assistant" title="Pose une question à tes chiffres" hint={`Des réponses factuelles, tirées de tes données : un poste, un indicateur, une évolution. Pour une analyse ou un conseil, écris à ${advisorName}.`} />
            <div className="grid gap-5 items-start xl:grid-cols-[minmax(0,1fr)_360px] min-[1900px]:grid-cols-[minmax(0,1200px)_460px]">
              <section className={`surface p-5 sm:p-6 flex flex-col min-w-0 lg:min-h-[440px] lg:max-h-[860px] ${isStaff ? 'lg:h-[calc(100vh-19rem)]' : 'lg:h-[calc(100vh-15.5rem)]'}`}>
                <ChatPanel chat={chat} input={chatInput} setInput={setChatInput} busy={chatBusy} onSend={sendQuestion} suggestions={suggestions} />
              </section>
              <div className="space-y-5 min-w-0">
                <section className="surface p-5">
                  <span className="eyebrow">Idées de questions</span>
                  <ul className="mt-3 space-y-1.5">
                    {[...new Set([...suggestions, ...SUGGESTIONS_GENERIC])].map((s) => (
                      <li key={s}>
                        <button type="button" onClick={() => sendQuestion(s)} disabled={chatBusy}
                          className="group w-full text-left text-sm rounded-lg border bg-background px-3 py-2.5 hover:border-primary/40 hover:bg-card transition flex items-start justify-between gap-2 disabled:opacity-60">
                          <span>{s}</span><ArrowUpRight className="w-3.5 h-3.5 mt-0.5 shrink-0 opacity-40 group-hover:opacity-100 transition" />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
                <section className="surface p-5 text-sm">
                  <span className="eyebrow">Bon à savoir</span>
                  <ul className="mt-3 space-y-2 text-muted-foreground">
                    <li className="flex gap-2"><CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[hsl(var(--good))]" /> L'assistant lit tes rapports publiés : il te donne un chiffre, compare deux mois, explique un indicateur.</li>
                    <li className="flex gap-2"><MessageCircle className="w-4 h-4 mt-0.5 shrink-0" /> Pour une décision (embauche, prix, investissement), parle-en à {advisorName}.</li>
                  </ul>
                </section>
              </div>
            </div>
          </div>
        )}

        {tab === 'activity' && (
          <div className="space-y-5">
            <Head eyebrow="Historique" title="Ton activité" hint="Tes derniers envois et les rapports publiés dans ton espace." />
            <section className="surface max-w-4xl">
              <ol className="divide-y">
                {activity.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 px-4 sm:px-5 py-3 text-sm">
                    <span className={`h-8 w-8 rounded-full grid place-items-center shrink-0 ${a.action === 'dashboard_published' ? 'bg-[hsl(var(--accent)/0.25)] text-foreground' : 'bg-muted text-muted-foreground'}`}>
                      {a.action === 'dashboard_published' ? <FileBarChart2 className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                    </span>
                    <span className="flex-1 min-w-0 truncate">{labelActivity(a)}</span>
                    <span className="text-xs text-muted-foreground font-mono shrink-0">{new Date(a.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                  </li>
                ))}
              </ol>
            </section>
          </div>
        )}

        {/* Conseiller en bas sur mobile */}
        <div className="lg:hidden mt-6">{AdvisorCard}</div>
      </PageFade>
    </AppShell>
  );
}
