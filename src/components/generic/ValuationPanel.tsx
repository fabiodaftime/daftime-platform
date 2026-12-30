// VALORISATION DU DOSSIER (onglet du cockpit). Trois méthodes, toujours, choisies selon le secteur et la situation ;
// des repères sectoriels publiés, avec leur source et leur date. La base est relue dans les mois du dossier (ou du
// groupe) : rien n'est recopié. Le conseiller saisit ce que les chiffres ne disent pas (retraitements, bilan, dettes,
// ancienneté) et peut imposer une hypothèse, un multiple, une méthode ou un poids. Calcul : _shared/valuation.ts.
// « Présentation » sort ce qui est à l'écran en diapositives aux couleurs du dossier (_shared/valuationDeck.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ClipboardCopy, Download, Loader2, Plus, Presentation, Printer, Save, X } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { locationLabel } from '@/lib/staff';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { periodLabel } from '@/lib/genericApi';
import {
  baseActuals, baseSpan, DEFAULT_TAX, METHOD_LABELS, valuate, valuationScenarios, valuationSummary, weightLabel,
  type Adjustment, type MethodId, type MonthValues, type Range, type ValuationInputs,
} from '../../../supabase/functions/_shared/valuation';
import { deckFileName, valuationDeck } from '../../../supabase/functions/_shared/valuationDeck';
import { hasBrandColors } from '../../../supabase/functions/_shared/dashboardTheme';
import { BENCH_DATE, benchFor } from '../../../supabase/functions/_shared/valuationBenchmarks';
import { sectorOf } from '../../../supabase/functions/_shared/sector';

const INPUT = 'h-9 w-full rounded-md border bg-background px-2.5 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40';
const fmt = (n: number) => Math.round(n).toLocaleString('fr-FR');
const parse = (s: string): number | null => { const t = s.replace(/\s/g, '').replace(',', '.'); if (!t || t === '-') return null; const n = Number(t); return isFinite(n) ? n : null; };
const pct = (n: number, d = 0) => `${(n * 100).toFixed(d).replace('.', ',')} %`;
const fr = (n: number) => String(n).replace('.', ',');
const ALL: MethodId[] = ['multiple_resultat', 'dcf', 'actif_net', 'multiple_ca', 'par_chambre'];

function Num({ label, value, onChange, hint, suffix, placeholder }: { label: string; value: number | null | undefined; onChange: (v: number | null) => void; hint?: string; suffix?: string; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="block min-w-0">
      <span className="text-xs font-medium">{label}{suffix && <span className="text-muted-foreground font-normal"> ({suffix})</span>}</span>
      <input className={`${INPUT} mt-1 text-right`} inputMode="decimal" placeholder={placeholder}
        value={draft ?? (value == null ? '' : String(value).replace('.', ','))}
        onFocus={() => setDraft(value == null ? '' : String(value).replace('.', ','))}
        onChange={(e) => { setDraft(e.target.value); onChange(parse(e.target.value)); }} onBlur={() => setDraft(null)} />
      {hint && <span className="block text-[11px] text-muted-foreground mt-0.5 leading-snug">{hint}</span>}
    </label>
  );
}

// Fourchette d'une méthode, placée sur l'échelle commune aux trois (pour voir d'un coup d'œil si elles se recoupent).
function RangeBar({ r, min, max }: { r: Range; min: number; max: number }) {
  const span = max - min || 1, at = (v: number) => `${Math.max(0, Math.min(100, ((v - min) / span) * 100))}%`;
  return (
    <div className="relative h-2 rounded-full bg-muted mt-2" aria-hidden>
      <div className="absolute h-2 rounded-full bg-primary/30" style={{ left: at(r.low), right: `calc(100% - ${at(r.high)})` }} />
      <div className="absolute -top-1 h-4 w-1 rounded bg-primary" style={{ left: at(r.mid) }} />
    </div>
  );
}

