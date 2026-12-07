// Revue des CONTREPARTIES bancaires d'un dossier : propositions de l'IA à valider (< 90 %),
// qualifications automatiques de l'IA (hypothèses, révocables) et règles du conseiller.
// Une décision = une règle valable pour tous les mois ; la standardisation du mois est relancée.
// Les propositions se valident une à une, ou à plusieurs : on coche des lignes, puis « Valider la sélection ».
// Dictionnaire COMMUN (audit de production C18) : ce que l'IA juge valable pour tous les dossiers n'y est appliqué
// qu'après validation par l'équipe ; le panneau montre les propositions qui concernent ce dossier.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { Check, X, Loader2, Globe, Trash2 } from 'lucide-react';
import { CP_CATEGORIES, CP_CATEGORY_LABELS, normMatch, type BankRule, type CpCategory, type Proposal } from '../../../supabase/functions/_shared/counterparties';

export type CpOp = { op: 'accept' | 'set' | 'reject' | 'delete' | 'share' | 'validate_shared' | 'refuse_shared'; match: string; category?: string; label?: string };
type SharedProposal = { match: string; category: string; label: string | null; confidence: number | null; hits: number | null };

/** Propositions de l'IA pour le dictionnaire commun qui concernent ce dossier (une de ses règles porte le même libellé). */
function useSharedProposals(matches: string[], context: unknown) {
  const [rows, setRows] = useState<SharedProposal[]>([]);
  const key = [...new Set(matches.map(normMatch))].sort().join('|');
  useEffect(() => {
    if (!key) { setRows([]); return; }
    let live = true;
    supabase.from('std_counterparties' as never).select('match, category, label, confidence, hits').eq('status', 'proposee').in('match', key.split('|'))
      .then(({ data }) => { if (live) setRows(((data ?? []) as SharedProposal[])); });
    return () => { live = false; };
  }, [key, context]);
  return rows;
}

const fmt = (x: number) => Math.round(x).toLocaleString('fr-FR');
const pct = (x?: number) => (typeof x === 'number' ? `${Math.round(x * 100)} %` : '');

function CatSelect({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}
      className="h-7 rounded border bg-background px-1.5 text-xs">
      {CP_CATEGORIES.map((c) => <option key={c} value={c}>{CP_CATEGORY_LABELS[c]}</option>)}
    </select>
  );
}

