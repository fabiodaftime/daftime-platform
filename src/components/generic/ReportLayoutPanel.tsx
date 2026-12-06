// MISE EN PAGE DU RAPPORT — pages, blocs et titres modifiables à la main, sans IA.
// À l'écran : les pages du rapport en onglets (comme dans le rapport), UNE page ouverte à la fois, ses blocs en liste.
// Le rapport s'affiche à côté (cockpit) : la page ouverte ici est celle montrée dans l'aperçu (`onPage`).
// « Appliquer à ce mois » refait le rapport tout de suite (mêmes chiffres, même thème). « Garder pour les mois suivants »
// enregistre le modèle du dossier : chaque génération le reprend, et les nouvelles données s'y ajoutent seules.
// Aucun chiffre n'est saisi ici : le modèle ne décrit que la structure (règles dans _shared/reportModel.ts).
// LES 3 POINTS DU MOIS se relisent et se réécrivent dans leur bloc (page 1, ouvert à l'arrivée) : ce bloc ne se retire
// pas du rapport et ne change pas de page. Leur texte s'enregistre à part de la mise en page (il ne vaut que pour ce mois).
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { Button } from '@/components/ui/button';
import { PointsEditor, pointsDirty, type Point } from '@/components/generic/PointsEditor';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Loader2, Pencil, Plus, RotateCcw, Trash2, Undo2, X } from 'lucide-react';
import {
  ADDABLE, BLOCK_LABELS, WIDTHS, blockLabel, customCheck, modelFromPlan, newBlock, planPages, unusedStandard,
  type BlockWidth, type ModelPage, type ModelWidget,
} from '../../../supabase/functions/_shared/reportModel';

type Opt = { id: string; label: string };
type Row = { id?: string; label?: string; value?: unknown };
/** Ce que l'éditeur lit dans le rapport du mois (structure seulement, plus les libellés des indicateurs). */
type ReportData = {
  plan?: { pages?: unknown }; standard_plan?: { pages?: unknown }; sections?: { rows?: Row[] }[];
  history?: { labels?: Record<string, string> }; breakdowns?: Record<string, { label?: string }>;
  model?: { added?: { page: string; label: string }[] } | null;
  points?: { text?: string; tone?: string }[] | null; points_manual?: boolean;
};
type AddForm = { pick: string; title: string; metrics: string[]; breakdown: string; text: string };

const field = 'h-9 w-full rounded-md border bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';
const widthLabel = (w: ModelWidget) => (w.width ? WIDTHS.find((x) => x.value === w.width)?.label.toLowerCase() ?? null : null);
const isPoints = (w?: ModelWidget) => w?.type === 'points';
const pointsAt = (p?: ModelPage) => { const i = p ? p.widgets.findIndex(isPoints) : -1; return i >= 0 ? i : null; };
const idsOf = (w: ModelWidget): string[] | null => (Array.isArray(w.items) ? w.items.map((i) => i.metric) : Array.isArray(w.metrics) ? w.metrics : null);

function IconBtn({ title, onClick, disabled, children, danger }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode; danger?: boolean }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} disabled={disabled}
      className={`grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-muted disabled:opacity-30 disabled:hover:bg-transparent ${danger ? 'hover:text-destructive' : 'hover:text-foreground'}`}>
      {children}
    </button>
  );
}