export function ValuationPanel({ clientId, clientName, currency, activity, location, period, brand, logoUrl, onOpenBrand, isGroup, onSpan }: {
  clientId: string; clientName: string; currency: string; activity?: string | null; location?: string | null; period: string;
  /** Dossier groupe : la présentation montre ce que pèse chacun de ses dossiers. */
  isGroup?: boolean;
  /** La période réelle de la base (« 9 mois d'activité jusqu'à novembre 2026, ramenés à 12 mois »), pour le sous-titre de
   *  l'onglet ; null tant qu'aucune base n'est calculée. */
  onSpan?: (span: string | null) => void;
  /** Charte du dossier (clients.brand) et logo de la fiche : la présentation les reprend. */
  brand?: Record<string, unknown> | null; logoUrl?: string | null; onOpenBrand?: () => void;
}) {
  const [months, setMonths] = useState<MonthValues[]>([]);
  const [members, setMembers] = useState<{ name: string; months: MonthValues[] }[]>([]);
  const [inputs, setInputs] = useState<ValuationInputs>({});
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [deckOpen, setDeckOpen] = useState(false);
  const deckRef = useRef<HTMLIFrameElement>(null);

  const load = useCallback(async () => {
    setLoading(true); setErr(null);
    const [sd, val] = await Promise.all([
      supabase.from('standardized_data' as never).select('period, sections:data->sections, validated:data->meta->validated').eq('client_id', clientId).eq('is_current', true).order('period'),
      supabase.from('client_valuations' as never).select('inputs, updated_at').eq('client_id', clientId).maybeSingle(),
    ]);
    type Row = { client_id?: string; period: string; sections: { rows?: { id?: string; value?: unknown }[] }[] | null; validated: unknown };
    const toMonth = (m: Row): MonthValues => ({
      period: String(m.period).slice(0, 10), validated: m.validated === true,
      values: Object.fromEntries((m.sections ?? []).flatMap((s) => s.rows ?? []).filter((r) => r.id && typeof r.value === 'number' && isFinite(r.value as number)).map((r) => [r.id as string, r.value as number])),
    });
    setMonths((((sd.data ?? []) as unknown) as Row[]).map(toMonth));
    // Groupe : les mois de chacun de ses dossiers, pour la présentation. Seulement ceux tenus dans la devise du
    // groupe : un dossier dans une autre devise ne s'additionne pas tel quel, il n'est donc pas montré à part.
    if (isGroup) {
      const { data: kids } = await supabase.from('clients' as never).select('id, name, currency').eq('parent_id', clientId);
      const same = (((kids ?? []) as unknown) as { id: string; name: string; currency: string | null }[]).filter((k) => (k.currency ?? '') === currency);
      const { data: ksd } = same.length
        ? await supabase.from('standardized_data' as never).select('client_id, period, sections:data->sections, validated:data->meta->validated').in('client_id', same.map((k) => k.id)).eq('is_current', true).order('period')
        : { data: [] };
      const rows = ((ksd ?? []) as unknown) as Row[];
      const short = (n: string) => (n.startsWith(`${clientName} · `) ? n.slice(clientName.length + 3) : n);
      setMembers(same.length === (kids ?? []).length ? same.map((k) => ({ name: short(k.name), months: rows.filter((r) => r.client_id === k.id).map(toMonth) })) : []);
    } else setMembers([]);
    if (val.error) { if (/client_valuations|schema cache|does not exist/i.test(val.error.message)) setMissingTable(true); else setErr(val.error.message); }
    const row = val.data as { inputs?: ValuationInputs; updated_at?: string } | null;
    setInputs(row?.inputs ?? {}); setSavedAt(row?.updated_at ?? null); setDirty(false);
    setLoading(false);
  }, [clientId, isGroup, currency, clientName]);
  useEffect(() => { load(); }, [load]);

  const sector = sectorOf(activity);
  const bench = useMemo(() => benchFor(sector), [sector]);
  const v = useMemo(() => valuate({ activity, location, currency, months, asOf: period, inputs }), [activity, location, currency, months, period, inputs]);
  // Sur moins de 12 mois : le constaté, que le client retrouve dans ses comptes, est rappelé sous le chiffre ramené à 12 mois.
  const act = v ? baseActuals(v.base) : null;
  const span = v ? baseSpan(v.base, periodLabel(v.base.to)) : null;
  useEffect(() => { onSpan?.(span); return () => onSpan?.(null); }, [span, onSpan]);
  const set = (patch: Partial<ValuationInputs>) => { setInputs((p) => ({ ...p, ...patch })); setDirty(true); };
  const setBal = (k: keyof NonNullable<ValuationInputs['balance']>, val: number | null) => set({ balance: { ...(inputs.balance ?? {}), [k]: val } });
  const setAdj = (list: Adjustment[]) => set({ adjustments: list });

  const save = async () => {
    setSaving(true); setErr(null);
    const { data: u } = await supabase.auth.getUser();
    const snapshot = v ? { equity: v.equity, enterprise: v.enterprise, base: v.base, bench_date: BENCH_DATE,
      methods: v.methods.map((m) => ({ id: m.id, weight: m.weight, equity: m.equity, enterprise: m.enterprise, hypotheses: m.hypotheses, sources: m.sources })) } : null;
    const { error } = await supabase.from('client_valuations' as never).upsert({ client_id: clientId, as_of: `${period.slice(0, 7)}-01`, inputs, result: snapshot,
      updated_at: new Date().toISOString(), updated_by: u.user?.id ?? null } as never, { onConflict: 'client_id' });
    setSaving(false);
    if (error) { setErr(error.message); return; }
    setDirty(false); setSavedAt(new Date().toISOString()); toast.success('Valorisation enregistrée');
  };
  // La présentation reprend ce qui est à l'écran (même non enregistré) : rendue seulement quand elle est ouverte.
  const deckHtml = useMemo(() => {
    if (!deckOpen || !v) return '';
    const args = { activity, location, currency, months, asOf: period, inputs };
    return valuationDeck({ name: clientName, currency, v, inputs, brand, logoUrl, benchDate: BENCH_DATE, months, members,
      place: location ? locationLabel(location) : null, scenarios: valuationScenarios(args, v),
      preparedOn: new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) });
  }, [deckOpen, v, clientName, currency, inputs, brand, logoUrl, months, members, activity, location, period]);
  const printDeck = () => {
    // La page est dans un cadre sans script : c'est l'écran qui lance l'impression (une diapositive par page).
    try { const w = deckRef.current?.contentWindow; if (!w) throw new Error('cadre absent'); w.focus(); w.print(); }
    catch {
      const w = window.open('', '_blank');
      if (!w) { toast.error("Impression impossible ici : télécharge la présentation, puis imprime-la depuis ton navigateur."); return; }
      w.document.open(); w.document.write(deckHtml); w.document.close();
      w.onload = () => setTimeout(() => { w.focus(); w.print(); }, 500);
    }
  };
  const downloadDeck = () => {
    const url = URL.createObjectURL(new Blob([deckHtml], { type: 'text/html' }));
    const a = document.createElement('a');
    a.href = url; a.download = deckFileName(clientName, period); a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const copy = async () => {
    if (!v) return;
    try { await navigator.clipboard.writeText(valuationSummary(v, currency, clientName, BENCH_DATE)); toast.success('Synthèse copiée'); }
    catch { toast.error('Copie impossible depuis ce navigateur'); }
  };

  if (loading) return <div className="space-y-4"><div className="v2-skel h-24 rounded-2xl" /><div className="v2-skel h-72 rounded-2xl" /></div>;
  if (!v) return (
    <div className="surface p-8 text-sm text-muted-foreground">
      Aucun mois lu jusqu'à {periodLabel(period)} : la valorisation part des 12 derniers mois du dossier. Lis d'abord les mois dans Données
      (un compte de résultat annuel déposé une fois suffit), puis reviens ici.
    </div>
  );

  const m = (n: number) => `${fmt(n)} ${currency}`;
  const lo = Math.min(...v.methods.map((x) => x.equity.low), v.equity?.low ?? 0), hi = Math.max(...v.methods.map((x) => x.equity.high), v.equity?.high ?? 0);
  const chosen = new Set(v.methods.map((x) => x.id));
  const forced = inputs.methods ?? [];
  const toggleMethod = (id: MethodId) => {
    const cur = forced.length ? forced : [...chosen];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id].slice(-3);
    set({ methods: next });
  };
  const defaults = { tax: DEFAULT_TAX[location ?? ''] ?? 25, rate: bench.discountRate ? bench.discountRate.mid + (bench.sizePremium?.mid ?? 0) : null, gT: bench.terminalGrowth?.mid ?? null };
  const adjustments = inputs.adjustments ?? [];

  return (
    <div className="space-y-5">
      {missingTable && <p className="text-sm text-warn rounded-md border border-warn/30 bg-warn/[0.06] px-4 py-2.5">La valorisation se calcule, mais ne peut pas encore être enregistrée sur cette base (table à créer). Préviens l'équipe technique.</p>}

      {/* Les compteurs d'abord : la valeur, sa fourchette, et ce sur quoi elle repose. */}
      <section className="surface p-5 sm:p-6">
        <div className="flex items-start gap-4 flex-wrap">
          <div className="mr-auto min-w-0">
            <span className="eyebrow">Valeur des titres</span>
            <p className="text-3xl font-semibold tracking-tight tabular-nums mt-1">{v.equity ? m(v.equity.mid) : 'Non calculable'}</p>
            {v.equity && <p className="text-sm text-muted-foreground mt-1">Fourchette : {m(v.equity.low)} à {m(v.equity.high)}{v.enterprise && <> · valeur d'entreprise, avant dette et trésorerie : {m(v.enterprise.mid)}</>}</p>}
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setDeckOpen(true)} disabled={!v.equity}><Presentation className="w-3.5 h-3.5 mr-1.5" />Présentation</Button>
            <Button size="sm" variant="outline" onClick={copy}><ClipboardCopy className="w-3.5 h-3.5 mr-1.5" />Copier la synthèse</Button>
            <Button size="sm" onClick={save} disabled={saving || missingTable || (!dirty && !!savedAt)}>
              {saving ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : dirty || !savedAt ? <Save className="w-3.5 h-3.5 mr-1.5" /> : <Check className="w-3.5 h-3.5 mr-1.5" />}{dirty || !savedAt ? 'Enregistrer' : 'Enregistré'}
            </Button>
          </div>
        </div>
        <dl className="grid grid-cols-2 lg:grid-cols-5 gap-x-6 gap-y-3 mt-5 text-sm">
          <div><dt className="text-xs text-muted-foreground">Base</dt><dd className="font-medium">{v.base.months} mois, jusqu'à {periodLabel(v.base.to)}</dd><dd className="text-xs text-muted-foreground">{v.base.validated} validé{v.base.validated > 1 ? 's' : ''} sur {v.base.months}</dd></div>
          <div><dt className="text-xs text-muted-foreground">CA net, 12 mois</dt><dd className="font-medium tabular-nums">{m(v.base.revenue)}</dd>{act?.revenue != null && <dd className="text-xs text-muted-foreground">{m(act.revenue)} constatés sur {act.months} mois</dd>}{v.base.growth != null && <dd className="text-xs text-muted-foreground">{v.base.growth >= 0 ? '+' : ''}{pct(v.base.growth)} sur un an</dd>}</div>
          <div><dt className="text-xs text-muted-foreground">Résultat d'exploitation, 12 mois</dt><dd className="font-medium tabular-nums">{v.base.result != null ? m(v.base.result) : 'Non connu'}</dd>{act?.result != null && <dd className="text-xs text-muted-foreground">{m(act.result)} constatés sur {act.resultMonths} mois</dd>}{v.base.margin != null && <dd className="text-xs text-muted-foreground">{pct(v.base.margin, 1)} du CA</dd>}</div>
          <div><dt className="text-xs text-muted-foreground">Résultat retraité, 12 mois</dt><dd className="font-medium tabular-nums">{v.resultNormalised != null ? m(v.resultNormalised) : 'Non connu'}</dd><dd className="text-xs text-muted-foreground">après exceptionnels et dirigeant</dd></div>
          <div><dt className="text-xs text-muted-foreground">Dette nette</dt><dd className="font-medium tabular-nums">{m(v.netDebt)}</dd><dd className="text-xs text-muted-foreground">dettes financières moins trésorerie</dd></div>
        </dl>
        {v.warnings.length > 0 && (
          <ul className="mt-4 space-y-1 text-sm rounded-md border border-warn/30 bg-warn/[0.06] px-4 py-3">
            {v.warnings.map((w) => <li key={w} className="text-warn">{w}</li>)}
          </ul>
        )}
        {err && <p className="mt-3 text-sm text-destructive">{err}</p>}
      </section>

      {/* Les trois méthodes, sur une même échelle. */}
      <div className="grid gap-5 items-start lg:grid-cols-3">
        {v.methods.map((x) => (
          <section key={x.id} className="surface p-5 min-w-0">
            <div className="flex items-baseline gap-2">
              <h2 className="font-semibold mr-auto">{x.label}</h2>
              <span className="text-xs text-muted-foreground whitespace-nowrap">{weightLabel(x.weight)} du poids</span>
            </div>
            <p className="text-2xl font-semibold tabular-nums mt-2">{m(x.equity.mid)}</p>
            <p className="text-xs text-muted-foreground">{m(x.equity.low)} à {m(x.equity.high)}</p>
            <RangeBar r={x.equity} min={lo} max={hi} />
            <p className="text-sm mt-3"><span className="text-muted-foreground">Retenue parce que </span>{x.why}.</p>
            <ul className="mt-2 text-sm space-y-0.5">{x.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            <p className="text-xs font-medium mt-3">Hypothèses</p>
            <ul className="text-xs text-muted-foreground space-y-0.5 mt-1">{x.hypotheses.map((h) => <li key={h}>{h}</li>)}</ul>
            {x.sources.length > 0 && <>
              <p className="text-xs font-medium mt-3">Repères du secteur</p>
              <ul className="text-xs text-muted-foreground space-y-0.5 mt-1">
                {x.sources.map((s) => <li key={s.url + s.scope}><a className="underline" href={s.url} target="_blank" rel="noreferrer">{s.source}</a>, {s.date} : {s.scope}</li>)}
              </ul>
            </>}
          </section>
        ))}
      </div>
      {v.skipped.length > 0 && (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Pas retenues : </span>
          {v.skipped.map((s, k) => <span key={s.id}>{k > 0 && ' · '}{s.label} ({s.why})</span>)}
        </p>
      )}

      {/* Ce que les chiffres du dossier ne disent pas : saisi par le conseiller. */}
      <div className="grid gap-5 items-start xl:grid-cols-2">
        <section className="surface p-5 space-y-4 min-w-0">
          <div><h2 className="font-semibold">Retraiter le résultat</h2>
            <p className="text-xs text-muted-foreground">Ramène le résultat à ce qu'un repreneur trouverait : sans l'exceptionnel, avec un dirigeant payé au prix du marché.</p></div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Num label="Rémunération du dirigeant dans les charges" suffix={`${currency}, 12 mois`} value={inputs.owner_pay} onChange={(x) => set({ owner_pay: x })} hint="Ce que le dirigeant se verse aujourd'hui (salaire, charges comprises). 0 s'il ne se paie pas." />
            <Num label="Coût d'un remplaçant salarié" suffix={`${currency}, 12 mois`} value={inputs.owner_market_pay} onChange={(x) => set({ owner_market_pay: x })} hint="Ce qu'il faudrait payer quelqu'un pour faire son travail." />
          </div>
          <div>
            <p className="text-xs font-medium mb-1.5">Éléments exceptionnels ou non récurrents</p>
            <div className="space-y-2">
              {adjustments.map((a, k) => (
                <div key={k} className="grid grid-cols-[minmax(0,1fr)_140px_32px] gap-2 items-start">
                  <input className={INPUT} placeholder="Ex : frais de déménagement, litige, aide ponctuelle" value={a.label} aria-label="Libellé du retraitement"
                    onChange={(e) => setAdj(adjustments.map((y, j) => (j === k ? { ...y, label: e.target.value } : y)))} />
                  <input className={`${INPUT} text-right`} inputMode="decimal" placeholder="+ ou −" aria-label="Montant du retraitement" defaultValue={a.amount ? String(a.amount) : ''}
                    onChange={(e) => setAdj(adjustments.map((y, j) => (j === k ? { ...y, amount: parse(e.target.value) ?? 0 } : y)))} />
                  <Button size="sm" variant="ghost" className="h-9 px-2" aria-label="Retirer ce retraitement" onClick={() => setAdj(adjustments.filter((_, j) => j !== k))}><X className="w-3.5 h-3.5" /></Button>
                </div>
              ))}
            </div>
            <Button size="sm" variant="outline" className="mt-2" onClick={() => setAdj([...adjustments, { label: '', amount: 0 }])}><Plus className="w-3.5 h-3.5 mr-1.5" />Ajouter un retraitement</Button>
            <p className="text-[11px] text-muted-foreground mt-1.5">Montant constaté sur la période. Positif : une charge qui ne reviendra pas (le résultat monte). Négatif : un produit qui ne reviendra pas, ou une charge que le résultat ne compte pas.{v.base.resultScale !== 1 && <> Sur {v.base.months} mois, il est retiré avant de ramener le résultat à 12 mois.</>}</p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3 pt-1">
            <Num label="Ancienneté de l'activité" suffix="années" value={inputs.years_in_business} onChange={(x) => set({ years_in_business: x })} hint="Moins de 2 ans : bas de la fourchette du secteur. 5 ans et plus : haut." />
            {sector === 'hotel' && <Num label="Nombre de chambres" value={inputs.rooms} onChange={(x) => set({ rooms: x })} />}
          </div>
          {sector === 'hotel' && (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!inputs.owns_walls} onChange={(e) => set({ owns_walls: e.target.checked })} />L'hôtel possède ses murs</label>
          )}
        </section>

        <section className="surface p-5 space-y-4 min-w-0">
          <div><h2 className="font-semibold">Bilan et dettes</h2>
            <p className="text-xs text-muted-foreground">Pour passer de la valeur de l'activité à la valeur des titres, et pour la méthode de l'actif net. Une case vide reprend le dernier chiffre lu dans le dossier, s'il existe.</p></div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Num label="Trésorerie" suffix={currency} value={inputs.balance?.cash} onChange={(x) => setBal('cash', x)} placeholder={v.base.cash != null ? fmt(v.base.cash) : undefined} />
            <Num label="Dettes financières" suffix={currency} value={inputs.balance?.financial_debt} onChange={(x) => setBal('financial_debt', x)} hint="Emprunts, comptes courants à rembourser." />
            <Num label="Stock" suffix={currency} value={inputs.balance?.inventory} onChange={(x) => setBal('inventory', x)} placeholder={v.base.inventory != null ? fmt(v.base.inventory) : undefined} />
            <Num label="Dettes fournisseurs" suffix={currency} value={inputs.balance?.payables} onChange={(x) => setBal('payables', x)} placeholder={v.base.payables != null ? fmt(v.base.payables) : undefined} />
            <Num label="Créances clients" suffix={currency} value={inputs.balance?.receivables} onChange={(x) => setBal('receivables', x)} placeholder={v.base.receivables != null ? fmt(v.base.receivables) : undefined} />
            <Num label="Dettes fiscales et sociales, autres" suffix={currency} value={inputs.balance?.other_debt} onChange={(x) => setBal('other_debt', x)} />
            <Num label="Immobilisations nettes" suffix={currency} value={inputs.balance?.fixed_assets} onChange={(x) => setBal('fixed_assets', x)} hint="Matériel, agencements, murs : valeur au bilan." />
            <Num label="Autres actifs" suffix={currency} value={inputs.balance?.other_assets} onChange={(x) => setBal('other_assets', x)} />
          </div>
        </section>

        <section className="surface p-5 space-y-4 min-w-0">
          <div><h2 className="font-semibold">Hypothèses des flux à venir</h2>
            <p className="text-xs text-muted-foreground">Une case vide garde la valeur par défaut, écrite en gris. Ce que tu saisis ici est dit comme une hypothèse dans la synthèse.</p></div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <Num label="Croissance de la première année" suffix="%" value={inputs.growth_next} onChange={(x) => set({ growth_next: x })} placeholder={v.base.growth != null ? `${(Math.max(-0.1, Math.min(0.3, v.base.growth)) * 100).toFixed(0)} (observée)` : undefined} />
            <Num label="Marge visée" suffix="% du CA" value={inputs.target_margin} onChange={(x) => set({ target_margin: x })} placeholder={v.resultNormalised != null && v.base.revenue > 0 ? `${((v.resultNormalised / v.base.revenue) * 100).toFixed(1).replace('.', ',')} (actuelle)` : undefined} />
            <Num label="Impôt sur les bénéfices" suffix="%" value={inputs.tax_rate} onChange={(x) => set({ tax_rate: x })} placeholder={String(defaults.tax).replace('.', ',')} />
            <Num label="Investissements" suffix="% du CA" value={inputs.capex_pct} onChange={(x) => set({ capex_pct: x })} placeholder="2" />
            <Num label="Besoin de financement de l'activité" suffix="% du CA en plus" value={inputs.wc_pct} onChange={(x) => set({ wc_pct: x })} hint="Stock et créances à financer quand le CA monte." />
            <Num label="Taux d'actualisation" suffix="%" value={inputs.discount_rate} onChange={(x) => set({ discount_rate: x })} placeholder={defaults.rate != null ? String(Number(defaults.rate.toFixed(1))).replace('.', ',') : undefined} />
            <Num label="Croissance à long terme" suffix="%" value={inputs.terminal_growth} onChange={(x) => set({ terminal_growth: x })} placeholder={defaults.gT != null ? String(defaults.gT).replace('.', ',') : undefined} />
          </div>
        </section>

        <section className="surface p-5 space-y-4 min-w-0">
          <div><h2 className="font-semibold">Méthodes, multiples et poids</h2>
            <p className="text-xs text-muted-foreground">Par défaut, les trois méthodes les plus parlantes pour ce secteur et cette situation, et un multiple placé dans la fourchette du secteur d'après ce qu'on sait du dossier.</p></div>
          {v.position.criteria.length > 0 && (
            <div className="text-sm">
              <p className="text-xs font-medium mb-1">Place dans la fourchette du secteur : {v.position.score > 0.33 ? 'plutôt en haut' : v.position.score < -0.33 ? 'plutôt en bas' : 'au milieu'}</p>
              <ul className="text-xs text-muted-foreground space-y-0.5">
                {v.position.criteria.map((c) => <li key={c.id}><span className={c.score > 0 ? 'text-good' : c.score < 0 ? 'text-warn' : ''}>{c.score > 0 ? '▲' : c.score < 0 ? '▼' : '■'}</span> {c.label} : {c.reading}</li>)}
              </ul>
            </div>
          )}
          <div className="grid sm:grid-cols-2 gap-3">
            <Num label="Multiple du résultat" suffix="imposé" value={inputs.multiples?.resultat} onChange={(x) => set({ multiples: { ...(inputs.multiples ?? {}), resultat: x } })}
              hint={bench.resultMultiple ? `Secteur : ${fr(bench.resultMultiple.low)} à ${fr(bench.resultMultiple.high)}x` : 'Aucun repère publié pour ce secteur'} />
            <Num label="Multiple du chiffre d'affaires" suffix="imposé" value={inputs.multiples?.ca} onChange={(x) => set({ multiples: { ...(inputs.multiples ?? {}), ca: x } })}
              hint={bench.revenueMultiple ? `Secteur : ${fr(bench.revenueMultiple.low)} à ${fr(bench.revenueMultiple.high)}x` : 'Aucun repère publié pour ce secteur'} />
          </div>
          <div>
            <p className="text-xs font-medium mb-1.5">Méthodes retenues (trois){forced.length > 0 && <button type="button" className="ml-2 underline text-muted-foreground font-normal" onClick={() => set({ methods: [], weights: {} })}>revenir au choix automatique</button>}</p>
            <div className="space-y-1.5">
              {ALL.filter((id) => id !== 'par_chambre' || sector === 'hotel').map((id) => {
                const on = chosen.has(id), sk = v.skipped.find((s) => s.id === id);
                return (
                  <div key={id} className="grid grid-cols-[minmax(0,1fr)_96px] gap-2 items-center">
                    <label className={`flex items-center gap-2 text-sm ${sk && !sk.applicable ? 'text-muted-foreground' : ''}`}>
                      <input type="checkbox" checked={on} disabled={!!sk && !sk.applicable} onChange={() => toggleMethod(id)} />
                      <span>{METHOD_LABELS[id]}{sk && !sk.applicable && <span className="text-xs"> · {sk.why}</span>}</span>
                    </label>
                    {on && <input className={`${INPUT} h-8 text-right`} inputMode="decimal" aria-label={`Poids de ${METHOD_LABELS[id]} en %`}
                      placeholder={`${Math.round((v.methods.find((x) => x.id === id)?.weight ?? 0) * 100)} %`}
                      defaultValue={inputs.weights?.[id] != null ? String(inputs.weights[id]) : ''}
                      onChange={(e) => set({ weights: { ...(inputs.weights ?? {}), [id]: parse(e.target.value) ?? undefined } })} />}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>
      <p className="text-xs text-muted-foreground">Repères sectoriels relevés le {BENCH_DATE}. Ce sont des moyennes de marché : une valorisation reste une fourchette, pas un prix.</p>

      {/* La présentation : les diapositives à gauche de leurs actions, dans un cadre sans script. */}
      <Dialog open={deckOpen} onOpenChange={setDeckOpen}>
        <DialogContent className="w-[96vw] max-w-[1400px] h-[92vh] p-0 gap-0 flex flex-col overflow-hidden">
          <div className="shrink-0 flex items-start gap-3 flex-wrap border-b px-5 py-3 pr-12">
            <div className="mr-auto min-w-0">
              <DialogTitle className="text-base">Présentation de la valorisation</DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                {hasBrandColors(brand)
                  ? <>Aux couleurs de {clientName}. Elle reprend ce qui est à l'écran, à fin {periodLabel(v.base.to)}.</>
                  : <>Ce dossier n'a pas encore de charte : la présentation prend l'habillage Daftime.{' '}
                    {onOpenBrand ? <button type="button" className="underline hover:text-foreground" onClick={() => { setDeckOpen(false); onOpenBrand(); }}>Renseigner la charte du client</button> : <>Renseigne la charte du client dans Personnalisation.</>}</>}
              </DialogDescription>
            </div>
            <Button size="sm" variant="outline" onClick={downloadDeck}><Download className="w-3.5 h-3.5 mr-1.5" />Télécharger</Button>
            <Button size="sm" onClick={printDeck}><Printer className="w-3.5 h-3.5 mr-1.5" />Imprimer ou PDF</Button>
          </div>
          <iframe ref={deckRef} title="Présentation de la valorisation" srcDoc={deckHtml} sandbox="allow-same-origin allow-modals" className="flex-1 min-h-0 w-full border-0 bg-[#E9E9E7]" />
        </DialogContent>
      </Dialog>
    </div>
  );
}