export function CounterpartiesPanel({ context, busy, onApply }: {
  context: { bank_rules?: BankRule[]; bank_rule_proposals?: Proposal[] } | null | undefined;
  busy: boolean;
  onApply: (ops: CpOp[]) => void;
}) {
  const proposals = useMemo(() => [...(context?.bank_rule_proposals ?? [])].sort((a, b) => b.amount - a.amount), [context]);
  const rules = context?.bank_rules ?? [];
  const iaRules = rules.filter((r) => r.source === 'ia');
  const staffRules = rules.filter((r) => r.source !== 'ia');
  const shared = useSharedProposals(rules.map((r) => r.match), context);
  const [sharedCat, setSharedCat] = useState<Record<string, string>>({});
  const [choice, setChoice] = useState<Record<string, string>>({});
  // Lignes cochées pour une validation groupée (par `match`) ; `lastPick` sert au Maj + clic (cocher une suite de lignes).
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const lastPick = useRef<number | null>(null);
  // Une proposition validée ou écartée quitte la liste : elle quitte aussi la sélection.
  useEffect(() => {
    const live = new Set(proposals.map((p) => p.match));
    setPicked((prev) => ([...prev].every((m) => live.has(m)) ? prev : new Set([...prev].filter((m) => live.has(m)))));
    lastPick.current = null;
  }, [proposals]);
  if (!proposals.length && !rules.length) return null;
  const catOf = (p: Proposal) => choice[p.match] ?? p.category;
  const acceptOp = (p: Proposal): CpOp => ({ op: 'accept', match: p.match, category: catOf(p), label: p.label });
  const selected = proposals.filter((p) => picked.has(p.match));
  const allPicked = proposals.length > 0 && selected.length === proposals.length;
  const toggle = (i: number, shift: boolean) => {
    const on = !picked.has(proposals[i].match);
    const from = shift && lastPick.current != null ? lastPick.current : i;
    const next = new Set(picked);
    for (let k = Math.min(from, i); k <= Math.max(from, i); k++) { if (on) next.add(proposals[k].match); else next.delete(proposals[k].match); }
    lastPick.current = i;
    setPicked(next);
  };

  return (
    <details className="mb-4 border rounded-lg bg-background" open={proposals.length > 0}>
      <summary className="cursor-pointer px-3 py-2 text-sm font-medium flex flex-wrap items-center gap-2">
        Contreparties bancaires
        {proposals.length > 0 && <span className="text-xs px-2 py-0.5 rounded-full bg-warn/15 text-warn">{proposals.length} à valider</span>}
        {iaRules.length > 0 && <span className="text-xs px-2 py-0.5 rounded-full bg-info/15 text-info">{iaRules.length} qualifiée(s) par l'IA</span>}
        {shared.length > 0 && <span className="text-xs px-2 py-0.5 rounded-full bg-warn/15 text-warn">{shared.length} proposée(s) pour tous les dossiers</span>}
        <span className="text-xs text-muted-foreground">{staffRules.length} règle(s) validée(s)</span>
        {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
      </summary>
      <div className="px-3 pb-3 space-y-4">
        {proposals.length > 0 && (
          <div>
            <p className="text-xs text-muted-foreground mb-1.5">Débits que le moteur ne sait pas classer. Tant qu'ils ne sont pas qualifiés, ils restent <b>hors charges</b> : le résultat peut être surestimé. Choisis la catégorie puis valide — la règle vaut pour tous les mois.</p>
            {proposals.length > 1 && (
              <label className="flex w-fit items-center gap-2 py-1 text-xs text-muted-foreground">
                <input type="checkbox" checked={allPicked} disabled={busy}
                  ref={(el) => { if (el) el.indeterminate = selected.length > 0 && !allPicked; }}
                  onChange={() => { lastPick.current = null; setPicked(allPicked ? new Set() : new Set(proposals.map((p) => p.match))); }} />
                Tout cocher
                <span>· coche les lignes à valider ensemble (Maj + clic pour une suite de lignes)</span>
              </label>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {proposals.map((p, i) => (
                    <tr key={p.match} className={`border-t ${picked.has(p.match) ? 'bg-primary/5' : ''}`}>
                      {proposals.length > 1 && (
                        <td className="py-1.5 pr-2 w-6">
                          <input type="checkbox" className="align-middle" aria-label={`Cocher ${p.label}`} checked={picked.has(p.match)} disabled={busy}
                            onChange={(e) => toggle(i, (e.nativeEvent as MouseEvent).shiftKey === true)} />
                        </td>
                      )}
                      <td className="py-1.5 pr-2 max-w-[260px]">
                        <div className="truncate font-medium" title={p.label}>{p.label}</div>
                        {p.reason && <div className="text-[11px] text-muted-foreground truncate" title={p.reason}>{p.reason}</div>}
                      </td>
                      <td className="py-1.5 pr-2 text-right tabular-nums whitespace-nowrap">{fmt(p.amount)}</td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">
                        <CatSelect value={catOf(p)} onChange={(v) => setChoice((c) => ({ ...c, [p.match]: v }))} disabled={busy} />
                        {p.confidence > 0 && <span className="ml-1.5 text-[11px] text-muted-foreground">IA {pct(p.confidence)}</span>}
                      </td>
                      <td className="py-1.5 whitespace-nowrap text-right">
                        <Button size="sm" variant="outline" className="h-7 px-2" disabled={busy}
                          onClick={() => onApply([acceptOp(p)])}>
                          <Check className="w-3.5 h-3.5 mr-1" />Valider
                        </Button>
                        <button className="ml-1 text-muted-foreground hover:text-destructive align-middle" disabled={busy} title="Écarter (ne plus demander)"
                          onClick={() => onApply([{ op: 'reject', match: p.match }])}><X className="w-4 h-4" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {proposals.some((p) => p.confidence >= 0.3) && (
              <Button size="sm" variant="ghost" className="mt-1 h-7 text-xs" disabled={busy}
                onClick={() => onApply(proposals.filter((p) => p.confidence >= 0.3 || choice[p.match]).map(acceptOp))}>
                Valider toutes les propositions affichées
              </Button>
            )}
            {selected.length > 0 && (
              <div className="sticky bottom-3 z-10 mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2 shadow-md">
                <span className="text-sm"><b className="tabular-nums">{selected.length}</b> cochée{selected.length > 1 ? 's' : ''} sur {proposals.length}
                  <span className="text-muted-foreground"> · {fmt(selected.reduce((t, p) => t + p.amount, 0))} au total</span></span>
                <Button size="sm" className="h-8" disabled={busy} onClick={() => onApply(selected.map(acceptOp))}>
                  {busy ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1.5" />}
                  Valider la sélection ({selected.length})
                </Button>
                <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={busy} onClick={() => { lastPick.current = null; setPicked(new Set()); }}>Tout décocher</Button>
              </div>
            )}
          </div>
        )}

        {rules.length > 0 && (
          <div>
            <p className="text-xs text-muted-foreground mb-1.5">Règles appliquées. <span className="px-1.5 rounded bg-info/15 text-info">IA</span> = hypothèse posée automatiquement (confiance ≥ 90 %) : confirme-la ou corrige-la.</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {[...iaRules, ...staffRules].map((r) => (
                    <tr key={r.match} className="border-t">
                      <td className="py-1.5 pr-2 max-w-[260px]">
                        <span className="font-mono text-xs">{r.match}</span>
                        {r.label && <span className="text-xs text-muted-foreground"> · {r.label}</span>}
                      </td>
                      <td className="py-1.5 pr-2 whitespace-nowrap">
                        <CatSelect value={r.category} disabled={busy}
                          onChange={(v) => onApply([{ op: 'set', match: r.match, category: v, label: r.label }])} />
                        {r.source === 'ia' && <span className="ml-1.5 text-[11px] px-1.5 rounded bg-info/15 text-info">IA {pct(r.confidence)}</span>}
                      </td>
                      <td className="py-1.5 whitespace-nowrap text-right">
                        {r.source === 'ia' && (
                          <Button size="sm" variant="outline" className="h-7 px-2" disabled={busy}
                            onClick={() => onApply([{ op: 'set', match: r.match, category: r.category, label: r.label }])}>
                            <Check className="w-3.5 h-3.5 mr-1" />Confirmer
                          </Button>
                        )}
                        {r.source !== 'ia' && (CP_CATEGORIES as readonly string[]).includes(r.category) && (
                          <button className="ml-1 text-muted-foreground hover:text-primary align-middle" disabled={busy}
                            title="Même nature chez tous les clients (ex. Qonto, Canva) : l'ajouter au dictionnaire commun"
                            onClick={() => onApply([{ op: 'share', match: r.match, category: r.category as CpCategory, label: r.label }])}><Globe className="w-4 h-4" /></button>
                        )}
                        <button className="ml-1 text-muted-foreground hover:text-destructive align-middle" disabled={busy} title="Supprimer la règle"
                          onClick={() => onApply([{ op: 'delete', match: r.match }])}><Trash2 className="w-4 h-4" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {shared.length > 0 && (
          <div>
            <p className="text-xs text-muted-foreground mb-1.5"><Globe className="inline w-3.5 h-3.5 mr-1 align-[-2px]" />Proposé par l'IA pour le <b>dictionnaire commun</b> : une entrée validée s'applique à <b>tous les dossiers</b>. Tant que personne ne l'a validée, elle ne s'applique nulle part (ce dossier garde sa propre règle ci-dessus).</p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <tbody>
                  {shared.map((x) => {
                    const cat = sharedCat[x.match] ?? x.category;
                    return (
                      <tr key={x.match} className="border-t">
                        <td className="py-1.5 pr-2 max-w-[260px]">
                          <span className="font-mono text-xs">{x.match}</span>
                          {x.label && <span className="text-xs text-muted-foreground"> · {x.label}</span>}
                          {(x.hits ?? 1) > 1 && <div className="text-[11px] text-muted-foreground">proposée {x.hits} fois par l'IA</div>}
                        </td>
                        <td className="py-1.5 pr-2 whitespace-nowrap">
                          <CatSelect value={cat} disabled={busy} onChange={(v) => setSharedCat((c) => ({ ...c, [x.match]: v }))} />
                          {x.confidence != null && <span className="ml-1.5 text-[11px] px-1.5 rounded bg-info/15 text-info">IA {pct(x.confidence)}</span>}
                        </td>
                        <td className="py-1.5 whitespace-nowrap text-right">
                          <Button size="sm" variant="outline" className="h-7 px-2" disabled={busy}
                            onClick={() => onApply([{ op: 'validate_shared', match: x.match, category: cat, label: x.label ?? undefined }])}>
                            <Check className="w-3.5 h-3.5 mr-1" />Valider pour tous
                          </Button>
                          <button className="ml-1 text-muted-foreground hover:text-destructive align-middle" disabled={busy} title="Refuser : rester propre à chaque dossier, ne plus proposer"
                            onClick={() => onApply([{ op: 'refuse_shared', match: x.match }])}><X className="w-4 h-4" /></button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
