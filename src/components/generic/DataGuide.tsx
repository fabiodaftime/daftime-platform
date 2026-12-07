// Page Données : la barre d'étapes (3 vues, leur état, l'action à faire maintenant) et la couverture des pièces du
// secteur en liste compacte (ce qui fait foi, ce qui est lu à défaut, ce qui manque).
import { AlertTriangle, ArrowRight, Check, CheckCircle2, OctagonX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CoverRow, DataView, DataViewKey, GuideStep, StepState, ThreadStep } from '../../../supabase/functions/_shared/dataGuide';

const BADGE: Record<GuideStep['state'], { cls: string; title: string }> = {
  done: { cls: 'bg-[hsl(var(--good)/0.14)] text-[hsl(var(--good))]', title: 'fait' },
  todo: { cls: 'bg-muted text-muted-foreground', title: 'à faire' },
  warn: { cls: 'bg-amber-100 text-amber-800', title: 'à reprendre' },
  blocked: { cls: 'bg-red-100 text-red-700', title: 'bloqué' },
};

/** Barre du haut de la page Données : le mois, le fil du mois (les 3 vues de Données cliquables, puis Contrôle qualité,
 * Rapport et Publication, qui mènent à leur onglet) et un seul bouton pour la suite, celui du fil du dossier. */
export function DataStepBar({ month, views, active, onPick, after, onOpen, next, onNext }: {
  month: string; views: DataView[]; active: DataViewKey; onPick: (v: DataViewKey) => void;
  after: ThreadStep[]; onOpen: (s: ThreadStep) => void; next: ThreadStep | null; onNext: () => void;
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
                  <StepDot state={v.state} n={i + 1} strong={on && v.state !== 'done'} />
                  {v.title}
                </button>
              </li>
            );
          })}
          {/* La suite du fil, hors de Données : on y va, ce ne sont pas des vues de la page. */}
          {after.map((s, i) => (
            <li key={s.key} className="flex items-center gap-1">
              <span className="w-3 h-px bg-border" aria-hidden />
              <button type="button" onClick={() => onOpen(s)} title={`${BADGE[s.state].title} : ${s.detail}`}
                className="flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-lg text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground transition-colors">
                <StepDot state={s.state} n={views.length + i + 1} small />
                {s.title}
              </button>
            </li>
          ))}
        </ol>
        <div className="ml-auto flex items-center gap-3">
          {next
            ? <Button size="sm" onClick={onNext}>{next.cta}<ArrowRight className="w-3.5 h-3.5 ml-1.5" /></Button>
            : <span className="text-sm inline-flex items-center gap-1.5 text-[hsl(var(--good))] font-medium"><CheckCircle2 className="w-4 h-4" />Mois publié</span>}
        </div>
      </div>
      {cur && <p className="mt-1.5 text-xs text-muted-foreground">{cur.steps.map((s) => s.detail).join(' ')}</p>}
    </div>
  );
}

/** Pastille d'une étape : coche faite, alerte à reprendre, sens interdit bloquée, sinon son numéro. */
export function StepDot({ state, n, strong, small }: { state: StepState; n: number; strong?: boolean; small?: boolean }) {
  const size = small ? 'w-5 h-5 text-[11px]' : 'w-6 h-6 text-xs';
  const icon = small ? 'w-3 h-3' : 'w-3.5 h-3.5';
  return (
    <span className={`${size} rounded-full grid place-items-center num shrink-0 ${strong ? 'bg-primary text-primary-foreground' : BADGE[state].cls}`}>
      {state === 'done' ? <Check className={icon} /> : state === 'warn' ? <AlertTriangle className={icon} /> : state === 'blocked' ? <OctagonX className={icon} /> : n}
    </span>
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
