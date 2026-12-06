// CONTRÔLE QUALITÉ › AUDIT APPROFONDI : la vérification interne de l'équipe, poste par poste, comme un auditeur.
// Seuil de signification, programme de travail (5 assertions + vérifications à faire à la main), revue analytique face
// au secteur, recoupements, puis un avis. Ne bloque pas l'envoi du rapport. Les notes sont gardées avec le mois
// (contexte du dossier, `audit_reviews`) ; rien ne change les chiffres ici : un chiffre faux se règle dans Données.
import { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Gavel, Link2, ListChecks, Scale, ShieldCheck, TrendingUp, XCircle } from 'lucide-react';
import { ASSERTIONS, OPINION_HINTS, OPINION_LABELS, PROOF_HINTS, PROOF_LABELS, RISK_LABELS, isWeakProof, needsReview, openPoints, runAudit, suggestOpinion,
  type AuditPatch, type AuditPost, type AuditReview, type CheckStatus, type CrossCheck, type Level, type Opinion, type Proof } from '../../../supabase/functions/_shared/audit';
import type { BenchOverride } from '../../../supabase/functions/_shared/benchmarks';
import type { CashEvent } from '../../../supabase/functions/_shared/cashEvents';
import { dateFr } from './RowDecision';

const rowsOf = (data: any): any[] => ((data?.sections ?? []) as any[]).flatMap((s) => (s.rows ?? []) as any[]);
const nf = (n: number, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d });
const fmt = (v: number | null | undefined, unit?: string) => {
  if (v == null || !isFinite(v)) return '—';
  if (unit === '%') return `${nf(v, 1)} %`;
  return `${nf(v, Math.abs(v) < 100 ? 2 : 0)}${unit ? ` ${unit}` : ''}`;
};
const monthShort = (p: string) => new Date(`${p.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' });

const LEVEL: Record<Level, { cls: string; Icon: typeof CheckCircle2; label: string }> = {
  ok: { cls: 'text-emerald-600', Icon: CheckCircle2, label: 'satisfaisant' },
  warn: { cls: 'text-amber-600', Icon: AlertTriangle, label: 'à vérifier' },
  ko: { cls: 'text-red-600', Icon: XCircle, label: 'en défaut' },
  na: { cls: 'text-muted-foreground/60', Icon: CircleDashed, label: 'non testable' },
};
const CHECK: Record<CheckStatus, { cls: string; label: string }> = {
  ok: { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', label: 'concorde' },
  minor: { cls: 'bg-amber-50 text-amber-800 border-amber-200', label: 'écart mineur' },
  material: { cls: 'bg-red-50 text-red-800 border-red-200', label: 'écart significatif' },
  na: { cls: 'bg-muted text-muted-foreground border-border', label: 'non contrôlable' },
};
// Une variation d'un mois à l'autre n'est pas un écart de recoupement : elle s'explique, elle ne se corrige pas.
const checkLabel = (c: CrossCheck) => (c.kind === 'variation' && c.status === 'minor' ? 'à expliquer' : CHECK[c.status].label);
const PROOF_ORDER: Proof[] = ['recoupe', 'piece', 'tranche', 'estime', 'declare', 'sans_piece'];
const proofCls = (p: Proof) => (p === 'recoupe' ? 'bg-emerald-50 text-emerald-800' : isWeakProof(p) ? 'bg-amber-50 text-amber-800' : 'bg-muted text-muted-foreground');
const RISK_CLS = { eleve: 'bg-red-50 text-red-800', moyen: 'bg-amber-50 text-amber-800', faible: 'bg-muted text-muted-foreground' } as const;
const BENCH_CLS = { good: 'bg-emerald-50 text-emerald-800', warn: 'bg-amber-50 text-amber-800', bad: 'bg-red-50 text-red-800' } as const;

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

export function AuditDeep({ data, period, prevMonths, activity, currency, forecast, cashEvents, benchOverrides, review, busy, onSave, onOpenRow }: {
  data: any;
  period: string;
  prevMonths: { period: string; data: any }[];
  activity?: string;
  currency: string;
  forecast?: Record<string, number> | null;
  cashEvents?: CashEvent[];
  benchOverrides?: Record<string, BenchOverride>;
  review: AuditReview | null;
  busy?: boolean;
  onSave: (patch: AuditPatch) => Promise<void> | void;
  onOpenRow: (id: string) => void;
}) {
  const file = useMemo(() => runAudit({
    rows: rowsOf(data), period, activity, currency,
    prev: prevMonths.map((m) => ({ period: m.period, rows: rowsOf(m.data) })),
    forecast, cashEvents, benchOverrides, controls: data?.controls, documents: data?.meta?.documents, flags: data?.flags, materiality: review?.materiality,
  }), [data, period, activity, currency, prevMonths, forecast, cashEvents, benchOverrides, review?.materiality]);
  const open = openPoints(file, review);
  const suggestion = suggestOpinion(file, review);
  const toReview = file.posts.filter(needsReview);
  const reviewed = toReview.filter((p) => review?.posts?.[p.id]).length;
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

  const saveMat = async () => {
    const x = Number(String(matEdit ?? '').replace(/\s/g, '').replace(',', '.'));
    await onSave({ materiality: matEdit != null && matEdit.trim() && x > 0 ? x : null });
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
          <p className="mt-2 text-[11px] text-muted-foreground">Vérification interne : l'audit ne bloque pas l'envoi du rapport au client.</p>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1.5"><Scale className="w-3.5 h-3.5" />Seuil de signification</div>
          {matEdit == null
            ? <p className="mt-1 text-lg font-semibold num">{fmt(m.overall, currency)}
                <button type="button" onClick={() => setMatEdit(String(m.overall))} className="ml-2 text-xs font-normal text-primary hover:underline">modifier</button></p>
            : (
              <div className="mt-1 flex items-center gap-1.5">
                <input value={matEdit} onChange={(e) => setMatEdit(e.target.value)} inputMode="decimal" className="w-28 bg-background border rounded px-2 py-1 text-sm num" />
                <button type="button" disabled={busy} onClick={saveMat} className="text-xs px-2 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50">OK</button>
                {m.custom && <button type="button" disabled={busy} onClick={async () => { await onSave({ materiality: null }); setMatEdit(null); }} className="text-xs text-muted-foreground hover:underline">défaut</button>}
                <button type="button" onClick={() => setMatEdit(null)} className="text-xs text-muted-foreground hover:underline">annuler</button>
              </div>
            )}
          <p className="text-xs text-muted-foreground">{m.basis}</p>
          <p className="mt-1 text-xs text-muted-foreground num">Seuil de travail {fmt(m.performance, currency)} · écart négligeable sous {fmt(m.trivial, currency)}</p>
        </div>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5" />Avancement</div>
          <p className="mt-1 text-lg font-semibold num">{reviewed}/{toReview.length}<span className="ml-1.5 text-xs font-normal text-muted-foreground">postes revus</span></p>
          <div className="mt-1.5 h-1.5 rounded bg-muted overflow-hidden"><div className="h-full bg-primary" style={{ width: `${toReview.length ? (reviewed / toReview.length) * 100 : 100}%` }} /></div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {open.checks.length} recoupement{open.checks.length > 1 ? 's' : ''} en écart · {open.analytics.length} ratio{open.analytics.length > 1 ? 's' : ''} à expliquer
          </p>
          {proofCount.length > 0 && (
            <p className="mt-1.5 text-xs text-muted-foreground flex flex-wrap items-center gap-1" title="Ce sur quoi reposent les montants du mois">
              <span>Preuve des montants :</span>
              {proofCount.map(({ k, n }) => <span key={k} title={PROOF_HINTS[k]} className={`px-1.5 py-0.5 rounded whitespace-nowrap ${proofCls(k)}`}>{n} {PROOF_LABELS[k]}{n > 1 && k !== 'sans_piece' && k !== 'declare' && k !== 'piece' ? 's' : ''}</span>)}
            </p>
          )}
        </div>
      </section>

      {/* Programme de travail */}
      <Block icon={<ListChecks className="w-4 h-4" />} title="Programme de travail par poste"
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
                  <PostRow key={p.id} p={p} rv={rv} isOpen={isOpen} hist={hist} period={period} busy={busy}
                    note={notes[p.id] ?? rv?.note ?? ''} setNote={(t) => setNotes((n) => ({ ...n, [p.id]: t }))}
                    onToggle={() => setOpenId(isOpen ? null : p.id)} onOpenRow={onOpenRow}
                    onReview={(status) => onSave({ posts: { [p.id]: status ? { status, note: notes[p.id] ?? rv?.note ?? '' } : null } })} />
                );
              })}
              {!posts.length && <tr><td colSpan={12} className="px-3 py-4 text-sm text-muted-foreground">Aucun poste à revoir : tous sont sous le seuil de travail et sans assertion en défaut.</td></tr>}
            </tbody>
          </table>
        </div>
      </Block>

      {/* Revue analytique */}
      <Block icon={<TrendingUp className="w-4 h-4" />} title="Revue analytique sectorielle"
        hint="Chaque ratio face au repère du secteur, à la moyenne des mois précédents et au prévisionnel. Un ratio signalé demande une explication écrite : hausse réelle, saison, événement, ou erreur à corriger dans Données.">
        {!file.analytics.length
          ? <p className="text-sm text-muted-foreground">Pas de ratio calculé ce mois.</p>
          : (
            <div className="border rounded-lg overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40">
                  <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b">
                    <th className="text-left px-3 py-1.5">Ratio</th>
                    <th className="text-right px-3 py-1.5">{monthShort(period)}</th>
                    <th className="text-right px-3 py-1.5 whitespace-nowrap">Moy. mois préc.</th>
                    <th className="text-right px-3 py-1.5">Écart</th>
                    <th className="text-right px-3 py-1.5">Prévu</th>
                    <th className="text-left px-3 py-1.5">Repère secteur</th>
                    <th className="text-left px-3 py-1.5 min-w-[260px]">Explication</th>
                  </tr>
                </thead>
                <tbody>
                  {file.analytics.map((a) => {
                    const saved = review?.analytics?.[a.id];
                    const val = notes[`a:${a.id}`] ?? saved?.note ?? '';
                    return (
                      <tr key={a.id} className={`border-b last:border-0 align-top ${a.flag && !saved ? 'bg-amber-50/40' : ''}`}>
                        <td className="px-3 py-1.5">
                          {a.label}
                          {a.why.length > 0 && <div className="text-[11px] text-amber-800">{a.why.join(' · ')}</div>}
                        </td>
                        <td className="px-3 py-1.5 text-right num font-medium whitespace-nowrap">{fmt(a.value, a.unit)}</td>
                        <td className="px-3 py-1.5 text-right num text-muted-foreground whitespace-nowrap">{fmt(a.avg3, a.unit)}</td>
                        <td className="px-3 py-1.5 text-right num whitespace-nowrap">{a.gap == null ? '—' : `${a.gap > 0 ? '+' : '−'}${nf(Math.abs(a.gap), 1)} ${a.gapUnit}`}</td>
                        <td className="px-3 py-1.5 text-right num text-muted-foreground whitespace-nowrap">{fmt(a.forecast, '%')}</td>
                        <td className="px-3 py-1.5">{a.bench ? <span className={`text-xs px-1.5 py-0.5 rounded whitespace-nowrap ${BENCH_CLS[a.bench.level]}`}>{a.bench.ref || '—'}</span> : <span className="text-xs text-muted-foreground">—</span>}</td>
                        <td className="px-3 py-1.5">
                          {a.flag || saved ? (
                            <div className="flex items-start gap-1.5">
                              <textarea rows={1} value={val} onChange={(e) => setNotes((n) => ({ ...n, [`a:${a.id}`]: e.target.value }))}
                                placeholder="Pourquoi ce ratio ?" className="flex-1 min-w-0 bg-background border rounded px-2 py-1 text-xs resize-y" />
                              {val !== (saved?.note ?? '') && (
                                <button type="button" disabled={busy} onClick={() => onSave({ analytics: { [a.id]: val.trim() ? { note: val } : null } })}
                                  className="text-xs px-2 py-1 rounded bg-primary text-primary-foreground disabled:opacity-50">OK</button>
                              )}
                            </div>
                          ) : <span className="text-xs text-muted-foreground">rien à expliquer</span>}
                          {saved && val === saved.note && <div className="text-[11px] text-muted-foreground mt-0.5">{saved.by ?? ''}{saved.at ? ` le ${dateFr(saved.at)}` : ''}</div>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </Block>

      {/* Recoupements */}
      <Block icon={<Link2 className="w-4 h-4" />} title="Recoupements"
        hint="Des chiffres qui doivent se tenir entre eux. Un écart sous le seuil négligeable concorde ; au-delà du seuil de travail, il est significatif et doit être expliqué ou corrigé. Un poste qui bouge d'un mois à l'autre est seulement à expliquer.">
        <div className="border rounded-lg overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/40">
              <tr className="text-[11px] uppercase tracking-wide text-muted-foreground border-b">
                <th className="text-left px-3 py-1.5">Contrôle</th>
                <th className="text-right px-3 py-1.5">Attendu</th>
                <th className="text-right px-3 py-1.5">Constaté</th>
                <th className="text-left px-3 py-1.5">Résultat</th>
                <th className="px-3 py-1.5" />
              </tr>
            </thead>
            <tbody>
              {file.checks.map((c) => (
                <tr key={c.id} className="border-b last:border-0 align-top">
                  <td className="px-3 py-1.5">{c.label}<div className="text-xs text-muted-foreground">{c.detail}</div>{c.action && <div className="text-xs text-amber-800 mt-0.5">À faire : {c.action}</div>}</td>
                  <td className="px-3 py-1.5 text-right num text-muted-foreground whitespace-nowrap">{c.kind === 'engine' || c.kind === 'variation' ? '' : fmt(c.expected, c.unit)}</td>
                  <td className="px-3 py-1.5 text-right num whitespace-nowrap">{c.kind === 'engine' || c.kind === 'variation' ? '' : fmt(c.actual, c.unit)}</td>
                  <td className="px-3 py-1.5"><span className={`text-xs px-1.5 py-0.5 rounded border whitespace-nowrap ${CHECK[c.status].cls}`}>{checkLabel(c)}</span></td>
                  <td className="px-3 py-1.5 text-right">{c.rowId && <button type="button" onClick={() => onOpenRow(c.rowId!)} className="text-xs text-primary hover:underline inline-flex items-center gap-1 whitespace-nowrap">Voir<ArrowRight className="w-3 h-3" /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>

      {/* Conclusion */}
      <Block icon={<Gavel className="w-4 h-4" />} title="Conclusion de l'audit"
        hint="L'avis est proposé d'après les points encore ouverts ; tu l'arrêtes, avec un commentaire si besoin. Il est gardé avec le mois.">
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
          <button type="button" disabled={busy} onClick={async () => { await onSave({ conclusion: { opinion: chosen, note: conclNote ?? concl?.note ?? '' } }); setOpinion(null); setConclNote(null); }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-sm disabled:opacity-50">
            <Gavel className="w-4 h-4" />{concl ? 'Mettre à jour l\'avis' : 'Arrêter l\'avis'}
          </button>
          {concl && <button type="button" disabled={busy} onClick={() => onSave({ conclusion: null })} className="text-xs text-muted-foreground hover:underline">Retirer l'avis</button>}
          {concl && <span className="text-xs text-muted-foreground">{OPINION_LABELS[concl.opinion]}{concl.by ? ` · ${concl.by}` : ''}{concl.at ? ` le ${dateFr(concl.at)}` : ''}</span>}
        </div>
      </Block>
    </div>
  );
}

function PostRow({ p, rv, isOpen, hist, period, busy, note, setNote, onToggle, onOpenRow, onReview }: {
  p: AuditPost; rv?: { status: 'ok' | 'reserve'; note?: string; by?: string; at?: string }; isOpen: boolean; hist: string[]; period: string; busy?: boolean;
  note: string; setNote: (t: string) => void; onToggle: () => void; onOpenRow: (id: string) => void; onReview: (s: 'ok' | 'reserve' | null) => void;
}) {
  return (
    <>
      <tr className={`border-b last:border-0 cursor-pointer hover:bg-muted/30 ${isOpen ? 'bg-muted/30' : ''}`} onClick={onToggle}>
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
          {rv ? <span className={`text-xs px-1.5 py-0.5 rounded ${rv.status === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{rv.status === 'ok' ? 'revu' : 'réserve'}</span>
            : p.weak ? <span className="text-xs px-1.5 py-0.5 rounded bg-amber-50 text-amber-800" title="Montant significatif sans preuve solide : réserve tant que la revue ne la lève pas">réserve auto</span>
            : needsReview(p) ? <span className="text-xs text-muted-foreground">à revoir</span> : <span className="text-xs text-muted-foreground/60">—</span>}
        </td>
      </tr>
      {isOpen && (
        <tr className="border-b bg-muted/20">
          <td />
          <td colSpan={11} className="px-3 py-3">
            {p.weak && (
              <p className="mb-3 text-xs rounded-md border border-amber-200 bg-amber-50 text-amber-900 px-2.5 py-1.5 flex items-start gap-1.5">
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
                {rv && <p className="text-[11px] text-muted-foreground">{rv.status === 'ok' ? 'Revu' : 'Réserve'}{rv.by ? ` par ${rv.by}` : ''}{rv.at ? ` le ${dateFr(rv.at)}` : ''}</p>}
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
