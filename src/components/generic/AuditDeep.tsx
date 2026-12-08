// CONTRÔLE QUALITÉ › AUDIT APPROFONDI : la vérification interne de l'équipe, poste par poste, comme un auditeur.
// La synthèse (avis, seuil, avancement) reste en tête ; le travail se fait une étape à la fois : 1 postes (5 assertions
// + vérifications à la main), 2 ratios face au secteur, 3 recoupements rangés par cycle, 4 avis. Chaque étape dit ce
// qu'il reste à faire. Ne bloque pas l'envoi du rapport. Les notes sont gardées avec le mois (journal des décisions,
// month_decisions), avec le chiffre qu'elles jugent : si ce chiffre change, la note revient « à revoir ». Rien ne change
// les chiffres ici : un chiffre faux se règle dans Données.
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, FileText, Gavel, Link2, ListChecks, Scale, ShieldCheck, TrendingUp, XCircle } from 'lucide-react';
import { ASSERTIONS, OPINION_HINTS, OPINION_LABELS, PROOF_HINTS, PROOF_LABELS, RISK_LABELS, isVariation, isWeakProof, needsReview, openPoints, runAudit, staleNote, suggestOpinion, validPost, withJudgedValues,
  type AnalyticLine, type AuditPatch, type AuditPost, type AuditReview, type CheckSource, type CheckStatus, type CrossCheck, type Level, type Opinion, type Proof } from '../../../supabase/functions/_shared/audit';
import { CYCLE_LABELS, CYCLE_ORDER, NATURE_LABELS, type CheckNature } from '../../../supabase/functions/_shared/auditPlan';
import { checkNote } from '../../../supabase/functions/_shared/verdict';
import { hasRowChecks } from '../../../supabase/functions/_shared/rowChecks';
import { DEFAULT_MATERIALITY_PCT, MATERIALITY_PCT_MAX, MATERIALITY_PCT_MIN, parsePct } from '../../../supabase/functions/_shared/materiality';
import { KIND_LABELS as DOC_KIND_LABELS, isDocKind } from '../../../supabase/functions/_shared/docKinds';
import type { BenchOverride } from '../../../supabase/functions/_shared/benchmarks';
import type { CashEvent } from '../../../supabase/functions/_shared/cashEvents';
import { dateFr } from './RowDecision';
import { SourceDocViewer } from './SourceDocViewer';
import { rowAction } from '@/lib/a11y';