/** Choix d'indicateurs : ceux retenus en tête (dans l'ordre), les autres à cocher, avec une recherche. */
function MetricPicker({ options, value, onChange, max }: { options: Opt[]; value: string[]; onChange: (v: string[]) => void; max?: number }) {
  const [q, setQ] = useState('');
  const label = (id: string) => options.find((o) => o.id === id)?.label ?? id;
  const rest = options.filter((o) => !value.includes(o.id) && (!q.trim() || o.label.toLowerCase().includes(q.trim().toLowerCase())));
  const full = max != null && value.length >= max;
  return (
    <div className="space-y-1.5">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {value.map((id) => (
            <button key={id} type="button" onClick={() => onChange(value.filter((x) => x !== id))} title="Retirer cet indicateur"
              className="inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-[11px] hover:border-destructive/40">
              {label(id)}<X className="h-3 w-3" />
            </button>
          ))}
        </div>
      )}
      <input className={field} placeholder={full ? `Maximum atteint (${max})` : 'Chercher un indicateur à ajouter…'} value={q} onChange={(e) => setQ(e.target.value)} disabled={full} aria-label="Chercher un indicateur" />
      {!full && (
        <div className="max-h-36 overflow-y-auto rounded border bg-background">
          {rest.length === 0 && <p className="px-2 py-1.5 text-[11px] text-muted-foreground">Aucun autre indicateur.</p>}
          {rest.slice(0, 60).map((o) => (
            <button key={o.id} type="button" onClick={() => onChange([...value, o.id])} className="block w-full truncate px-2 py-1 text-left text-xs hover:bg-muted">{o.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function ReportLayoutPanel({ clientId, dash, onSaved, onPage }: {
  clientId: string; dash: { id: string; data_json?: unknown }; onSaved: (d: unknown) => void;
  /** Page ouverte dans l'éditeur (son titre dans le rapport affiché à côté), pour que l'aperçu la montre. */
  onPage?: (title: string | null) => void;
}) {
  const dj = (dash.data_json ?? {}) as ReportData;
  const planSig = JSON.stringify(planPages(dj.plan?.pages));
  const [pages, setPages] = useState<ModelPage[]>(() => planPages(dj.plan?.pages));
  const [model, setModel] = useState<{ updated_at: string | null } | null>(null);
  const [missingTable, setMissingTable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'apply' | 'keep' | 'reset' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Bloc de la page ouverte en cours de modification. À l'arrivée : les 3 points du mois (page 1), à relire avant l'envoi.
  const [edit, setEdit] = useState<number | null>(() => pointsAt(planPages(dj.plan?.pages)[0]));
  const [add, setAdd] = useState<AddForm | null>(null);
  const [sel, setSel] = useState(0);
  const [ptsDraft, setPtsDraft] = useState<Point[] | null>(null); // texte des 3 points en cours (null : celui du rapport)
  const ptsOpen = useRef(true); const selRef = useRef(0);
  // À l'arrivée sur la vue, la colonne qui défile (celle du cockpit) est amenée sur le bloc des 3 points : c'est la
  // première chose à relire, et les onglets de pages au-dessus le poussaient sous le bas de l'écran. Sans colonne qui
  // défile (écran étroit, blocs empilés), rien ne bouge.
  const ptsRow = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      // La colonne qui défile est celle que le cockpit désigne (`data-scroll-col`) ; elle ne défile que sur écran large.
      const el = ptsRow.current; const sc = el?.closest<HTMLElement>('[data-scroll-col]');
      if (el && sc && sc.scrollHeight > sc.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY)) sc.scrollTop += el.getBoundingClientRect().top - sc.getBoundingClientRect().top - 8;
    });
    return () => cancelAnimationFrame(raf);
  }, []);
  // Les points du rapport ont changé (autre mois, régénération, enregistrement) : le texte en cours ne vaut plus. Une
  // application de la mise en page crée une nouvelle version sans toucher aux points : le texte en cours est gardé.
  const ptsSig = JSON.stringify(dj.points ?? []);
  useEffect(() => { setPtsDraft(null); }, [ptsSig]);

  // Le rapport a changé (régénération, assistant, application) : on repart de sa mise en page. Les 3 points restent ouverts s'ils l'étaient.
  useEffect(() => {
    const ps = JSON.parse(planSig) as ModelPage[];
    setPages(ps); setAdd(null);
    setEdit(ptsOpen.current ? pointsAt(ps[Math.min(selRef.current, Math.max(0, ps.length - 1))]) : null);
  }, [planSig]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      const { data, error } = await supabase.from('client_report_models' as never).select('updated_at').eq('client_id', clientId).maybeSingle();
      if (!alive) return;
      if (error) { if (/client_report_models|schema cache|does not exist/i.test(error.message)) setMissingTable(true); else setErr(error.message); }
      setModel(data ? { updated_at: (data as { updated_at?: string }).updated_at ?? null } : null);
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [clientId]);

  // Structure standard du mois (avant tout modèle ou retouche) : c'est elle qui dit ce qui est « personnalisé ».
  const standard = useMemo(() => dj.standard_plan?.pages ?? dj.plan?.pages ?? [], [dj.standard_plan, dj.plan]);
  const isCustom = useMemo(() => customCheck(standard), [standard]);
  const labels = useMemo(() => {
    const l: Record<string, string> = {};
    for (const s of dj.sections ?? []) for (const r of s.rows ?? []) if (r?.id && r?.label) l[r.id] = r.label;
    Object.assign(l, dj.history?.labels ?? {});
    for (const [k, v] of Object.entries(dj.breakdowns ?? {})) l[k] = v?.label ?? k;
    return l;
  }, [dj.sections, dj.history, dj.breakdowns]);
  const metricOpts = useMemo<Opt[]>(() => {
    const seen = new Set<string>(); const out: Opt[] = [];
    for (const s of dj.sections ?? []) for (const r of s.rows ?? []) if (r?.id && typeof r.value === 'number' && !seen.has(r.id)) { seen.add(r.id); out.push({ id: r.id, label: r.label ?? r.id }); }
    for (const [id, label] of Object.entries(dj.history?.labels ?? {})) if (!seen.has(id)) { seen.add(id); out.push({ id, label }); }
    return out;
  }, [dj.sections, dj.history]);
  const breakdownOpts = useMemo<Opt[]>(() => Object.entries(dj.breakdowns ?? {}).map(([id, v]) => ({ id, label: v?.label ?? id })), [dj.breakdowns]);
  const unused = useMemo(() => unusedStandard(pages, standard), [pages, standard]);

  const dirty = JSON.stringify(planPages(pages)) !== planSig;
  const blocks = pages.reduce((n, p) => n + p.widgets.length, 0);
  const upd = (fn: (ps: ModelPage[]) => void) => { setMsg(null); setErr(null); setPages((cur) => { const next = cur.map((p) => ({ ...p, widgets: p.widgets.map((w) => ({ ...w })) })); fn(next); return next; }); };
  const swap = <T,>(a: T[], i: number, j: number) => { if (j >= 0 && j < a.length) [a[i], a[j]] = [a[j], a[i]]; };

  const pi = Math.min(sel, Math.max(0, pages.length - 1));
  const page: ModelPage | undefined = pages[pi];
  selRef.current = pi; ptsOpen.current = edit != null && isPoints(page?.widgets[edit]);
  const hasPoints = pages.some((p) => p.widgets.some(isPoints));
  const ptsDirty = pointsDirty(dj, ptsDraft);
  const open = (i: number) => { setSel(i); setEdit(null); setAdd(null); };
  const movePage = (d: number) => { if (pi + d < 0 || pi + d >= pages.length) return; upd((ps) => swap(ps, pi, pi + d)); open(pi + d); };
  const removePage = () => { upd((ps) => { ps.splice(pi, 1); }); open(Math.max(0, pi - 1)); };
  const addPage = () => { upd((ps) => { ps.push({ title: 'Nouvelle page', widgets: [] }); }); open(pages.length); };
  const moveBlock = (wi: number, d: number) => { setEdit(null); upd((ps) => swap(ps[pi].widgets, wi, wi + d)); };
  const sendBlock = (wi: number, to: number) => { setEdit(null); upd((ps) => { const [w] = ps[pi].widgets.splice(wi, 1); ps[to].widgets.push(w); }); };
  const patchBlock = (wi: number, patch: Partial<ModelWidget>) => upd((ps) => {
    const w = { ...ps[pi].widgets[wi], ...patch };
    if (!String(w.title ?? '').trim()) delete w.title;
    ps[pi].widgets[wi] = w;
  });
  const setIds = (wi: number, ids: string[]) => {
    const w = pages[pi].widgets[wi];
    patchBlock(wi, Array.isArray(w.items) ? { items: ids.map((metric) => ({ metric })) } : { metrics: ids });
  };

  const openAdd = () => { setEdit(null); setAdd({ pick: unused.length ? 'std:0' : `new:${ADDABLE[0].type}`, title: '', metrics: [], breakdown: breakdownOpts[0]?.id ?? '', text: '' }); };
  const addable = add?.pick.startsWith('new:') ? ADDABLE.find((a) => a.type === add.pick.slice(4)) : undefined;
  const pending: ModelWidget | null = !add ? null
    : add.pick.startsWith('std:') ? unused[Number(add.pick.slice(4))]?.widget ?? null
    : newBlock(add.pick.slice(4), { title: add.title, metrics: add.metrics, breakdown: add.breakdown, text: add.text });
  const confirmAdd = () => { if (!add || !pending) return; upd((ps) => { ps[pi].widgets.push({ ...pending }); }); setAdd(null); };

  // L'aperçu d'à côté montre la page ouverte ici (par son titre dans le rapport affiché : celui d'avant renommage s'il a changé).
  const shownTitle = (JSON.parse(planSig) as ModelPage[]).find((p) => p.title === page?.title)?.title ?? (JSON.parse(planSig) as ModelPage[])[pi]?.title ?? null;
  useEffect(() => { onPage?.(shownTitle); }, [shownTitle]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyNow = async () => {
    const r = await invokeFn<{ dashboard: unknown; summary: string }>('dashboard-chat', { dashboard_id: dash.id, action: 'set_plan', pages: planPages(pages) });
    onSaved(r.dashboard);
    return r.summary;
  };
  const run = async (what: 'apply' | 'keep' | 'reset') => {
    setBusy(what); setMsg(null); setErr(null);
    try {
      if (what === 'apply') { setMsg(await applyNow()); return; }
      if (what === 'reset') {
        const { error } = await supabase.from('client_report_models' as never).delete().eq('client_id', clientId);
        if (error) throw new Error(error.message);
        setModel(null); setMsg('Le dossier suit de nouveau le modèle standard, à partir de la prochaine génération. Le rapport de ce mois n\'a pas changé.');
        return;
      }
      const m = modelFromPlan(pages, standard);
      if (!m.pages.length) throw new Error('La mise en page est vide : garde au moins un bloc.');
      const note = dirty ? `${await applyNow()} ` : '';
      const { data: u } = await supabase.auth.getUser();
      const now = new Date().toISOString();
      const { error } = await supabase.from('client_report_models' as never)
        .upsert({ client_id: clientId, pages: m.pages, base: m.base, updated_at: now, updated_by: u.user?.id ?? null } as never, { onConflict: 'client_id' });
      if (error) throw new Error(error.message);
      setModel({ updated_at: now });
      setMsg(`${note}Modèle du dossier enregistré : les prochains rapports reprendront cette mise en page.`);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  };

  const autoAdded = dj.model?.added ?? [];
  const tagOf = (w: ModelWidget) => (w.type === 'callout' ? (w.keep ? 'note fixe, reprise chaque mois' : 'lecture du mois, réécrite à chaque génération') : isCustom(w) ? 'personnalisé, repris tel quel chaque mois' : null);

  const cancel = () => { setPages(JSON.parse(planSig)); setEdit(null); setAdd(null); setMsg(null); setErr(null); };

  return (
    <div className="space-y-4">
      {/* Mode d'emploi replié : les 3 points du mois (page 1) doivent se voir sans descendre. */}
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Comment ça marche</summary>
        <ol className="mt-2 space-y-1 text-sm text-muted-foreground">
          <li><b className="text-foreground">1 · Relis les 3 points du mois</b>, dans leur bloc en page 1 : c'est ce que le client lit en premier.</li>
          <li><b className="text-foreground">2 · Ouvre une page</b> et arrange ses blocs : renommer, déplacer, retirer, ajouter. Aucun chiffre ne se saisit ici.</li>
          <li><b className="text-foreground">3 · Applique à ce mois</b> : le rapport d'à côté est refait tout de suite, sans IA, avec les mêmes chiffres.</li>
          <li><b className="text-foreground">4 · Garde pour la suite</b> : les prochains rapports reprennent cette mise en page ; les nouvelles données s'y ajoutent seules.</li>
        </ol>
      </details>

      <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
        {loading ? <span className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Lecture du modèle du dossier…</span>
          : missingTable ? <span className="text-amber-700">Le modèle par dossier n'est pas encore activé sur cette base (table à créer) : la mise en page s'applique à ce mois seulement.</span>
          : model ? <>Ce dossier a <b>son propre modèle</b>{model.updated_at ? `, enregistré le ${new Date(model.updated_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}. Chaque nouveau rapport le reprend.</>
          : <>Ce dossier suit le <b>modèle standard</b> : la structure est reconstruite à chaque génération.</>}
        {autoAdded.length > 0 && (
          <details className="mt-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer">{autoAdded.length} bloc{autoAdded.length > 1 ? 's ajoutés' : ' ajouté'} automatiquement à ce rapport (nouvelles données)</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">{autoAdded.map((x, i) => <li key={i}>{x.label} <span className="opacity-70">· page {x.page}</span></li>)}</ul>
          </details>
        )}
      </div>

      {/* Les pages du rapport, dans l'ordre : une seule ouverte à la fois. */}
      <div>
        <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Pages du rapport</p>
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Pages du rapport">
          {pages.map((p, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === pi} onClick={() => open(i)}
              className={`inline-flex max-w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition ${i === pi ? 'border-primary bg-primary font-medium text-primary-foreground' : 'bg-card hover:bg-muted'}`}>
              <span className="num text-xs opacity-70">{i + 1}</span>
              <span className="truncate">{p.title || 'Page'}</span>
              <span className={`num rounded-full px-1.5 text-[11px] ${i === pi ? 'bg-primary-foreground/20' : 'bg-muted text-muted-foreground'}`}>{p.widgets.length}</span>
            </button>
          ))}
          {pages.length < 12 && (
            <button type="button" onClick={addPage} className="inline-flex items-center gap-1.5 rounded-lg border border-dashed px-3 py-1.5 text-sm text-muted-foreground transition hover:border-primary/50 hover:text-foreground">
              <Plus className="h-4 w-4" />Page
            </button>
          )}
        </div>
      </div>

      {!hasPoints && (dj.points?.length ?? 0) > 0 && pages.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span className="min-w-0 flex-1">Les 3 points du mois ne sont plus dans ce rapport.</span>
          <Button size="sm" variant="outline" className="bg-white" onClick={() => { upd((ps) => { ps[0].widgets.unshift({ type: 'points', title: 'Les 3 points du mois' }); }); setSel(0); setAdd(null); setEdit(0); }}>Les remettre en tête de la page 1</Button>
        </div>
      )}

      {page ? (
        <div className="rounded-lg border bg-card">
          <div className="flex flex-wrap items-end gap-2 border-b bg-muted/30 px-3 py-3">
            <label className="min-w-[200px] flex-1 text-xs text-muted-foreground">Titre de la page {pi + 1} sur {pages.length}
              <input className={`${field} mt-1 font-medium text-foreground`} value={page.title} aria-label={`Titre de la page ${pi + 1}`}
                onChange={(e) => { const v = e.target.value; upd((ps) => { ps[pi].title = v; }); }} />
            </label>
            <div className="flex items-center gap-0.5">
              <IconBtn title="Placer cette page avant" onClick={() => movePage(-1)} disabled={pi === 0}><ChevronLeft className="h-4 w-4" /></IconBtn>
              <IconBtn title="Placer cette page après" onClick={() => movePage(1)} disabled={pi === pages.length - 1}><ChevronRight className="h-4 w-4" /></IconBtn>
              <IconBtn title={page.widgets.some(isPoints) ? 'Cette page porte les 3 points du mois : elle ne se retire pas' : 'Retirer cette page et ses blocs'} danger onClick={removePage} disabled={page.widgets.some(isPoints)}><Trash2 className="h-4 w-4" /></IconBtn>
            </div>
          </div>

          <ul className="divide-y">
            {page.widgets.length === 0 && <li className="px-3 py-4 text-sm text-muted-foreground">Page vide : ajoute un bloc, sinon elle n'apparaîtra pas dans le rapport.</li>}
            {page.widgets.map((w, wi) => {
              const isOpen = edit === wi; const ids = idsOf(w); const tag = tagOf(w);
              const name = blockLabel(w, labels); const kind = BLOCK_LABELS[w.type] ?? w.type;
              const wl = widthLabel(w);
              const pts = isPoints(w);
              const sub = [name.startsWith(kind) ? null : kind, wl ? `largeur : ${wl}` : null, tag,
                pts ? (dj.points_manual ? 'réécrits à la main, à relire avant l\'envoi' : 'calculés par le moteur, à relire avant l\'envoi') : null].filter(Boolean).join(' · '); // pas de sous-titre qui répète le titre
              return (
                <li key={wi} ref={pts ? ptsRow : undefined} className={isOpen ? 'bg-muted/20' : ''}>
                  <div className="flex items-center gap-1 px-3 py-2.5">
                    <span className="num w-5 shrink-0 text-xs text-muted-foreground">{wi + 1}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium leading-snug">{name}</p>
                      {sub && <p className="text-xs leading-snug text-muted-foreground">{sub}</p>}
                      {pts && ptsDirty && <p className="text-xs leading-snug text-amber-700">Texte modifié, pas encore enregistré</p>}
                    </div>
                    <IconBtn title="Monter ce bloc" onClick={() => moveBlock(wi, -1)} disabled={wi === 0}><ArrowUp className="h-4 w-4" /></IconBtn>
                    <IconBtn title="Descendre ce bloc" onClick={() => moveBlock(wi, 1)} disabled={wi === page.widgets.length - 1}><ArrowDown className="h-4 w-4" /></IconBtn>
                    <IconBtn title={isOpen ? 'Fermer' : pts ? 'Relire ou réécrire les 3 points' : 'Modifier ce bloc'} onClick={() => { setAdd(null); setEdit(isOpen ? null : wi); }}>{isOpen ? <X className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}</IconBtn>
                    {pts ? <span className="h-8 w-8 shrink-0" title="Les 3 points du mois restent dans le rapport" />
                      : <IconBtn title="Retirer ce bloc" danger onClick={() => { setEdit(null); upd((ps) => { ps[pi].widgets.splice(wi, 1); }); }}><Trash2 className="h-4 w-4" /></IconBtn>}
                  </div>
                  {isOpen && (
                    <div className="space-y-3 border-t bg-muted/30 px-3 py-3 sm:pl-9">
                      {pts && (
                        <div className="border-b pb-3">
                          <PointsEditor dash={dash} onSaved={onSaved} draft={ptsDraft} onDraft={setPtsDraft} />
                        </div>
                      )}
                      <label className="block text-xs text-muted-foreground">Titre affiché
                        <input className={`${field} mt-1 text-foreground`} value={w.title ?? ''} placeholder="Titre standard du bloc" onChange={(e) => patchBlock(wi, { title: e.target.value })} />
                      </label>
                      <div className="text-xs text-muted-foreground">Place sur l'écran
                        <div className="mt-1 flex flex-wrap gap-1" role="radiogroup" aria-label="Place du bloc sur l'écran">
                          {WIDTHS.map((x) => {
                            const on = (w.width ?? '') === x.value;
                            return (
                              <button key={x.value || 'auto'} type="button" role="radio" aria-checked={on} onClick={() => patchBlock(wi, { width: (x.value || undefined) as BlockWidth | undefined })}
                                className={`rounded-md border px-2.5 py-1 text-xs transition ${on ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-foreground hover:bg-muted'}`}>
                                {x.label}
                              </button>
                            );
                          })}
                        </div>
                        <p className="mt-1">Deux blocs « La moitié » qui se suivent se partagent une ligne (de même un tiers + deux tiers, ou trois tiers). « Automatique » : la place dépend du type de bloc.</p>
                      </div>
                      {w.type === 'callout' && (
                        <label className="block text-xs text-muted-foreground">Texte
                          <textarea rows={3} className="mt-1 w-full rounded-md border bg-background px-2.5 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30" value={w.text ?? ''} onChange={(e) => patchBlock(wi, { text: e.target.value })} />
                        </label>
                      )}
                      {w.type === 'callout' && (
                        <label className="flex items-center gap-2 text-sm">
                          <input type="checkbox" checked={!!w.keep} onChange={(e) => patchBlock(wi, { keep: e.target.checked || undefined })} />
                          Note fixe : la reprendre chaque mois (sinon elle est réécrite à chaque génération)
                        </label>
                      )}
                      {ids && metricOpts.length > 0 && (
                        <div className="text-xs text-muted-foreground">Indicateurs affichés
                          <div className="mt-1"><MetricPicker options={metricOpts} value={ids} onChange={(v) => setIds(wi, v)} /></div>
                        </div>
                      )}
                      {w.breakdown != null && breakdownOpts.length > 0 && (
                        <label className="block text-xs text-muted-foreground">Ventilation
                          <select className={`${field} mt-1 text-foreground`} value={w.breakdown} onChange={(e) => patchBlock(wi, { breakdown: e.target.value })}>
                            {!breakdownOpts.some((b) => b.id === w.breakdown) && <option value={w.breakdown}>{w.breakdown}</option>}
                            {breakdownOpts.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                          </select>
                        </label>
                      )}
                      {pages.length > 1 && !pts && (
                        <label className="block text-xs text-muted-foreground">Déplacer vers une autre page
                          <select className={`${field} mt-1 text-foreground`} value={pi} onChange={(e) => sendBlock(wi, Number(e.target.value))}>
                            {pages.map((x, xi) => <option key={xi} value={xi}>{xi + 1} · {x.title}</option>)}
                          </select>
                        </label>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="border-t px-3 py-3">
            {add ? (
              <div className="space-y-2.5">
                <label className="block text-xs text-muted-foreground">Bloc à ajouter à cette page
                  <select className={`${field} mt-1 text-foreground`} value={add.pick} onChange={(e) => setAdd({ ...add, pick: e.target.value, metrics: [] })}>
                    {unused.length > 0 && (
                      <optgroup label="Blocs du modèle standard non utilisés">
                        {unused.map((u, i) => <option key={i} value={`std:${i}`}>{blockLabel(u.widget, labels)} ({u.page})</option>)}
                      </optgroup>
                    )}
                    <optgroup label="Nouveau bloc">
                      {ADDABLE.map((x) => <option key={x.type} value={`new:${x.type}`}>{x.label}</option>)}
                    </optgroup>
                  </select>
                </label>
                {addable && (
                  <>
                    <p className="text-xs text-muted-foreground">{addable.hint.charAt(0).toUpperCase() + addable.hint.slice(1)}.</p>
                    <input className={field} placeholder={addable.needs === 'text' ? 'Titre (par défaut : À retenir)' : 'Titre (facultatif)'} value={add.title} onChange={(e) => setAdd({ ...add, title: e.target.value })} aria-label="Titre du bloc" />
                    {addable.needs === 'metrics' && (metricOpts.length
                      ? <MetricPicker options={metricOpts} value={add.metrics} onChange={(v) => setAdd({ ...add, metrics: v })} max={addable.max} />
                      : <p className="text-xs text-amber-700">Aucun indicateur disponible dans ce rapport.</p>)}
                    {addable.needs === 'breakdown' && (breakdownOpts.length
                      ? <select className={field} value={add.breakdown} onChange={(e) => setAdd({ ...add, breakdown: e.target.value })} aria-label="Ventilation">{breakdownOpts.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select>
                      : <p className="text-xs text-amber-700">Aucune ventilation disponible dans les données de ce mois.</p>)}
                    {addable.needs === 'text' && <textarea rows={3} className="w-full rounded-md border bg-background px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="Texte repris chaque mois" value={add.text} onChange={(e) => setAdd({ ...add, text: e.target.value })} aria-label="Texte de la note" />}
                    {addable.needs === 'metrics' && (addable.min ?? 1) > 1 && add.metrics.length < (addable.min ?? 1) && <p className="text-xs text-muted-foreground">Choisis au moins {addable.min} indicateurs.</p>}
                  </>
                )}
                <div className="flex gap-2">
                  <Button size="sm" onClick={confirmAdd} disabled={!pending}>Ajouter le bloc</Button>
                  <Button size="sm" variant="ghost" onClick={() => setAdd(null)}>Annuler</Button>
                </div>
              </div>
            ) : (
              <Button size="sm" variant="outline" onClick={openAdd}><Plus className="mr-1.5 h-4 w-4" />Ajouter un bloc à cette page</Button>
            )}
          </div>
        </div>
      ) : (
        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">Aucune page : ajoute une page pour commencer.</p>
      )}

      {err && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{err}</p>}
      {msg && <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">{msg}</p>}

      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <Button size="sm" variant="outline" onClick={() => run('apply')} disabled={!!busy || !dirty || blocks === 0}>
          {busy === 'apply' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Appliquer à ce mois seulement
        </Button>
        <Button size="sm" onClick={() => run('keep')} disabled={!!busy || blocks === 0 || missingTable || loading}>
          {busy === 'keep' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}{dirty ? 'Appliquer et garder pour les mois suivants' : 'Garder cette mise en page pour les mois suivants'}
        </Button>
        {dirty && <Button size="sm" variant="ghost" onClick={cancel} disabled={!!busy}><Undo2 className="mr-1.5 h-3.5 w-3.5" />Annuler mes changements</Button>}
        {dirty && !busy && <span className="text-xs text-amber-700">Changements non appliqués</span>}
        <span className="flex-1" />
        {model && (
          <Button size="sm" variant="ghost" onClick={() => run('reset')} disabled={!!busy}>
            {busy === 'reset' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1.5 h-3.5 w-3.5" />}Revenir au modèle standard
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Un bloc resté standard suit le standard du mois (titres, indicateurs disponibles) ; un bloc personnalisé est repris tel quel ; un bloc sans donnée ce mois-ci ne s'affiche pas.
        Appliquer une mise en page à un rapport déjà publié le repasse en revue avant qu'il ne soit de nouveau visible du client.
      </p>
    </div>
  );
}
