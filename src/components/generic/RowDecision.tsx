// Données › Vérifier : trancher le chiffre ouvert à côté de sa pièce. Les valeurs lues dans chaque pièce, celle que le
// moteur a retenue et pourquoi ; « Retenir celle-ci », « Confirmer ce chiffre », ou revenir au choix automatique.
// Une décision est enregistrée tout de suite : le poste sort des chiffres « à vérifier » et reste dans « Tous ». Si une
// nouvelle pièce change ensuite la valeur que le moteur retient seul, le chiffre tranché revient « à revoir ».
import { Check, ChevronDown, GitMerge, Info, Scale, Sparkles, Undo2, UserCheck } from 'lucide-react';
import { KIND_LABELS, divergenceHints, isDocKind, type DocKind } from '../../../supabase/functions/_shared/docKinds';
import { isDecided } from '../../../supabase/functions/_shared/dataGuide';
import { proofOf, type Row as AuditRow } from '../../../supabase/functions/_shared/audit';

export interface Candidate { value: number; file: string; type?: string; kind?: string; loc?: string; retained: boolean; summed?: boolean }
export interface DecisionRow {
  id: string; label: string; value: number | string | null; unit?: string; derived?: boolean;
  confidence?: string; source?: string; candidates?: Candidate[]; why?: string; auto?: number;
  /** Décision « à revoir » : valeur du moteur au moment de la décision, et aujourd'hui (decisions.ts). */
  decision_stale?: { seen: number; now: number };
  /** Qui a lu le chiffre ; lecture de l'IA confirmée par une autre pièce ; estimation confirmée (standardizeCore). */
  origin?: string; read_twice?: boolean; estimate_confirmed?: { by?: string; at?: string };
}
/** Lu par l'IA dans une seule pièce, sans autre pièce qui donne le même montant : à confirmer (audit C33). */
const aiToConfirm = (row: DecisionRow) => proofOf(row as unknown as AuditRow) === 'lu_ia';
/** Qui a tranché, et quand (journal des décisions du mois). */
export interface DecisionMeta { by?: string; at?: string; source?: string }
export type Decide = (id: string, value: number | null, source: string) => void;

const nf = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
const natureOf = (c: Candidate) => (isDocKind(c.kind) && c.kind !== 'other' ? KIND_LABELS[c.kind as DocKind] : 'Nature non déterminée');
export const dateFr = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '');
/** Le motif d'une décision, sans le préfixe technique ajouté par le moteur. */
export const decisionReason = (source?: string) => String(source ?? '').replace(/^correction du conseiller : /, '');

/** Le chiffre ouvert demande-t-il une décision (ou en a-t-il déjà une) ? */
export function hasDecision(row: DecisionRow | null): boolean {
  if (!row || row.derived) return false;
  return (row.candidates?.length ?? 0) >= 2 || ['arbitrated', 'conflict', 'estimated'].includes(row.confidence ?? '') || isDecided(row) || aiToConfirm(row);
}

