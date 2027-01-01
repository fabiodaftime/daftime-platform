// Plateforme staff Daftime : accueil (performance du cabinet), production mensuelle, portefeuille clients,
// suivi commercial, publicités et checklists. Legacy et IA unifiés. Le menu de gauche est celui de toute l'équipe
// (useStaffNav) : il reste le même sur les écrans de configuration.
//
// Vue Clients : l'implantation et la catégorie sont deux filtres indépendants. Avant déc. 2026 la vue d'une
// implantation ne montrait que les dossiers « production » : un dossier de test rangé à Hong Kong affichait
// « Hong Kong » sur sa carte mais n'apparaissait pas dans Hong Kong.
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Search, Plus, Building2, ChevronLeft, ChevronRight, Settings, ClipboardList } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { STAFF_VIEWS, useStaffNav, type StaffView } from '@/components/layout/useStaffNav';
import { CountUp, GrowBar, Item, PageFade, Shimmer, Stagger } from '@/components/motion';
import { CLIENT_CATEGORIES, LOCATIONS, categoryOf, legacyDashboardRoute } from '@/lib/staff';
import { periodFromParam, periodLabel, productionPeriod, shiftPeriod, STATUS_LABELS } from '@/lib/genericApi';
import { DocChecklistPanel } from '@/components/generic/DocChecklistPanel';
import { LeadPipelineContainer } from '@/components/commercial/LeadPipelineContainer';
import { AdsPanel } from '@/components/ads/AdsPanel';
import { SequencesPanel } from '@/components/commercial/SequencesPanel';
import { ProspectionPanel } from '@/components/prospection/ProspectionPanel';
import { CallsInbox } from '@/components/calls/CallsInbox';
import { reliabilityTone } from '@/components/generic/ChecksList';
import { liveScore } from '../../supabase/functions/_shared/verdict';
import { materialityPct } from '../../supabase/functions/_shared/materiality';
import { reviewFrom, type MonthDecision } from '../../supabase/functions/_shared/decisions';
import { DOC_CHECKLIST } from '@/lib/docChecklist';
import { NewClientDialog } from '@/components/admin/NewClientDialog';

interface Client {
  id: string; name: string; currency: string; location: string;
  advisor_id: string | null; legacy_company_id: string | null; activity_types?: { name?: string } | null;
  category?: string; cadence?: string; cadence_months?: number[] | null;
}

const ALL = 'all';
const CATEGORY_KEYS = CLIENT_CATEGORIES.map((c) => c.key) as string[];
const LOCATION_KEYS = LOCATIONS.map((l) => l.key) as string[];

const STATUS_STYLE: Record<string, string> = {
  a_produire: 'bg-warn/15 text-warn',
  a_traiter: 'bg-warn/15 text-warn',
  en_cours: 'bg-info/15 text-info',
  draft_ia: 'bg-info/15 text-info',
  revue: 'bg-info/15 text-info',
  valide: 'bg-info/15 text-info',
  supervision: 'bg-info/15 text-info',
  publie: 'bg-good/15 text-good',
};
const LOCAL_LABELS: Record<string, string> = { a_produire: 'À produire', en_cours: 'En cours' };
const statusLabel = (s: string) => LOCAL_LABELS[s] ?? STATUS_LABELS[s] ?? s;
const PROD_ORDER = ['a_produire', 'a_traiter', 'en_cours', 'draft_ia', 'revue', 'valide', 'supervision', 'publie'];
// Statuts proposés pour le suivi manuel (clients legacy).
const LEGACY_STATUS_OPTIONS = ['a_produire', 'en_cours', 'revue', 'valide', 'publie'];

function labelAct(a: any): string {
  if (a.action === 'file_uploaded') return `Document déposé${a.metadata?.name ? ` : ${a.metadata.name}` : ''}`;
  if (a.action === 'dashboard_published') return 'Rapport publié';
  return a.action;
}

type NextStep = { label: string; tab: 'data' | 'dashboard'; step?: 'pieces' | 'read' | 'review'; done?: boolean };

// Choix du mois : mois précédent / suivant, et retour au mois à produire quand on s'en est éloigné.
function MonthSwitch({ period, onChange, dark }: { period: string; onChange: (p: string) => void; dark?: boolean }) {
  const prod = productionPeriod();
  const btn = `h-8 w-8 grid place-items-center rounded-lg transition ${dark ? 'text-white/80 hover:bg-white/10' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`;
  return (
    <div className="inline-flex items-center gap-1">
      <button type="button" aria-label="Mois précédent" className={btn} onClick={() => onChange(shiftPeriod(period, -1))}><ChevronLeft className="w-4 h-4" /></button>
      <button type="button" aria-label="Mois suivant" className={btn} onClick={() => onChange(shiftPeriod(period, 1))}><ChevronRight className="w-4 h-4" /></button>
      {period !== prod && (
        <button type="button" onClick={() => onChange(prod)} className={`ml-1 text-xs underline underline-offset-2 ${dark ? 'text-white/70 hover:text-white' : 'text-muted-foreground hover:text-foreground'}`}>
          Revenir à {periodLabel(prod)}
        </button>
      )}
    </div>
  );
}

