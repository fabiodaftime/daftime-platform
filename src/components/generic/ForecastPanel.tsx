// PRÉVISIONNEL DU DOSSIER : grille mois × postes, saisie et corrigée à la main (table client_forecasts, une ligne
// par mois). Trois façons de démarrer : pré-remplir depuis les derniers mois réalisés, lire le fichier de
// prévisionnel du client (postes en lignes, mois en colonnes), ou saisir. Le résultat et la trésorerie projetée
// sont recalculés à chaque frappe ; le réalisé des mois clos s'affiche sous chaque case pour comparer.
// Le calcul est celui du rapport : supabase/functions/_shared/forecast.ts.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Loader2, Save, Check, Sparkles, FileUp, ChevronLeft, ChevronRight, CopyPlus, Eraser } from 'lucide-react';
import {
  actualResultOf, cleanValues, forecastLines, inputLines, monthKey, monthRange, monthShort, parseForecastSheet, projectCash, resultOf,
  seedFromHistory, shiftMonth, type ByMonth, type ParsedForecast,
} from '../../../supabase/functions/_shared/forecast';
import { monthlyEffect, type CashEvent } from '../../../supabase/functions/_shared/cashEvents';
import { askConfirm } from '@/components/common/ConfirmDialog';

const BUCKET = 'client-files';
const FORECAST_FILE = /budget|forecast|pr[eé]visionnel|business ?plan|cash ?plan/i;
const fmt = (n: number | null | undefined) => (n == null ? '' : Math.round(n).toLocaleString('fr-FR'));
const parse = (s: string): number | undefined => {
  const t = s.replace(/\s/g, '').replace(',', '.');
  if (!t || t === '-') return undefined;
  const n = Number(t);
  return isFinite(n) ? n : undefined;
};
const flat = (data: unknown): Record<string, number> => {
  const m: Record<string, number> = {};
  for (const sec of ((data as { sections?: { rows?: { id?: string; value?: unknown }[] }[] })?.sections ?? []))
    for (const r of sec.rows ?? []) if (r.id && typeof r.value === 'number' && isFinite(r.value)) m[r.id] = r.value;
  return m;
};

// Case de saisie : nombre lisible (séparateurs de milliers) au repos, saisie brute pendant la frappe.
function Cell({ value, onChange, onFocus, label }: { value: number | undefined; onChange: (v: number | undefined) => void; onFocus: () => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      aria-label={label}
      inputMode="decimal"
      className="h-8 w-full min-w-[92px] rounded border bg-background px-2 text-right text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-primary/40"
      value={draft ?? fmt(value)}
      onFocus={(e) => { setDraft(value == null ? '' : String(value)); onFocus(); const el = e.target; requestAnimationFrame(() => el.select()); }}
      onChange={(e) => { setDraft(e.target.value); onChange(parse(e.target.value)); }}
      onBlur={() => setDraft(null)}
    />
  );
}

const NO_EVENTS: CashEvent[] = [];

