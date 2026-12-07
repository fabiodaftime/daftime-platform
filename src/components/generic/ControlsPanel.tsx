// Contrôles croisés du mois + indice de fiabilité (/100), calculés par le moteur à la standardisation.
// Chaque contrôle : OK · écart (montants, explication, action) · non contrôlable (pièce à fournir).
import { ChevronRight } from 'lucide-react';
import type { Control, Reliability } from '../../../supabase/functions/_shared/controls';
import { CYCLE_LABELS, CYCLE_ORDER, type AuditCoverage, type AuditCycle } from '../../../supabase/functions/_shared/auditPlan';

const STATUS: Record<Control['status'], { label: string; cls: string }> = {
  ok: { label: 'OK', cls: 'bg-emerald-100 text-emerald-800' },
  ecart: { label: 'Écart', cls: 'bg-amber-100 text-amber-800' },
  non_controlable: { label: 'Non contrôlable', cls: 'bg-muted text-muted-foreground' },
};
// Conclusion de la revue d'ensemble : un texte pour l'équipe, jamais un blocage.
const CONCLUSION_TONE: Record<string, string> = {
  sans_ecart: 'bg-emerald-50 text-emerald-900', ecarts_mineurs: 'bg-muted/40 text-foreground',
  a_trancher: 'bg-amber-50 text-amber-900', ecarts_significatifs: 'bg-red-50 text-red-900',
};
export const reliabilityTone = (s: number) => (s >= 90 ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : s >= 70 ? 'text-amber-800 bg-amber-50 border-amber-200' : 'text-red-700 bg-red-50 border-red-200');

/** compact : un contrôle qui concorde tient sur une ligne (détail au clic) ; les écarts et les contrôles impossibles restent ouverts. */
export function ControlsPanel({ controls, reliability, coverage, bare = false, compact = false }: { controls?: Control[] | null; reliability?: Reliability | null; coverage?: AuditCoverage | null; bare?: boolean; compact?: boolean }) {
  if (!controls?.length && !reliability) return null;
  const order = { ecart: 0, non_controlable: 1, ok: 2 } as const;
  const list = [...(controls ?? [])].sort((a, b) => order[a.status] - order[b.status]);
  // Programme d'audit : dès qu'un contrôle porte un cycle, la liste est rangée par cycle (ventes, achats, personnel…),
  // les contrôles sans cycle à la fin. Les tests non réalisés faute de pièce sont listés sous leur cycle, sans statut.
  const byCycle = list.some((c) => c.cycle);
  const groups: { key: AuditCycle | 'autres'; label: string; items: Control[] }[] = byCycle
    ? [...CYCLE_ORDER.map((k) => ({ key: k, label: CYCLE_LABELS[k], items: list.filter((c) => c.cycle === k) })),
       { key: 'autres' as const, label: 'Autres contrôles', items: list.filter((c) => !c.cycle) }]
        .filter((g) => g.items.length || (coverage?.not_covered ?? []).some((n) => n.cycle === g.key))
    : [{ key: 'autres', label: '', items: list }];
  const count = (items: Control[]) => {
    const e = items.filter((c) => c.status === 'ecart').length, n = items.filter((c) => c.status === 'non_controlable').length, o = items.length - e - n;
    return [o ? `${o} OK` : '', e ? `${e} en écart` : '', n ? `${n} non contrôlable${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  };
  return (
    <div className={`${bare ? 'mb-3' : 'mb-5'} border rounded-lg bg-background`}>
      {!bare && <div className="flex flex-wrap items-center gap-3 px-3 py-2.5 border-b">
        <div className="text-sm font-medium">Contrôles du mois</div>
        {reliability && (
          <div className={`ml-auto inline-flex items-baseline gap-1.5 px-2.5 py-1 rounded border text-sm ${reliabilityTone(reliability.score)}`}
            title={`Complétude des sources ${Math.round(reliability.completeness * 100)} % × contrôles ${Math.round(reliability.controls * 100)} % × débits classés ${Math.round(reliability.classified * 100)} %`}>
            <span className="text-xs">Fiabilité</span><b className="tabular-nums text-base">{reliability.score}</b><span className="text-xs">/100</span>
          </div>
        )}
      </div>}
      {reliability && reliability.score < 90 && (
        <p className="px-3 pt-2 text-xs text-muted-foreground">
          Cible avant envoi au client : 90. {reliability.missing.length ? <>Sources manquantes : <b>{reliability.missing.join(', ')}</b>. </> : null}
          Complétude {Math.round(reliability.completeness * 100)} % · contrôles {Math.round(reliability.controls * 100)} % · débits classés {Math.round(reliability.classified * 100)} %.
        </p>
      )}
      {coverage?.conclusion && (
        <div className={`px-3 py-2 text-sm border-b ${CONCLUSION_TONE[coverage.conclusion.level] ?? ''}`}>
          <span className="font-semibold">Conclusion du mois : {coverage.conclusion.title}.</span>{' '}
          <span className="text-xs">{coverage.conclusion.text}</span>
        </div>
      )}
      {groups.map((g) => {
        const missing = (coverage?.not_covered ?? []).filter((n) => n.cycle === g.key);
        return (
          <div key={g.key} className="border-t first:border-t-0">
            {byCycle && (
              <div className="flex flex-wrap items-baseline gap-x-3 px-3 py-1.5 bg-muted/40 text-xs">
                <span className="font-semibold uppercase tracking-wide">{g.label}</span>
                <span className="text-muted-foreground">{[count(g.items), missing.length ? `${missing.length} non couvert${missing.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')}</span>
              </div>
            )}
            <ul className="divide-y">
              {g.items.map((c) => compact && c.status === 'ok' ? (
                <li key={c.id} className="px-3 py-1.5 text-sm">
                  <details className="group">
                    <summary className="flex items-center gap-x-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <span className="w-[108px] shrink-0"><span className={`text-[11px] px-1.5 py-0.5 rounded whitespace-nowrap ${STATUS.ok.cls}`}>{STATUS.ok.label}</span></span>
                      <span className="flex-1 min-w-0">{c.label}</span>
                      <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                    </summary>
                    <div className="mt-1 pl-[120px] text-xs text-muted-foreground">{c.detail}</div>
                  </details>
                </li>
              ) : (
                <li key={c.id} className={`px-3 py-2 text-sm flex gap-x-3 gap-y-1 ${compact ? '' : 'flex-wrap'} ${compact && c.status === 'ecart' ? 'bg-amber-50/40' : ''}`}>
                  <span className={compact ? 'w-[108px] shrink-0' : 'h-fit'}><span className={`text-[11px] px-1.5 py-0.5 rounded whitespace-nowrap ${STATUS[c.status].cls}`}>{STATUS[c.status].label}</span></span>
                  <div className={`flex-1 ${compact ? 'min-w-0' : 'min-w-[220px]'}`}>
                    <div className="font-medium">{c.label}</div>
                    <div className="text-muted-foreground text-xs">{c.detail}</div>
                    {c.action && <div className="text-xs mt-0.5">→ {c.action}</div>}
                  </div>
                </li>
              ))}
            </ul>
            {missing.length > 0 && (
              <details className="px-3 py-1.5 text-xs text-muted-foreground border-t">
                <summary className="cursor-pointer">Tests non réalisés faute de pièce ({missing.length}) : sans effet sur la fiabilité</summary>
                <ul className="mt-1 space-y-0.5">
                  {missing.map((n, i) => <li key={i}><span className="text-foreground">{n.test}</span> : {n.missing}</li>)}
                </ul>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}
