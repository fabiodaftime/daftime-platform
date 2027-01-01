// CONTRÔLE QUALITÉ du mois (ancien « Audit ») : la relecture avant d'envoyer le rapport au client. Aucun chiffre ne s'y
// corrige : chaque point renvoie au chiffre dans Données › Vérifier ; un écart s'y explique sur place. Verdict unique du
// mois (verdict.ts : fiabilité /100, cible 90, complétude dite à part), liste unique des contrôles (ChecksList, la même
// que dans Vérifier et l'audit approfondi), points signalés par le moteur, variations inhabituelles sur 4 mois, journal
// des décisions, documents lus, détails techniques.
import { AlertTriangle, ArrowRight, CheckCircle2, FileText, History, TrendingUp, Undo2, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ChecksList, reliabilityTone } from './ChecksList';
import { DataAudit } from './DataAudit';
import { dateFr, decisionReason, type DecisionMeta } from './RowDecision';
import { isDecided, monthDrift } from '../../../supabase/functions/_shared/dataGuide';
import type { MonthVerdict } from '../../../supabase/functions/_shared/verdict';
import type { AuditPatch, AuditReview, CrossCheck } from '../../../supabase/functions/_shared/audit';
import { KIND_LABELS, isDocKind, type DocKind } from '../../../supabase/functions/_shared/docKinds';
import type { FileLite } from '../../../supabase/functions/_shared/provenance';

