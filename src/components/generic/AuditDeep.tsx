// CONTRÔLE QUALITÉ › AUDIT APPROFONDI : la vérification interne de l'équipe, poste par poste, comme un auditeur.
// La synthèse (avis, seuil, avancement) reste en tête ; le travail se fait une étape à la fois : 1 postes (5 assertions
// + vérifications à la main), 2 ratios face au secteur, 3 recoupements rangés par cycle, 4 avis. Chaque étape dit ce
// qu'il reste à faire. Ne bloque pas l'envoi du rapport. Les notes sont gardées avec le mois (journal des décisions,
// month_decisions), avec le chiffre qu'elles jugent : si ce chiffre change, la note revient « à revoir ». Rien ne change
// les chiffres ici : un chiffre faux se règle dans Données.
import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Gavel, ListChecks, Scale, ShieldCheck, TrendingUp, XCircle } from 'lucide-react';
import { ASSERTIONS, OPINION_HINTS, OPINION_LABELS, PROOF_HINTS, PROOF_LABELS, RISK_LABELS, isVariation, isWeakProof, needsReview, openPoints, runAudit, staleNote, suggestOpinion, validPost, withJudgedValues,
  type AnalyticLine, type AuditPatch, type AuditPost, type AuditReview, type Level, type Opinion, type Proof } from '../../../supabase/functions/_shared/audit';
import { hasRowChecks } from '../../../supabase/functions/_shared/rowChecks';
import { DEFAULT_MATERIALITY_PCT, MATERIALITY_PCT_MAX, MATERIALITY_PCT_MIN, parsePct } from '../../../supabase/functions/_shared/materiality';
import type { BenchOverride } from '../../../supabase/functions/_shared/benchmarks';
import type { CashEvent } from '../../../supabase/functions/_shared/cashEvents';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { dateFr } from './RowDecision';
import { ChecksList, Explain, Pill, type SavedNote } from './ChecksList';
import { Segmented } from './Segmented';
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

