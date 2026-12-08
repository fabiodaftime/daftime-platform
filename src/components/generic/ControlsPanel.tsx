// Contrôles du mois, notés par le verdict unique (verdict.ts) : même seuil et mêmes notes que l'audit approfondi et le score.
// Chaque contrôle : OK · écart (négligeable, mineur, significatif, à trancher) · variation à expliquer · non contrôlable.
import { ChevronRight } from 'lucide-react';
import type { Control } from '../../../supabase/functions/_shared/controls';
import type { Graded } from '../../../supabase/functions/_shared/verdict';
import { CYCLE_LABELS, CYCLE_ORDER, type AuditConclusion, type AuditCoverage, type AuditCycle } from '../../../supabase/functions/_shared/auditPlan';

type Item = Control & Partial<Pick<Graded, 'grade' | 'explained' | 'stale'>>;
const TONE = { ok: 'bg-good/15 text-good', warn: 'bg-warn/15 text-warn', bad: 'bg-bad/15 text-bad', muted: 'bg-muted text-muted-foreground' };
/** Libellé et ton d'un contrôle : d'après sa note du verdict quand il en a une, sinon d'après son statut brut. */
function badge(c: Item): { label: string; cls: string } {
  if (c.explained && c.grade !== 'ok' && c.grade !== 'negligible') return { label: c.grade === 'variation' ? 'Expliquée' : 'Écart expliqué', cls: TONE.ok };
  switch (c.grade) {
    case 'ok': return { label: 'OK', cls: TONE.ok };
    case 'negligible': return { label: 'Négligeable', cls: TONE.ok };
    case 'minor': return { label: 'Écart mineur', cls: TONE.warn };
    case 'material': return { label: 'Écart significatif', cls: TONE.bad };
    case 'open': return { label: 'À trancher', cls: TONE.warn };
    case 'variation': return { label: 'À expliquer', cls: TONE.warn };
    case 'not_covered': return { label: 'Non contrôlable', cls: TONE.muted };
  }
  return c.status === 'ok' ? { label: 'OK', cls: TONE.ok } : c.status === 'ecart' ? { label: 'Écart', cls: TONE.warn } : { label: 'Non contrôlable', cls: TONE.muted };
}
const isOk = (c: Item) => c.status === 'ok' || c.grade === 'negligible';
// Conclusion de la revue d'ensemble : un texte pour l'équipe, jamais un blocage.
const CONCLUSION_TONE: Record<string, string> = {
  sans_ecart: 'bg-good/[0.07] text-good', ecarts_mineurs: 'bg-muted/40 text-foreground',
  a_trancher: 'bg-warn/[0.07] text-warn', ecarts_significatifs: 'bg-bad/[0.07] text-bad',
};
export const reliabilityTone = (s: number) => (s >= 90 ? 'text-good bg-good/[0.07] border-good/30' : s >= 70 ? 'text-warn bg-warn/[0.07] border-warn/30' : 'text-bad bg-bad/[0.07] border-bad/30');

