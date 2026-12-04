// MISE EN PAGE DU RAPPORT — pages, blocs et titres modifiables à la main, sans IA.
// « Appliquer à ce mois » refait le rapport tout de suite (mêmes chiffres, même thème). « Garder pour les mois suivants »
// enregistre le modèle du dossier : chaque génération le reprend, et les nouvelles données s'y ajoutent seules.
// Aucun chiffre n'est saisi ici : le modèle ne décrit que la structure (règles dans _shared/reportModel.ts).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { Button } from '@/components/ui/button';
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, RotateCcw, Trash2, Undo2, X } from 'lucide-react';
import {
  ADDABLE, BLOCK_LABELS, blockLabel, customCheck, modelFromPlan, newBlock, planPages, unusedStandard,
  type ModelPage, type ModelWidget,
} from '../../../supabase/functions/_shared/reportModel';

type Opt = { id: string; label: string };
type Row = { id?: string; label?: string; value?: unknown };
/** Ce que l'éditeur lit dans le rapport du mois (structure seulement, plus les libellés des indicateurs). */
type ReportData = {
  plan?: { pages?: unknown }; standard_plan?: { pages?: unknown }; sections?: { rows?: Row[] }[];
  history?: { labels?: Record<string, string> }; breakdowns?: Record<string, { label?: string }>;
  model?: { added?: { page: string; label: string }[] } | null;
};
type AddForm = { p: number; pick: string; title: string; metrics: string[]; breakdown: string; text: string };

const field = 'h-8 w-full rounded border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';
const idsOf = (w: ModelWidget): string[] | null => (Array.isArray(w.items) ? w.items.map((i) => i.metric) : Array.isArray(w.metrics) ? w.metrics : null);

function IconBtn({ title, onClick, disabled, children, danger }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode; danger?: boolean }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} disabled={disabled}
      className={`grid h-7 w-7 shrink-0 place-items-center rounded text-muted-foreground transition hover:bg-muted disabled:opacity-30 disabled:hover:bg-transparent ${danger ? 'hover:text-destructive' : 'hover:text-foreground'}`}>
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