export function AuditDeep({ data, period, prevMonths, activity, currency, forecast, cashEvents, benchOverrides, review, pct, files, busy, onSave, onOpenRow, onAsk }: {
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
  /** Aller aux pièces à demander au client (geste d'un recoupement). */
  onAsk?: () => void;
}) {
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
  // Revue d'un poste : la note part, et le poste suivant encore à revoir s'ouvre (dans l'ordre affiché, en repartant du début).
  const showPost = (id: string | null) => {
    setOpenId(id);
    if (id) window.setTimeout(() => document.getElementById(`post-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60);
  };
  const reviewPost = (p: AuditPost, status: 'ok' | 'reserve' | null) => {
    void save({ posts: { [p.id]: status ? { status, note: notes[p.id] ?? review?.posts?.[p.id]?.note ?? '' } : null } });
    if (!status) return;
    const left = posts.filter((x) => x.id !== p.id && needsReview(x) && !validPost(review, x.id, x.value));
    const at = posts.findIndex((x) => x.id === p.id);
    showPost((left.find((x) => posts.indexOf(x) > at) ?? left[0])?.id ?? null);
  };
  // Revue groupée : les postes à revoir sans assertion en défaut et à la preuve solide. Un poste avec une assertion en
  // défaut ou une preuve faible se revoit un par un (il demande une note). L'annulation est offerte aussitôt.
  const clean = open.posts.filter((p) => !p.weak && p.assertions.every((a) => a.status !== 'ko'));
  const cleanWarn = clean.filter((p) => p.assertions.some((a) => a.status === 'warn')).length;
  const reviewClean = () => {
    const ids = clean.map((p) => p.id);
    if (!ids.length) return;
    void save({ posts: Object.fromEntries(ids.map((id) => [id, { status: 'ok' as const, note: notes[id] ?? '' }])) });
    // Ce qu'il reste demande un regard : le premier poste encore à revoir s'ouvre.
    showPost(posts.find((x) => !ids.includes(x.id) && needsReview(x) && !validPost(review, x.id, x.value))?.id ?? null);
    toast.success(`${ids.length} poste${ids.length > 1 ? 's' : ''} marqué${ids.length > 1 ? 's' : ''} « revu, rien à signaler »`, {
      action: { label: 'Annuler', onClick: () => void save({ posts: Object.fromEntries(ids.map((id) => [id, null])) }) },
    });
  };
  const [part, setPart] = useState<Part>(() => PARTS.find((x) => x.key !== 'opinion' && left[x.key] > 0)?.key ?? (concl ? 'posts' : 'opinion'));
  // Changer d'étape : si la page avait défilé, on revient au début de l'étape (juste sous la barre, qui reste en place).
  const topRef = useRef<HTMLDivElement>(null);
  const go = (k: Part) => {
    setPart(k);
    window.requestAnimationFrame(() => { const el = topRef.current; if (el && el.getBoundingClientRect().top < 120) el.scrollIntoView({ block: 'start' }); });
  };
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
                <Button variant="link" className="ml-2 h-auto p-0 text-xs font-normal" onClick={() => setMatEdit(String(m.pct).replace('.', ','))}>Modifier</Button></p>
            : (
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <input value={matEdit} onChange={(e) => setMatEdit(e.target.value)} inputMode="decimal" aria-label="Seuil en % du CA" className="w-20 bg-background border rounded px-2 py-1 text-sm num" />
                <span className="text-sm">% du CA</span>
                <Button size="sm" className="h-7 px-2.5 text-xs" disabled={busy || matPct == null} onClick={saveMat}>Enregistrer</Button>
                {m.custom && <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy} onClick={async () => { await save({ materiality_pct: null }); setMatEdit(null); }}>Revenir à 1 %</Button>}
                <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setMatEdit(null)}>Annuler</Button>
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

      {/* Étapes : une à la fois, avec ce qu'il reste à faire dans chacune. La barre reste sous l'en-tête quand la page
          défile : on sait toujours où l'on est, et l'étape suivante est à portée de main. */}
      <div className="surface px-4 py-2.5 sticky top-[4.5rem] z-10 shadow-sm flex flex-wrap items-center gap-x-3 gap-y-2">
        <ol className="flex items-center gap-1 flex-wrap mr-auto" role="tablist" aria-label="Étapes de l'audit">
          {PARTS.map((x, i) => {
            const on = part === x.key, done = left[x.key] === 0;
            return (
              <li key={x.key} className="flex items-center gap-1">
                {i > 0 && <span className="hidden sm:block w-3 h-px bg-border" aria-hidden />}
                <button type="button" role="tab" aria-selected={on} onClick={() => go(x.key)}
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
        {next && (
          <Button size="sm" variant={left[part] === 0 ? 'default' : 'outline'} onClick={() => go(next.key)}>
            Étape suivante : {next.title}<ArrowRight className="w-3.5 h-3.5 ml-1.5" />
          </Button>
        )}
      </div>
      <div ref={topRef} className="scroll-mt-40 -mt-5" aria-hidden />

      {/* Programme de travail */}
      {part === 'posts' && <Block icon={<ListChecks className="w-4 h-4" />} title="Programme de travail par poste"
        hint={<>Pour chaque poste lu, les cinq assertions d'audit testées depuis les pièces ({ASSERTIONS.map((a) => `${a.short} ${a.label.toLowerCase()}`).join(' · ')}), puis les vérifications à faire à la main. Un poste est à revoir s'il dépasse le seuil de travail ou si une assertion est en défaut. La colonne Preuve dit sur quoi repose le chiffre : un montant estimé, saisi à la main ou sans pièce au-dessus du seuil de travail porte une réserve automatique, jusqu'à ce que la revue la lève.</>}
        right={(
          <div className="flex flex-wrap items-center gap-2">
            {clean.length > 0 && (
              <Button size="sm" variant="outline" className="h-8 text-xs" disabled={busy} onClick={reviewClean}
                title={`Aucune assertion en défaut, preuve solide${cleanWarn ? ` (${cleanWarn} avec une assertion « à vérifier »)` : ''} : ${clean.map((p) => p.label).join(', ')}. Les autres postes se revoient un par un.`}>
                <CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />{clean.length > 1 ? `Marquer revus les ${clean.length} postes sans défaut` : 'Marquer revu le poste sans défaut'}
              </Button>
            )}
          <Segmented<'review' | 'all'> size="sm" label="Postes affichés" value={filter} onPick={setFilter} options={[['review', `À revoir (${toReview.length})`], ['all', `Tous (${file.posts.length})`]]} />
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
                    onReview={(status) => reviewPost(p, status)} />
                );
              })}
              {!posts.length && <tr><td colSpan={12} className="px-3 py-4 text-sm text-muted-foreground">Aucun poste à revoir : tous sont sous le seuil de travail et sans assertion en défaut.</td></tr>}
              {posts.length > 0 && toReview.length > 0 && !open.posts.length && (
                <tr><td colSpan={12} className="px-3 py-2.5 text-sm text-good bg-good/[0.05]"><span className="inline-flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4" />Tous les postes à revoir sont revus.</span></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </Block>}

      {/* Revue analytique, recoupements */}
      {part === 'ratios' && <RatiosView lines={file.analytics} saved={(id) => noteOf(review?.analytics?.[id], file.analytics.find((a) => a.id === id)?.value)} period={period} notes={notes} setNotes={setNotes} busy={busy} onSave={save} />}
      {/* La même liste que « Contrôles du mois » de la relecture : mêmes lignes, mêmes notes. */}
      {part === 'checks' && <ChecksList title="Recoupements" checks={file.checks} review={review} notes={notes} setNotes={setNotes} busy={busy} onSave={save}
        onOpenRow={onOpenRow} onAsk={onAsk} files={files} coverage={data?.audit_coverage}
        hint="Les mêmes contrôles que dans la relecture, rangés par cycle. Un écart se tranche à côté de sa pièce, s'explique ici, ou attend une pièce du client." />}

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
          <Button size="sm" disabled={busy} onClick={async () => { await save({ conclusion: { opinion: chosen, note: conclNote ?? concl?.note ?? '' } }); setOpinion(null); setConclNote(null); }}>
            <Gavel className="w-4 h-4 mr-1.5" />{concl ? 'Mettre à jour l\'avis' : 'Arrêter l\'avis'}
          </Button>
          {concl && <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => save({ conclusion: null })}>Retirer l'avis</Button>}
          {concl && <span className="text-xs text-muted-foreground">{OPINION_LABELS[concl.opinion]}{concl.by ? ` · ${concl.by}` : ''}{concl.at ? ` le ${dateFr(concl.at)}` : ''}</span>}
        </div>
      </Block>}

    </div>
  );
}

function PostRow({ p, rv, stale, isOpen, hist, period, busy, note, setNote, onToggle, onOpenRow, onReview }: {
  p: AuditPost; rv?: { status: 'ok' | 'reserve'; note?: string; value?: number; by?: string; at?: string }; stale?: boolean; isOpen: boolean; hist: string[]; period: string; busy?: boolean;
  note: string; setNote: (t: string) => void; onToggle: () => void; onOpenRow: (id: string) => void; onReview: (s: 'ok' | 'reserve' | null) => void;
}) {
  return (
    <>
      <tr id={`post-${p.id}`} className={`border-b last:border-0 cursor-pointer hover:bg-muted/30 scroll-mt-40 ${isOpen ? 'bg-muted/30' : ''}`} {...rowAction(onToggle, { expanded: isOpen })}>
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
                  <Button size="sm" className="h-7 px-2.5 text-xs" disabled={busy || (p.weak && !note.trim())} title={p.weak && !note.trim() ? 'Écris dans la note ce qui justifie le chiffre' : 'Le poste suivant à revoir s\'ouvre ensuite'} onClick={() => onReview('ok')}><CheckCircle2 className="w-3.5 h-3.5 mr-1.5" />{p.weak ? 'Chiffre justifié, lever la réserve' : 'Revu, rien à signaler'}</Button>
                  <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy || !note.trim()} title={note.trim() ? undefined : 'Écris la réserve dans la note'} onClick={() => onReview('reserve')}><AlertTriangle className="w-3.5 h-3.5 mr-1.5" />Revu avec réserve</Button>
                  {rv && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-muted-foreground" disabled={busy} onClick={() => onReview(null)}>Effacer la revue</Button>}
                  <Button variant="link" className="ml-auto h-auto p-0 text-xs" onClick={() => onOpenRow(p.id)}>Voir le chiffre<ArrowRight className="w-3 h-3 ml-1" /></Button>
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
      right={<Segmented<'flag' | 'all'> size="sm" label="Ratios affichés" value={show} onPick={setShow} options={[['flag', `Signalés (${flagged.length})`], ['all', `Tous (${lines.length})`]]} />}>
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
                          <td className={`px-3 py-2 border-l-2 ${st === 'todo' ? 'border-l-warn' : st === 'done' ? 'border-l-good' : 'border-l-transparent'}`}>
                            <div className={st === 'none' ? '' : 'font-medium'}>{a.label}</div>
                            {signals.length > 0 && <div className="text-[11px] text-warn">{signals.join(' · ')}</div>}
                          </td>
                          <td className="px-3 py-2 text-right num font-semibold whitespace-nowrap">{fmt(a.value, a.unit)}</td>
                          {bench && <td className="px-3 py-2 text-xs text-muted-foreground">{a.bench?.ref.replace(/^repère\s+/i, '') || '—'}</td>}
                          {bench && <td className="px-3 py-2">{a.bench && <span className={`text-xs px-1.5 py-0.5 rounded border whitespace-nowrap ${POSITION[a.bench.level].cls}`}>{POSITION[a.bench.level].label}</span>}</td>}
                          <td className="px-3 py-2 text-right num text-muted-foreground whitespace-nowrap">{fmt(a.avg3, a.unit)}</td>
                          <td className="px-3 py-2 text-right num whitespace-nowrap">{a.gap == null ? '—' : `${a.gap > 0 ? '+' : '−'}${nf(Math.abs(a.gap), 1)} ${a.gapUnit}`}</td>
                          <td className="px-3 py-2 text-right num text-muted-foreground whitespace-nowrap">{fmt(a.forecast, '%')}</td>
                          <td className="px-3 py-2"><Explain noteKey={`a:${a.id}`} st={st} saved={saved(a.id)} notes={notes} setNotes={setNotes} busy={busy} onSubmit={(note) => onSave({ analytics: { [a.id]: note ? { note } : null } })} /></td>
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
