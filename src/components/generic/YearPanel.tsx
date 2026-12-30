// VUE D'ANNÉE (onglet du cockpit) : les 12 mois jusqu'au mois ouvert, côte à côte, et le total de l'année recalculé
// (jamais une somme de ratios). Les faits de l'année d'abord, puis le tableau complet ; pour un groupe, ce que chaque
// dossier apporte sur l'année. Aucune IA : tout est calculé depuis les mois lus. Calcul : _shared/yearView.ts.
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { ClipboardCopy } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { periodLabel } from '@/lib/genericApi';
import { buildYear, monthName, monthShort, yearTsv, type YearMonthInput } from '../../../supabase/functions/_shared/yearView';
import { getCatalog } from '../../../supabase/functions/_shared/templates';

const num = (n: number | null, unit: string) => {
  if (n == null) return '';
  if (unit === '%') return `${n.toFixed(1).replace('.', ',')} %`;
  if (unit === 'x') return `${n.toFixed(2).replace('.', ',')}`;
  return Math.round(n).toLocaleString('fr-FR');
};
// Postes clés mis en tête (compteurs), dans l'ordre de la doctrine ; seuls ceux que le dossier porte s'affichent.
const HEAD = ['ca', 'cm3', 'cm3_rate', 'ebitda', 'mer', 'breakeven_roas', 'cash_end'];

