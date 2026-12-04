// Audit — ÉCARTS ENTRE DOCUMENTS : pour chaque poste vu par plusieurs documents, les valeurs lues, celle que
// le moteur a retenue et pourquoi, comment trancher, et les boutons pour décider soi-même (ou revenir en arrière).
import { useState } from 'react';
import { GitMerge, Scale, Undo2, UserCheck } from 'lucide-react';
import { KIND_LABELS, divergenceHints, isDocKind, type DocKind } from '../../../supabase/functions/_shared/docKinds';

export interface Candidate { value: number; file: string; type?: string; kind?: string; loc?: string; retained: boolean; summed?: boolean }
export interface DecisionRow {
  id: string; label: string; value: number | string | null; unit?: string; section?: string;
  confidence?: string; candidates?: Candidate[]; why?: string; auto?: number;
}
export type Decide = (id: string, value: number | null, source: string) => void;

const nf = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
const natureOf = (c: Candidate) => (isDocKind(c.kind) && c.kind !== 'other' ? KIND_LABELS[c.kind as DocKind] : 'Nature non déterminée');
const STATE: Record<string, { label: string; cls: string; Icon: typeof GitMerge; hint: string }> = {
  conflict: { label: 'conflit', cls: 'bg-red-100 text-red-700', Icon: GitMerge, hint: 'Aucune source ne fait clairement foi : à trancher.' },
  arbitrated: { label: 'arbitré', cls: 'bg-amber-100 text-amber-800', Icon: Scale, hint: 'Les documents diffèrent ; la source qui fait foi a été retenue.' },
  manual: { label: 'tranché à la main', cls: 'bg-blue-100 text-blue-700', Icon: UserCheck, hint: 'Valeur décidée par le conseiller.' },
};

