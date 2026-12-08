/* eslint-disable @typescript-eslint/no-explicit-any -- tables hors des types générés (client_kpi_pins) */
// Onglet Personnalisation : les RATIOS DU DOSSIER (formules propres au client, calculées chaque mois et reprises dans le
// rapport) et les INDICATEURS ÉPINGLÉS de l'espace client (objectif, sens, pourquoi ça compte).
// Ratios : fiche de contexte (`custom_ratios`, via standardize-data mode « ratios ») ; épingles : table client_kpi_pins.
import { useEffect, useMemo, useState } from 'react';
import { Loader2, Pencil, Pin, PinOff, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import {
  buildFormula, evalRatio, inspectFormula, MAX_RATIOS, ratioId, RATIO_UNITS, type CustomRatio,
} from '../../../supabase/functions/_shared/customRatios';
import { askConfirm } from '@/components/common/ConfirmDialog';

export type MetricRow = { id: string; label: string; value: number; unit?: string };
type PinRow = { metric_id: string; target: number | null; direction: string; comment: string | null; display_order: number };
type Draft = { id?: string; label: string; mode: 'guided' | 'free'; a: string; op: '/' | '-' | '+' | '*'; b: string; pct: boolean; formula: string; unit: string; note: string };

const field = 'h-9 w-full rounded-md border bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30';
const OPS: { v: Draft['op']; label: string }[] = [{ v: '/', label: '÷' }, { v: '-', label: '−' }, { v: '+', label: '+' }, { v: '*', label: '×' }];
const MAX_PINS = 6;

const fmt = (v: number | null | undefined, unit = '', currency = '') => {
  if (typeof v !== 'number') return 'n/d';
  if (unit === '%') return `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
  if (unit === 'x') return `${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}×`;
  if (unit === 'j') return `${Math.round(v).toLocaleString('fr-FR')} j`;
  if (unit === 'CUR' || unit.length === 3) return `${Math.round(v).toLocaleString('fr-FR')}${unit === 'CUR' ? (currency ? ` ${currency}` : '') : ` ${unit}`}`;
  return v.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
};
const emptyDraft = (rows: MetricRow[]): Draft => ({ label: '', mode: 'guided', a: rows[0]?.id ?? '', op: '/', b: rows[1]?.id ?? '', pct: true, formula: '', unit: '%', note: '' });
const draftFormula = (d: Draft) => (d.mode === 'guided' ? buildFormula(d.a, d.op, d.b, d.pct && d.op === '/') : d.formula.trim());

export function ClientRatiosPanel({ clientId, period, currency, rows, ratios, onSaved }: {
  clientId: string; period: string; currency: string;
  rows: MetricRow[];                 // chiffres du mois (postes du catalogue, ratios du dossier déjà calculés compris)
  ratios: CustomRatio[];             // ratios enregistrés (fiche de contexte)
  onSaved: () => void | Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [pins, setPins] = useState<PinRow[]>([]);
  const [pinDraft, setPinDraft] = useState<{ metric_id: string; target: string; direction: string; comment: string } | null>(null);

  const ratioIds = useMemo(() => new Set(ratios.map((r) => r.id)), [ratios]);
  const baseRows = useMemo(() => rows.filter((r) => !ratioIds.has(r.id)), [rows, ratioIds]);
  // Valeurs du mois, ratios du dossier recalculés ici (un ratio tout juste enregistré a déjà sa valeur).
  const values = useMemo(() => {
    const v: Record<string, number> = {};
    for (const r of baseRows) v[r.id] = r.value;
    for (let pass = 0; pass < 4; pass++) for (const r of ratios) { const x = evalRatio(r.formula, v); if (x != null) v[r.id] = x; }
    return v;
  }, [baseRows, ratios]);
  const labelOf = (id: string) => ratios.find((r) => r.id === id)?.label ?? rows.find((r) => r.id === id)?.label ?? id;
  const unitOf = (id: string) => ratios.find((r) => r.id === id)?.unit ?? rows.find((r) => r.id === id)?.unit ?? '';
  const pinOptions = useMemo(() => [...ratios.map((r) => ({ id: r.id, label: `${r.label} (ratio du dossier)` })), ...baseRows.map((r) => ({ id: r.id, label: r.label }))], [ratios, baseRows]);

  const loadPins = async () => {
    const { data } = await supabase.from('client_kpi_pins' as any).select('metric_id, target, direction, comment, display_order')
      .eq('client_id', clientId).order('display_order', { ascending: true });
    setPins(((data as any[]) ?? []) as PinRow[]);
  };
  useEffect(() => { loadPins(); }, [clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (key: string, fn: () => Promise<string>) => {
    setBusy(key); setMsg(null);
    try { setMsg({ kind: 'ok', text: await fn() }); } catch (e) { setMsg({ kind: 'err', text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(null); }
  };
  const saveRatios = (next: CustomRatio[], done: string) => run('ratios', async () => {
    await invokeFn('standardize-data', { client_id: clientId, period, mode: 'ratios', ratios: next });
    await onSaved();
    setDraft(null);
    return done;
  });

  const formula = draft ? draftFormula(draft) : '';
  const insp = draft ? inspectFormula(formula) : null;
  const unknown = insp?.ok ? insp.ids.filter((x) => !(x in values) && !ratioIds.has(x) && !rows.some((r) => r.id === x)) : [];
  const preview = insp?.ok ? evalRatio(formula, values) : null;

  const submit = () => {
    if (!draft) return;
    const label = draft.label.trim();
    if (!label) return setMsg({ kind: 'err', text: 'Donne un nom au ratio.' });
    if (!insp?.ok) return setMsg({ kind: 'err', text: insp?.error ?? 'Formule illisible.' });
    const id = draft.id ?? ratioId(label, [...ratioIds, ...rows.map((r) => r.id)]);
    const r: CustomRatio = { id, label, formula, ...(draft.unit ? { unit: draft.unit } : {}), ...(draft.note.trim() ? { note: draft.note.trim() } : {}) };
    const next = draft.id ? ratios.map((x) => (x.id === draft.id ? r : x)) : [...ratios, r];
    saveRatios(next, draft.id ? `« ${label} » mis à jour.` : `« ${label} » ajouté : il sera dans le rapport à la prochaine génération.`);
  };
  const edit = (r: CustomRatio) => setDraft({ id: r.id, label: r.label, mode: 'free', a: '', op: '/', b: '', pct: false, formula: r.formula, unit: r.unit ?? '', note: r.note ?? '' });
  const remove = async (r: CustomRatio) => {
    if (!(await askConfirm({ title: `Retirer le ratio « ${r.label} » ?`, description: 'Il disparaîtra des prochains rapports.', confirmLabel: 'Retirer', danger: true }))) return;
    saveRatios(ratios.filter((x) => x.id !== r.id), `« ${r.label} » retiré.`);
  };

  const savePin = () => run('pin', async () => {
    if (!pinDraft?.metric_id) throw new Error('Choisis un indicateur.');
    const t = pinDraft.target.trim() ? Number(pinDraft.target.replace(',', '.').replace(/\s/g, '')) : null;
    if (t != null && !isFinite(t)) throw new Error("L'objectif doit être un nombre.");
    const existing = pins.find((p) => p.metric_id === pinDraft.metric_id);
    if (!existing && pins.length >= MAX_PINS) throw new Error(`${MAX_PINS} indicateurs épinglés au plus : retires-en un d'abord.`);
    const { error } = await supabase.from('client_kpi_pins' as any).upsert({
      client_id: clientId, metric_id: pinDraft.metric_id, target: t, direction: pinDraft.direction,
      comment: pinDraft.comment.trim() || null, display_order: existing?.display_order ?? (pins.length ? Math.max(...pins.map((p) => p.display_order)) + 1 : 0),
    } as any, { onConflict: 'client_id,metric_id' });
    if (error) throw new Error(error.message);
    await loadPins(); setPinDraft(null);
    return `« ${labelOf(pinDraft.metric_id)} » épinglé dans l'espace client.`;
  });
  const unpin = (p: PinRow) => run('pin', async () => {
    const { error } = await supabase.from('client_kpi_pins' as any).delete().eq('client_id', clientId).eq('metric_id', p.metric_id);
    if (error) throw new Error(error.message);
    await loadPins();
    return `« ${labelOf(p.metric_id)} » retiré de l'espace client.`;
  });
  const pinIt = (id: string) => { const p = pins.find((x) => x.metric_id === id); setPinDraft({ metric_id: id, target: p?.target != null ? String(p.target) : '', direction: p?.direction ?? 'up', comment: p?.comment ?? '' }); };

  return (
    <div className="space-y-6">
      {msg && <p className={`text-sm ${msg.kind === 'ok' ? 'text-good' : 'text-destructive'}`}>{msg.text}</p>}

      {/* RATIOS DU DOSSIER */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <h3 className="text-sm font-semibold">Ratios du dossier</h3>
          <span className="text-xs text-muted-foreground">{ratios.length}/{MAX_RATIOS}</span>
          {!draft && ratios.length < MAX_RATIOS && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setDraft(emptyDraft(baseRows))}><Plus className="w-3.5 h-3.5 mr-1.5" />Nouveau ratio</Button>}
        </div>
        <p className="text-xs text-muted-foreground mb-3">Un indicateur propre à ce client, calculé chaque mois à partir de ses chiffres. Il apparaît dans le rapport (section « Ratios du dossier »), dans l'éditeur de mise en page et peut être épinglé dans l'espace client.</p>
        {!ratios.length && !draft && <p className="text-sm text-muted-foreground border rounded-lg px-3 py-2.5 bg-background">Aucun ratio propre au dossier pour l'instant.</p>}
        {!!ratios.length && (
          <ul className="divide-y border rounded-lg bg-background">
            {ratios.map((r) => {
              const pinned = pins.some((p) => p.metric_id === r.id);
              return (
                <li key={r.id} className="px-3 py-2 flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{r.label}</div>
                    <div className="text-xs text-muted-foreground font-mono truncate" title={r.formula}>{r.formula}</div>
                    {r.note && <div className="text-xs text-muted-foreground mt-0.5">{r.note}</div>}
                  </div>
                  <div className="text-sm tabular-nums font-semibold shrink-0">{fmt(values[r.id], r.unit, currency)}</div>
                  <div className="flex gap-1 shrink-0">
                    <button type="button" title={pinned ? 'Modifier l’épingle' : 'Épingler dans l’espace client'} onClick={() => pinIt(r.id)} className={`p-1.5 rounded hover:bg-muted ${pinned ? 'text-primary' : 'text-muted-foreground'}`}><Pin className="w-3.5 h-3.5" /></button>
                    <button type="button" title="Modifier" onClick={() => edit(r)} className="p-1.5 rounded hover:bg-muted text-muted-foreground"><Pencil className="w-3.5 h-3.5" /></button>
                    <button type="button" title="Retirer" onClick={() => remove(r)} className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-destructive"><Trash2 className="w-3.5 h-3.5" /></button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {draft && (
          <div className="mt-3 rounded-lg border p-3 bg-muted/30 space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
              <label className="text-xs font-medium">Nom
                <input className={`${field} mt-1`} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="ex. Coût boissons / CA boissons" />
              </label>
              <label className="text-xs font-medium">Unité
                <select className={`${field} mt-1`} value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })}>
                  {RATIO_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                </select>
              </label>
            </div>
            <div className="flex gap-1 text-xs">
              {(['guided', 'free'] as const).map((m) => (
                <button key={m} type="button" onClick={() => setDraft({ ...draft, mode: m, formula: m === 'free' && !draft.formula ? draftFormula(draft) : draft.formula })}
                  className={`px-2.5 py-1 rounded-md border ${draft.mode === m ? 'bg-background border-primary text-foreground' : 'text-muted-foreground'}`}>
                  {m === 'guided' ? 'Deux postes' : 'Formule libre'}
                </button>
              ))}
            </div>
            {draft.mode === 'guided' ? (
              <div className="grid gap-2 sm:grid-cols-[1fr_70px_1fr] items-end">
                <select className={field} value={draft.a} onChange={(e) => setDraft({ ...draft, a: e.target.value })}>
                  {pinOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
                <select className={field} value={draft.op} onChange={(e) => setDraft({ ...draft, op: e.target.value as Draft['op'] })}>
                  {OPS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
                </select>
                <select className={field} value={draft.b} onChange={(e) => setDraft({ ...draft, b: e.target.value })}>
                  {pinOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
                {draft.op === '/' && (
                  <label className="text-xs flex items-center gap-2 sm:col-span-3">
                    <input type="checkbox" checked={draft.pct} onChange={(e) => setDraft({ ...draft, pct: e.target.checked, unit: e.target.checked ? '%' : draft.unit === '%' ? '' : draft.unit })} /> En pourcentage (× 100)
                  </label>
                )}
              </div>
            ) : (
              <label className="text-xs font-medium block">Formule
                <input className={`${field} mt-1 font-mono`} value={draft.formula} onChange={(e) => setDraft({ ...draft, formula: e.target.value })} placeholder="ex. (food_cost + packaging) / ca * 100" />
                <span className="block mt-1 font-normal text-muted-foreground">Postes par leur code, opérations + − * / et parenthèses ; fonctions sum, min, max, abs, coalesce. Codes : {baseRows.slice(0, 12).map((r) => r.id).join(', ')}{baseRows.length > 12 ? '…' : ''}</span>
              </label>
            )}
            <label className="text-xs font-medium block">Pourquoi ce ratio (facultatif, repris dans le rapport)
              <input className={`${field} mt-1`} value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="ex. suivi demandé par le client depuis la nouvelle carte des vins" />
            </label>
            <div className="text-sm">
              {insp && !insp.ok ? <span className="text-destructive">{insp.error}</span>
                : unknown.length ? <span className="text-warn">Postes absents ce mois-ci : {unknown.join(', ')}. Le ratio sera vide tant qu'ils manquent.</span>
                : <span className="text-muted-foreground">Ce mois-ci : <b className="text-foreground tabular-nums">{fmt(preview, draft.unit, currency)}</b> <span className="font-mono text-xs">= {formula}</span></span>}
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={submit} disabled={busy === 'ratios'}>{busy === 'ratios' ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : null}{draft.id ? 'Enregistrer' : 'Ajouter le ratio'}</Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Annuler</Button>
            </div>
          </div>
        )}
      </div>

      {/* INDICATEURS ÉPINGLÉS */}
      <div>
        <div className="flex items-center gap-2 mb-2">
          <h3 className="text-sm font-semibold">Indicateurs épinglés dans l'espace client</h3>
          <span className="text-xs text-muted-foreground">{pins.length}/{MAX_PINS}</span>
          {!pinDraft && pins.length < MAX_PINS && <Button size="sm" variant="outline" className="ml-auto" onClick={() => setPinDraft({ metric_id: pinOptions[0]?.id ?? '', target: '', direction: 'up', comment: '' })}><Pin className="w-3.5 h-3.5 mr-1.5" />Épingler</Button>}
        </div>
        <p className="text-xs text-muted-foreground mb-3">Les 3 à 6 chiffres que le client suit en tête de son espace, avec l'objectif fixé ensemble et pourquoi ils comptent. La valeur affichée est celle du dernier rapport publié.</p>
        {!pins.length && !pinDraft && <p className="text-sm text-muted-foreground border rounded-lg px-3 py-2.5 bg-background">Aucun indicateur épinglé.</p>}
        {!!pins.length && (
          <ul className="divide-y border rounded-lg bg-background">
            {pins.map((p) => (
              <li key={p.metric_id} className="px-3 py-2 flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{labelOf(p.metric_id)}</div>
                  <div className="text-xs text-muted-foreground">
                    {p.metric_id in values ? <>Ce mois-ci {fmt(values[p.metric_id], unitOf(p.metric_id), currency)}</> : 'Absent des chiffres de ce mois'}
                    {p.target != null && <> · objectif {fmt(p.target, unitOf(p.metric_id), currency)} ({p.direction === 'down' ? 'à faire baisser' : 'à faire monter'})</>}
                  </div>
                  {p.comment && <div className="text-xs text-muted-foreground mt-0.5">{p.comment}</div>}
                </div>
                <div className="flex gap-1 shrink-0">
                  <button type="button" title="Modifier" onClick={() => pinIt(p.metric_id)} className="p-1.5 rounded hover:bg-muted text-muted-foreground"><Pencil className="w-3.5 h-3.5" /></button>
                  <button type="button" title="Retirer de l'espace client" onClick={() => unpin(p)} disabled={busy === 'pin'} className="p-1.5 rounded hover:bg-muted text-muted-foreground hover:text-destructive"><PinOff className="w-3.5 h-3.5" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {pinDraft && (
          <div className="mt-3 rounded-lg border p-3 bg-muted/30 space-y-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_140px_170px]">
              <label className="text-xs font-medium">Indicateur
                <select className={`${field} mt-1`} value={pinDraft.metric_id} onChange={(e) => setPinDraft({ ...pinDraft, metric_id: e.target.value })}>
                  {pinOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium">Objectif
                <input className={`${field} mt-1`} inputMode="decimal" value={pinDraft.target} onChange={(e) => setPinDraft({ ...pinDraft, target: e.target.value })} placeholder={fmt(values[pinDraft.metric_id], unitOf(pinDraft.metric_id), currency)} />
              </label>
              <label className="text-xs font-medium">Sens
                <select className={`${field} mt-1`} value={pinDraft.direction} onChange={(e) => setPinDraft({ ...pinDraft, direction: e.target.value })}>
                  <option value="up">à faire monter</option><option value="down">à faire baisser</option>
                </select>
              </label>
            </div>
            <label className="text-xs font-medium block">Pourquoi il compte pour ce client
              <input className={`${field} mt-1`} value={pinDraft.comment} onChange={(e) => setPinDraft({ ...pinDraft, comment: e.target.value })} placeholder="ex. chaque point de coût matière gagné, c'est 14 000 HKD par mois" />
            </label>
            <div className="flex gap-2">
              <Button size="sm" onClick={savePin} disabled={busy === 'pin'}>{busy === 'pin' ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : null}Épingler</Button>
              <Button size="sm" variant="ghost" onClick={() => setPinDraft(null)}>Annuler</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