export function YearPanel({ clientId, currency, period, onOpenMonth }: { clientId: string; currency: string; period: string; onOpenMonth?: (period: string) => void }) {
  const [months, setMonths] = useState<YearMonthInput[]>([]);
  const [config, setConfig] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setErr(null);
    const end = `${period.slice(0, 7)}-01`;
    const d = new Date(`${end}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 11);
    const start = d.toISOString().slice(0, 10);
    const [c, sd] = await Promise.all([
      supabase.from('clients' as never).select('activity_types:activity_type_id(config)').eq('id', clientId).maybeSingle(),
      supabase.from('standardized_data' as never).select('period, sections:data->sections, meta:data->meta, breakdowns:data->breakdowns')
        .eq('client_id', clientId).eq('is_current', true).gte('period', start).lte('period', end).order('period'),
    ]);
    if (sd.error) setErr(sd.error.message);
    setConfig(((c.data as unknown) as { activity_types?: { config?: unknown } } | null)?.activity_types?.config ?? null);
    setMonths((((sd.data ?? []) as unknown) as { period: string; sections: unknown; meta: unknown; breakdowns: unknown }[])
      .map((m) => ({ period: String(m.period).slice(0, 10), data: { sections: m.sections, meta: m.meta, breakdowns: m.breakdowns } as YearMonthInput['data'] })));
    setLoading(false);
  }, [clientId, period]);
  useEffect(() => { load(); }, [load]);

  const cat = useMemo(() => getCatalog(config), [config]);
  const v = useMemo(() => (cat ? buildYear(cat, currency, months, period) : null), [cat, currency, months, period]);

  if (loading) return <div className="space-y-4"><div className="v2-skel h-24 rounded-2xl" /><div className="v2-skel h-96 rounded-2xl" /></div>;
  if (err) return <p className="text-sm text-destructive">{err}</p>;
  if (!v) return (
    <div className="surface p-8 text-sm text-muted-foreground">
      Aucun mois lu sur les 12 mois jusqu'à {periodLabel(period)}. Dépose une pièce qui couvre l'année (compte de résultat à un mois par colonne, export sur 12 mois) dans Données,
      lis les mois d'un coup, puis reviens ici.
    </div>
  );

  const lines = v.sections.flatMap((s) => s.lines);
  const head = HEAD.map((id) => lines.find((l) => l.id === id)).filter((l): l is NonNullable<typeof l> => !!l && l.total != null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(yearTsv(v)); toast.success('Tableau copié : colle-le dans un tableur'); }
    catch { toast.error('Copie impossible depuis ce navigateur'); }
  };

  return (
    <div className="space-y-5">
      {/* Les compteurs d'abord. */}
      <section className="surface p-5 sm:p-6">
        <div className="flex items-start gap-3 flex-wrap">
          <div className="mr-auto">
            <span className="eyebrow">{monthName(v.periods[0])} → {monthName(v.periods[v.periods.length - 1])}</span>
            <p className="text-sm text-muted-foreground mt-1">{v.present} mois lu{v.present > 1 ? 's' : ''} sur {v.periods.length}, dont {v.validated} validé{v.validated > 1 ? 's' : ''}.
              {v.missing.length > 0 && <span className="text-warn"> Manque : {v.missing.map(monthName).join(', ')}. Le total ne porte que les mois lus.</span>}
              {v.missing.length === 0 && v.validated < v.present && <span className="text-warn"> Des mois ne sont pas validés : ces chiffres ne sont pas relus.</span>}</p>
          </div>
          <Button size="sm" variant="outline" onClick={copy}><ClipboardCopy className="w-3.5 h-3.5 mr-1.5" />Copier le tableau</Button>
        </div>
        <dl className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-x-6 gap-y-4 mt-5">
          {head.map((l) => (
            <div key={l.id}>
              <dt className="text-xs text-muted-foreground">{l.label}</dt>
              <dd className="text-xl font-semibold tabular-nums">{num(l.total, l.unit)}{l.unit && l.unit !== '%' && l.unit !== 'x' ? <span className="text-xs font-normal text-muted-foreground"> {l.unit}</span> : l.unit === 'x' ? <span className="text-xs font-normal text-muted-foreground"> x</span> : null}</dd>
              {l.share != null && <dd className="text-xs text-muted-foreground">{l.share.toFixed(1).replace('.', ',')} % du CA</dd>}
            </div>
          ))}
        </dl>
      </section>

      {v.facts.length > 0 && (
        <section className="surface p-5 sm:p-6">
          <h2 className="font-semibold mb-2">Ce que dit l'année</h2>
          <ol className="space-y-1.5 text-sm list-decimal pl-5">{v.facts.map((f) => <li key={f}>{f}</li>)}</ol>
          <p className="text-xs text-muted-foreground mt-3">Des faits calculés depuis les mois lus, dans l'ordre : gagne-t-on de l'argent, l'acquisition est-elle rentable, la saisonnalité, la trésorerie.</p>
        </section>
      )}

      {v.gaps.length > 0 && (
        <section className="surface p-5 sm:p-6">
          <h2 className="font-semibold mb-2">Postes sans montant certains mois</h2>
          <ul className="space-y-1 text-sm list-disc pl-5 text-warn">{v.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          <p className="text-xs text-muted-foreground mt-3">Le total de l'année ne compte rien pour ces mois : si la charge existait, la marge de l'année est surévaluée d'autant. Ouvre le mois pour la lire ou la saisir.</p>
        </section>
      )}

      {v.entities.length > 0 && (
        <section className="surface p-5 sm:p-6 overflow-x-auto">
          <h2 className="font-semibold mb-3">Quel shop gagne vraiment de l'argent sur l'année ?</h2>
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground"><tr>
              <th className="text-left font-medium py-1.5">Dossier</th><th className="text-right font-medium px-3">CA net ({currency})</th><th className="text-right font-medium px-3">Part du CA</th>
              <th className="text-right font-medium px-3">Marge après pub</th><th className="text-right font-medium px-3">en % du CA</th><th className="text-right font-medium px-3">MER</th>
              <th className="text-right font-medium px-3">Point mort pub</th><th className="text-right font-medium pl-3">Après charges fixes</th></tr></thead>
            <tbody>{v.entities.map((e) => (
              <tr key={e.name} className="border-t">
                <td className="py-1.5 font-medium">{e.name}</td><td className="text-right px-3 tabular-nums">{num(e.ca, '')}</td><td className="text-right px-3 tabular-nums">{num(e.share, '%')}</td>
                <td className={`text-right px-3 tabular-nums ${e.cm3 != null && e.cm3 < 0 ? 'text-destructive font-medium' : ''}`}>{num(e.cm3, '')}</td><td className="text-right px-3 tabular-nums">{num(e.cm3_rate, '%')}</td>
                <td className={`text-right px-3 tabular-nums ${e.mer != null && e.breakeven != null && e.mer < e.breakeven ? 'text-destructive font-medium' : ''}`}>{num(e.mer, 'x')}</td>
                <td className="text-right px-3 tabular-nums">{num(e.breakeven, 'x')}</td><td className="text-right pl-3 tabular-nums">{num(e.ebitda, '')}</td>
              </tr>))}</tbody>
          </table>
        </section>
      )}

      <section className="surface p-5 sm:p-6 overflow-x-auto">
        <h2 className="font-semibold mb-3">L'année, mois par mois</h2>
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="text-left font-medium py-1.5 sticky left-0 bg-card min-w-[220px]">Poste</th>
              {v.periods.map((p) => (
                <th key={p} className="text-right font-medium px-2 whitespace-nowrap">
                  {onOpenMonth ? <button type="button" className="underline decoration-dotted" onClick={() => onOpenMonth(p)} title={`Ouvrir ${monthName(p)}`}>{monthShort(p)}</button> : monthShort(p)}
                </th>
              ))}
              <th className="text-right font-semibold px-2 text-foreground">Année</th><th className="text-right font-medium pl-2">% du CA</th>
            </tr>
          </thead>
          <tbody>
            {v.sections.map((s) => (
              <Fragment key={s.key}>
                <tr><td colSpan={v.periods.length + 3} className="pt-4 pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground sticky left-0">{s.label}</td></tr>
                {s.lines.map((l) => (
                  <tr key={l.id} className={`border-t ${l.derived ? 'font-medium' : ''}`}>
                    <td className="py-1 sticky left-0 bg-card">{l.label}{l.unit && l.unit !== currency ? <span className="text-xs text-muted-foreground font-normal"> ({l.unit})</span> : null}</td>
                    {l.months.map((x, k) => <td key={k} className={`text-right px-2 tabular-nums ${x != null && x < 0 ? 'text-destructive' : ''}`}>{num(x, l.unit)}</td>)}
                    <td className={`text-right px-2 tabular-nums font-semibold ${l.total != null && l.total < 0 ? 'text-destructive' : ''}`}>{num(l.total, l.unit)}</td>
                    <td className="text-right pl-2 tabular-nums text-muted-foreground">{l.share != null ? `${l.share.toFixed(1).replace('.', ',')} %` : ''}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground mt-3">Colonne « Année » : les montants et les volumes sont additionnés, les marges et les ratios recalculés sur le total ; la trésorerie, le stock et les créances sont ceux du dernier mois.
          Une durée qui rapporte un stock ou une créance à l'activité (jours de stock) est calculée sur un mois moyen de la période. Les clients actifs et récurrents n'ont pas de total d'année : le même client y serait compté plusieurs fois.</p>
      </section>
    </div>
  );
}