function DecisionCard({ row, activity, busy, onDecide }: { row: DecisionRow; activity?: string; busy?: boolean; onDecide?: Decide }) {
  const [free, setFree] = useState('');
  const st = STATE[row.confidence ?? ''] ?? STATE.conflict;
  const cands = row.candidates ?? [];
  const current = typeof row.value === 'number' ? row.value : null;
  const manual = row.confidence === 'manual';
  const unit = row.unit ? ` ${row.unit}` : '';
  const freeNum = Number(free.replace(/\s/g, '').replace(',', '.'));
  const hints = divergenceHints(row.id, cands.map((c) => (isDocKind(c.kind) ? c.kind : null)), activity);
  return (
    <details className="border rounded-lg overflow-hidden" open={row.confidence === 'conflict'}>
      <summary className="cursor-pointer px-3 py-2 bg-muted/40 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="font-semibold text-sm">{row.label}</span>
        <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full ${st.cls}`} title={st.hint}><st.Icon className="w-3 h-3" />{st.label}</span>
        <span className="tabular-nums">retenu : <b>{current != null ? nf(current) : '—'}{unit}</b></span>
        <span className="text-muted-foreground">{cands.length} valeur{cands.length > 1 ? 's' : ''} lue{cands.length > 1 ? 's' : ''} : {cands.map((c) => nf(c.value)).join(' · ')}</span>
      </summary>
      <div className="p-3 space-y-3 text-xs">
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1">D'où vient l'écart</div>
          <div className="border rounded divide-y">
            {cands.map((c, i) => {
              const used = !manual && c.retained;
              const gap = current != null && Math.abs(c.value - current) > 0.005 ? c.value - current : null;
              return (
                <div key={i} className={`px-2.5 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 ${used ? 'bg-emerald-50/60' : ''}`}>
                  <span className="font-medium min-w-[140px]">{natureOf(c)}</span>
                  <span className="flex-1 min-w-[200px] text-muted-foreground">{c.file}{c.loc ? ` — ${c.loc}` : ''}</span>
                  <span className="tabular-nums font-semibold">{nf(c.value)}{unit}</span>
                  {gap != null && <span className="tabular-nums text-muted-foreground">({gap > 0 ? '+' : '−'}{nf(Math.abs(gap))})</span>}
                  {used
                    ? <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">{c.summed ? 'additionné' : 'retenu'}</span>
                    : onDecide && <button disabled={busy} onClick={() => onDecide(row.id, c.value, `${c.file} (${natureOf(c).toLowerCase()}) — choisi dans l'Audit`)}
                        className="px-2 py-0.5 rounded border hover:bg-muted disabled:opacity-50">Utiliser cette valeur</button>}
                </div>
              );
            })}
          </div>
        </div>
        {row.why && !manual && (
          <div><div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Pourquoi cette valeur</div><p>{row.why}</p></div>
        )}
        {manual && (
          <p className="rounded bg-blue-50 text-blue-800 px-2.5 py-1.5">Tu as fixé ce poste à <b>{current != null ? nf(current) : '—'}{unit}</b>.{typeof row.auto === 'number' ? ` Le moteur, seul, retiendrait ${nf(row.auto)}${unit}.` : ''} Ta décision est gardée à chaque nouvelle standardisation de ce mois.</p>
        )}
        <div>
          <div className="text-[10px] uppercase tracking-wide text-muted-foreground mb-0.5">Comment trancher</div>
          <ul className="list-disc pl-4 space-y-0.5">{hints.map((h, i) => <li key={i}>{h}</li>)}</ul>
        </div>
        {onDecide && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t">
            <span className="text-muted-foreground">Autre valeur :</span>
            <input value={free} onChange={(e) => setFree(e.target.value)} placeholder="montant" inputMode="decimal"
              className="w-32 border rounded px-2 py-1 bg-background tabular-nums" disabled={busy} />
            <button disabled={busy || !free.trim() || !Number.isFinite(freeNum)} onClick={() => { onDecide(row.id, freeNum, 'valeur saisie par le conseiller dans l\'Audit'); setFree(''); }}
              className="px-2 py-1 rounded border hover:bg-muted disabled:opacity-50">Appliquer</button>
            {manual && (
              <button disabled={busy} onClick={() => onDecide(row.id, null, '')}
                className="ml-auto inline-flex items-center gap-1 px-2 py-1 rounded border hover:bg-muted disabled:opacity-50">
                <Undo2 className="w-3 h-3" />Revenir au choix automatique{typeof row.auto === 'number' ? ` (${nf(row.auto)})` : ''}
              </button>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

export function SourceDecisions({ rows, activity, busy, onDecide }: { rows: DecisionRow[]; activity?: string; busy?: boolean; onDecide?: Decide }) {
  const order = ['conflict', 'manual', 'arbitrated'];
  const list = rows.filter((r) => (r.candidates?.length ?? 0) >= 2 ? ['conflict', 'arbitrated', 'manual'].includes(r.confidence ?? '') : r.confidence === 'manual' && (r.candidates?.length ?? 0) >= 1)
    .sort((a, b) => order.indexOf(a.confidence ?? '') - order.indexOf(b.confidence ?? ''));
  if (!list.length) return null;
  const n = (c: string) => list.filter((r) => r.confidence === c).length;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="font-semibold text-sm">Écarts entre documents</h3>
        <span className="text-xs text-muted-foreground">
          {[n('conflict') ? `${n('conflict')} à trancher` : '', n('arbitrated') ? `${n('arbitrated')} arbitré${n('arbitrated') > 1 ? 's' : ''} par le moteur` : '', n('manual') ? `${n('manual')} tranché${n('manual') > 1 ? 's' : ''} à la main` : ''].filter(Boolean).join(' · ')}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">Quand plusieurs documents donnent le même poste, le moteur retient la source qui fait foi et garde les autres en contrôle. Tu peux choisir une autre valeur : ta décision s'applique à ce mois et reste en place tant que tu ne reviens pas au choix automatique.</p>
      {list.map((r) => <DecisionCard key={r.id} row={r} activity={activity} busy={busy} onDecide={onDecide} />)}
    </div>
  );
}