export function RowDecision({ row, activity, busy, onDecide, meta }: {
  row: DecisionRow; activity?: string; busy?: boolean; onDecide: Decide; meta?: DecisionMeta | null;
}) {
  if (!hasDecision(row)) return null;
  const cands = row.candidates ?? [];
  const current = typeof row.value === 'number' ? row.value : null;
  const decided = isDecided(row);
  const unit = row.unit ? ` ${row.unit}` : '';
  const conf = row.confidence ?? '';
  /** Un chiffre qui attend une décision : sources en conflit ou arbitrées, ou valeur estimée. */
  const aiRead = !decided && aiToConfirm(row);
  const toDecide = conf === 'conflict' || conf === 'arbitrated' || conf === 'estimated' || aiRead;
  const hints = cands.length >= 2 ? divergenceHints(row.id, cands.map((c) => (isDocKind(c.kind) ? c.kind : null)), activity) : [];
  const same = (a: number, b: number | null) => b != null && Math.abs(a - b) < 0.005;

  const stale = decided ? row.decision_stale : undefined;
  const head = stale
    ? { cls: 'bg-warn/[0.07] text-warn border-warn/30', Icon: Info,
        text: <>Tranché{meta?.by ? <> par <b>{meta.by}</b></> : ''}{meta?.at ? <> le {dateFr(meta.at)}</> : ''} : <b className="num">{current != null ? nf(current) : '—'}{unit}</b>. Les pièces ont
          changé depuis : le moteur retenait <span className="num">{nf(stale.seen)}{unit}</span>, il retient maintenant <span className="num">{nf(stale.now)}{unit}</span>. <b>Revois ce chiffre.</b></> }
    : row.estimate_confirmed
    ? { cls: 'bg-info/[0.07] text-info border-info/30', Icon: UserCheck,
        text: <>Estimation confirmée{meta?.by ? <> par <b>{meta.by}</b></> : ''}{meta?.at ? <> le {dateFr(meta.at)}</> : ''} : <b className="num">{current != null ? nf(current) : '—'}{unit}</b>.
          Elle reste une estimation dans le rapport, avec sa fourchette. Si l'estimation change, elle redevient à vérifier.</> }
    : decided
    ? { cls: 'bg-info/[0.07] text-info border-info/30', Icon: UserCheck,
        text: <>Tranché{meta?.by ? <> par <b>{meta.by}</b></> : ''}{meta?.at ? <> le {dateFr(meta.at)}</> : ''} : <b className="num">{current != null ? nf(current) : '—'}{unit}</b>.
          {typeof row.auto === 'number' && !same(row.auto, current) ? <> Le moteur, seul, retiendrait <span className="num">{nf(row.auto)}{unit}</span>.</> : null}</> }
    : conf === 'conflict'
      ? { cls: 'bg-bad/[0.07] text-bad border-bad/30', Icon: GitMerge, text: <>Les pièces se contredisent et aucune ne fait foi : <b>choisis la valeur à retenir</b>.</> }
      : conf === 'arbitrated'
        ? { cls: 'bg-warn/[0.07] text-warn border-warn/30', Icon: Scale, text: <>Les pièces diffèrent ; le moteur a retenu <b className="num">{current != null ? nf(current) : '—'}{unit}</b>. Confirme-le, ou retiens l'autre valeur.</> }
        : aiRead
          ? { cls: 'bg-warn/[0.07] text-warn border-warn/30', Icon: Sparkles, text: <>Chiffre <b>lu par l'IA</b> dans une seule pièce, sans autre pièce qui donne le même montant. Vérifie-le sur la pièce, puis confirme-le ou corrige-le dans le tableau : d'ici là, le rapport le marque « lu par l'IA ».</> }
        : conf === 'estimated'
          ? { cls: 'bg-warn/[0.07] text-warn border-warn/30', Icon: Info, text: <>Chiffre <b>estimé</b>, aucune pièce du mois ne le donne. Confirme-le, ou corrige-le dans le tableau.</> }
          : { cls: 'bg-muted/40 text-foreground border-border', Icon: Info, text: <>Plusieurs pièces donnent ce chiffre ; elles concordent avec la valeur retenue.</> };

  const pieces = cands.length > 0 && (
    <div className="border rounded divide-y">
      {cands.map((c, i) => {
        // En conflit, aucune valeur n'est encore retenue : chacune se choisit, même celle déjà affichée.
        const isCur = same(c.value, current) && (decided || conf !== 'conflict');
        return (
          <div key={i} className={`px-2.5 py-1.5 flex items-center gap-x-2.5 gap-y-1 flex-wrap ${isCur ? 'bg-good/[0.05]' : ''}`}>
            <span className="min-w-0 flex-1">
              <span className="font-medium">{natureOf(c)}</span>
              <span className="block text-muted-foreground truncate" title={`${c.file}${c.loc ? ` — ${c.loc}` : ''}`}>{c.file}{c.loc ? ` — ${c.loc}` : ''}</span>
            </span>
            <span className="num font-semibold whitespace-nowrap">{nf(c.value)}{unit}</span>
            {isCur
              ? <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-good/15 text-good whitespace-nowrap"><Check className="w-3 h-3" />{c.summed && !decided ? 'additionné' : 'retenu'}</span>
              : <button type="button" disabled={busy} onClick={() => onDecide(row.id, c.value, `${c.file} (${natureOf(c).toLowerCase()}), choisi à la vérification`)}
                  className="px-2 py-0.5 rounded border bg-background hover:bg-muted disabled:opacity-50 whitespace-nowrap">Retenir celle-ci</button>}
          </div>
        );
      })}
    </div>
  );
  const reasons = !decided && (
    <>
      {row.why && <p><span className="text-muted-foreground">Pourquoi ce choix : </span>{row.why}</p>}
      {hints.length > 0 && (
        <details>
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Comment trancher</summary>
          <ul className="mt-1 list-disc pl-4 space-y-0.5">{hints.map((h, i) => <li key={i}>{h}</li>)}</ul>
        </details>
      )}
    </>
  );

  // Rien à trancher (les pièces concordent) : une ligne repliée, pour laisser la place à la pièce en dessous.
  if (!decided && !toDecide) {
    return (
      <details className="group border-b text-xs">
        <summary className="flex items-center gap-2 px-3 py-2 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:bg-muted/40">
          <Info className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1">{cands.length} pièces donnent ce chiffre et concordent avec la valeur retenue.</span>
          <span className="inline-flex items-center gap-1 text-muted-foreground whitespace-nowrap">
            <span className="group-open:hidden">Détail</span><span className="hidden group-open:inline">Replier</span>
            <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
          </span>
        </summary>
        <div className="px-3 pb-3 space-y-2.5">{pieces}{reasons}</div>
      </details>
    );
  }

  return (
    <div className="p-3 border-b space-y-2.5 text-xs">
      <div className={`flex items-start gap-2 rounded-md border px-2.5 py-2 ${head.cls}`}>
        <head.Icon className="w-3.5 h-3.5 shrink-0 mt-0.5" /><p>{head.text}</p>
      </div>
      {decided && meta?.source && <p className="text-muted-foreground">Motif : {decisionReason(meta.source)}</p>}

      {pieces}
      {reasons}

      {(decided || toDecide) && (
        <div className="flex flex-wrap items-center gap-2">
          {!decided && current != null && (conf === 'arbitrated' || conf === 'estimated' || aiRead) && (
            <button type="button" disabled={busy} onClick={() => onDecide(row.id, current, conf === 'estimated' ? 'estimation confirmée à la vérification'
              : aiRead ? 'lecture de l\'IA confirmée à la vérification' : 'choix du moteur confirmé à la vérification')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50">
              <Check className="w-3.5 h-3.5" />Confirmer ce chiffre
            </button>
          )}
          {stale && current != null && (
            <button type="button" disabled={busy} onClick={() => onDecide(row.id, current, decisionReason(meta?.source) || 'valeur gardée après changement des pièces')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50">
              <Check className="w-3.5 h-3.5" />Garder ma valeur
            </button>
          )}
          {decided && (
            <button type="button" disabled={busy} onClick={() => onDecide(row.id, null, '')}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border hover:bg-muted disabled:opacity-50">
              <Undo2 className="w-3 h-3" />Revenir au choix automatique{typeof row.auto === 'number' ? ` (${nf(row.auto)})` : ''}
            </button>
          )}
          <span className="text-muted-foreground">{decided ? 'Ta décision est gardée à chaque relecture de ce mois.' : 'Ta décision s\'applique à ce mois et sort le chiffre de « À vérifier ».'}</span>
        </div>
      )}
    </div>
  );
}