/** compact : un contrôle qui concorde tient sur une ligne (détail au clic) ; les écarts et les contrôles impossibles restent ouverts. */
export function ControlsPanel({ controls, coverage, conclusion, bare = false, compact = false }: {
  /** Contrôles notés par le verdict du mois (monthVerdict), ou à défaut les contrôles rangés. */
  controls?: Item[] | null; coverage?: AuditCoverage | null;
  /** Conclusion recalculée avec le seuil et les notes d'aujourd'hui (sinon celle rangée avec le mois). */
  conclusion?: AuditConclusion | null; bare?: boolean; compact?: boolean;
}) {
  if (!controls?.length) return null;
  const rank = (c: Item) => (isOk(c) ? 3 : c.status === 'non_controlable' ? 2 : c.explained ? 1 : 0);
  const list = [...controls].sort((a, b) => rank(a) - rank(b));
  const concl = conclusion ?? coverage?.conclusion;
  // Programme d'audit : dès qu'un contrôle porte un cycle, la liste est rangée par cycle (ventes, achats, personnel…),
  // les contrôles sans cycle à la fin. Les tests non réalisés faute de pièce sont listés sous leur cycle, sans statut.
  const byCycle = list.some((c) => c.cycle) || !!coverage?.failed?.length;
  const groups: { key: AuditCycle | 'autres'; label: string; items: Item[] }[] = byCycle
    ? [...CYCLE_ORDER.map((k) => ({ key: k, label: CYCLE_LABELS[k], items: list.filter((c) => c.cycle === k) })),
       { key: 'autres' as const, label: 'Autres contrôles', items: list.filter((c) => !c.cycle) }]
        .filter((g) => g.items.length || (coverage?.not_covered ?? []).some((n) => n.cycle === g.key) || (coverage?.failed ?? []).some((f) => f.cycle === g.key))
    : [{ key: 'autres', label: '', items: list }];
  const count = (items: Item[]) => {
    const n = items.filter((c) => c.status === 'non_controlable').length, o = items.filter(isOk).length, e = items.length - n - o;
    return [o ? `${o} OK` : '', e ? `${e} en écart` : '', n ? `${n} non contrôlable${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  };
  return (
    <div className={`${bare ? 'mb-3' : 'mb-5'} border rounded-lg bg-background`}>
      {!bare && <div className="flex flex-wrap items-center gap-3 px-3 py-2.5 border-b"><div className="text-sm font-medium">Contrôles du mois</div></div>}
      {concl && (
        <div className={`px-3 py-2 text-sm border-b ${CONCLUSION_TONE[concl.level] ?? ''}`}>
          <span className="font-semibold">Conclusion du mois : {concl.title}.</span>{' '}
          <span className="text-xs">{concl.text}</span>
        </div>
      )}
      {groups.map((g) => {
        const missing = (coverage?.not_covered ?? []).filter((n) => n.cycle === g.key);
        // Cycle qui n'a pas tourné (erreur du moteur, C30) : dit sous son titre, jamais passé sous silence.
        const failed = (coverage?.failed ?? []).find((f) => f.cycle === g.key);
        return (
          <div key={g.key} className="border-t first:border-t-0">
            {byCycle && (
              <div className="flex flex-wrap items-baseline gap-x-3 px-3 py-1.5 bg-muted/40 text-xs">
                <span className="font-semibold uppercase tracking-wide">{g.label}</span>
                <span className="text-muted-foreground">{[count(g.items), missing.length ? `${missing.length} non couvert${missing.length > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ')}</span>
              </div>
            )}
            {failed && (
              <p className="px-3 py-2 text-xs text-bad bg-bad/[0.05] border-t">
                Ce cycle n'a pas tourné : erreur du moteur ({failed.error}). Ses tests manquent ce mois ; les autres cycles sont là. Relance la lecture du mois, et signale l'erreur si elle revient.
              </p>
            )}
            <ul className="divide-y">
              {g.items.map((c) => compact && (isOk(c) || c.explained) ? (
                <li key={c.id} className="px-3 py-1.5 text-sm">
                  <details className="group">
                    <summary className="flex items-center gap-x-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <span className="w-[120px] shrink-0"><span className={`text-[11px] px-1.5 py-0.5 rounded whitespace-nowrap ${badge(c).cls}`}>{badge(c).label}</span></span>
                      <span className="flex-1 min-w-0">{c.label}</span>
                      <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
                    </summary>
                    <div className="mt-1 pl-[132px] text-xs text-muted-foreground">{c.detail}</div>
                  </details>
                </li>
              ) : (
                <li key={c.id} className={`px-3 py-2 text-sm flex gap-x-3 gap-y-1 ${compact ? '' : 'flex-wrap'} ${compact && c.status === 'ecart' ? (c.grade === 'material' ? 'bg-bad/[0.03]' : 'bg-warn/[0.03]') : ''}`}>
                  <span className={compact ? 'w-[120px] shrink-0' : 'h-fit'}><span className={`text-[11px] px-1.5 py-0.5 rounded whitespace-nowrap ${badge(c).cls}`}>{badge(c).label}</span></span>
                  <div className={`flex-1 ${compact ? 'min-w-0' : 'min-w-[220px]'}`}>
                    <div className="font-medium">{c.label}</div>
                    <div className="text-muted-foreground text-xs">{c.detail}</div>
                    {c.action && <div className="text-xs mt-0.5">→ {c.action}</div>}
                    {c.stale && <div className="text-xs mt-0.5 text-warn">L'explication notée portait sur un autre écart : à revoir dans l'audit approfondi.</div>}
                  </div>
                </li>
              ))}
            </ul>
            {missing.length > 0 && (
              <details className="px-3 py-1.5 text-xs text-muted-foreground border-t">
                <summary className="cursor-pointer">Tests non réalisés faute de pièce ({missing.length}) : sans effet sur le score de fiabilité</summary>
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