const rowsOf = (data: any): any[] => ((data?.sections ?? []) as any[]).flatMap((s) => (s.rows ?? []) as any[]);
const nf = (n: number, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d });
const fmt = (v: number | null | undefined, unit?: string) => {
  if (v == null || !isFinite(v)) return '—';
  if (unit === '%') return `${nf(v, 1)} %`;
  return `${nf(v, Math.abs(v) < 100 ? 2 : 0)}${unit ? ` ${unit}` : ''}`;
};
const monthShort = (p: string) => new Date(`${p.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' });

const LEVEL: Record<Level, { cls: string; Icon: typeof CheckCircle2; label: string }> = {
  ok: { cls: 'text-good', Icon: CheckCircle2, label: 'satisfaisant' },
  warn: { cls: 'text-warn', Icon: AlertTriangle, label: 'à vérifier' },
  ko: { cls: 'text-bad', Icon: XCircle, label: 'en défaut' },
  na: { cls: 'text-muted-foreground/60', Icon: CircleDashed, label: 'non testable' },
};
const CHECK: Record<CheckStatus, { cls: string; label: string }> = {
  ok: { cls: 'bg-good/[0.07] text-good border-good/30', label: 'concorde' },
  minor: { cls: 'bg-warn/[0.07] text-warn border-warn/30', label: 'écart mineur' },
  material: { cls: 'bg-bad/[0.07] text-bad border-bad/30', label: 'écart significatif' },
  na: { cls: 'bg-muted text-muted-foreground border-border', label: 'non contrôlable' },
};
// Une variation d'un mois à l'autre n'est pas un écart de recoupement : elle s'explique, elle ne se corrige pas.
// Libellé d'après la note du verdict unique : une variation « à expliquer », un écart sans montant « à trancher ».
const checkLabel = (c: CrossCheck) => (isVariation(c) && c.status === 'minor' ? 'à expliquer' : c.grade === 'open' ? 'à trancher' : CHECK[c.status].label);
const PROOF_ORDER: Proof[] = ['recoupe', 'piece', 'arbitre', 'tranche', 'lu_ia', 'conflit', 'estime', 'declare', 'sans_piece'];
/** Libellé au pluriel : « 3 recoupés », « 2 lus par l'IA », « 2 en conflit ». */
const proofPlural = (k: Proof, n: number) => (n < 2 ? PROOF_LABELS[k] : k === 'lu_ia' ? 'lus par l\'IA'
  : ['sans_piece', 'declare', 'piece', 'arbitre', 'conflit'].includes(k) ? PROOF_LABELS[k] : `${PROOF_LABELS[k]}s`);
const proofCls = (p: Proof) => (p === 'recoupe' ? 'bg-good/[0.07] text-good' : isWeakProof(p) ? 'bg-warn/[0.07] text-warn' : 'bg-muted text-muted-foreground');
const RISK_CLS = { eleve: 'bg-bad/[0.07] text-bad', moyen: 'bg-warn/[0.07] text-warn', faible: 'bg-muted text-muted-foreground' } as const;
type Part = 'posts' | 'ratios' | 'checks' | 'opinion';
const PARTS: { key: Part; title: string }[] = [{ key: 'posts', title: 'Postes' }, { key: 'ratios', title: 'Ratios du secteur' }, { key: 'checks', title: 'Recoupements' }, { key: 'opinion', title: 'Avis' }];

export type { AuditPatch };

function Block({ icon, title, hint, right, children }: { icon: React.ReactNode; title: React.ReactNode; hint?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="surface p-5 min-w-0">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-[240px]">
          <h2 className="font-semibold flex items-center gap-2">{icon}{title}</h2>
          {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
        </div>
        {right}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function AuditDeep({ data, period, prevMonths, activity, currency, forecast, cashEvents, benchOverrides, review, pct, files, busy, onSave, onOpenRow, focus }: {
  data: any;
  period: string;
  prevMonths: { period: string; data: any }[];
  activity?: string;
  currency: string;
  forecast?: Record<string, number> | null;
  cashEvents?: CashEvent[];
  benchOverrides?: Record<string, BenchOverride>;
  review: AuditReview | null;
  /** Seuil du dossier, en % du CA (clients.cost_params.materiality.pct). */
  pct: number;
  busy?: boolean;
  onSave: (patch: AuditPatch) => Promise<void> | void;
  onOpenRow: (id: string, file?: string) => void;
  /** Pièces déposées du mois : une pièce citée par un recoupement s'ouvre dans le tiroir, sans quitter l'écran. */
  files?: { id: string; original_name: string | null; detected?: { kind?: string | null } | null; doc_role?: string | null }[];
  /** Recoupement à ouvrir (geste « Expliquer » du Contrôle qualité) : la partie Recoupements s'ouvre sur lui. */
  focus?: { id: string; at: number } | null;
}) {
  const [doc, setDoc] = useState<{ file_id: string; file: string } | null>(null);
  const fileId = (name: string) => files?.find((f) => f.original_name === name)?.id;
  const openFile = (name: string) => { const id = fileId(name); if (id) setDoc({ file_id: id, file: name }); };
  // Verdict unique (C28) : les contrôles rangés par le moteur, notés avec le seuil du dossier et les notes de l'équipe,
  // comme au Contrôle qualité. Rien n'est re-noté ici.
  const file = useMemo(() => runAudit({
    rows: rowsOf(data), period, activity, currency,
    prev: prevMonths.map((m) => ({ period: m.period, rows: rowsOf(m.data) })),
    forecast, cashEvents, benchOverrides, controls: data?.controls, rowChecksStored: hasRowChecks(data), documents: data?.meta?.documents, flags: data?.flags,
    pct, review, notCovered: data?.audit_coverage?.not_covered, failed: data?.audit_coverage?.failed,
    // Les relevés bancaires sont lus à part : leur type vient de la pièce déposée (ou de son rôle, sur les dossiers anciens).
    pieces: (files ?? []).filter((f) => f.original_name && f.doc_role !== 'ignore').map((f) => ({ file: f.original_name as string, kind: f.detected?.kind ?? (f.doc_role === 'bank' ? 'bank' : null) })),
  }), [data, period, activity, currency, prevMonths, forecast, cashEvents, benchOverrides, pct, review, files]);
  const open = openPoints(file, review);
  const suggestion = suggestOpinion(file, review);
  const toReview = file.posts.filter(needsReview);
  const reviewed = toReview.filter((p) => validPost(review, p.id, p.value)).length;
  // Chaque note part avec le chiffre qu'elle juge (poste, ratio, écart) : s'il change, elle revient « à revoir ».
  const save = (patch: AuditPatch) => onSave(withJudgedValues(patch, file));
  const noteOf = (n: { note?: string; value?: number; by?: string; at?: string } | undefined, now: number | null | undefined): SavedNote =>
    n && { ...n, ...(staleNote(n, now) ? { stale: true } : {}) };
  const [filter, setFilter] = useState<'review' | 'all'>('review');
  const [openId, setOpenId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [matEdit, setMatEdit] = useState<string | null>(null);
  const [opinion, setOpinion] = useState<Opinion | null>(null);
  const [conclNote, setConclNote] = useState<string | null>(null);
  const concl = review?.conclusion;
  const chosen = opinion ?? concl?.opinion ?? suggestion.opinion;
  const hist = prevMonths.slice(0, 3).map((m) => m.period).reverse();
  const posts = filter === 'review' ? toReview : file.posts;
  const amounts = file.posts.filter((p) => p.money && p.value != null);
  const proofCount = PROOF_ORDER.map((k) => ({ k, n: amounts.filter((p) => p.proof === k).length })).filter((x) => x.n > 0);
  const m = file.materiality;
  // Étapes : ce qu'il reste à faire dans chacune, et celle qui s'ouvre (la première où il reste du travail).
  const gapChecks = file.checks.filter((c) => c.status === 'material' || c.status === 'minor');
  const toldChecks = file.checks.filter((c) => c.explained).length;   // écarts et variations déjà expliqués (verdict unique)
  const left: Record<Part, number> = { posts: open.posts.length, ratios: open.analytics.length, checks: open.checks.length, opinion: concl ? 0 : 1 };
  const leftText: Record<Part, string> = {
    posts: open.posts.length ? `${open.posts.length} à revoir` : toReview.length ? 'tous revus' : 'rien à revoir',
    ratios: open.analytics.length ? `${open.analytics.length} à expliquer` : 'rien à expliquer',
    checks: open.checks.length ? `${open.checks.length} écart${open.checks.length > 1 ? 's' : ''} à traiter`
      : toldChecks ? `${toldChecks} écart${toldChecks > 1 ? 's' : ''} expliqué${toldChecks > 1 ? 's' : ''}` : gapChecks.length ? `${gapChecks.length} à regarder` : 'tout concorde',
    opinion: concl ? 'arrêté' : 'à arrêter',
  };
  const [part, setPart] = useState<Part>(() => PARTS.find((x) => x.key !== 'opinion' && left[x.key] > 0)?.key ?? (concl ? 'posts' : 'opinion'));
  const barRef = useRef<HTMLDivElement>(null);
  const go = (k: Part) => { setPart(k); barRef.current?.scrollIntoView({ block: 'start' }); };
  useEffect(() => { if (focus) setPart('checks'); }, [focus]);
  const next = PARTS[PARTS.findIndex((x) => x.key === part) + 1];

  // Seuil du dossier : un pourcentage du CA, le même pour tous les mois et tous les écrans (choix n° 5 du 8 déc. 2026).
  const matPct = matEdit == null ? null : parsePct(matEdit);
  const saveMat = async () => {
    if (matEdit == null || matPct == null) return;
    await save({ materiality_pct: matPct === DEFAULT_MATERIALITY_PCT ? null : matPct });
    setMatEdit(null);
  };

  return (
    <div className="space-y-5">
      {/* Synthèse : avis, seuil, avancement */}
      <section className="surface p-5 grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1.5"><Gavel className="w-3.5 h-3.5" />Avis sur le mois</div>
          <p className="mt-1 text-lg font-semibold">{OPINION_LABELS[concl?.opinion ?? suggestion.opinion]}
            <span className="ml-2 text-xs font-normal text-muted-foreground">{concl ? <>retenu{concl.by ? ` par ${concl.by}` : ''}{concl.at ? ` le ${dateFr(concl.at)}` : ''}</> : 'proposé, pas encore arrêté'}</span>
          </p>
          {suggestion.reasons.length > 0
            ? <ul className="mt-1 text-xs text-muted-foreground list-disc pl-4 space-y-0.5">{suggestion.reasons.slice(0, 5).map((r, i) => <li key={i}>{r}</li>)}</ul>
            : <p className="mt-1 text-xs text-muted-foreground">{OPINION_HINTS.sans_reserve}</p>}
          {suggestion.scope && <p className="mt-1 text-xs text-warn">{suggestion.scope}</p>}
          <p className="mt-2 text-[11px] text-muted-foreground">Vérification interne : l'audit ne bloque pas l'envoi du rapport au client.</p>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1.5"><Scale className="w-3.5 h-3.5" />Seuil de signification</div>
          {matEdit == null
            ? <p className="mt-1 text-lg font-semibold num">{fmt(m.overall, currency)}
                <button type="button" onClick={() => setMatEdit(String(m.pct).replace('.', ','))} className="ml-2 text-xs font-normal text-primary hover:underline">modifier</button></p>
            : (
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <input value={matEdit} onChange={(e) => setMatEdit(e.target.value)} inputMode="decimal" aria-label="Seuil en % du CA" className="w-20 bg-background border rounded px-2 py-1 text-sm num" />
                <span className="text-sm">% du CA</span>
                <button type="button" disabled={busy || matPct == null} onClick={saveMat} className="text-xs px-2 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50">OK</button>
                {m.custom && <button type="button" disabled={busy} onClick={async () => { await save({ materiality_pct: null }); setMatEdit(null); }} className="text-xs text-muted-foreground hover:underline">défaut (1 %)</button>}
                <button type="button" onClick={() => setMatEdit(null)} className="text-xs text-muted-foreground hover:underline">annuler</button>
                {matPct == null && <span className="w-full text-[11px] text-warn">Entre {String(MATERIALITY_PCT_MIN).replace('.', ',')} et {MATERIALITY_PCT_MAX} % du CA.</span>}
              </div>
            )}
          <p className="text-xs text-muted-foreground">{m.basis}. Vaut pour tous les mois du dossier : Contrôle qualité, conclusion, audit approfondi et rapport.</p>
          <p className="mt-1 text-xs text-muted-foreground num">Seuil de travail {fmt(m.performance, currency)} · écart négligeable sous {fmt(m.trivial, currency)}</p>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5" />Avancement</div>
          <p className="mt-1 text-lg font-semibold num">{reviewed}/{toReview.length}<span className="ml-1.5 text-xs font-normal text-muted-foreground">postes revus</span></p>
          <div className="mt-1.5 h-1.5 rounded bg-muted overflow-hidden"><div className="h-full bg-primary" style={{ width: `${toReview.length ? (reviewed / toReview.length) * 100 : 100}%` }} /></div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {open.checks.length} recoupement{open.checks.length > 1 ? 's' : ''} en écart à traiter · {open.analytics.length} ratio{open.analytics.length > 1 ? 's' : ''} à expliquer
          </p>
          {proofCount.length > 0 && (
            <p className="mt-1.5 text-xs text-muted-foreground flex flex-wrap items-center gap-1" title="Ce sur quoi reposent les montants du mois">
              <span>Preuve des montants :</span>
              {proofCount.map(({ k, n }) => <span key={k} title={PROOF_HINTS[k]} className={`px-1.5 py-0.5 rounded whitespace-nowrap ${proofCls(k)}`}>{n} {proofPlural(k, n)}</span>)}
            </p>
          )}
        </div>
      </section>

      {/* Étapes : une à la fois, avec ce qu'il reste à faire dans chacune */}
      <div ref={barRef} className="surface px-4 py-3 scroll-mt-24">
        <ol className="flex items-center gap-1 flex-wrap" role="tablist" aria-label="Étapes de l'audit">
          {PARTS.map((x, i) => {
            const on = part === x.key, done = left[x.key] === 0;
            return (
              <li key={x.key} className="flex items-center gap-1">
                {i > 0 && <span className="hidden sm:block w-3 h-px bg-border" aria-hidden />}
                <button type="button" role="tab" aria-selected={on} onClick={() => setPart(x.key)}
                  className={`flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-lg text-sm transition-colors ${on ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>
                  <span className={`w-6 h-6 rounded-full grid place-items-center text-xs num ${done ? 'bg-good/15 text-good' : on ? 'bg-primary text-primary-foreground' : 'bg-warn/15 text-warn'}`}>
                    {done ? <Check className="w-3.5 h-3.5" /> : i + 1}
                  </span>
                  {x.title}
                  <span className={`text-xs font-normal ${done ? 'text-muted-foreground' : 'text-warn'}`}>{leftText[x.key]}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Programme de travail */}
      {part === 'posts' && <Block icon={<ListChecks className="w-4 h-4" />} title="Programme de travail par poste"
        hint={<>Pour chaque poste lu, les cinq assertions d'audit testées depuis les pièces ({ASSERTIONS.map((a) => `${a.short} ${a.label.toLowerCase()}`).join(' · ')}), puis les vérifications à faire à la main. Un poste est à revoir s'il dépasse le seuil de travail ou si une assertion est en défaut. La colonne Preuve dit sur quoi repose le chiffre : un montant estimé, saisi à la main ou sans pièce au-dessus du seuil de travail porte une réserve automatique, jusqu'à ce que la revue la lève.</>}
        right={(
          <div className="inline-flex rounded-md border p-0.5 text-xs">
            {(['review', 'all'] as const).map((k) => (
              <button key={k} type="button" onClick={() => setFilter(k)} className={`px-2.5 py-1 rounded ${filter === k ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>
                {k === 'review' ? `À revoir (${toReview.length})` : `Tous (${file.posts.length})`}
              </button>
            ))}
          </div>
        )}>
        <div className="border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b">
                <th className="w-6" />
                <th className="text-left px-3 py-1.5">Poste</th>
                <th className="text-right px-3 py-1.5">Montant</th>
                <th className="text-right px-3 py-1.5 whitespace-nowrap" title="Montant rapporté au seuil de signification">× seuil</th>
                <th className="text-left px-3 py-1.5">Risque</th>
                <th className="text-left px-3 py-1.5" title="Ce sur quoi repose le chiffre">Preuve</th>
                {ASSERTIONS.map((a) => <th key={a.key} className="px-1.5 py-1.5 text-center" title={`${a.label} : ${a.question}`}>{a.short}</th>)}
                <th className="text-left px-3 py-1.5">Revue</th>
              </tr>
            </thead>
            <tbody>
              {posts.map((p) => {
                const rv = review?.posts?.[p.id];
                const isOpen = openId === p.id;
                return (
                  <PostRow key={p.id} p={p} rv={rv} stale={!!rv && !validPost(review, p.id, p.value)} isOpen={isOpen} hist={hist} period={period} busy={busy}
                    note={notes[p.id] ?? rv?.note ?? ''} setNote={(t) => setNotes((n) => ({ ...n, [p.id]: t }))}
                    onToggle={() => setOpenId(isOpen ? null : p.id)} onOpenRow={onOpenRow}
                    onReview={(status) => save({ posts: { [p.id]: status ? { status, note: notes[p.id] ?? rv?.note ?? '' } : null } })} />
                );
              })}
              {!posts.length && <tr><td colSpan={12} className="px-3 py-4 text-sm text-muted-foreground">Aucun poste à revoir : tous sont sous le seuil de travail et sans assertion en défaut.</td></tr>}
            </tbody>
          </table>
        </div>
      </Block>}

      {/* Revue analytique, recoupements */}
      {part === 'ratios' && <RatiosView lines={file.analytics} saved={(id) => noteOf(review?.analytics?.[id], file.analytics.find((a) => a.id === id)?.value)} period={period} notes={notes} setNotes={setNotes} busy={busy} onSave={save} />}
      {part === 'checks' && <ChecksView checks={file.checks} saved={(id) => noteOf(checkNote(review, id), file.checks.find((c) => c.id === id)?.gap)} notes={notes} setNotes={setNotes} busy={busy} onSave={save} onOpenRow={onOpenRow}
        hasFile={(name) => !!fileId(name)} onOpenFile={openFile} focus={focus} />}
      <SourceDocViewer open={!!doc} onOpenChange={(o) => !o && setDoc(null)} refs={doc ? [{ ...doc, role: 'retenu' }] : []} index={0} title={doc?.file} />

      {/* Conclusion */}
      {part === 'opinion' && <Block icon={<Gavel className="w-4 h-4" />} title="Conclusion de l'audit"
        hint="L'avis est proposé d'après les points encore ouverts ; tu l'arrêtes, avec un commentaire si besoin. Il est gardé avec le mois.">
        {suggestion.scope && <p className="mb-3 text-xs text-warn">{suggestion.scope} Dis-le dans ton commentaire si l'avis en dépend.</p>}
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {(Object.keys(OPINION_LABELS) as Opinion[]).map((o) => (
            <button key={o} type="button" onClick={() => setOpinion(o)}
              className={`text-left rounded-lg border p-3 ${chosen === o ? 'border-primary ring-2 ring-primary/20 bg-primary/5' : 'hover:bg-muted/50'}`}>
              <div className="font-medium text-sm flex items-center gap-2">{OPINION_LABELS[o]}{o === suggestion.opinion && <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">proposé</span>}</div>
              <div className="text-xs text-muted-foreground mt-0.5">{OPINION_HINTS[o]}</div>
            </button>
          ))}
        </div>
        <textarea rows={2} value={conclNote ?? concl?.note ?? ''} onChange={(e) => setConclNote(e.target.value)}
          placeholder="Commentaire (réserves, points à suivre le mois prochain)…" className="mt-3 w-full bg-background border rounded px-2.5 py-1.5 text-sm" />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" disabled={busy} onClick={async () => { await save({ conclusion: { opinion: chosen, note: conclNote ?? concl?.note ?? '' } }); setOpinion(null); setConclNote(null); }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-sm disabled:opacity-50">
            <Gavel className="w-4 h-4" />{concl ? 'Mettre à jour l\'avis' : 'Arrêter l\'avis'}
          </button>
          {concl && <button type="button" disabled={busy} onClick={() => save({ conclusion: null })} className="text-xs text-muted-foreground hover:underline">Retirer l'avis</button>}
          {concl && <span className="text-xs text-muted-foreground">{OPINION_LABELS[concl.opinion]}{concl.by ? ` · ${concl.by}` : ''}{concl.at ? ` le ${dateFr(concl.at)}` : ''}</span>}
        </div>
      </Block>}

      {next && (
        <div className="flex justify-end">
          <button type="button" onClick={() => go(next.key)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-background text-sm hover:bg-muted">
            Étape suivante : {next.title}<ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

function PostRow({ p, rv, stale, isOpen, hist, period, busy, note, setNote, onToggle, onOpenRow, onReview }: {
  p: AuditPost; rv?: { status: 'ok' | 'reserve'; note?: string; value?: number; by?: string; at?: string }; stale?: boolean; isOpen: boolean; hist: string[]; period: string; busy?: boolean;
  note: string; setNote: (t: string) => void; onToggle: () => void; onOpenRow: (id: string) => void; onReview: (s: 'ok' | 'reserve' | null) => void;
}) {
  return (
    <>
      <tr className={`border-b last:border-0 cursor-pointer hover:bg-muted/30 ${isOpen ? 'bg-muted/30' : ''}`} {...rowAction(onToggle, { expanded: isOpen })}>
        <td className="pl-2 text-muted-foreground">{isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}</td>
        <td className="px-3 py-1.5">{p.label}</td>
        <td className="px-3 py-1.5 text-right num whitespace-nowrap">{fmt(p.value, p.unit)}</td>
        <td className="px-3 py-1.5 text-right num text-muted-foreground">{p.share == null ? '' : nf(p.share, 1)}</td>
        <td className="px-3 py-1.5"><span className={`text-xs px-1.5 py-0.5 rounded ${RISK_CLS[p.risk]}`}>{RISK_LABELS[p.risk]}</span></td>
        <td className="px-3 py-1.5">{p.value == null ? <span className="text-xs text-muted-foreground/60">—</span> : <span title={PROOF_HINTS[p.proof]} className={`text-xs px-1.5 py-0.5 rounded whitespace-nowrap ${proofCls(p.proof)}`}>{PROOF_LABELS[p.proof]}</span>}</td>
        {p.assertions.map((a) => {
          const L = LEVEL[a.status];
          return <td key={a.key} className="px-1.5 py-1.5 text-center" title={`${ASSERTIONS.find((x) => x.key === a.key)!.label} : ${a.detail}`}><L.Icon className={`w-4 h-4 inline ${L.cls}`} /></td>;
        })}
        <td className="px-3 py-1.5 whitespace-nowrap">
          {rv && stale ? <span className="text-xs px-1.5 py-0.5 rounded bg-warn/[0.07] text-warn" title={`Revu sur ${fmt(rv.value, p.unit)} ; le chiffre a changé depuis : la revue ne compte plus`}>à revoir</span>
            : rv ? <span className={`text-xs px-1.5 py-0.5 rounded ${rv.status === 'ok' ? 'bg-good/[0.07] text-good' : 'bg-warn/[0.07] text-warn'}`}>{rv.status === 'ok' ? 'revu' : 'réserve'}</span>
            : p.weak ? <span className="text-xs px-1.5 py-0.5 rounded bg-warn/[0.07] text-warn" title="Montant significatif sans preuve solide : réserve tant que la revue ne la lève pas">réserve auto</span>
            : needsReview(p) ? <span className="text-xs text-muted-foreground">à revoir</span> : <span className="text-xs text-muted-foreground/60">—</span>}
        </td>
      </tr>
      {isOpen && (
        <tr className="border-b bg-muted/20">
          <td />
          <td colSpan={11} className="px-3 py-3">
            {p.weak && (
              <p className="mb-3 text-xs rounded-md border border-warn/30 bg-warn/[0.07] text-warn px-2.5 py-1.5 flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span><b>Preuve insuffisante : {PROOF_LABELS[p.proof]}.</b> {PROOF_HINTS[p.proof]} Le montant dépasse le seuil de travail : il porte une réserve automatique. Pour la lever, obtiens la pièce ou justifie le chiffre dans la note ; sinon, garde la réserve.</span>
              </p>
            )}
            {p.range && (
              <p className="mb-3 text-xs rounded-md border bg-background px-2.5 py-1.5">
                <b>Fourchette : {fmt(p.range.low, p.unit)} à {fmt(p.range.high, p.unit)}</b>
                {p.range.swing != null && p.range.swing >= 0.05 && <>, soit jusqu'à {nf(p.range.swing, 1)} % du chiffre d'affaires</>}.{' '}
                <span className="text-muted-foreground">
                  La part estimée ({fmt(p.range.estimated, p.unit)}) est prise à plus ou moins 25 % ; le reste vient d'une pièce et ne bouge pas.
                  {p.range.gap && <> {p.range.gap.lines} ligne{p.range.gap.lines > 1 ? 's' : ''} vendue{p.range.gap.lines > 1 ? 's' : ''} sans aucun coût {p.range.gap.lines > 1 ? 'sont ajoutées' : 'est ajoutée'} à la borne haute, au coût moyen d'une ligne chiffrée ({fmt(p.range.gap.value, p.unit)}).</>}
                </span>
              </p>
            )}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-1.5">
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Assertions testées</div>
                {p.assertions.map((a) => {
                  const L = LEVEL[a.status]; const def = ASSERTIONS.find((x) => x.key === a.key)!;
                  return (
                    <div key={a.key} className="flex items-start gap-2 text-xs">
                      <L.Icon className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${L.cls}`} />
                      <span><b>{def.label}</b> · {a.detail}</span>
                    </div>
                  );
                })}
                {p.files.length > 0 && <p className="text-xs text-muted-foreground pt-1">Pièces : {p.files.join(' · ')}</p>}
                <p className="text-xs text-muted-foreground num">
                  {hist.map((h, i) => `${monthShort(h)} ${fmt(p.history[i], p.unit)}`).join(' · ')}{hist.length ? ' · ' : ''}{monthShort(period)} <b>{fmt(p.value, p.unit)}</b>
                  {p.forecast != null && <> · prévu {fmt(p.forecast, p.unit)}</>}
                </p>
              </div>
              <div className="space-y-2">
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground">À vérifier à la main</div>
                <ul className="text-xs list-disc pl-4 space-y-0.5">{p.procedures.map((t, i) => <li key={i}>{t}</li>)}</ul>
                <textarea rows={2} value={note} onClick={(e) => e.stopPropagation()} onChange={(e) => setNote(e.target.value)}
                  placeholder="Ce que tu as vérifié, ce qui reste à suivre…" className="w-full bg-background border rounded px-2 py-1 text-xs" />
                <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <button type="button" disabled={busy || (p.weak && !note.trim())} title={p.weak && !note.trim() ? 'Écris dans la note ce qui justifie le chiffre' : undefined} onClick={() => onReview('ok')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-primary text-primary-foreground text-xs disabled:opacity-50"><CheckCircle2 className="w-3.5 h-3.5" />{p.weak ? 'Chiffre justifié, lever la réserve' : 'Revu, rien à signaler'}</button>
                  <button type="button" disabled={busy || !note.trim()} title={note.trim() ? undefined : 'Écris la réserve dans la note'} onClick={() => onReview('reserve')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-xs hover:bg-muted disabled:opacity-50"><AlertTriangle className="w-3.5 h-3.5" />Revu avec réserve</button>
                  {rv && <button type="button" disabled={busy} onClick={() => onReview(null)} className="text-xs text-muted-foreground hover:underline">Effacer la revue</button>}
                  <button type="button" onClick={() => onOpenRow(p.id)} className="ml-auto text-xs text-primary hover:underline inline-flex items-center gap-1">Voir le chiffre<ArrowRight className="w-3 h-3" /></button>
                </div>
                {rv && <p className="text-[11px] text-muted-foreground">{rv.status === 'ok' ? 'Revu' : 'Réserve'}{rv.by ? ` par ${rv.by}` : ''}{rv.at ? ` le ${dateFr(rv.at)}` : ''}
                  {stale && <span className="text-warn">{` sur ${fmt(rv.value, p.unit)} : le chiffre est maintenant ${fmt(p.value, p.unit)}, revois-le`}</span>}</p>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

// ───────────────────────── Étape 2 : revue analytique sectorielle ─────────────────────────
const POSITION = {
  bad: { label: 'hors repère', cls: 'bg-bad/[0.07] text-bad border-bad/30' },
  warn: { label: 'en limite', cls: 'bg-warn/[0.07] text-warn border-warn/30' },
  good: { label: 'dans le repère', cls: 'bg-good/[0.07] text-good border-good/30' },
} as const;
/** stale : la note porte sur un chiffre qui a changé depuis ; elle ne compte plus (à revoir). */
type SavedNote = { note?: string; value?: number; by?: string; at?: string; stale?: boolean } | undefined;

function Pill({ n, label, cls }: { n: number; label: string; cls: string }) {
  return <span className={`inline-flex items-baseline gap-1.5 px-2.5 py-1 rounded-md border text-xs whitespace-nowrap ${n ? cls : 'bg-muted/40 text-muted-foreground border-border'}`}><b className="num text-sm">{n}</b>{label}</span>;
}
function Toggle<K extends string>({ value, onPick, options }: { value: K; onPick: (k: K) => void; options: [K, string][] }) {
  return (
    <div className="inline-flex rounded-md border p-0.5 text-xs">
      {options.map(([k, l]) => <button key={k} type="button" onClick={() => onPick(k)} className={`px-2.5 py-1 rounded whitespace-nowrap ${value === k ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'}`}>{l}</button>)}
    </div>
  );
}

function RatiosView({ lines, saved, period, notes, setNotes, busy, onSave }: {
  lines: AnalyticLine[]; saved: (id: string) => SavedNote; period: string; notes: Record<string, string>;
  setNotes: React.Dispatch<React.SetStateAction<Record<string, string>>>; busy?: boolean; onSave: (patch: AuditPatch) => Promise<void> | void;
}) {
  // Un ratio signalé attend une explication ; une fois écrite, il reste affiché avec sa note.
  const state = (a: AnalyticLine): 'todo' | 'done' | 'none' => (saved(a.id)?.note?.trim() && !saved(a.id)?.stale ? 'done' : a.flag ? 'todo' : 'none');
  const flagged = lines.filter((a) => state(a) !== 'none'), todo = flagged.filter((a) => state(a) === 'todo');
  const [show, setShow] = useState<'flag' | 'all'>(flagged.length ? 'flag' : 'all');
  const rank = { todo: 0, done: 1, none: 2 } as const, lvl = { bad: 0, warn: 1, good: 2 } as const;
  const shown = (show === 'flag' ? flagged : lines).slice().sort((a, b) => rank[state(a)] - rank[state(b)] || (a.bench ? lvl[a.bench.level] : 3) - (b.bench ? lvl[b.bench.level] : 3));
  const at = (l: 'bad' | 'warn' | 'good') => lines.filter((a) => a.bench?.level === l).length;
  const tables: [boolean, string, string, AnalyticLine[]][] = [
    [true, 'Face au repère du secteur', 'où se situe le ratio du mois par rapport à ce qui se pratique dans le métier', shown.filter((a) => a.bench)],
    [false, "Suivi d'un mois sur l'autre", 'indicateurs sans repère de secteur : seule leur évolution se lit', shown.filter((a) => !a.bench)],
  ];
  const cols = tables.filter((t) => t[3].length).length;
  return (
    <Block icon={<TrendingUp className="w-4 h-4" />} title="Revue analytique sectorielle"
      hint="Un ratio est signalé quand il sort du repère du secteur, ou qu'il s'écarte nettement de sa moyenne ou du prévisionnel. Il demande alors une explication écrite : hausse réelle, saison, événement, ou erreur à corriger dans Données."
      right={<Toggle<'flag' | 'all'> value={show} onPick={setShow} options={[['flag', `Signalés (${flagged.length})`], ['all', `Tous (${lines.length})`]]} />}>
      {!lines.length ? <p className="text-sm text-muted-foreground">Pas de ratio calculé ce mois.</p> : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Pill n={at('bad')} label="hors repère" cls={POSITION.bad.cls} />
            <Pill n={at('warn')} label="en limite" cls={POSITION.warn.cls} />
            <Pill n={at('good')} label="dans le repère" cls={POSITION.good.cls} />
            <Pill n={lines.filter((a) => !a.bench).length} label="sans repère" cls="bg-muted/40 text-foreground border-border" />
            <span className={`ml-auto text-sm inline-flex items-center gap-1.5 ${todo.length ? 'text-warn font-medium' : 'text-good'}`}>
              {todo.length ? <><AlertTriangle className="w-4 h-4" />{todo.length} explication{todo.length > 1 ? 's' : ''} à écrire</> : <><CheckCircle2 className="w-4 h-4" />{flagged.length ? 'Tous les ratios signalés sont expliqués' : 'Aucun ratio signalé'}</>}
            </span>
          </div>
          {!shown.length && <p className="mt-3 text-sm text-muted-foreground">Aucun ratio signalé ce mois : tous sont dans le repère et proches de leur moyenne.</p>}
          <div className={`mt-3 grid gap-4 items-start ${cols > 1 ? 'min-[2100px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : ''}`}>
            {tables.filter((t) => t[3].length).map(([bench, title, sub, rows]) => (
              <div key={title} className="border rounded-lg overflow-x-auto min-w-0">
                <div className="px-3 py-1.5 bg-muted/40 border-b flex flex-wrap items-baseline gap-x-3 text-xs">
                  <span className="font-semibold uppercase tracking-wide">{title}</span><span className="text-muted-foreground">{sub}</span>
                </div>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b">
                      <th className="text-left px-3 py-1.5">{bench ? 'Ratio' : 'Indicateur'}</th>
                      <th className="text-right px-3 py-1.5 whitespace-nowrap">{monthShort(period)}</th>
                      {bench && <th className="text-left px-3 py-1.5 whitespace-nowrap">Repère du secteur</th>}
                      {bench && <th className="text-left px-3 py-1.5">Position</th>}
                      <th className="text-right px-3 py-1.5 whitespace-nowrap">Moy. mois préc.</th>
                      <th className="text-right px-3 py-1.5">Écart</th>
                      <th className="text-right px-3 py-1.5">Prévu</th>
                      <th className="text-left px-3 py-1.5 min-w-[260px] w-[34%]">Explication</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => {
                      const st = state(a);
                      // La position face au repère a sa colonne : sous le libellé ne restent que les écarts à la moyenne et au prévisionnel.
                      const signals = a.why.filter((w) => !/repère du secteur/i.test(w));
                      return (
                        <tr key={a.id} className={`border-b last:border-0 align-top ${st === 'todo' ? 'bg-warn/[0.04]' : ''}`}>
                          <td className={`px-3 py-2 border-l-2 ${st === 'todo' ? 'border-l-amber-400' : st === 'done' ? 'border-l-emerald-400' : 'border-l-transparent'}`}>
                            <div className={st === 'none' ? '' : 'font-medium'}>{a.label}</div>
                            {signals.length > 0 && <div className="text-[11px] text-warn">{signals.join(' · ')}</div>}
                          </td>
                          <td className="px-3 py-2 text-right num font-semibold whitespace-nowrap">{fmt(a.value, a.unit)}</td>
                          {bench && <td className="px-3 py-2 text-xs text-muted-foreground">{a.bench?.ref.replace(/^repère\s+/i, '') || '—'}</td>}
                          {bench && <td className="px-3 py-2">{a.bench && <span className={`text-xs px-1.5 py-0.5 rounded border whitespace-nowrap ${POSITION[a.bench.level].cls}`}>{POSITION[a.bench.level].label}</span>}</td>}
                          <td className="px-3 py-2 text-right num text-muted-foreground whitespace-nowrap">{fmt(a.avg3, a.unit)}</td>
                          <td className="px-3 py-2 text-right num whitespace-nowrap">{a.gap == null ? '—' : `${a.gap > 0 ? '+' : '−'}${nf(Math.abs(a.gap), 1)} ${a.gapUnit}`}</td>
                          <td className="px-3 py-2 text-right num text-muted-foreground whitespace-nowrap">{fmt(a.forecast, '%')}</td>
                          <td className="px-3 py-2"><Explain id={a.id} st={st} saved={saved(a.id)} notes={notes} setNotes={setNotes} busy={busy} onSave={onSave} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </>
      )}
    </Block>
  );
}

/** Explication d'un ratio ou d'un écart de recoupement : à écrire (zone de saisie), écrite (texte lisible, modifiable), ou sans objet.
 *  offer : l'explication est facultative, la zone ne s'ouvre qu'à la demande. */
function Explain({ id, part = 'analytics', st, saved, notes, setNotes, busy, onSave, placeholder = 'Pourquoi ce ratio ? Hausse réelle, saison, événement…', offer }: {
  id: string; part?: 'analytics' | 'checks'; st: 'todo' | 'done' | 'none'; saved: SavedNote; notes: Record<string, string>;
  setNotes: React.Dispatch<React.SetStateAction<Record<string, string>>>; busy?: boolean; onSave: (patch: AuditPatch) => Promise<void> | void;
  placeholder?: string; offer?: string;
}) {
  const key = `${part === 'checks' ? 'c' : 'a'}:${id}`, draft = notes[key];
  const close = () => setNotes((n) => { const { [key]: _drop, ...rest } = n; return rest; });
  if (st === 'done' && draft === undefined) return (
    <div>
      <p className="text-xs whitespace-pre-wrap">{saved?.note}</p>
      <div className="mt-0.5 text-[11px] text-muted-foreground flex flex-wrap items-center gap-x-2">
        <span className="inline-flex items-center gap-1 text-good"><CheckCircle2 className="w-3 h-3" />expliqué</span>
        <span>{saved?.by ?? ''}{saved?.at ? ` le ${dateFr(saved.at)}` : ''}</span>
        <button type="button" onClick={() => setNotes((n) => ({ ...n, [key]: saved?.note ?? '' }))} className="text-primary hover:underline">Modifier</button>
      </div>
    </div>
  );
  if (st === 'none' && draft === undefined) return offer
    ? <button type="button" onClick={() => setNotes((n) => ({ ...n, [key]: '' }))} className="text-xs text-primary hover:underline">{offer}</button>
    : <span className="text-xs text-muted-foreground/70">—</span>;
  const val = draft ?? '';
  return (
    <div>
      {saved?.stale && draft === undefined && <p className="mb-1 text-[11px] text-warn">À revoir : « {saved.note} »{saved.by ? ` (${saved.by}${saved.at ? `, ${dateFr(saved.at)}` : ''})` : ''} portait sur une autre valeur, qui a changé depuis.</p>}
      <textarea rows={2} value={val} onChange={(e) => setNotes((n) => ({ ...n, [key]: e.target.value }))}
        placeholder={placeholder} className="w-full bg-background border rounded px-2 py-1 text-xs text-foreground resize-y" />
      <div className="mt-1 flex items-center gap-2">
        <button type="button" disabled={busy || (!val.trim() && !saved)} onClick={async () => { await onSave({ [part]: { [id]: val.trim() ? { note: val } : null } }); close(); }}
          className="text-xs px-2 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50">Enregistrer</button>
        {(saved || (offer && st === 'none')) && <button type="button" onClick={close} className="text-xs text-muted-foreground hover:underline">Annuler</button>}
      </div>
    </div>
  );
}

// ───────────────────────── Étape 3 : recoupements ─────────────────────────
// Téléphone : étiquette, libellé (l'écart passe sous le libellé), lien ; à partir de la tablette, les trois montants en colonnes.
const CHECK_GRID = 'grid gap-x-3 grid-cols-[auto_minmax(0,1fr)_auto] sm:grid-cols-[124px_minmax(0,1fr)_repeat(3,108px)_52px]';

const NATURE_ORDER: CheckNature[] = ['croise', 'interne', 'historique', 'plausibilite'];
const NATURE_CLS: Record<CheckNature, string> = {
  croise: 'bg-info/[0.07] text-info border-info/30', interne: 'bg-primary/[0.06] text-primary border-primary/25',
  historique: 'bg-muted text-muted-foreground border-border', plausibilite: 'bg-muted text-muted-foreground border-border',
};
const sourceLabel = (s: CheckSource) => (isDocKind(s.kind) ? `${DOC_KIND_LABELS[s.kind]} · ${s.file}` : s.file);

/** D'où vient un recoupement : ce qu'il compare, les pièces à son origine et les chiffres du mois en jeu.
 *  Une pièce ou un chiffre s'ouvre dans Données › Vérifier : c'est là qu'un écart se corrige. */
function Origin({ c, onOpenRow, hasFile, onOpenFile }: { c: CrossCheck; onOpenRow: (id: string, file?: string) => void; hasFile: (name: string) => boolean; onOpenFile: (name: string) => void }) {
  if (!c.nature) return null;
  const nat = NATURE_LABELS[c.nature], sources = c.sources ?? [], rows = c.rows ?? [];
  const link = 'text-primary hover:underline inline-flex items-center gap-0.5';
  // « Des sources indépendantes disent la même chose » ne s'écrit que si deux sources au moins ont été retrouvées
  // (une saisie à la main ou une échéance notée au dossier compte comme une source).
  const proven = c.status === 'ok' && !(c.nature === 'croise' && sources.length < 2);
  return (
    <div className="mt-1 rounded border bg-background/70 px-2 py-1.5 space-y-1">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className={`px-1.5 py-0.5 rounded border whitespace-nowrap ${NATURE_CLS[c.nature]}`} title={nat.hint}>{nat.label}</span>
        <span>{proven ? nat.proves : nat.what}</span>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-foreground">{sources.length > 1 ? 'Sources' : 'Source'} :</span>
        {!sources.length && <span>aucune pièce rattachée, le contrôle repose sur les chiffres lus.</span>}
        {sources.map((s, i) => hasFile(s.file)
          ? <button key={i} type="button" onClick={() => onOpenFile(s.file)} title="Ouvrir la pièce" className={`${link} text-left break-all`}><FileText className="w-3 h-3 shrink-0" />{sourceLabel(s)}</button>
          : s.rowId
          ? <button key={i} type="button" onClick={() => onOpenRow(s.rowId!, s.file)} title={s.kind === 'dossier' ? 'Ouvrir le chiffre saisi' : 'Ouvrir la pièce à côté du chiffre'} className={`${link} text-left break-all`}>{sourceLabel(s)}<ArrowRight className="w-3 h-3 shrink-0" /></button>
          : <span key={i} className="break-all">{sourceLabel(s)}</span>).reduce<React.ReactNode[]>((acc, x, i) => (i ? [...acc, <span key={`s${i}`} className="text-muted-foreground/50">·</span>, x] : [x]), [])}
        {c.nature === 'croise' && sources.length === 1 && <span>(seule source retrouvée ce mois pour ce contrôle)</span>}
      </div>
      {c.ai_read?.length ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-warn">
          <span>Repère lu par l'IA, à confirmer :</span>
          {c.ai_read.map((f) => hasFile(f)
            ? <button key={f} type="button" onClick={() => onOpenFile(f)} title="Ouvrir la pièce" className={`${link} text-left break-all`}><FileText className="w-3 h-3 shrink-0" />{f}</button>
            : <span key={f} className="break-all">{f}</span>)}
        </div>
      ) : null}
      {rows.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-foreground">{rows.length > 1 ? 'Chiffres en jeu' : 'Chiffre en jeu'} :</span>
          {rows.map((r) => <button key={r.id} type="button" onClick={() => onOpenRow(r.id)} title="Ouvrir le chiffre à côté de sa pièce, pour le vérifier ou le corriger" className={link}>{r.label}<ArrowRight className="w-3 h-3 shrink-0" /></button>)}
        </div>
      )}
    </div>
  );
}

function ChecksView({ checks, saved, notes, setNotes, busy, onSave, onOpenRow, hasFile, onOpenFile, focus }: {
  checks: CrossCheck[]; saved: (id: string) => SavedNote; notes: Record<string, string>;
  setNotes: React.Dispatch<React.SetStateAction<Record<string, string>>>; busy?: boolean; onSave: (patch: AuditPatch) => Promise<void> | void;
  onOpenRow: (id: string, file?: string) => void; hasFile: (name: string) => boolean; onOpenFile: (name: string) => void;
  focus?: { id: string; at: number } | null;
}) {
  const gaps = checks.filter((c) => c.status === 'material' || c.status === 'minor');
  const [show, setShow] = useState<'gap' | 'all'>(gaps.length ? 'gap' : 'all');
  const [opened, setOpened] = useState<Set<string>>(new Set());
  // Venu du Contrôle qualité (« Expliquer ») : le recoupement est montré, ouvert, au centre de l'écran.
  useEffect(() => {
    if (!focus) return;
    if (!gaps.some((c) => c.id === focus.id)) setShow('all');
    setOpened((s) => new Set(s).add(focus.id));
    const t = window.setTimeout(() => document.getElementById(`check-${focus.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);
  const [allOpen, setAllOpen] = useState(false);
  const rank: Record<CheckStatus, number> = { material: 0, minor: 1, na: 2, ok: 3 };
  const list = (show === 'gap' ? gaps : checks).slice().sort((a, b) => rank[a.status] - rank[b.status]);
  const known = (c: CrossCheck) => !!c.cycle && c.cycle in CYCLE_LABELS;
  const groups = [...CYCLE_ORDER.map((k) => ({ key: k as string, label: CYCLE_LABELS[k], items: list.filter((c) => c.cycle === k) })),
    { key: 'autres', label: 'Autres recoupements', items: list.filter((c) => !known(c)) }].filter((g) => g.items.length);
  const n = (f: (c: CrossCheck) => boolean) => checks.filter(f).length;
  const toggle = (id: string) => setOpened((s) => { const t = new Set(s); if (t.has(id)) t.delete(id); else t.add(id); return t; });
  const cell = (c: CrossCheck, x: number | null) => (c.kind === 'engine' || c.kind === 'variation' || x == null ? '' : fmt(x, c.unit));
  const gapOf = (c: CrossCheck) => (c.gap == null || Math.abs(c.gap) < 0.005 ? '' : `${c.gap > 0 ? '+' : '−'}${fmt(Math.abs(c.gap), c.unit)}`);
  const told = (c: CrossCheck) => !!c.explained || (!!saved(c.id)?.note?.trim() && !saved(c.id)?.stale);
  // À expliquer : un écart significatif ou une variation ; un écart mineur peut l'être, sans obligation.
  const mustExplain = (c: CrossCheck) => c.status === 'material' || isVariation(c);
  const main = (c: CrossCheck) => c.rowId ?? c.rows?.[0]?.id;
  const summary = (items: CrossCheck[]) => {
    const g = items.filter((c) => c.status === 'material' || c.status === 'minor').length, na = items.filter((c) => c.status === 'na').length, ok = items.length - g - na;
    return [g ? `${g} à regarder` : '', na ? `${na} non contrôlable${na > 1 ? 's' : ''}` : '', ok ? (g || na ? `${ok} concorde${ok > 1 ? 'nt' : ''}` : 'tout concorde') : ''].filter(Boolean).join(' · ');
  };
  return (
    <Block icon={<Link2 className="w-4 h-4" />} title="Recoupements"
      hint="Des chiffres qui doivent se tenir entre eux, rangés par cycle. Chaque recoupement dit ce qu'il compare et depuis quelles pièces. Sous l'écart négligeable (5 % du seuil), un écart concorde ; au-delà du seuil de signification du dossier, il est significatif : ouvre la pièce ou le chiffre pour le corriger dans Données, ou explique-le ici. Un poste qui bouge d'un mois à l'autre est seulement à expliquer. Le même classement sert au Contrôle qualité et au score."
      right={<Toggle<'gap' | 'all'> value={show} onPick={setShow} options={[['gap', `À regarder (${gaps.length})`], ['all', `Tous (${checks.length})`]]} />}>
      <div className="flex flex-wrap items-center gap-2">
        <Pill n={n((c) => c.status === 'material')} label="écart significatif" cls={CHECK.material.cls} />
        <Pill n={n((c) => c.status === 'minor' && !isVariation(c))} label="écart mineur" cls={CHECK.minor.cls} />
        <Pill n={n((c) => c.status === 'minor' && isVariation(c))} label="à expliquer" cls={CHECK.minor.cls} />
        <Pill n={n((c) => c.status === 'na')} label="non contrôlable" cls="bg-muted/40 text-foreground border-border" />
        <Pill n={n((c) => c.status === 'ok')} label={n((c) => c.status === 'ok') > 1 ? 'concordent' : 'concorde'} cls={CHECK.ok.cls} />
        {n((c) => c.status === 'material' && told(c)) > 0 && <span className="text-xs text-good inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{n((c) => c.status === 'material' && told(c))} écart{n((c) => c.status === 'material' && told(c)) > 1 ? 's' : ''} significatif{n((c) => c.status === 'material' && told(c)) > 1 ? 's' : ''} expliqué{n((c) => c.status === 'material' && told(c)) > 1 ? 's' : ''}</span>}
        {show === 'all' && <button type="button" onClick={() => { setAllOpen((v) => !v); setOpened(new Set()); }} className="ml-auto text-xs text-primary hover:underline">{allOpen ? 'Replier les détails' : 'Déplier tous les détails'}</button>}
      </div>
      {/* Ce que les recoupements du mois prouvent : combien croisent vraiment deux sources, combien ne sont qu'un calcul refait. */}
      <p className="mt-2 text-xs text-muted-foreground flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span>Ce qu'ils comparent :</span>
        {NATURE_ORDER.filter((k) => n((c) => c.nature === k) > 0).map((k) => (
          <span key={k} title={NATURE_LABELS[k].hint} className={`px-1.5 py-0.5 rounded border whitespace-nowrap ${NATURE_CLS[k]}`}><b className="num">{n((c) => c.nature === k)}</b> {NATURE_LABELS[k].label}</span>
        ))}
        <span>Seul « entre sources » confirme un chiffre par une autre pièce ; le détail de chaque ligne nomme ses pièces.</span>
      </p>
      {!list.length && <p className="mt-3 text-sm text-good flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />Aucun écart : les {checks.length} recoupements concordent.</p>}
      {/* Écran très large : deux colonnes équilibrées en hauteur (un cycle long ne laisse pas de vide à côté de lui). */}
      <div className="mt-3 gap-4 min-[2100px]:columns-2">
        {groups.map((g) => (
          <section key={g.key} className="border rounded-lg overflow-hidden min-w-0 mb-4 last:mb-0 break-inside-avoid">
            <div className={`${CHECK_GRID} items-baseline px-3 py-1.5 bg-muted/40 border-b text-xs`}>
              <span className="col-span-2 flex flex-wrap items-baseline gap-x-3 min-w-0">
                <span className="font-semibold uppercase tracking-wide">{g.label}</span><span className="text-muted-foreground">{summary(g.items)}</span>
              </span>
              {['Attendu', 'Constaté', 'Écart'].map((h) => <span key={h} className="hidden sm:block text-right text-[11px] uppercase tracking-wide text-muted-foreground">{h}</span>)}
              <span />
            </div>
            <ul className="divide-y text-sm">
              {g.items.map((c) => {
                const fold = c.status === 'ok', isOpen = !fold || allOpen || opened.has(c.id);
                return (
                  <li key={c.id} id={`check-${c.id}`} className={`px-3 py-1.5 ${c.status === 'material' ? 'bg-bad/[0.03]' : c.status === 'minor' ? 'bg-warn/[0.03]' : ''} ${focus?.id === c.id ? 'ring-2 ring-primary/30 ring-inset' : ''}`}>
                    <div className={`${CHECK_GRID} items-baseline`}>
                      <span><span className={`text-xs px-1.5 py-0.5 rounded border whitespace-nowrap ${CHECK[c.status].cls}`}>{checkLabel(c)}</span></span>
                      {fold
                        ? <button type="button" onClick={() => toggle(c.id)} aria-expanded={isOpen} className="text-left min-w-0 inline-flex items-center gap-1 hover:text-primary">
                            <ChevronRight className={`w-3.5 h-3.5 shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-90' : ''}`} /><span className="min-w-0">{c.label}</span>
                          </button>
                        : <span className="min-w-0 font-medium">{c.label}{gapOf(c) && <span className="sm:hidden block text-xs num">Écart {gapOf(c)}</span>}</span>}
                      <span className="hidden sm:block text-right num text-muted-foreground whitespace-nowrap">{cell(c, c.expected)}</span>
                      <span className="hidden sm:block text-right num whitespace-nowrap">{cell(c, c.actual)}</span>
                      <span className={`hidden sm:block text-right num whitespace-nowrap ${fold ? 'text-muted-foreground' : 'font-medium'}`}>{gapOf(c)}</span>
                      <span className="text-right">{main(c) && <button type="button" onClick={() => onOpenRow(main(c)!)} title="Ouvrir le chiffre à côté de sa pièce" className="text-xs text-primary hover:underline inline-flex items-center gap-1 whitespace-nowrap">Voir<ArrowRight className="w-3 h-3" /></button>}</span>
                    </div>
                    {isOpen && (
                      <div className="mt-0.5 sm:pl-[136px] sm:pr-[64px] text-xs text-muted-foreground">
                        {c.detail}
                        {c.action && <div className="text-warn mt-0.5">À faire : {c.action}</div>}
                        <Origin c={c} onOpenRow={onOpenRow} hasFile={hasFile} onOpenFile={onOpenFile} />
                        {(c.status === 'material' || c.status === 'minor') && (
                          <div className="mt-1.5">
                            <Explain id={c.id} part="checks" st={told(c) ? 'done' : mustExplain(c) ? 'todo' : 'none'} saved={saved(c.id)} notes={notes} setNotes={setNotes} busy={busy} onSave={onSave}
                              placeholder="L'écart ne se corrige pas ? Dis pourquoi : décalage de date, pièce à venir, erreur de la pièce…" offer="Expliquer cet écart" />
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </Block>
  );
}