export default function AdminHome() {
  const navigate = useNavigate();
  // Configuration (conseillers, utilisateurs, envois prospects, imports) : super admin seulement.
  // Créer un dossier : équipe qui voit tous les dossiers (un collaborateur ne peut pas, la base le refuse).
  const { seesAllClients } = useAuth();
  const [clients, setClients] = useState<Client[]>([]);
  const [layoutByCompany, setLayoutByCompany] = useState<Record<string, string>>({});
  const [statusByClient, setStatusByClient] = useState<Record<string, string>>({});
  const [prodStatusByClient, setProdStatusByClient] = useState<Record<string, string>>({});
  const [missingByClient, setMissingByClient] = useState<Record<string, number>>({});
  // Indice de fiabilité du mois (/100, moteur) : repère les dossiers à risque avant l'envoi.
  const [reliabilityByClient, setReliabilityByClient] = useState<Record<string, number>>({});
  const [advisorById, setAdvisorById] = useState<Record<string, string>>({});
  const [activity, setActivity] = useState<any[]>([]);
  // Onglet actif (view) + filtre (loc) stockés dans l'URL : le bouton « retour » du navigateur
  // restaure ainsi la vue d'où l'on vient (ex. Clients → Test & fictifs) au lieu de repartir à zéro.
  const { nav, active, onNav } = useStaffNav();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawView = searchParams.get('view') ?? 'accueil';
  const view: StaffView = STAFF_VIEWS.includes(rawView as StaffView) ? (rawView as StaffView) : 'accueil';
  // Vue Clients : `filter` = implantation, `cat` = catégorie ; « all » = pas de filtre. Les anciens liens
  // (`filter=test`, `filter=ponctuel`, `filter=a_categoriser`) restent compris comme une catégorie.
  const rawFilter = searchParams.get('filter') ?? ALL;
  const loc = LOCATION_KEYS.includes(rawFilter) ? rawFilter : ALL;
  const rawCat = searchParams.get('cat') ?? (CATEGORY_KEYS.includes(rawFilter) ? rawFilter : ALL);
  const cat = CATEGORY_KEYS.includes(rawCat) ? rawCat : ALL;
  const setView = (v: StaffView) =>
    setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('view', v); return p; });
  const goClients = (filter: string, category: string) =>
    setSearchParams((prev) => { const p = new URLSearchParams(prev); p.set('view', 'clients'); p.set('filter', filter); p.set('cat', category); return p; }, { replace: view === 'clients' });
  // Mois travaillé : le mois à produire (le mois précédent) par défaut, ou celui de l'adresse (`mois=2026-10`).
  const period = periodFromParam(searchParams.get('mois')) ?? productionPeriod();
  const setPeriod = (p: string) =>
    setSearchParams((prev) => { const n = new URLSearchParams(prev); if (p === productionPeriod()) n.delete('mois'); else n.set('mois', p.slice(0, 7)); return n; }, { replace: true });
  // Le « Retour » d'un dossier ramène ici, avec la vue, les filtres et le mois (voir AdminClientCockpit).
  useEffect(() => { sessionStorage.setItem('staff:lastList', `/${searchParams.toString() ? `?${searchParams.toString()}` : ''}`); }, [searchParams]);
  const [q, setQ] = useState('');
  const [newClientOpen, setNewClientOpen] = useState(false); // création d'un dossier : fenêtre sur le Portefeuille
  const [loading, setLoading] = useState(true);
  // Avancement du mois par dossier IA : pièces déposées, lecture faite, mois validé (pour l'étape suivante).
  const [filesByClient, setFilesByClient] = useState<Record<string, number>>({});
  const [readByClient, setReadByClient] = useState<Record<string, boolean>>({});
  const [validatedByClient, setValidatedByClient] = useState<Record<string, boolean>>({});
  const [checklistSlug, setChecklistSlug] = useState('ecommerce'); // vue Commercial : activité sélectionnée

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const [{ data: cl }, { data: co }, { data: dash }, { data: ps }, { data: sd }, { data: ad }, { data: act }, { data: fl }, { data: md }] = await Promise.all([
        supabase.from('clients' as any).select('id, name, currency, location, advisor_id, legacy_company_id, category, cadence, cadence_months, materiality:cost_params->materiality, activity_types:activity_type_id(name)').order('name'),
        supabase.from('companies').select('id, layout_type'),
        supabase.from('dashboards' as any).select('client_id, status').eq('is_current', true).eq('period', period),
        supabase.from('production_status' as any).select('client_id, status').eq('period', period),
        supabase.from('standardized_data' as any).select('client_id, missing_items, reliability:data->reliability, controls:data->controls, row_checks:data->meta->row_checks, validated:data->meta->validated').eq('is_current', true).eq('period', period),
        supabase.from('advisors' as any).select('id, name'),
        supabase.from('activity_log' as any).select('id, action, created_at, metadata, client_id, clients:client_id(name)').order('created_at', { ascending: false }).limit(8),
        supabase.from('files' as any).select('client_id').eq('period', period),
        // Notes de l'équipe sur les écarts du mois : elles comptent dans le score (verdict unique, C28).
        supabase.from('month_decisions_current' as any).select('client_id, period, scope, target, kind, value, note, status, seq, created_at').eq('period', `${period.slice(0, 7)}-01`).eq('scope', 'check'),
      ]);
      if (cancelled) return;
      setClients((cl as any[]) ?? []);
      const fmap: Record<string, number> = {}; for (const f of ((fl as any[]) ?? [])) fmap[f.client_id] = (fmap[f.client_id] ?? 0) + 1; setFilesByClient(fmap);
      const rd: Record<string, boolean> = {}; const vd: Record<string, boolean> = {};
      for (const x of ((sd as any[]) ?? [])) { rd[x.client_id] = true; if (x.validated === true) vd[x.client_id] = true; }
      setReadByClient(rd); setValidatedByClient(vd);
      const cmap: Record<string, string> = {}; for (const c of ((co as any[]) ?? [])) cmap[c.id] = c.layout_type; setLayoutByCompany(cmap);
      const smap: Record<string, string> = {}; for (const d of ((dash as any[]) ?? [])) smap[d.client_id] = d.status; setStatusByClient(smap);
      const psmap: Record<string, string> = {}; for (const p of ((ps as any[]) ?? [])) psmap[p.client_id] = p.status; setProdStatusByClient(psmap);
      const mmap: Record<string, number> = {}; for (const s of ((sd as any[]) ?? [])) mmap[s.client_id] = Array.isArray(s.missing_items) ? s.missing_items.length : 0; setMissingByClient(mmap);
      // Score du mois : le verdict unique, avec le seuil du dossier et les notes d'aujourd'hui (comme le Contrôle qualité).
      type ScoreClient = { id: string; currency?: string | null; materiality?: unknown };
      type ScoreMonth = { client_id: string; controls?: unknown; reliability?: unknown; row_checks?: unknown };
      const clientOf = new Map(((cl as unknown as ScoreClient[] | null) ?? []).map((c) => [c.id, c]));
      const rmap: Record<string, number> = {};
      for (const s of ((sd as unknown as ScoreMonth[] | null) ?? [])) {
        const c = clientOf.get(s.client_id);
        const review = reviewFrom(((md as unknown as MonthDecision[] | null) ?? []).filter((d) => d.client_id === s.client_id), period);
        const score = Array.isArray(s.controls)
          ? liveScore({ controls: s.controls, reliability: s.reliability ?? null, meta: { row_checks: s.row_checks === true } }, { review, pct: materialityPct({ materiality: c?.materiality }), currency: c?.currency ?? '' })
          : null;
        if (typeof score === 'number') rmap[s.client_id] = score;
      }
      setReliabilityByClient(rmap);
      const amap: Record<string, string> = {}; for (const a of ((ad as any[]) ?? [])) amap[a.id] = a.name; setAdvisorById(amap);
      setActivity((act as any[]) ?? []);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [period]);

  const openClient = (c: Client, step?: NextStep) => {
    if (c.legacy_company_id) { navigate(legacyDashboardRoute(layoutByCompany[c.legacy_company_id], c.legacy_company_id)); return; }
    const p = new URLSearchParams({ mois: period.slice(0, 7) });
    if (step) { p.set('tab', step.tab); if (step.step) p.set('step', step.step); }
    navigate(`/admin/clients/${c.id}?${p.toString()}`);
  };
  // Étape suivante d'un dossier IA pour le mois, dans l'ordre du fil de production du dossier.
  const nextStepFor = (c: Client): NextStep => {
    const st = statusByClient[c.id];
    if (st === 'publie') return { label: 'Rapport publié', tab: 'dashboard', done: true };
    if (st) return { label: 'Relire et publier le rapport', tab: 'dashboard' };
    if (validatedByClient[c.id]) return { label: 'Générer le rapport', tab: 'dashboard' };
    if (readByClient[c.id]) return { label: 'Vérifier et valider', tab: 'data', step: 'review' };
    if (filesByClient[c.id]) return { label: 'Lancer la lecture', tab: 'data', step: 'read' };
    return { label: 'Déposer les pièces', tab: 'data', step: 'pieces' };
  };
  // Reclassement affiché tout de suite, puis annulé (avec un message) si la base le refuse : un refus ne passe
  // plus inaperçu. `select` permet de détecter aussi une mise à jour filtrée par les droits (0 ligne touchée).
  const patchClient = async (clientId: string, patch: Record<string, string>, what: string) => {
    const before = clients.find((c) => c.id === clientId);
    setClients((cs) => cs.map((c) => (c.id === clientId ? { ...c, ...patch } : c)));
    const { data, error } = await supabase.from('clients' as any).update(patch).eq('id', clientId).select('id');
    if (error || !(data as any[])?.length) {
      if (before) setClients((cs) => cs.map((c) => (c.id === clientId ? before : c)));
      toast.error(`${what} non enregistrée${error ? ` : ${error.message}` : ' : ce dossier ne peut pas être modifié avec ton accès.'}`);
    }
  };
  const changeLocation = (clientId: string, location: string) => patchClient(clientId, { location }, 'Implantation');
  // Classement rapide d'un client « à catégoriser » (sort de l'inbox une fois classé).
  const changeCategory = (clientId: string, category: string) => patchClient(clientId, { category }, 'Catégorie');

  const monthNum = Number(period.slice(5, 7));
  const isProd = (c: Client) => categoryOf(c) === 'production';
  const locOf = (c: Client) => (LOCATION_KEYS.includes(c.location) ? c.location : 'dubai');
  const dueThisMonth = (c: Client) => isProd(c) && (c.cadence !== 'quarterly' || (c.cadence_months ?? []).includes(monthNum));
  const inLoc = (c: Client, key: string) => key === ALL || locOf(c) === key;
  const inCat = (c: Client, key: string) => key === ALL || categoryOf(c) === key;
  // Compteurs croisés : un onglet d'implantation compte les dossiers de la catégorie choisie, et inversement.
  const countLoc = (key: string) => clients.filter((c) => inLoc(c, key) && inCat(c, cat)).length;
  const countCat = (key: string) => clients.filter((c) => inLoc(c, loc) && inCat(c, key)).length;
  const prodInLoc = (key: string) => clients.filter((c) => isProd(c) && locOf(c) === key).length;
  const group = useMemo(
    () => clients.filter((c) => inLoc(c, loc) && inCat(c, cat) && c.name.toLowerCase().includes(q.toLowerCase())),
    [clients, loc, cat, q], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const prodCount = clients.filter(isProd).length;
  const testCount = clients.filter((c) => c.category === 'test').length;
  const ponctCount = clients.filter((c) => c.category === 'ponctuel').length;
  const toClassifyCount = clients.filter((c) => c.category === 'a_categoriser').length;

  // Production mensuelle = clients IA, en production, dus ce mois (mensuels + trimestriels du mois).
  const statusFor = (c: Client) => (c.legacy_company_id ? (prodStatusByClient[c.id] ?? 'a_produire') : (statusByClient[c.id] ?? 'a_produire'));
  const dueProd = clients.filter(dueThisMonth);
  const publishedCount = dueProd.filter((c) => statusFor(c) === 'publie').length;
  const missingClients = dueProd.filter((c) => (missingByClient[c.id] ?? 0) > 0).length;
  const todo = dueProd
    .filter((c) => statusFor(c) !== 'publie')
    .sort((a, b) => PROD_ORDER.indexOf(statusFor(a)) - PROD_ORDER.indexOf(statusFor(b)))
    .slice(0, 6);

  const setLegacyStatus = async (clientId: string, status: string) => {
    // Statut suivi à la main pour le mois affiché.
    const before = prodStatusByClient[clientId];
    setProdStatusByClient((m) => ({ ...m, [clientId]: status }));
    const { data: { user } } = await supabase.auth.getUser();
    const { error } = await supabase.from('production_status' as any).upsert(
      { client_id: clientId, period, status, updated_by: user?.id ?? null, updated_at: new Date().toISOString() },
      { onConflict: 'client_id,period' },
    );
    if (error) {
      setProdStatusByClient((m) => ({ ...m, [clientId]: before }));
      toast.error(`Statut non enregistré : ${error.message}`);
    }
  };

  const prodCounts = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of dueProd) { const s = statusFor(c); m[s] = (m[s] ?? 0) + 1; }
    return m;
  }, [clients, statusByClient, prodStatusByClient]);

  const prodRows = useMemo(() => {
    return dueProd
      .filter((c) => c.name.toLowerCase().includes(q.toLowerCase()))
      .map((c) => ({ c, legacy: !!c.legacy_company_id, status: statusFor(c), missing: missingByClient[c.id] ?? 0, advisor: c.advisor_id ? advisorById[c.advisor_id] : null }))
      .sort((a, b) => PROD_ORDER.indexOf(a.status) - PROD_ORDER.indexOf(b.status));
  }, [clients, statusByClient, prodStatusByClient, missingByClient, advisorById, q]);

  const pill = (s: string) => <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${STATUS_STYLE[s] ?? 'bg-muted text-muted-foreground'}`}>{statusLabel(s)}</span>;
  const legacyTag = <span className="ml-2 text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-warn/15 text-warn align-middle">legacy</span>;
  const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  const searchBox = (
    <div className="relative">
      <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filtrer…" className="h-10 w-full sm:w-60 rounded-xl border bg-card pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/25 transition" />
    </div>
  );
  const pct = dueProd.length ? Math.round((publishedCount / dueProd.length) * 100) : 0;

  return (
    <AppShell nav={nav} active={active} onNav={onNav}>
        <PageFade id={view} className="space-y-5 min-w-0">
          {/* ───────── ACCUEIL ───────── */}
          {view === 'accueil' && (
            <Stagger className="space-y-5">
              <Item>
                <section className="brand-panel p-6 sm:p-8">
                  <div className="relative z-[1]">
                    <div className="flex flex-wrap items-end justify-between gap-4">
                      <div>
                        <div className="text-[10.5px] tracking-[0.12em] uppercase text-white/50 font-mono">{period === productionPeriod() ? 'Mois à produire' : 'Mois affiché'}</div>
                        <div className="flex items-center gap-3 mt-1">
                          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight capitalize">{periodLabel(period)}</h1>
                          <MonthSwitch period={period} onChange={setPeriod} dark />
                        </div>
                      </div>
                      <button onClick={() => setView('production')} className="inline-flex items-center gap-1.5 text-sm font-medium px-3.5 py-2 rounded-full bg-white/10 ring-1 ring-white/15 hover:bg-white/15 transition">
                        Suivre la production <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="mt-7 grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-6">
                      {[
                        { label: 'Clients', v: clients.length, sub: `${prodCount} en prod · ${testCount} test · ${ponctCount} ponctuel${toClassifyCount ? ` · ${toClassifyCount} à classer` : ''}` },
                        { label: 'À produire', v: dueProd.length, sub: 'dossiers en production dus ce mois' },
                        { label: 'Publiés', v: publishedCount, sub: `sur ${dueProd.length} · ${pct} %` },
                        { label: 'Pièces manquantes', v: missingClients, sub: 'clients concernés' },
                      ].map((k) => (
                        <div key={k.label}>
                          <div className="text-white/60 text-xs">{k.label}</div>
                          <CountUp value={k.v} format={(x) => Math.round(x).toLocaleString('fr-FR')} className="num block text-4xl font-semibold mt-1" />
                          <div className="text-white/50 text-xs mt-1">{k.sub}</div>
                        </div>
                      ))}
                    </div>
                    <div className="mt-6">
                      <div className="flex justify-between text-xs text-white/60 mb-1.5"><span>Avancement de la production</span><span className="font-mono">{publishedCount}/{dueProd.length}</span></div>
                      <div className="h-2 rounded-full bg-white/10 overflow-hidden"><GrowBar pct={pct} className="h-full rounded-full bg-[hsl(var(--accent))]" /></div>
                    </div>
                  </div>
                </section>
              </Item>

              <div className="grid grid-cols-1 2xl:grid-cols-3 gap-5 items-start">
              <div className="2xl:col-span-2 space-y-5 min-w-0">
              {todo.length > 0 && (
                <Item>
                  <section className="surface p-5 sm:p-6">
                    <div className="flex items-center justify-between mb-3">
                      <div><span className="eyebrow">Priorités</span><h2 className="font-semibold mt-0.5">À traiter en priorité</h2></div>
                      <button onClick={() => setView('production')} className="text-xs text-primary hover:underline">Toute la production</button>
                    </div>
                    <ul className="divide-y">
                      {todo.map((c) => (
                        <li key={c.id}>
                          <button onClick={() => openClient(c, c.legacy_company_id ? undefined : nextStepFor(c))} className="w-full flex items-center justify-between gap-3 py-2.5 text-sm group">
                            <span className="flex items-center gap-3 min-w-0">
                              <span className="h-8 w-8 shrink-0 rounded-lg bg-muted grid place-items-center text-[11px] font-semibold text-primary">{initials(c.name)}</span>
                              <span className="font-medium truncate">{c.name}{c.legacy_company_id && legacyTag}</span>
                            </span>
                            <span className="flex items-center gap-2 shrink-0">{pill(statusFor(c))}<ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-foreground group-hover:translate-x-0.5 transition" /></span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                </Item>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <Item>
                  <section className="surface p-5 sm:p-6 h-full">
                    <div className="flex items-center justify-between mb-4">
                      <div><span className="eyebrow">Production</span><h2 className="font-semibold mt-0.5">Où en est le mois</h2></div>
                      <button onClick={() => setView('production')} className="text-xs text-primary hover:underline">Voir le détail</button>
                    </div>
                    {Object.keys(prodCounts).length === 0 ? <p className="text-sm text-muted-foreground">{loading ? 'Chargement…' : 'Aucun dossier à produire ce mois.'}</p> : (
                      <div className="space-y-3">
                        {PROD_ORDER.filter((s) => prodCounts[s]).map((s, i) => (
                          <div key={s}>
                            <div className="flex items-center justify-between text-sm mb-1">{pill(s)}<span className="num text-muted-foreground">{prodCounts[s]}</span></div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden"><GrowBar pct={(prodCounts[s] / Math.max(dueProd.length, 1)) * 100} delay={i * 0.06} className="h-full rounded-full bg-primary" /></div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </Item>
                <Item>
                  <section className="surface p-5 sm:p-6 h-full">
                    <span className="eyebrow">Implantations</span><h2 className="font-semibold mt-0.5 mb-4">Répartition des clients en production</h2>
                    <div className="space-y-3">
                      {LOCATIONS.map((l, i) => {
                        const n = prodInLoc(l.key); const w = prodCount ? (n / prodCount) * 100 : 0;
                        return (
                          <button key={l.key} onClick={() => goClients(l.key, 'production')} className="w-full text-left group">
                            <div className="flex justify-between text-sm mb-1"><span>{l.flag} {l.label}</span><span className="num text-muted-foreground">{n}</span></div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden"><GrowBar pct={w > 0 ? Math.max(w, 2) : 0} delay={i * 0.06} className="h-full rounded-full bg-primary group-hover:bg-[hsl(var(--accent))] transition-colors" /></div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                </Item>
              </div>
              </div>

              <Item>
                <section className="surface p-5 sm:p-6">
                  <span className="eyebrow">Fil d'activité</span><h2 className="font-semibold mt-0.5 mb-4">Activité récente</h2>
                  {activity.length === 0 ? <p className="text-sm text-muted-foreground">Aucune activité récente.</p> : (
                    <ol className="relative border-l pl-5 space-y-4">
                      {activity.map((a) => (
                        <li key={a.id} className="text-sm">
                          <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-primary ring-4 ring-background" />
                          <div>{labelAct(a)}{a.clients?.name && <span className="text-muted-foreground"> · {a.clients.name}</span>}</div>
                          <div className="text-xs text-muted-foreground font-mono mt-0.5">{new Date(a.created_at).toLocaleString('fr-FR')}</div>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </Item>
              </div>
            </Stagger>
          )}

          {/* ───────── PRODUCTION ───────── */}
          {view === 'production' && (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <span className="eyebrow">{period === productionPeriod() ? 'Mois à produire' : 'Production du mois'}</span>
                  <div className="flex items-center gap-3 mt-1">
                    <h1 className="text-2xl font-semibold tracking-tight capitalize">{periodLabel(period)}</h1>
                    <MonthSwitch period={period} onChange={setPeriod} />
                  </div>
                  <p className="text-sm text-muted-foreground">Chaque dossier avec son étape suivante : le bouton y mène directement.</p>
                </div>
                {searchBox}
              </div>
              {prodRows.length === 0 ? (
                <div className="text-center py-16 border border-dashed rounded-2xl"><ClipboardList className="w-10 h-10 text-muted-foreground mx-auto mb-3" /><p className="text-muted-foreground text-sm">{loading ? 'Chargement…' : 'Aucun dossier à produire ce mois.'}</p></div>
              ) : (
                <div className="surface overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead><tr className="text-left border-b bg-muted/40">
                        <th className="px-4 py-2.5 eyebrow font-normal">Client</th><th className="px-4 py-2.5 eyebrow font-normal hidden sm:table-cell">Activité</th>
                        <th className="px-4 py-2.5 eyebrow font-normal hidden md:table-cell">Conseiller</th><th className="px-4 py-2.5 eyebrow font-normal">Statut</th>
                        <th className="px-4 py-2.5 eyebrow font-normal text-center">Pièces · fiabilité</th><th className="px-4 py-2.5 eyebrow font-normal text-right">Étape suivante</th>
                      </tr></thead>
                      <tbody>
                        {prodRows.map(({ c, legacy, status, missing, advisor }) => (
                          <tr key={c.id} className="border-b last:border-0 hover:bg-muted/40 transition-colors">
                            <td className="px-4 py-3 font-medium">
                              <span className="flex items-center gap-3"><span className="h-8 w-8 shrink-0 rounded-lg bg-muted grid place-items-center text-[11px] font-semibold text-primary">{initials(c.name)}</span><span>{c.name}{legacy && legacyTag}</span></span>
                            </td>
                            <td className="px-4 py-3 hidden sm:table-cell text-muted-foreground">{c.activity_types?.name ?? (legacy ? 'Sur-mesure' : '—')}</td>
                            <td className="px-4 py-3 hidden md:table-cell text-muted-foreground">{advisor ?? '—'}</td>
                            <td className="px-4 py-3">
                              {legacy
                                ? <select value={status} onChange={(e) => setLegacyStatus(c.id, e.target.value)} className="text-xs h-8 rounded-lg border bg-background px-2 outline-none">
                                    {LEGACY_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                                  </select>
                                : pill(status)}
                            </td>
                            <td className="px-4 py-3 text-center whitespace-nowrap">{missing > 0 ? <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-warn/15 text-warn">{missing}</span> : <span className="text-muted-foreground">—</span>}
                              {reliabilityByClient[c.id] != null && (
                                <span className={`ml-1.5 text-[11px] px-1.5 py-0.5 rounded border font-mono ${reliabilityTone(reliabilityByClient[c.id])}`} title="Indice de fiabilité du mois (cible ≥ 90 avant envoi)">{reliabilityByClient[c.id]}/100</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {legacy
                                ? <button onClick={() => openClient(c)} className="text-xs text-primary inline-flex items-center gap-0.5 hover:underline">Ouvrir <ChevronRight className="w-3 h-3" /></button>
                                : (() => { const n = nextStepFor(c); return n.done
                                    ? <button onClick={() => openClient(c, n)} className="text-xs text-muted-foreground inline-flex items-center gap-0.5 hover:underline">{n.label} <ChevronRight className="w-3 h-3" /></button>
                                    : <Button size="sm" className="h-8 rounded-lg text-xs" onClick={() => openClient(c, n)}>{n.label} <ChevronRight className="w-3.5 h-3.5 ml-0.5" /></Button>; })()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}

          {/* ───────── CLIENTS ───────── */}
          {view === 'clients' && (
            <>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <span className="eyebrow">Clients</span>
                  <h1 className="text-2xl font-semibold tracking-tight mt-1">Portefeuille</h1>
                  <p className="text-sm text-muted-foreground">{group.length} dossier{group.length > 1 ? 's' : ''} affiché{group.length > 1 ? 's' : ''} sur {clients.length}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {searchBox}
                  {seesAllClients && <Button className="h-10 rounded-xl" onClick={() => setNewClientOpen(true)}><Plus className="w-4 h-4 mr-1.5" /> Nouveau client</Button>}
                </div>
              </div>

              {/* Deux filtres indépendants : où est le dossier, et ce qu'il est. */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <div className="inline-flex max-w-full overflow-x-auto no-scrollbar rounded-lg border bg-card p-0.5" role="group" aria-label="Implantation">
                  {[{ key: ALL, label: 'Toutes', flag: '' }, ...LOCATIONS].map((l) => (
                    <button key={l.key} onClick={() => goClients(l.key, cat)} aria-pressed={loc === l.key}
                      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 h-8 text-sm transition ${loc === l.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
                      {l.flag && <span className="text-base leading-none">{l.flag}</span>} {l.label}
                      <span className={`num text-[11px] ${loc === l.key ? 'opacity-80' : ''}`}>{countLoc(l.key)}</span>
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Catégorie">
                  {[{ key: ALL, label: 'Toutes catégories' }, ...CLIENT_CATEGORIES].map((c) => {
                    const n = countCat(c.key);
                    const warn = c.key === 'a_categoriser' && n > 0 && cat !== c.key;
                    return (
                      <button key={c.key} onClick={() => goClients(loc, c.key)} aria-pressed={cat === c.key}
                        className={`whitespace-nowrap rounded-full border px-3 py-1 text-[13px] transition ${cat === c.key ? 'border-primary bg-primary text-primary-foreground' : warn ? 'border-warn/40 bg-warn/[0.07] text-warn hover:bg-warn/15' : 'bg-card hover:bg-muted'}`}>
                        {c.label} <span className={`ml-1 num ${cat === c.key ? 'opacity-80' : warn ? '' : 'text-muted-foreground'}`}>{n}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {loading ? (
                <div className="space-y-2">{[1, 2, 3, 4, 5, 6].map((i) => <Shimmer key={i} className="h-14 rounded-xl" />)}</div>
              ) : group.length === 0 ? (
                <div className="text-center py-16 border border-dashed rounded-2xl"><Building2 className="w-10 h-10 text-muted-foreground mx-auto mb-3" /><p className="text-muted-foreground text-sm">{q ? 'Aucun client ne correspond.' : 'Aucun dossier pour ces filtres.'}</p></div>
              ) : (
                <>
                  {/* Ordinateur : un tableau, une ligne par dossier */}
                  <div className="surface overflow-hidden hidden md:block">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead><tr className="text-left border-b bg-muted/40">
                          <th className="px-4 py-2.5 eyebrow font-normal">Client</th>
                          <th className="px-4 py-2.5 eyebrow font-normal">Implantation</th>
                          <th className="px-4 py-2.5 eyebrow font-normal">Catégorie</th>
                          <th className="px-4 py-2.5 eyebrow font-normal hidden lg:table-cell">Modèle</th>
                          <th className="px-4 py-2.5 eyebrow font-normal hidden xl:table-cell">Conseiller</th>
                          <th className="px-4 py-2.5 eyebrow font-normal">Mois en cours</th>
                          <th className="px-4 py-2.5"></th>
                        </tr></thead>
                        <tbody>
                          {group.map((c) => {
                            const legacy = !!c.legacy_company_id;
                            const category = categoryOf(c);
                            return (
                              <tr key={c.id} className="border-b last:border-0 hover:bg-muted/40 transition-colors">
                                <td className="px-4 py-2.5">
                                  <button onClick={() => openClient(c)} className="flex items-center gap-3 text-left min-w-0 group">
                                    <span className="h-9 w-9 shrink-0 rounded-lg bg-primary text-primary-foreground grid place-items-center text-[11px] font-semibold">{initials(c.name)}</span>
                                    <span className="min-w-0">
                                      <span className="block font-medium truncate group-hover:text-primary transition-colors">{c.name}</span>
                                      <span className="block text-xs text-muted-foreground truncate">{c.activity_types?.name ?? (legacy ? 'Rapport sur mesure' : 'Activité non définie')} · {c.currency || 'devise à choisir'}{c.cadence === 'quarterly' ? ' · Trimestriel' : ''}</span>
                                    </span>
                                  </button>
                                </td>
                                <td className="px-4 py-2.5">
                                  <select value={locOf(c)} onChange={(e) => changeLocation(c.id, e.target.value)} aria-label={`Implantation de ${c.name}`} className="text-xs h-8 rounded-lg border bg-background px-2 outline-none">
                                    {LOCATIONS.map((l) => <option key={l.key} value={l.key}>{l.flag} {l.label}</option>)}
                                  </select>
                                </td>
                                <td className="px-4 py-2.5">
                                  <select value={category} onChange={(e) => changeCategory(c.id, e.target.value)} aria-label={`Catégorie de ${c.name}`}
                                    className={`text-xs h-8 rounded-lg border border-transparent px-2 font-medium outline-none ${CLIENT_CATEGORIES.find((x) => x.key === category)?.tone ?? ''}`}>
                                    {CLIENT_CATEGORIES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                                  </select>
                                </td>
                                <td className="px-4 py-2.5 hidden lg:table-cell">
                                  <span className={`text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded font-mono ${legacy ? 'bg-warn/15 text-warn' : 'bg-primary/10 text-primary'}`}>{legacy ? 'Legacy' : 'IA'}</span>
                                </td>
                                <td className="px-4 py-2.5 hidden xl:table-cell text-muted-foreground whitespace-nowrap">{(c.advisor_id && advisorById[c.advisor_id]) || '—'}</td>
                                <td className="px-4 py-2.5 whitespace-nowrap">{dueThisMonth(c) ? pill(statusFor(c)) : <span className="text-xs text-muted-foreground">{isProd(c) ? 'Pas ce mois' : '—'}</span>}</td>
                                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                  <button onClick={() => navigate(`/admin/clients/${c.id}?tab=settings`)} title="Réglages" aria-label={`Réglages de ${c.name}`} className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted align-middle"><Settings className="w-3.5 h-3.5" /></button>
                                  <button onClick={() => openClient(c)} className="ml-1 text-xs text-primary inline-flex items-center gap-0.5 hover:underline align-middle">Ouvrir <ChevronRight className="w-3 h-3" /></button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Téléphone : une carte par dossier */}
                  <div className="md:hidden space-y-2.5">
                    {group.map((c) => {
                      const legacy = !!c.legacy_company_id;
                      const category = categoryOf(c);
                      return (
                        <div key={c.id} className="surface p-3.5">
                          <button onClick={() => openClient(c)} className="text-left w-full flex items-start gap-3">
                            <span className="h-10 w-10 shrink-0 rounded-xl bg-primary text-primary-foreground grid place-items-center text-xs font-semibold">{initials(c.name)}</span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-start justify-between gap-2">
                                <span className="font-semibold truncate">{c.name}</span>
                                <span className={`shrink-0 text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded font-mono ${legacy ? 'bg-warn/15 text-warn' : 'bg-primary/10 text-primary'}`}>{legacy ? 'Legacy' : 'IA'}</span>
                              </span>
                              <span className="block text-xs text-muted-foreground mt-0.5 truncate">{c.activity_types?.name ?? (legacy ? 'Rapport sur mesure' : 'Activité non définie')} · {c.currency || 'devise à choisir'}{c.cadence === 'quarterly' ? ' · Trimestriel' : ''}</span>
                              {dueThisMonth(c) && <span className="mt-2 inline-block">{pill(statusFor(c))}</span>}
                            </span>
                          </button>
                          <div className="mt-3 flex flex-wrap items-center gap-1.5">
                            <select value={locOf(c)} onChange={(e) => changeLocation(c.id, e.target.value)} aria-label={`Implantation de ${c.name}`} className="text-xs h-8 rounded-lg border bg-background px-2 outline-none">
                              {LOCATIONS.map((l) => <option key={l.key} value={l.key}>{l.flag} {l.label}</option>)}
                            </select>
                            <select value={category} onChange={(e) => changeCategory(c.id, e.target.value)} aria-label={`Catégorie de ${c.name}`}
                              className={`text-xs h-8 rounded-lg border border-transparent px-2 font-medium outline-none ${CLIENT_CATEGORIES.find((x) => x.key === category)?.tone ?? ''}`}>
                              {CLIENT_CATEGORIES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                            </select>
                            <button onClick={() => navigate(`/admin/clients/${c.id}?tab=settings`)} title="Réglages" aria-label={`Réglages de ${c.name}`} className="ml-auto p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted"><Settings className="w-3.5 h-3.5" /></button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}

          {/* ───────── CALLS CLIENTS : transcriptions reçues, à classer, analysées (phase 57) ───────── */}
          {view === 'calls' && <CallsInbox />}

          {/* ───────── COMMERCIAL : suivi des leads (rendez-vous cal.com, envois de documents, ajouts manuels) ───────── */}
          {view === 'commercial' && <LeadPipelineContainer />}

          {/* ───────── PROSPECTION : restaurants contactés à froid, fiches à valider et demandes à traiter (phase 93) ───────── */}
          {view === 'prospection' && <ProspectionPanel />}

          {/* ───────── PUBLICITÉS : campagnes Meta « dashboard » et leads qu'elles ont amenés (phase 56) ───────── */}
          {view === 'publicites' && <AdsPanel />}

          {/* ───────── SÉQUENCES DE MAILS : mails automatiques aux leads, par Brevo (phase 73) ───────── */}
          {view === 'sequences' && <SequencesPanel />}

          {/* ───────── CHECKLISTS DOCUMENTS ───────── */}
          {view === 'checklists' && (
            <>
              <div>
                <span className="eyebrow">Commercial</span>
                <h1 className="text-2xl font-semibold tracking-tight mt-1">Checklists documents</h1>
                <p className="text-sm text-muted-foreground">Ce qu'il faut demander au prospect, par activité. Copie-colle pour l'envoyer.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(DOC_CHECKLIST).map(([slug, c]) => (
                  <button key={slug} onClick={() => setChecklistSlug(slug)}
                    className={`px-3.5 py-1.5 rounded-full text-sm border transition ${checklistSlug === slug ? 'bg-primary text-primary-foreground border-primary' : 'bg-card hover:bg-muted'}`}>
                    {c.label}
                  </button>
                ))}
              </div>
              <div className="surface p-5 sm:p-6 max-w-4xl">
                <DocChecklistPanel activitySlug={checklistSlug} />
              </div>
            </>
          )}
        </PageFade>
      <NewClientDialog open={newClientOpen} onOpenChange={setNewClientOpen} />
    </AppShell>
  );
}