export function ReportLayoutPanel({ clientId, dash, onSaved }: { clientId: string; dash: { id: string; data_json?: unknown }; onSaved: (d: unknown) => void }) {
  const dj = (dash.data_json ?? {}) as ReportData;
  const planSig = JSON.stringify(planPages(dj.plan?.pages));
  const [pages, setPages] = useState<ModelPage[]>(() => planPages(dj.plan?.pages));
  const [model, setModel] = useState<{ updated_at: string | null } | null>(null);
  const [missingTable, setMissingTable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'apply' | 'keep' | 'reset' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  const [add, setAdd] = useState<AddForm | null>(null);

  // Le rapport a changé (régénération, assistant, application) : on repart de sa mise en page.
  useEffect(() => { setPages(JSON.parse(planSig)); setEdit(null); setAdd(null); }, [planSig]);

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

  const movePage = (pi: number, d: number) => { setEdit(null); setAdd(null); upd((ps) => swap(ps, pi, pi + d)); };
  const moveBlock = (pi: number, wi: number, d: number) => { setEdit(null); upd((ps) => swap(ps[pi].widgets, wi, wi + d)); };
  const sendBlock = (pi: number, wi: number, to: number) => { setEdit(null); upd((ps) => { const [w] = ps[pi].widgets.splice(wi, 1); ps[to].widgets.push(w); }); };
  const patchBlock = (pi: number, wi: number, patch: Partial<ModelWidget>) => upd((ps) => {
    const w = { ...ps[pi].widgets[wi], ...patch };
    if (!String(w.title ?? '').trim()) delete w.title;
    ps[pi].widgets[wi] = w;
  });
  const setIds = (pi: number, wi: number, ids: string[]) => {
    const w = pages[pi].widgets[wi];
    patchBlock(pi, wi, Array.isArray(w.items) ? { items: ids.map((metric) => ({ metric })) } : { metrics: ids });
  };

  const openAdd = (p: number) => { setEdit(null); setAdd({ p, pick: unused.length ? 'std:0' : `new:${ADDABLE[0].type}`, title: '', metrics: [], breakdown: breakdownOpts[0]?.id ?? '', text: '' }); };
  const addable = add?.pick.startsWith('new:') ? ADDABLE.find((a) => a.type === add.pick.slice(4)) : undefined;
  const pending: ModelWidget | null = !add ? null
    : add.pick.startsWith('std:') ? unused[Number(add.pick.slice(4))]?.widget ?? null
    : newBlock(add.pick.slice(4), { title: add.title, metrics: add.metrics, breakdown: add.breakdown, text: add.text });
  const confirmAdd = () => { if (!add || !pending) return; const p = add.p; upd((ps) => { ps[p].widgets.push({ ...pending }); }); setAdd(null); };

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

  return (
    <div className="space-y-4">
      <ol className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-3">
        <li className="rounded-lg border p-3"><b className="text-foreground">1 · Organise les pages</b><br />Renomme, déplace, retire ou ajoute des blocs et des pages. Aucun chiffre ne se saisit ici.</li>
        <li className="rounded-lg border p-3"><b className="text-foreground">2 · Applique à ce mois</b><br />Le rapport est refait tout de suite, sans IA, avec les mêmes chiffres.</li>
        <li className="rounded-lg border p-3"><b className="text-foreground">3 · Garde pour la suite</b><br />Les prochains rapports reprennent cette mise en page ; les nouvelles données s'y ajoutent seules.</li>
      </ol>

      <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
        {loading ? <span className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Lecture du modèle du dossier…</span>
          : missingTable ? <span className="text-amber-700">Le modèle par dossier n'est pas encore activé sur cette base (table à créer) : la mise en page s'applique à ce mois seulement.</span>
          : model ? <>Ce dossier a <b>son propre modèle</b>{model.updated_at ? `, enregistré le ${new Date(model.updated_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}. Chaque nouveau rapport le reprend.</>
          : <>Ce dossier suit le <b>modèle standard</b> : la structure est reconstruite à chaque génération.</>}
        {autoAdded.length > 0 && (
          <span className="mt-1 block text-xs text-muted-foreground">Ajouté automatiquement à ce rapport (nouvelles données) : {autoAdded.slice(0, 5).map((a) => `${a.label} (page ${a.page})`).join(' ; ')}{autoAdded.length > 5 ? ` ; et ${autoAdded.length - 5} autres blocs` : ''}.</span>
        )}
      </div>

      <div className="grid items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {pages.map((p, pi) => (
          <div key={pi} className="min-w-0 rounded-lg border bg-card">
            <div className="flex items-center gap-1 border-b bg-muted/30 px-2 py-2">
              <span className="num grid h-6 w-6 shrink-0 place-items-center rounded-full bg-background text-[11px] font-semibold text-muted-foreground">{pi + 1}</span>
              <input className={`${field} min-w-0 flex-1 font-medium`} value={p.title} aria-label={`Titre de la page ${pi + 1}`}
                onChange={(e) => { const v = e.target.value; upd((ps) => { ps[pi].title = v; }); }} />
              <IconBtn title="Placer cette page avant" onClick={() => movePage(pi, -1)} disabled={pi === 0}><ArrowUp className="h-3.5 w-3.5" /></IconBtn>
              <IconBtn title="Placer cette page après" onClick={() => movePage(pi, 1)} disabled={pi === pages.length - 1}><ArrowDown className="h-3.5 w-3.5" /></IconBtn>
              <IconBtn title="Retirer cette page et ses blocs" danger onClick={() => { setEdit(null); setAdd(null); upd((ps) => { ps.splice(pi, 1); }); }}><Trash2 className="h-3.5 w-3.5" /></IconBtn>
            </div>

            <ul className="divide-y">
              {p.widgets.length === 0 && <li className="px-3 py-3 text-xs text-muted-foreground">Page vide : ajoute un bloc, sinon elle n'apparaîtra pas dans le rapport.</li>}
              {p.widgets.map((w, wi) => {
                const key = `${pi}:${wi}`; const open = edit === key; const ids = idsOf(w); const tag = tagOf(w);
                const name = blockLabel(w, labels); const kind = BLOCK_LABELS[w.type] ?? w.type;
                const sub = [name.startsWith(kind) ? null : kind, tag].filter(Boolean).join(' · '); // pas de sous-titre qui répète le titre
                return (
                  <li key={wi} className="px-3 py-2">
                    <div className="flex items-start gap-1">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm leading-snug">{name}</p>
                        {sub && <p className="text-[11px] leading-snug text-muted-foreground">{sub}</p>}
                      </div>
                      <IconBtn title="Monter ce bloc" onClick={() => moveBlock(pi, wi, -1)} disabled={wi === 0}><ArrowUp className="h-3.5 w-3.5" /></IconBtn>
                      <IconBtn title="Descendre ce bloc" onClick={() => moveBlock(pi, wi, 1)} disabled={wi === p.widgets.length - 1}><ArrowDown className="h-3.5 w-3.5" /></IconBtn>
                      <IconBtn title={open ? 'Fermer' : 'Modifier ce bloc'} onClick={() => { setAdd(null); setEdit(open ? null : key); }}>{open ? <X className="h-3.5 w-3.5" /> : <Pencil className="h-3.5 w-3.5" />}</IconBtn>
                      <IconBtn title="Retirer ce bloc" danger onClick={() => { setEdit(null); upd((ps) => { ps[pi].widgets.splice(wi, 1); }); }}><Trash2 className="h-3.5 w-3.5" /></IconBtn>
                    </div>
                    {open && (
                      <div className="mt-2 space-y-2 rounded-md border bg-muted/30 p-2.5">
                        <label className="block text-[11px] text-muted-foreground">Titre affiché
                          <input className={`${field} mt-0.5 text-foreground`} value={w.title ?? ''} placeholder="Titre standard du bloc" onChange={(e) => patchBlock(pi, wi, { title: e.target.value })} />
                        </label>
                        {w.type === 'callout' && (
                          <label className="block text-[11px] text-muted-foreground">Texte
                            <textarea rows={3} className="mt-0.5 w-full rounded border bg-background px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30" value={w.text ?? ''} onChange={(e) => patchBlock(pi, wi, { text: e.target.value })} />
                          </label>
                        )}
                        {w.type === 'callout' && (
                          <label className="flex items-center gap-2 text-xs">
                            <input type="checkbox" checked={!!w.keep} onChange={(e) => patchBlock(pi, wi, { keep: e.target.checked || undefined })} />
                            Note fixe : la reprendre chaque mois (sinon elle est réécrite à chaque génération)
                          </label>
                        )}
                        {ids && metricOpts.length > 0 && (
                          <div className="text-[11px] text-muted-foreground">Indicateurs affichés
                            <div className="mt-0.5"><MetricPicker options={metricOpts} value={ids} onChange={(v) => setIds(pi, wi, v)} /></div>
                          </div>
                        )}
                        {w.breakdown != null && breakdownOpts.length > 0 && (
                          <label className="block text-[11px] text-muted-foreground">Ventilation
                            <select className={`${field} mt-0.5 text-foreground`} value={w.breakdown} onChange={(e) => patchBlock(pi, wi, { breakdown: e.target.value })}>
                              {!breakdownOpts.some((b) => b.id === w.breakdown) && <option value={w.breakdown}>{w.breakdown}</option>}
                              {breakdownOpts.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
                            </select>
                          </label>
                        )}
                        {pages.length > 1 && (
                          <label className="block text-[11px] text-muted-foreground">Page
                            <select className={`${field} mt-0.5 text-foreground`} value={pi} onChange={(e) => sendBlock(pi, wi, Number(e.target.value))}>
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

            <div className="border-t px-3 py-2">
              {add?.p === pi ? (
                <div className="space-y-2">
                  <label className="block text-[11px] text-muted-foreground">Bloc à ajouter
                    <select className={`${field} mt-0.5 text-foreground`} value={add.pick} onChange={(e) => setAdd({ ...add, pick: e.target.value, metrics: [] })}>
                      {unused.length > 0 && (
                        <optgroup label="Blocs du modèle standard non utilisés">
                          {unused.map((u, i) => <option key={i} value={`std:${i}`}>{blockLabel(u.widget, labels)} ({u.page})</option>)}
                        </optgroup>
                      )}
                      <optgroup label="Nouveau bloc">
                        {ADDABLE.map((a) => <option key={a.type} value={`new:${a.type}`}>{a.label}</option>)}
                      </optgroup>
                    </select>
                  </label>
                  {addable && (
                    <>
                      <p className="text-[11px] text-muted-foreground">{addable.hint.charAt(0).toUpperCase() + addable.hint.slice(1)}.</p>
                      <input className={field} placeholder={addable.needs === 'text' ? 'Titre (par défaut : À retenir)' : 'Titre (facultatif)'} value={add.title} onChange={(e) => setAdd({ ...add, title: e.target.value })} aria-label="Titre du bloc" />
                      {addable.needs === 'metrics' && (metricOpts.length
                        ? <MetricPicker options={metricOpts} value={add.metrics} onChange={(v) => setAdd({ ...add, metrics: v })} max={addable.max} />
                        : <p className="text-[11px] text-amber-700">Aucun indicateur disponible dans ce rapport.</p>)}
                      {addable.needs === 'breakdown' && (breakdownOpts.length
                        ? <select className={field} value={add.breakdown} onChange={(e) => setAdd({ ...add, breakdown: e.target.value })} aria-label="Ventilation">{breakdownOpts.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select>
                        : <p className="text-[11px] text-amber-700">Aucune ventilation disponible dans les données de ce mois.</p>)}
                      {addable.needs === 'text' && <textarea rows={3} className="w-full rounded border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" placeholder="Texte repris chaque mois" value={add.text} onChange={(e) => setAdd({ ...add, text: e.target.value })} aria-label="Texte de la note" />}
                      {addable.needs === 'metrics' && (addable.min ?? 1) > 1 && add.metrics.length < (addable.min ?? 1) && <p className="text-[11px] text-muted-foreground">Choisis au moins {addable.min} indicateurs.</p>}
                    </>
                  )}
                  <div className="flex gap-2">
                    <Button size="sm" onClick={confirmAdd} disabled={!pending}>Ajouter</Button>
                    <Button size="sm" variant="ghost" onClick={() => setAdd(null)}>Annuler</Button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => openAdd(pi)} className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"><Plus className="h-3.5 w-3.5" />Ajouter un bloc</button>
              )}
            </div>
          </div>
        ))}
        {pages.length < 12 && (
          <button type="button" onClick={() => upd((ps) => { ps.push({ title: 'Nouvelle page', widgets: [] }); })}
            className="grid min-h-[72px] place-items-center rounded-lg border border-dashed text-sm text-muted-foreground transition hover:border-primary/50 hover:text-foreground">
            <span className="inline-flex items-center gap-1.5"><Plus className="h-4 w-4" />Ajouter une page</span>
          </button>
        )}
      </div>

      {err && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{err}</p>}
      {msg && <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">{msg}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => run('apply')} disabled={!!busy || !dirty || blocks === 0}>
          {busy === 'apply' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Appliquer à ce mois seulement
        </Button>
        <Button size="sm" onClick={() => run('keep')} disabled={!!busy || blocks === 0 || missingTable || loading}>
          {busy === 'keep' && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}{dirty ? 'Appliquer et garder pour les mois suivants' : 'Garder cette mise en page pour les mois suivants'}
        </Button>
        {dirty && <Button size="sm" variant="ghost" onClick={() => { setPages(JSON.parse(planSig)); setEdit(null); setAdd(null); setMsg(null); setErr(null); }} disabled={!!busy}><Undo2 className="mr-1.5 h-3.5 w-3.5" />Annuler mes changements</Button>}
        {dirty && !busy && <span className="text-[11px] text-amber-700">Changements non appliqués</span>}
        <span className="flex-1" />
        {model && (
          <Button size="sm" variant="ghost" onClick={() => run('reset')} disabled={!!busy}>
            {busy === 'reset' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1.5 h-3.5 w-3.5" />}Revenir au modèle standard
          </Button>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Un bloc resté standard suit le standard du mois (titres, indicateurs disponibles). Un bloc personnalisé est repris tel quel. Un bloc sans donnée ce mois-ci ne s'affiche pas.
        Appliquer une mise en page à un rapport déjà publié le repasse en revue avant qu'il ne soit de nouveau visible du client.
      </p>
    </div>
  );
}
