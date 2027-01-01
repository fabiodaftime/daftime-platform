// Revue/AUDIT des données standardisées (template) : provenance visible par chiffre, documents
// analysés (rôle + source), détail des calculs (formule + substitution), inputs éditables.
// Le recalcul des dérivés + la validation sont gérés par le parent (édition → nouvelle version → régénération).
// Une valeur tapée dans une case s'enregistre sur place : son motif et son bouton s'ouvrent sous la ligne
// (Entrée passe au motif puis enregistre, Échap annule).
import { AlertTriangle, Info, ShieldCheck, CircleHelp, GitMerge, FileText, FunctionSquare, Loader2, Sparkles, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { Draft } from '@/lib/reviewQueue';
import { SourceRefChips, rowRefs } from './SourceDocViewer';
import type { FileLite, SourceRef } from '../../../supabase/functions/_shared/provenance';
import { formulaInWords, isDecided, needsCheck } from '../../../supabase/functions/_shared/dataGuide';
import type { CheckCtx } from '../../../supabase/functions/_shared/verdict';
import { fxLine, type MonthFx } from '@/lib/clientProfile';
import { proofOf, type Row as AuditRow } from '../../../supabase/functions/_shared/audit';
import { rowAction } from '@/lib/a11y';

export interface Row {
  id: string; label: string; value: number | string | null; unit?: string;
  derived?: boolean; formula?: string; type?: string; note?: string; source?: string; refs?: SourceRef[];
  confidence?: 'parsed' | 'single' | 'corroborated' | 'arbitrated' | 'conflict' | 'manual' | 'estimated';
  /** Qui a lu le chiffre retenu (moteur) ; lecture de l'IA confirmée par une autre pièce ; estimation confirmée. */
  origin?: 'ia' | 'code' | 'connecteur' | 'saisie'; read_twice?: boolean; estimate_confirmed?: { by?: string; at?: string };
}
interface Section { key: string; label: string; rows: Row[] }
interface Flag { id: string; label: string; severity: 'error' | 'warn' | 'info' }
interface Classif { parser?: string; file?: string; role?: string; effRole?: string; manual?: boolean; revenueCandidate?: number | null; note?: string }

// Les mêmes mots que la colonne « Preuve » de l'audit approfondi (PROOF_LABELS) : un état, un mot.
const CONF: Record<string, { label: string; cls: string; Icon: typeof Info }> = {
  parsed: { label: 'fichier (exact)', cls: 'bg-good/25 text-good', Icon: ShieldCheck },
  corroborated: { label: 'recoupé', cls: 'bg-good/15 text-good', Icon: ShieldCheck },
  single: { label: 'une pièce', cls: 'bg-muted text-muted-foreground', Icon: Info },
  arbitrated: { label: 'source qui fait foi', cls: 'bg-warn/15 text-warn', Icon: GitMerge },
  conflict: { label: 'en conflit', cls: 'bg-bad/15 text-bad', Icon: GitMerge },
  manual: { label: 'saisi à la main', cls: 'bg-info/15 text-info', Icon: CircleHelp },
  decided: { label: 'tranché', cls: 'bg-info/15 text-info', Icon: UserCheck },
  estimated: { label: 'estimé', cls: 'bg-warn/[0.07] text-warn', Icon: Info },
  estimate_ok: { label: 'estimé · confirmé', cls: 'bg-info/15 text-info', Icon: UserCheck },
  lu_ia: { label: 'lu par l\'IA', cls: 'bg-warn/[0.07] text-warn', Icon: Sparkles },
};
/** Qui a lu le chiffre (info-bulle du badge de fiabilité). */
const ORIGIN: Record<string, string> = { ia: 'Lu par l\'IA', code: 'Lu par le code, ligne à ligne', connecteur: 'Repris d\'un connecteur', saisie: 'Saisi ou arrêté par le conseiller' };
/** Badge de fiabilité d'un chiffre : décision, estimation confirmée, lecture de l'IA à confirmer, sinon sa confiance. */
const confOf = (row: Row) => (row.estimate_confirmed ? CONF.estimate_ok : isDecided(row) ? CONF.decided
  : proofOf(row as unknown as AuditRow) === 'lu_ia' ? CONF.lu_ia : row.confidence ? CONF[row.confidence] : null);

const ROLE: Record<string, string> = {
  revenue: 'CA (facturé)', payment: 'Réception (encaissements)', bank: 'Banque',
  internal: 'Mouvement interne', analytics: 'Analytics', ads: 'Publicité', accounting: 'Comptable',
};

const nf = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
function fmt(v: number | string | null, unit?: string) {
  if (v == null || v === '') return '—';
  const n = typeof v === 'number' ? v : Number(v);
  const num = Number.isFinite(n) ? nf(n) : String(v);
  return unit ? `${num} ${unit}` : num;
}

// Réécrit une formule en remplaçant les ids de métriques par leur valeur → calcul lisible.
const FUNCS = new Set(['present', 'coalesce', 'min', 'max', 'abs', 'round', 'true', 'false', 'null']);
function expand(formula: string, valById: Record<string, number>): string {
  return formula.replace(/[a-zA-Z_][a-zA-Z0-9_]*/g, (tok) => {
    if (FUNCS.has(tok)) return tok;
    const v = valById[tok];
    return typeof v === 'number' && Number.isFinite(v) ? nf(v) : tok;
  });
}

export function StandardizedReview({
  data,
  onInputChange,
  files = [],
  onlyIds = null,
  selectedId = null,
  onSelect,
  onOpenSource,
  checkCtx = null,
  pendingIds = null,
  drafts = null,
  notes = {},
  onDraftNote,
  onDraftSave,
  onDraftCancel,
}: {
  data: any;
  /** Seuil de travail du dossier : un montant lu par l'IA au-dessus est « à vérifier » (même règle que le verdict). */
  checkCtx?: CheckCtx | null;
  onInputChange: (id: string, value: number | null) => void;
  /** Pièces du mois : rendent l'origine de chaque chiffre cliquable (ouverture de la pièce à la bonne page). */
  files?: FileLite[];
  /** Seulement ces postes (les chiffres à vérifier, figés à l'ouverture : une ligne corrigée ne disparaît pas sous la main). */
  onlyIds?: Set<string> | null;
  selectedId?: string | null;
  /** Clic sur une ligne : la pièce s'ouvre à côté du tableau (vue Vérifier). */
  onSelect?: (row: Row) => void;
  onOpenSource?: (row: Row, refs: SourceRef[], index: number) => void;
  /** Décisions affichées, en cours d'enregistrement (le mois n'est pas encore relu). */
  pendingIds?: Set<string> | null;
  /** Valeurs tapées, pas encore enregistrées : leur motif et leur bouton s'ouvrent sous la ligne. */
  drafts?: Record<string, Draft> | null;
  notes?: Record<string, string>;
  onDraftNote?: (id: string, text: string) => void;
  onDraftSave?: (id: string) => void;
  onDraftCancel?: (id: string) => void;
}) {
  const sections: Section[] = Array.isArray(data?.sections) ? data.sections : [];
  const flags: Flag[] = Array.isArray(data?.flags) ? data.flags : [];
  if (sections.length === 0) return <p className="text-sm text-muted-foreground">Aucune donnée standardisée pour ce mois.</p>;

  const errors = flags.filter((f) => f.severity === 'error');
  const warns = flags.filter((f) => f.severity === 'warn');
  const infos = flags.filter((f) => f.severity === 'info');
  const meta = data?.meta ?? {};
  const classif: Classif[] = Array.isArray(meta.classification) ? meta.classification : [];
  const fx = meta.fx as MonthFx | undefined;

  // Valeurs et libellés par id (pour écrire les calculs en clair).
  const valById: Record<string, number> = {};
  const labelById: Record<string, string> = {};
  for (const s of sections) for (const r of s.rows) { labelById[r.id] = r.label; if (typeof r.value === 'number') valById[r.id] = r.value; }
  const shown = sections.map((s) => ({ ...s, rows: onlyIds ? s.rows.filter((r) => onlyIds.has(r.id)) : s.rows })).filter((s) => s.rows.length);

  return (
    <div className="space-y-3">
      {(errors.length > 0 || warns.length > 0) && (
        <div className="space-y-1.5">
          {errors.map((f, i) => (
            <div key={`e${i}`} className="flex items-start gap-2 text-sm rounded-md border border-bad/30 bg-bad/[0.07] text-bad px-3 py-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {f.label}
            </div>
          ))}
          {warns.map((f, i) => (
            <div key={`w${i}`} className="flex items-start gap-2 text-sm rounded-md border border-warn/30 bg-warn/[0.07] text-warn px-3 py-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /> {f.label}
            </div>
          ))}
        </div>
      )}

      {shown.length === 0 && (
        <p className="rounded-lg border border-good/30 bg-good/[0.07] text-good px-3 py-2 text-sm flex items-center gap-2">
          <ShieldCheck className="w-4 h-4" /> Rien à vérifier : chaque chiffre vient d'une pièce, sans conflit ni estimation.
        </p>
      )}

      <div className="border rounded-lg overflow-hidden">
        <table className="w-full text-sm table-fixed">
          <colgroup><col /><col className="w-32" /><col className="w-[9.5rem]" /><col className="w-[32%]" /></colgroup>
          <thead className="bg-muted/40">
            <tr className="text-[11px] text-muted-foreground border-b">
              <th className="text-left px-3 py-1.5 font-medium">Poste</th>
              <th className="text-right px-3 py-1.5 font-medium">Valeur</th>
              <th className="text-left px-3 py-1.5 font-medium">Fiabilité</th>
              <th className="text-left px-3 py-1.5 font-medium">Origine</th>
            </tr>
          </thead>
          {shown.map((section, si) => (
            <tbody key={`${section.key ?? ''}-${si}`}>
              <tr><td colSpan={4} className="bg-muted/60 px-3 py-1 text-xs font-semibold text-muted-foreground border-b">{section.label}</td></tr>
              {section.rows.map((row, ri) => {
                const conf = confOf(row);
                const sel = selectedId === row.id;
                const check = needsCheck(row, checkCtx);
                const draft = drafts?.[row.id];
                const noteId = `motif-${row.id}`;
                return [
                  <tr key={`${row.id}-${ri}`} data-row={row.id} {...rowAction(onSelect ? () => onSelect(row) : undefined)}
                    className={`border-b last:border-0 align-top ${onSelect ? 'cursor-pointer hover:bg-muted/40' : ''} ${sel ? 'bg-primary/[0.07] shadow-[inset_3px_0_0_hsl(var(--primary))]' : ''} ${row.type === 'total' ? 'font-semibold' : ''}`}>
                    <td className="px-3 py-1.5" title={row.id}>
                      <span className="inline-flex items-center gap-1.5">
                        {check && <span className="w-1.5 h-1.5 rounded-full bg-warn shrink-0" aria-label="à vérifier" />}
                        {row.label}
                        {row.note && <span title={row.note}><Info className="w-3.5 h-3.5 text-muted-foreground/60" /></span>}
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-right" onClick={(e) => !row.derived && e.stopPropagation()}>
                      {row.derived ? (
                        <span className="tabular-nums">{fmt(row.value, row.unit)}</span>
                      ) : (
                        <span className="inline-flex items-center justify-end gap-1">
                          <input
                            className="w-24 bg-background border rounded px-2 py-0.5 text-right tabular-nums outline-none focus:ring-2 focus:ring-primary/30"
                            value={row.value ?? ''} aria-label={row.label}
                            onFocus={() => onSelect?.(row)}
                            onKeyDown={(e) => {
                              if (!draft) return;
                              if (e.key === 'Enter') { e.preventDefault(); document.getElementById(noteId)?.focus(); }
                              else if (e.key === 'Escape') { e.preventDefault(); onDraftCancel?.(row.id); }
                            }}
                            onChange={(e) => {
                              const raw = e.target.value.replace(',', '.');
                              const n = Number(raw);
                              onInputChange(row.id, raw !== '' && Number.isFinite(n) ? n : null);
                            }}
                          />
                          {row.unit && <span className="text-xs text-muted-foreground w-7 text-left truncate">{row.unit}</span>}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5">
                      {conf && (
                        <span title={row.origin ? ORIGIN[row.origin] : undefined} className={`inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded-full whitespace-nowrap ${conf.cls}`}>
                          <conf.Icon className="w-3 h-3" /> {conf.label}
                        </span>
                      )}
                      {pendingIds?.has(row.id) && <span title="Décision affichée : enregistrement en cours"><Loader2 className="inline w-3 h-3 ml-1 animate-spin text-muted-foreground" aria-label="enregistrement en cours" /></span>}
                    </td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground min-w-0">
                      {row.derived && row.formula ? (
                        <details onClick={(e) => e.stopPropagation()}>
                          <summary className="cursor-pointer inline-flex items-center gap-1 hover:text-foreground"><FunctionSquare className="w-3.5 h-3.5" /> calculé · voir le calcul</summary>
                          <span className="block mt-1 text-foreground/80">{formulaInWords(row.formula, labelById)}</span>
                          {typeof row.value === 'number' && <span className="block text-[11px]">= {expand(row.formula, valById)} = <b className="text-foreground">{nf(row.value)}</b></span>}
                        </details>
                      ) : (
                        <span className="block space-y-0.5">
                          <SourceRefChips row={row} files={files} onOpen={onOpenSource ? (refs, i) => onOpenSource(row, refs, i) : undefined} />
                          {row.source && !rowRefs(row, files).length && <span className="block truncate" title={row.source}>{row.source}</span>}
                          {!row.source && !rowRefs(row, files).length && <span>—</span>}
                        </span>
                      )}
                    </td>
                  </tr>,
                  draft && (
                    <tr key={`${row.id}-draft`} className="border-b last:border-0 bg-info/[0.06]">
                      <td colSpan={4} className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-info font-medium whitespace-nowrap">
                            {draft.value == null ? 'Revenir à la valeur lue dans les pièces'
                              : <>Correction : <span className="num line-through opacity-70">{fmt(draft.from, row.unit)}</span> → <span className="num">{fmt(draft.value, row.unit)}</span></>}
                          </span>
                          <input id={noteId} value={notes[row.id] ?? ''} maxLength={200} onChange={(e) => onDraftNote?.(row.id, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') { e.preventDefault(); onDraftSave?.(row.id); }
                              else if (e.key === 'Escape') { e.preventDefault(); onDraftCancel?.(row.id); }
                            }}
                            placeholder="Pourquoi ? (ex. facture oubliée)" aria-label={`Motif de la correction : ${row.label}`}
                            title="Motif gardé avec la correction, visible dans l'origine du chiffre"
                            className="h-8 flex-1 min-w-[180px] bg-background border rounded-md px-2 outline-none focus:ring-2 focus:ring-primary/30" />
                          <Button type="button" size="sm" className="h-8 px-3 text-xs" onClick={() => onDraftSave?.(row.id)}>Enregistrer</Button>
                          <Button type="button" size="sm" variant="ghost" className="h-8 px-2.5 text-xs" onClick={() => onDraftCancel?.(row.id)}>Annuler</Button>
                        </div>
                      </td>
                    </tr>
                  ),
                ];
              })}
            </tbody>
          ))}
        </table>
      </div>

      {(classif.length > 0 || fx) && (
        <details className="border rounded-lg overflow-hidden">
          <summary className="bg-muted/40 px-3 py-2 text-sm cursor-pointer flex items-center gap-2 text-muted-foreground">
            <FileText className="w-4 h-4" /> Documents analysés ({classif.length}){meta.sources_count ? ` · ${meta.sources_count} source(s)` : ''}
          </summary>
          <div className="divide-y">
            {classif.map((c, i) => (
              <div key={i} className="px-3 py-2 text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{c.file ?? '—'}</span>
                {c.effRole && <span className="text-[11px] px-1.5 py-0.5 rounded-full bg-primary/10 text-primary">{ROLE[c.effRole] ?? c.effRole}{c.manual ? ' · imposé' : ''}</span>}
                <span className="text-xs text-muted-foreground">via {c.parser ?? 'IA'}</span>
                {typeof c.revenueCandidate === 'number' && <span className="text-xs text-muted-foreground">→ CA candidat {nf(c.revenueCandidate)}</span>}
                {c.note && <span className="text-xs text-muted-foreground italic">{c.note}</span>}
              </div>
            ))}
            {fx && (
              <div className="px-3 py-2 text-xs text-muted-foreground">
                {fxLine(fx)}
              </div>
            )}
          </div>
        </details>
      )}
      {infos.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Notes et informations ({infos.length})</summary>
          <ul className="mt-1 space-y-1 list-disc pl-5">{infos.map((f, i) => <li key={i}>{f.label}</li>)}</ul>
        </details>
      )}
    </div>
  );
}
