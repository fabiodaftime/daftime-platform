// Page Données : la barre d'étapes (3 vues, leur état, l'action à faire maintenant) et la couverture des pièces du
// secteur en liste compacte (ce qui fait foi, ce qui est lu à défaut, ce qui manque).
import { AlertTriangle, ArrowRight, Check, CheckCircle2, OctagonX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CoverRow, DataView, DataViewKey, GuideStep } from '../../../supabase/functions/_shared/dataGuide';

const BADGE: Record<GuideStep['state'], { cls: string; title: string }> = {
  done: { cls: 'bg-[hsl(var(--good)/0.14)] text-[hsl(var(--good))]', title: 'fait' },
  todo: { cls: 'bg-muted text-muted-foreground', title: 'à faire' },
  warn: { cls: 'bg-amber-100 text-amber-800', title: 'à reprendre' },
  blocked: { cls: 'bg-red-100 text-red-700', title: 'bloqué' },
};

/** Barre du haut de la page Données : le mois, les 3 vues cliquables, et un seul bouton pour la suite. */
export function DataStepBar({ month, views, active, onPick, now, onAction }: {
  month: string; views: DataView[]; active: DataViewKey; onPick: (v: DataViewKey) => void;
  now: GuideStep | null; onAction: (s: GuideStep) => void;
}) {
  const cur = views.find((v) => v.key === active);
  return (
    <div className="surface px-4 py-3">
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
        <h1 className="text-base font-semibold whitespace-nowrap">Données <span className="capitalize">{month}</span></h1>
        <ol className="flex items-center gap-1 flex-wrap" role="tablist" aria-label="Étapes du mois">
          {views.map((v, i) => {
            const on = v.key === active;
            const b = BADGE[v.state];
            return (
              <li key={v.key} className="flex items-center gap-1">
                {i > 0 && <span className="w-3 h-px bg-border" aria-hidden />}
                <button type="button" role="tab" aria-selected={on} onClick={() => onPick(v.key)} title={`${b.title} : ${v.detail}`}
                  className={`flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-lg text-sm transition-colors ${on ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
                  <span className={`w-6 h-6 rounded-full grid place-items-center text-xs num ${on && v.state !== 'done' ? 'bg-primary text-primary-foreground' : b.cls}`}>
                    {v.state === 'done' ? <Check className="w-3.5 h-3.5" /> : v.state === 'warn' ? <AlertTriangle className="w-3.5 h-3.5" /> : v.state === 'blocked' ? <OctagonX className="w-3.5 h-3.5" /> : i + 1}
                  </span>
                  {v.title}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="ml-auto flex items-center gap-3">
          {now
            ? <Button size="sm" onClick={() => onAction(now)}>{now.cta}<ArrowRight className="w-3.5 h-3.5 ml-1.5" /></Button>
            : <span className="text-sm inline-flex items-center gap-1.5 text-[hsl(var(--good))] font-medium"><CheckCircle2 className="w-4 h-4" />Mois prêt pour le rapport</span>}
        </div>
      </div>
      {cur && <p className="mt-1.5 text-xs text-muted-foreground">{cur.steps.map((s) => s.detail).join(' ')}</p>}
    </div>
  );
}

/** Pièces attendues pour le secteur, une ligne par grand poste : ✓ la pièce qui fait foi, ~ une pièce de repli, ✗ rien. */
export function SectorChecklist({ rows }: { rows: CoverRow[] }) {
  return (
    <ul className="divide-y text-sm">
      {rows.map((r) => (
        <li key={r.key} className="py-1.5 flex items-start gap-2"
          title={r.state === 'ok' ? `${r.from} : la pièce qui fait foi.` : r.state === 'partial' ? `Lu dans « ${r.from} », à défaut. Plus fiable : ${r.hint}.` : `Manque ${r.hint}.`}>
          <span className={`mt-0.5 w-4 text-center font-semibold ${r.state === 'ok' ? 'text-emerald-600' : r.state === 'partial' ? 'text-amber-600' : r.essential ? 'text-destructive' : 'text-muted-foreground'}`}>
            {r.state === 'ok' ? '✓' : r.state === 'partial' ? '~' : r.essential ? '✗' : '·'}
          </span>
          <span className="min-w-0 flex-1">
            <span className={r.state === 'ok' ? '' : 'font-medium'}>{r.label}</span>{!r.essential && <span className="text-muted-foreground text-xs"> (utile)</span>}
            {r.state !== 'ok' && <span className="block text-xs text-muted-foreground">{r.state === 'partial' ? `À défaut : ${r.from}. Mieux : ${r.hint}.` : `Manque ${r.hint}.`}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}