type Row = { id: string; label: string; value: number | string | null; unit?: string; derived?: boolean; confidence?: string; source?: string; auto?: number; decision_stale?: { seen: number; now: number } };
const rowsOf = (data: any): Row[] => ((data?.sections ?? []) as any[]).flatMap((s) => (s.rows ?? []) as Row[]);
const nf = (n: number, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d });
const fmt = (v: unknown, unit?: string) => {
  if (typeof v !== 'number' || !isFinite(v)) return '—';
  if (unit === '%') return `${nf(v, 1)} %`;
  return `${nf(v, Math.abs(v) < 100 ? 2 : 0)}${unit ? ` ${unit}` : ''}`;
};
const monthShort = (p: string) => new Date(`${p.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function Block({ icon, title, hint, children }: { icon: React.ReactNode; title: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="surface p-5 min-w-0">
      <h2 className="font-semibold flex items-center gap-2">{icon}{title}</h2>
      {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function QualityCheck({ data, period, prevMonths, decisions, activity, files, verdict, checks, review, busy, asks = 0, onOpenRow, onRevert, onGoCheck, onSaveAudit, onAsk }: {
  data: any;
  /** Verdict unique du mois (monthVerdict), calculé par la page avec le seuil et les notes du dossier. */
  verdict: MonthVerdict | null;
  /** Les contrôles notés du mois, mis en forme (crossChecksOf) : la liste unique, la même que dans Vérifier et l'audit. */
  checks: CrossCheck[];
  /** Notes de l'équipe pour le mois (explications des écarts). */
  review: AuditReview | null;
  period: string;
  /** Les mois précédents déjà lus, du plus récent au plus ancien (3 au plus). */
  prevMonths: { period: string; data: any }[];
  /** Décisions du mois (contexte du dossier) : qui, quand, motif. */
  decisions: Record<string, DecisionMeta>;
  activity?: string;
  files?: FileLite[];
  busy?: boolean;
  /** Nombre de pièces à demander au client pour ce mois (chiffres fragiles, contrôles qui n'ont pas pu tourner). */
  asks?: number;
  onOpenRow: (id: string, file?: string) => void;
  onRevert: (id: string) => void;
  onGoCheck: () => void;
  /** Gestes d'un contrôle (règle (b)) : l'explication d'un écart s'écrit sur place ; demander la pièce au client. */
  onSaveAudit: (patch: AuditPatch) => Promise<void> | void;
  onAsk?: () => void;
}) {
  const rows = rowsOf(data);
  const flags = ((data?.flags ?? []) as { label: string; severity: string }[]).filter((f) => f.severity === 'error' || f.severity === 'warn');
  const toCheckIds = new Set(verdict?.toCheck ?? []);
  const toCheck = rows.filter((r) => toCheckIds.has(r.id));
  const decided = rows.filter(isDecided);
  const ca = rows.find((r) => r.id === 'ca')?.value;
  // Le détecteur unique des variations (C34) : la moyenne des mois précédents lus (3 au plus), le seuil du dossier. Le
  // contrôle « Mois vs mois précédent » et la revue des ratios de l'audit approfondi lisent la même règle.
  const past = prevMonths.slice(0, 3);
  const drifts = past.length ? monthDrift(rows, past.map((m) => rowsOf(m.data)), { ca: typeof ca === 'number' ? ca : null, threshold: verdict?.materiality?.overall ?? null }) : [];
  const versus = past.length > 1 ? `la moyenne de ${past.map((m) => monthShort(m.period)).reverse().join(', ')}` : past[0] ? monthShort(past[0].period) : '';
  const history = prevMonths.slice(0, 3).map((m) => ({ period: m.period, byId: new Map(rowsOf(m.data).map((r) => [r.id, r.value])) })).reverse();
  const documents = (data?.meta?.documents ?? []) as { file: string; kind?: string | null; lines?: string[] }[];
  const unread = (data?.meta?.unread ?? []) as { file: string; reason: string }[];
  const unreadOf = new Map(unread.map((u) => [u.file, u.reason]));
  // Pièces au contenu identique à une autre (même fichier sous un autre nom) : lues une seule fois.
  const duplicates = (data?.meta?.duplicates ?? []) as { file: string; same_as: string }[];

  const score = verdict?.score ?? null;
  const ready = !!verdict?.ready; // même verdict que le fil du mois, l'audit approfondi et le rapport
  const todo: React.ReactNode[] = [];
  if (toCheck.length) todo.push(<Button key="c" variant="link" className="h-auto p-0 text-sm" onClick={onGoCheck}>{toCheck.length} chiffre{toCheck.length > 1 ? 's' : ''} à vérifier dans Données<ArrowRight className="w-3.5 h-3.5 ml-1" /></Button>);
  // Les autres points du verdict, tels quels (le détail des contrôles est plus bas).
  for (const [i, t] of (verdict?.issues ?? []).entries()) {
    if (/chiffres? à vérifier$/.test(t) || /cycles? d'audit non tourné/.test(t) || /points? bloquants?$/.test(t)) continue;
    todo.push(<span key={`i${i}`}>{t}</span>);
  }
  if (asks && onAsk) todo.push(<Button key="a" variant="link" className="h-auto p-0 text-sm" onClick={onAsk}>{asks} pièce{asks > 1 ? 's' : ''} à demander au client<ArrowRight className="w-3.5 h-3.5 ml-1" /></Button>);
  const blocking = (data?.meta?.validation?.blocking ?? []) as string[];
  if (blocking.length) todo.push(<span key="b">points bloquants : {blocking.join(' · ')}</span>);
  const failedCycles = ((data?.audit_coverage?.failed ?? []) as { cycle: string }[]);
  if (failedCycles.length) todo.push(<span key="f">{failedCycles.length > 1 ? `${failedCycles.length} cycles d'audit n'ont` : "un cycle d'audit n'a"} pas tourné (erreur du moteur) : relance la lecture</span>);
  if (unread.length) todo.push(<span key="u">{unread.length} pièce{unread.length > 1 ? 's' : ''} non lue{unread.length > 1 ? 's' : ''} : {unread.map((u) => `${u.file} (${u.reason})`).join(' · ')} — relance la lecture</span>);
  // Complétude, dite à part du score (choix n° 5 du 8 déc. 2026) : une pièce absente ne baisse plus la fiabilité.
  const missing = verdict?.completeness.missing ?? [];
  const notCovered = verdict?.completeness.notCovered ?? 0;
  const tested = verdict?.scoreParts.tested ?? 0;

  return (
    <div className="space-y-5">
      {/* Verdict */}
      <section className={`surface p-5 flex flex-wrap items-center gap-5 border-l-4 ${ready ? 'border-l-good' : 'border-l-warn'}`}>
        <div className={`rounded-lg border px-4 py-2 text-center ${score != null ? reliabilityTone(score) : 'text-muted-foreground border-border'}`}
          title={score != null ? `Note des ${tested} contrôles qui ont tourné, avec le seuil du dossier et les explications de l'équipe. Les pièces absentes et les tests non couverts n'y entrent pas : ils sont dits à part.` : "Aucun contrôle n'a pu tourner ce mois : pas de score."}>
          <div className="text-[11px] uppercase tracking-wide">Fiabilité</div>
          <div className="text-3xl font-semibold num leading-tight">{score ?? '—'}{score != null && <span className="text-sm font-normal">/100</span>}</div>
          <div className="text-[11px]">cible 90</div>
        </div>
        <div className="flex-1 min-w-[260px]">
          {ready
            ? <p className="font-semibold flex items-center gap-2 text-good"><CheckCircle2 className="w-5 h-5" />Prêt à envoyer au client</p>
            : <p className="font-semibold flex items-center gap-2 text-warn"><AlertTriangle className="w-5 h-5" />Pas encore prêt à envoyer</p>}
          {todo.length > 0 && <ul className="mt-1.5 text-sm text-muted-foreground list-disc pl-5 space-y-0.5">{todo.map((t, i) => <li key={i}>{t}</li>)}</ul>}
          <p className="mt-1.5 text-xs text-muted-foreground">
            {rows.filter((r) => !r.derived && !toCheckIds.has(r.id)).length} chiffres sûrs · {decided.length} tranché{decided.length > 1 ? 's' : ''} à la main · {tested} contrôle{tested > 1 ? 's' : ''} qui {tested > 1 ? 'ont' : 'a'} tourné
            {verdict?.materiality && <> · seuil du dossier {verdict.materiality.basis.split(' (')[0].split(',')[0]}</>}
          </p>
          {(missing.length > 0 || notCovered > 0) && (
            <p className="mt-1 text-xs text-muted-foreground">
              Complétude, à part du score : {[missing.length ? `il manque ${missing.join(', ')}` : '', notCovered ? `${notCovered} test${notCovered > 1 ? 's' : ''} non couvert${notCovered > 1 ? 's' : ''} faute de pièce` : ''].filter(Boolean).join(' · ')}.
            </p>
          )}
        </div>
      </section>

      {/* Contrôles du mois : la liste unique, « à traiter » d'abord, l'explication d'un écart écrite sur place */}
      {checks.length > 0 && (
        <ChecksList key={period} checks={checks} review={review} busy={busy} onSave={onSaveAudit} onOpenRow={onOpenRow} onAsk={onAsk} files={files}
          coverage={data?.audit_coverage} conclusion={verdict?.conclusion}
          hint="Les chiffres se recoupent-ils entre eux ? Un écart se tranche à côté de sa pièce, s'explique ici, ou attend une pièce du client." />
      )}
      {flags.length > 0 && (
        <section className="surface p-5 min-w-0 space-y-1.5">
          <h2 className="font-semibold flex items-center gap-2 mb-2"><AlertTriangle className="w-4 h-4" />Signalé par le moteur</h2>
          {flags.map((f, i) => (
            <div key={i} className={`flex items-start gap-2 text-xs rounded-md border px-3 py-1.5 ${f.severity === 'error' ? 'border-bad/30 bg-bad/[0.07] text-bad' : 'border-warn/30 bg-warn/[0.07] text-warn'}`}>
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />{f.label}
            </div>
          ))}
        </section>
      )}

      {/* Variations inhabituelles */}
      <Block icon={<TrendingUp className="w-4 h-4" />} title="Variations à regarder"
        hint={prevMonths[0] ? <>Les postes qui bougent nettement par rapport à {versus} : une hausse réelle se garde, une erreur de lecture se corrige dans Données.</> : undefined}>
        {!prevMonths[0]
          ? <p className="text-sm text-muted-foreground">Pas de mois précédent lu pour ce dossier : la comparaison sera possible le mois prochain.</p>
          : !drifts.length
            ? <p className="text-sm text-[hsl(var(--good))] flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />Aucune variation inhabituelle par rapport à {versus}.</p>
            : (
              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-muted/40">
                    <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b">
                      <th className="text-left px-3 py-1.5">Poste</th>
                      {history.map((h) => <th key={h.period} className="text-right px-3 py-1.5 whitespace-nowrap">{monthShort(h.period)}</th>)}
                      <th className="text-right px-3 py-1.5 whitespace-nowrap">{monthShort(period)}</th>
                      <th className="text-right px-3 py-1.5">Variation</th>
                      <th className="px-3 py-1.5" />
                    </tr>
                  </thead>
                  <tbody>
                    {drifts.map((d) => (
                      <tr key={d.id} className="border-b last:border-0">
                        <td className="px-3 py-1.5">{d.label}</td>
                        {history.map((h) => <td key={h.period} className="px-3 py-1.5 text-right num text-muted-foreground whitespace-nowrap">{fmt(h.byId.get(d.id), d.unit)}</td>)}
                        <td className="px-3 py-1.5 text-right num font-medium whitespace-nowrap">{d.gone ? 'absent' : fmt(d.cur, d.unit)}</td>
                        <td className={`px-3 py-1.5 text-right num whitespace-nowrap ${d.gone ? 'text-bad' : 'text-warn'}`}>
                          {d.gone ? 'plus lu'
                            : d.pct != null ? `${d.pct > 0 ? '+' : '−'}${nf(Math.abs(d.pct))} %`
                            : d.abs ? `${(d.delta ?? 0) > 0 ? '+' : '−'}${nf(Math.abs(d.delta ?? 0))}${d.unit ? ` ${d.unit}` : ''}`
                            : `${(d.delta ?? 0) > 0 ? '+' : '−'}${nf(Math.abs(d.delta ?? 0), 1)} pts`}
                        </td>
                        <td className="px-3 py-1.5 text-right"><Button variant="link" className="h-auto p-0 text-xs" onClick={() => onOpenRow(d.id)}>Voir le chiffre<ArrowRight className="w-3 h-3 ml-1" /></Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </Block>

      {/* Journal des décisions */}
      <Block icon={<History className="w-4 h-4" />} title={`Chiffres tranchés à la main (${decided.length})`}
        hint="La trace à montrer si le client demande d'où vient un chiffre.">
        {!decided.length
          ? <p className="text-sm text-muted-foreground">Aucun chiffre tranché à la main ce mois : tous viennent des pièces, tels que le moteur les a lus.</p>
          : (
            <div className="border rounded-lg divide-y">
              {decided.map((r) => {
                const m = decisions[r.id];
                const changed = typeof r.auto === 'number' && typeof r.value === 'number' && Math.abs(r.auto - r.value) >= 0.005;
                return (
                  <div key={r.id} className="px-3 py-2 text-sm flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-medium min-w-[160px]">{r.label}</span>
                    <span className="num">{fmt(r.value, r.unit)}</span>
                    {changed && <span className="text-xs text-muted-foreground num">moteur : {fmt(r.auto, r.unit)}</span>}
                    {r.decision_stale && <span className="text-xs px-1.5 py-0.5 rounded bg-warn/[0.07] text-warn" title={`Le moteur retenait ${fmt(r.decision_stale.seen, r.unit)} au moment de la décision ; les pièces ont changé depuis`}>à revoir</span>}
                    <span className="text-xs text-muted-foreground flex-1 min-w-[200px]">{decisionReason(m?.source ?? r.source)}{m?.by || m?.at ? <> · {m?.by ?? ''}{m?.at ? ` le ${dateFr(m.at)}` : ''}</> : null}</span>
                    <Button variant="link" className="h-auto p-0 text-xs" onClick={() => onOpenRow(r.id)}>Voir le chiffre</Button>
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-muted-foreground" disabled={busy} onClick={() => onRevert(r.id)} title="Le chiffre reprend la valeur que le moteur retient seul">
                      <Undo2 className="w-3 h-3 mr-1" />Revenir au choix automatique
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
      </Block>

      {/* Documents lus */}
      {documents.length > 0 && (
        <details className="surface overflow-hidden">
          <summary className="px-5 py-3 cursor-pointer font-semibold flex items-center gap-2"><FileText className="w-4 h-4" />Documents lus ({documents.length})</summary>
          <div className="divide-y border-t">
            {duplicates.map((d, i) => (
              <div key={`d${i}`} className="px-5 py-1.5 text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{d.file}</span>
                <span className="text-muted-foreground">même contenu que {d.same_as} : lue une seule fois</span>
              </div>
            ))}
            {documents.map((d, i) => (
              <div key={i} className="px-5 py-1.5 text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">{d.file}</span>
                <span className={`px-1.5 py-0.5 rounded-full ${isDocKind(d.kind) && d.kind !== 'other' ? 'bg-primary/10 text-primary' : 'bg-warn/[0.07] text-warn'}`}>{isDocKind(d.kind) && d.kind !== 'other' ? KIND_LABELS[d.kind as DocKind] : 'Nature non déterminée'}</span>
                {unreadOf.has(d.file)
                  ? <span className="text-warn">non lu : {unreadOf.get(d.file)}</span>
                  : <span className="text-muted-foreground">{d.lines?.length ? `${d.lines.length} poste${d.lines.length > 1 ? 's' : ''} : ${d.lines.join(', ')}` : 'aucun poste trouvé pour ce mois'}</span>}
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Détails techniques */}
      <details className="surface overflow-hidden">
        <summary className="px-5 py-3 cursor-pointer font-semibold flex items-center gap-2"><Wrench className="w-4 h-4" />Détails techniques<span className="text-xs font-normal text-muted-foreground">tous les postes, formules, copie CSV, données brutes</span></summary>
        <div className="px-5 pb-5 border-t pt-4"><DataAudit data={data} activity={activity} files={files} /></div>
      </details>
    </div>
  );
}