export function ForecastPanel({ clientId, currency, activity, period, events = NO_EVENTS }: { clientId: string; currency: string; activity?: string | null; period: string; events?: CashEvent[] }) {
  const lines = useMemo(() => forecastLines(activity), [activity]);
  const resId = useMemo(() => lines.find((l) => l.kind === 'result')!.id, [lines]);
  const [fc, setFc] = useState<ByMonth>({});
  const [actuals, setActuals] = useState<ByMonth>({});
  const [stored, setStored] = useState<Set<string>>(new Set());
  const [candidates, setCandidates] = useState<{ name: string; path: string }[]>([]);
  const [start, setStart] = useState<string>(monthKey(period));
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [growth, setGrowth] = useState('0');
  const [focus, setFocus] = useState<{ id: string; i: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Exercice affiché : 12 mois à partir du début du prévisionnel, calé sur celui qui contient le mois du dossier.
  const windowStart = useCallback((months: string[], act: string[]) => {
    const p = monthKey(period);
    if (months.length) {
      let s = months[0];
      while (shiftMonth(s, 12) <= p) s = shiftMonth(s, 12);
      return s > months[months.length - 1] ? months[0] : s;
    }
    return act.filter((a) => a > shiftMonth(p, -12) && a <= p)[0] ?? p;
  }, [period]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true); setErr(null);
      const [f, sd, fl] = await Promise.all([
        supabase.from('client_forecasts' as never).select('period, values').eq('client_id', clientId),
        supabase.from('standardized_data' as never).select('period, data').eq('client_id', clientId).eq('is_current', true),
        supabase.from('files' as never).select('original_name, storage_path').eq('client_id', clientId),
      ]);
      if (!alive) return;
      if (f.error) {
        if (/client_forecasts|schema cache|does not exist/i.test(f.error.message)) setMissingTable(true); else setErr(f.error.message);
      }
      const next: ByMonth = {};
      for (const r of ((f.data ?? []) as { period: string; values: Record<string, unknown> }[])) next[monthKey(r.period)] = cleanValues(lines, r.values);
      const act: ByMonth = {};
      for (const r of ((sd.data ?? []) as { period: string; data: unknown }[])) act[monthKey(r.period)] = flat(r.data);
      const seen = new Set<string>();
      const files = ((fl.data ?? []) as { original_name?: string; storage_path?: string }[])
        .filter((x) => x.storage_path && FORECAST_FILE.test(x.original_name ?? '') && /\.(xlsx|xls|csv)$/i.test(x.original_name ?? ''))
        .filter((x) => (seen.has(x.original_name!) ? false : (seen.add(x.original_name!), true)))
        .map((x) => ({ name: x.original_name!, path: x.storage_path! }));
      setFc(next); setActuals(act); setStored(new Set(Object.keys(next))); setCandidates(files);
      setStart(windowStart(Object.keys(next).filter((p) => Object.keys(next[p]).length).sort(), Object.keys(act).sort()));
      setDirty(false); setLoading(false);
    })();
    return () => { alive = false; };
  }, [clientId, lines, windowStart]);

  const months = useMemo(() => monthRange(start, 12), [start]);
  const isActual = useCallback((p: string) => typeof actuals[p]?.ca === 'number', [actuals]);
  const lastActual = useMemo(() => Object.keys(actuals).filter(isActual).sort().pop() ?? null, [actuals, isActual]);
  const cash = useMemo(() => projectCash(lines, months, fc, actuals, events), [lines, months, fc, actuals, events]);
  // Effet des échéances notées (loyer annuel, impôt, matériel…) sur la trésorerie de chaque mois affiché.
  const noted = useMemo(() => months.map((p) => monthlyEffect(events, p)), [events, months]);
  const hasAny = useMemo(() => Object.values(fc).some((v) => Object.keys(v).length), [fc]);

  const touch = () => { setDirty(true); setSaved(false); };
  const setCell = (p: string, id: string, v: number | undefined) => {
    setFc((prev) => { const m = { ...(prev[p] ?? {}) }; if (v == null) delete m[id]; else m[id] = v; return { ...prev, [p]: m }; });
    touch();
  };
  const extendRight = () => {
    if (!focus) return;
    const v = fc[months[focus.i]]?.[focus.id];
    setFc((prev) => {
      const next = { ...prev };
      for (const p of months.slice(focus.i + 1)) { const m = { ...(next[p] ?? {}) }; if (v == null) delete m[focus.id]; else m[focus.id] = v; next[p] = m; }
      return next;
    });
    touch();
  };
  const seed = () => {
    const target = months.filter((p) => !isActual(p));
    const prop = seedFromHistory(lines, actuals, target, { growthPct: parse(growth) ?? 0 });
    if (!Object.keys(prop).length) { setErr("Aucun mois réalisé dans ce dossier : rien à reconduire. Saisis la grille ou importe un fichier."); return; }
    setFc((prev) => {
      const next = { ...prev };
      for (const p of target) { const m = { ...(next[p] ?? {}) }; for (const [id, v] of Object.entries(prop[p] ?? {})) if (m[id] == null) m[id] = v; next[p] = m; }
      return next;
    });
    setErr(null); touch();
    setInfo(`Cases vides pré-remplies sur ${target.length} mois à venir, à partir des derniers mois réalisés. Les cases déjà saisies ne sont pas touchées.`);
  };
  const clearWindow = async () => {
    if (!(await askConfirm({ title: 'Vider le prévisionnel des 12 mois affichés ?', description: 'Les cases sont vidées à l’écran ; rien n’est perdu tant que tu n’enregistres pas.', confirmLabel: 'Vider', danger: true }))) return;
    setFc((prev) => { const next = { ...prev }; for (const p of months) next[p] = {}; return next; });
    touch(); setInfo(null);
  };

  const applyImport = (name: string, sheet: string, parsed: ParsedForecast) => {
    const ms = Object.keys(parsed.months).sort();
    setFc((prev) => {
      const next = { ...prev };
      for (const p of ms) next[p] = { ...(prev[p]?.cash_other != null ? { cash_other: prev[p].cash_other } : {}), ...cleanValues(lines, parsed.months[p]) };
      return next;
    });
    setStart(windowStart(ms, []));
    const off = ms.filter((p) => parsed.fileResult[p] != null && Math.abs((resultOf(lines, parsed.months[p]) ?? 0) - parsed.fileResult[p]) > 1);
    const worst = off.reduce((a, p) => Math.max(a, Math.abs((resultOf(lines, parsed.months[p]) ?? 0) - parsed.fileResult[p])), 0);
    setInfo([
      `${ms.length} mois lus dans « ${name} »${sheet ? ` (feuille ${sheet})` : ''}, ${new Set(parsed.matched.map((m) => m.id)).size} postes reconnus.`,
      parsed.ignored.length ? `Lignes non reprises : ${parsed.ignored.slice(0, 6).join(', ')}${parsed.ignored.length > 6 ? '…' : ''}.` : '',
      off.length ? `Le résultat recalculé diffère de celui du fichier sur ${off.length} mois (jusqu'à ${fmt(worst)} ${currency}) : une charge du fichier n'a pas été reprise.` : (Object.keys(parsed.fileResult).length ? 'Le résultat recalculé retombe sur celui du fichier.' : ''),
      'Vérifie, corrige, puis enregistre.',
    ].filter(Boolean).join(' '));
    setErr(null); touch();
  };
  const readWorkbook = async (name: string, buf: ArrayBuffer) => {
    const XLSX = await import('xlsx'); // chargé seulement à l'import d'un fichier
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    let best: { sheet: string; parsed: ParsedForecast } | null = null;
    for (const sheet of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, raw: true, defval: null }) as unknown[][];
      const parsed = parseForecastSheet(rows, lines);
      if (Object.keys(parsed.months).length && (!best || parsed.matched.length > best.parsed.matched.length)) best = { sheet, parsed };
    }
    if (!best) { setErr(`Aucune grille « postes en lignes, mois en colonnes » reconnue dans « ${name} ».`); return; }
    applyImport(name, wb.SheetNames.length > 1 ? best.sheet : '', best.parsed);
  };
  const importLocal = async (file: File | undefined) => {
    if (!file) return;
    setBusy('import'); setErr(null);
    try { await readWorkbook(file.name, await file.arrayBuffer()); } catch (e) { setErr(`Lecture impossible : ${(e as Error).message}`); }
    setBusy(null); if (fileRef.current) fileRef.current.value = '';
  };
  const importDeposited = async (c: { name: string; path: string }) => {
    setBusy(c.path); setErr(null);
    try {
      const { data, error } = await supabase.storage.from(BUCKET).download(c.path);
      if (error || !data) throw new Error(error?.message ?? 'fichier introuvable');
      await readWorkbook(c.name, await data.arrayBuffer());
    } catch (e) { setErr(`Lecture impossible : ${(e as Error).message}`); }
    setBusy(null);
  };

  const save = async () => {
    setSaving(true); setErr(null);
    const { data: u } = await supabase.auth.getUser();
    const rows = Object.keys(fc).filter((p) => Object.keys(fc[p]).length || stored.has(p))
      .map((p) => ({ client_id: clientId, period: p, values: cleanValues(lines, fc[p]), updated_at: new Date().toISOString(), updated_by: u.user?.id ?? null }));
    const { error } = rows.length ? await supabase.from('client_forecasts' as never).upsert(rows as never, { onConflict: 'client_id,period' }) : { error: null };
    setSaving(false);
    if (error) { setErr(error.message); return; }
    setStored(new Set(rows.map((r) => r.period))); setDirty(false); setSaved(true); setTimeout(() => setSaved(false), 2500);
  };

  if (loading) return <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> Chargement du prévisionnel…</div>;
  if (missingTable) return <p className="text-sm text-warn">Le prévisionnel n'est pas encore activé sur cette base (table à créer). Préviens l'équipe technique.</p>;

  const total = (get: (p: string) => number | null | undefined) => { const xs = months.map(get).filter((x): x is number => typeof x === 'number'); return xs.length ? xs.reduce((a, b) => a + b, 0) : null; };
  const caTotal = total((p) => fc[p]?.ca);
  const stickyL = 'sticky left-0 z-[1] bg-card';
  return (
    <div className="space-y-4">
      <ol className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2 xl:grid-cols-4">
        <li className="rounded-lg border p-3"><b className="text-foreground">1 · Démarre la grille</b><br />Reconduis les derniers mois réalisés, ou lis le fichier de prévisionnel du client.</li>
        <li className="rounded-lg border p-3"><b className="text-foreground">2 · Corrige à la main</b><br />Chaque case est modifiable. Le résultat et la trésorerie se recalculent seuls.</li>
        <li className="rounded-lg border p-3"><b className="text-foreground">3 · Note les échéances</b><br />Dans la liste des échéances : ce qui ne tombe pas tous les mois (loyer annuel, impôt, matériel). La trésorerie en tient compte.</li>
        <li className="rounded-lg border p-3"><b className="text-foreground">4 · Enregistre, puis régénère</b><br />Le rapport gagne une page « Prévisionnel » et la trésorerie projetée à la prochaine génération.</li>
      </ol>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => setStart(shiftMonth(start, -12))} title="12 mois plus tôt" aria-label="12 mois plus tôt"><ChevronLeft className="w-4 h-4" /></Button>
          <input type="month" aria-label="Premier mois affiché" className="h-9 rounded border bg-background px-2 text-sm" value={start.slice(0, 7)} onChange={(e) => e.target.value && setStart(`${e.target.value}-01`)} />
          <Button variant="outline" size="sm" onClick={() => setStart(shiftMonth(start, 12))} title="12 mois plus tard" aria-label="12 mois plus tard"><ChevronRight className="w-4 h-4" /></Button>
        </div>
        <span className="mx-1 h-6 w-px bg-border" />
        <Button variant="outline" size="sm" onClick={seed} disabled={!lastActual} title={lastActual ? 'Remplit les cases vides des mois à venir' : 'Aucun mois réalisé dans ce dossier'}>
          <Sparkles className="w-3.5 h-3.5 mr-1.5" /> Pré-remplir depuis l'historique
        </Button>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">CA
          <input aria-label="Évolution du CA en pourcentage" className="h-8 w-16 rounded border bg-background px-2 text-right text-sm" inputMode="decimal" value={growth} onChange={(e) => setGrowth(e.target.value)} /> % vs moyenne
        </label>
        <span className="mx-1 h-6 w-px bg-border" />
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => importLocal(e.target.files?.[0])} />
        <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={!!busy}>
          {busy === 'import' ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5 mr-1.5" />} Importer un fichier
        </Button>
        {candidates.map((c) => (
          <Button key={c.path} variant="outline" size="sm" onClick={() => importDeposited(c)} disabled={!!busy} title="Fichier déjà déposé dans le dossier">
            {busy === c.path ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5 mr-1.5" />} Lire « {c.name} »
          </Button>
        ))}
        <span className="flex-1" />
        <Button variant="outline" size="sm" onClick={extendRight} disabled={!focus} title="Recopie la case sélectionnée sur les mois suivants de la même ligne">
          <CopyPlus className="w-3.5 h-3.5 mr-1.5" /> Recopier sur les mois suivants
        </Button>
        {hasAny && <Button variant="ghost" size="sm" onClick={clearWindow} title="Vide les 12 mois affichés"><Eraser className="w-3.5 h-3.5 mr-1.5" /> Vider</Button>}
        {dirty && !saving && <span className="text-[11px] text-warn">Modifications non enregistrées</span>}
        <Button size="sm" onClick={save} disabled={saving || !dirty}>
          {saving ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : saved ? <Check className="w-4 h-4 mr-1.5" /> : <Save className="w-4 h-4 mr-1.5" />}{saved ? 'Enregistré' : 'Enregistrer'}
        </Button>
      </div>

      {err && <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{err}</p>}
      {info && <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">{info}</p>}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th className={`${stickyL} px-3 py-2 text-left font-medium`}>Poste <span className="font-normal">({currency})</span></th>
              {months.map((p) => (
                <th key={p} className="px-1.5 py-2 text-right font-medium whitespace-nowrap">
                  {monthShort(p)}
                  <span className={`block text-[10px] font-normal ${isActual(p) ? 'text-good' : ''}`}>{isActual(p) ? 'réalisé connu' : 'à venir'}</span>
                </th>
              ))}
              <th className="px-3 py-2 text-right font-medium whitespace-nowrap">Total 12 mois</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const border = l.kind === 'result' || l.kind === 'cash' || l.kind === 'cash_move' ? 'border-t-2 border-foreground/70' : 'border-t';
              if (l.kind === 'result') {
                const tot = total((p) => resultOf(lines, fc[p]));
                return (
                  <tr key={l.id} className="bg-muted/30">
                    <th scope="row" className={`sticky left-0 z-[1] bg-muted px-3 py-2 text-left font-semibold ${border}`}>{l.label}</th>
                    {months.map((p) => {
                      const f = resultOf(lines, fc[p]); const a = actualResultOf(lines, actuals[p]);
                      return (
                        <td key={p} className={`px-1.5 py-2 text-right tabular-nums ${border}`}>
                          <span className={`font-semibold ${f != null && f < 0 ? 'text-destructive' : ''}`}>{f == null ? '—' : fmt(f)}</span>
                          {f != null && fc[p]?.ca ? <span className="block text-[11px] text-muted-foreground">{((f / fc[p].ca) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % du CA</span> : null}
                          {a != null && <span className="block text-[11px] text-good">réel {fmt(a)}</span>}
                        </td>
                      );
                    })}
                    <td className={`px-3 py-2 text-right font-semibold tabular-nums ${border}`}>{tot == null ? '—' : fmt(tot)}
                      {tot != null && caTotal ? <span className="block text-[11px] font-normal text-muted-foreground">{((tot / caTotal) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % du CA</span> : null}
                    </td>
                  </tr>
                );
              }
              if (l.kind === 'cash') {
                return (<Fragment key={l.id}>
                  {events.length > 0 && (
                    <tr>
                      <th scope="row" className={`${stickyL} px-3 py-2 text-left font-normal border-t`}>Échéances notées
                        <span className="block text-[11px] text-muted-foreground leading-snug max-w-[250px]">Reprises de la liste des échéances : paiements à leur date, moins la part déjà comptée dans les charges.</span>
                      </th>
                      {months.map((p, i) => (
                        <td key={p} className={`px-1.5 py-2 pr-3 text-right tabular-nums border-t ${typeof actuals[p]?.cash_end === 'number' ? 'text-muted-foreground/50' : noted[i] < 0 ? 'text-destructive' : ''}`}
                          title={typeof actuals[p]?.cash_end === 'number' ? 'Mois clos : déjà dans la trésorerie réalisée' : undefined}>
                          {noted[i] ? `${noted[i] > 0 ? '+' : '−'}${fmt(Math.abs(noted[i]))}` : '—'}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right tabular-nums border-t">{(() => { const t = noted.reduce((a, b) => a + b, 0); return t ? `${t > 0 ? '+' : '−'}${fmt(Math.abs(t))}` : '—'; })()}</td>
                    </tr>
                  )}
                  <tr className="bg-muted/30">
                    <th scope="row" className={`sticky left-0 z-[1] bg-muted px-3 py-2 text-left font-semibold ${border}`}>{l.label}
                      <span className="block text-[11px] font-normal text-muted-foreground">Dernière trésorerie réalisée, puis résultat prévu, autres mouvements{events.length ? ' et échéances notées' : ''}.</span>
                    </th>
                    {months.map((p, i) => {
                      const real = typeof actuals[p]?.cash_end === 'number';
                      return <td key={p} className={`px-1.5 py-2 text-right tabular-nums ${border} ${cash[i] != null && cash[i]! < 0 ? 'text-destructive' : ''}`}>
                        <span className="font-semibold">{cash[i] == null ? '—' : fmt(cash[i])}</span>
                        {cash[i] != null && <span className={`block text-[11px] ${real ? 'text-good' : 'text-muted-foreground'}`}>{real ? 'réel' : 'projetée'}</span>}
                      </td>;
                    })}
                    <td className={`px-3 py-2 ${border}`} />
                  </tr>
                </Fragment>);
              }
              const tot = total((p) => fc[p]?.[l.id]);
              return (
                <tr key={l.id}>
                  <th scope="row" className={`${stickyL} px-3 py-1.5 text-left font-normal align-top min-w-[230px] ${border}`}>
                    {l.label}
                    {l.hint && <span className="block text-[11px] text-muted-foreground leading-snug max-w-[250px]">{l.hint}</span>}
                  </th>
                  {months.map((p, i) => {
                    const a = actuals[p]?.[l.id];
                    return (
                      <td key={p} className={`px-1 py-1.5 align-top ${border}`}>
                        <Cell value={fc[p]?.[l.id]} label={`${l.label}, ${monthShort(p)}`} onChange={(v) => setCell(p, l.id, v)} onFocus={() => setFocus({ id: l.id, i })} />
                        {typeof a === 'number' && <span className="block pr-2 pt-0.5 text-right text-[11px] tabular-nums text-good">réel {fmt(a)}</span>}
                      </td>
                    );
                  })}
                  <td className={`px-3 py-1.5 text-right align-top tabular-nums ${border}`}>
                    <span className="inline-block pt-1.5">{tot == null ? '—' : fmt(tot)}</span>
                    {l.kind === 'cost' && tot != null && caTotal ? <span className="block text-[11px] text-muted-foreground">{((tot / caTotal) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} % du CA</span> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Postes saisis : {inputLines(lines).length}. Le résultat ({lines.find((l) => l.id === resId)?.label.toLowerCase()}) est le CA moins les charges saisies. La trésorerie part de la dernière trésorerie réalisée
        {lastActual ? ` (${monthShort(lastActual)})` : ''} ; les sorties qui ne tombent pas tous les mois (loyer annuel, impôt, matériel) se notent une fois dans la liste des échéances ; un mouvement isolé peut aussi se saisir sur la ligne « Autres mouvements de trésorerie », en négatif.
      </p>
    </div>
  );
}
