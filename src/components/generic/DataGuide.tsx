// Guide du mois (page Données) : les 4 étapes, leur état, et l'étape à faire maintenant. Un clic mène à l'étape.
// Et la liste des pièces attendues pour le secteur (ce qui fait foi, ce qui est lu à défaut, ce qui manque).
import { AlertTriangle, ArrowRight, CheckCircle2, CircleDashed, OctagonX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { currentStep, type CoverRow, type GuideStep } from '../../../supabase/functions/_shared/dataGuide';

const STATE: Record<GuideStep['state'], { cls: string; Icon: typeof CheckCircle2; label: string }> = {
  done: { cls: 'text-emerald-700', Icon: CheckCircle2, label: 'fait' },
  todo: { cls: 'text-muted-foreground', Icon: CircleDashed, label: 'à faire' },
  warn: { cls: 'text-amber-700', Icon: AlertTriangle, label: 'à reprendre' },
  blocked: { cls: 'text-red-700', Icon: OctagonX, label: 'bloqué' },
};

export const stepAnchor = (key: GuideStep['key']) => `donnees-${key}`;

/** Fait défiler jusqu'à l'étape et la signale un instant. */
export function goToStep(key: GuideStep['key']) {
  const el = document.getElementById(stepAnchor(key));
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  el.classList.add('ring-2', 'ring-primary/40');
  window.setTimeout(() => el.classList.remove('ring-2', 'ring-primary/40'), 1600);
}

export function DataGuide({ steps, onAction }: { steps: GuideStep[]; onAction?: (s: GuideStep) => void }) {
  const now = currentStep(steps);
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-center gap-3 flex-wrap mb-3">
        <h2 className="text-sm font-semibold">Où en est le mois</h2>
        {now
          ? <span className="text-sm text-muted-foreground">À faire maintenant : <b className="text-foreground">{now.cta}</b></span>
          : <span className="text-sm text-emerald-700">Tout est fait : les chiffres alimentent le rapport.</span>}
        {now && <Button size="sm" className="ml-auto" onClick={() => (onAction ? onAction(now) : goToStep(now.key))}>{now.cta}<ArrowRight className="w-3.5 h-3.5 ml-1.5" /></Button>}
      </div>
      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((s, i) => {
          const st = STATE[s.state];
          const isNow = now?.key === s.key;
          return (
            <li key={s.key}>
              <button type="button" onClick={() => goToStep(s.key)}
                className={`w-full h-full text-left rounded-lg border px-3 py-2.5 transition-colors hover:bg-muted/60 ${isNow ? 'border-primary bg-primary/5' : 'bg-background'}`}>
                <span className="flex items-center gap-2 text-sm font-medium">
                  <span className={`grid place-items-center w-5 h-5 rounded-full text-[11px] ${s.state === 'done' ? 'bg-emerald-100 text-emerald-700' : isNow ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>{i + 1}</span>
                  {s.title}
                  <span className={`ml-auto inline-flex items-center gap-1 text-[11px] font-normal ${st.cls}`}><st.Icon className="w-3.5 h-3.5" />{st.label}</span>
                </span>
                <span className="block mt-1 text-xs text-muted-foreground leading-snug">{s.detail}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Pièces attendues pour le secteur, par grand poste : ✓ la pièce qui fait foi, ~ une pièce de repli, ✗ rien. */
export function SectorChecklist({ rows, sectorLabel }: { rows: CoverRow[]; sectorLabel: string }) {
  return (
    <div className="rounded-lg border bg-background">
      <div className="px-3 py-2 border-b text-xs font-medium">Pièces attendues pour le secteur : {sectorLabel}</div>
      <ul className="divide-y text-sm">
        {rows.map((r) => (
          <li key={r.key} className="px-3 py-1.5 flex items-start gap-2">
            <span className={`mt-0.5 w-4 text-center font-semibold ${r.state === 'ok' ? 'text-emerald-600' : r.state === 'partial' ? 'text-amber-600' : r.essential ? 'text-destructive' : 'text-muted-foreground'}`}>
              {r.state === 'ok' ? '✓' : r.state === 'partial' ? '~' : r.essential ? '✗' : '·'}
            </span>
            <span className="min-w-0">
              <span className="font-medium">{r.label}</span>{!r.essential && <span className="text-muted-foreground text-xs"> (utile)</span>}
              <span className="block text-xs text-muted-foreground">
                {r.state === 'ok' ? `${r.from} : la pièce qui fait foi.`
                  : r.state === 'partial' ? `Lu dans « ${r.from} », à défaut. Plus fiable : ${r.hint}.`
                  : `Manque ${r.hint}.`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
