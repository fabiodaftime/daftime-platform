// Vue d'ensemble : ce qu'il y a à faire aujourd'hui d'abord, les chiffres ensuite.
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/format';
import { HK_STAGES, callIsPast, dayOf, callDay, groupFunnel, hasUpcomingCall, hkFunnel, hkTitle, isDue, isOpen, monthKey, needsOutcome, rate, sortHk, stagePatch, type HkLead } from '@/lib/hkLeads';
import { useHkActions, useHkLeads } from './api';
import { PageHead, Signals, STAGE_DOT, StageBadge, Stat } from './ui';

const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)} %`);
const monthFr = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

export function Overview() {
  const navigate = useNavigate();
  const q = useHkLeads();
  const { update } = useHkActions();
  const leads = q.data ?? [];
  const head = <PageHead group="Commercial" title="Vue d’ensemble" intro="Ce qu’il y a à faire aujourd’hui, puis où en est le pipeline Hong Kong." />;
  if (q.isLoading) return <>{head}<p className="text-sm text-muted-foreground">Chargement…</p></>;
  if (q.error) return <>{head}<p className="text-sm text-destructive">Lecture des leads impossible : {(q.error as Error).message}</p></>;

  const today = dayOf(new Date());
  const open = leads.filter(isOpen);
  const toJudge = leads.filter((l) => needsOutcome(l));
  const todo = sortHk(leads.filter((l) => needsOutcome(l) || isDue(l) || (hasUpcomingCall(l) && callDay(l) === today && !callIsPast(l))));
  const funnel = hkFunnel(leads);
  const wonThisMonth = leads.filter((l) => l.won_at && dayOf(l.won_at).slice(0, 7) === today.slice(0, 7));
  const wonAmount = wonThisMonth.reduce((s, l) => s + (Number(l.amount_hkd) || 0), 0);
  const steps = [['Leads', funnel.leads], ['Calls réservés', funnel.booked], ['Calls faits', funnel.met], ['Offres posées', funnel.proposed], ['Gagnés', funnel.won]] as const;
  const months = groupFunnel(leads, monthKey).sort((a, b) => b.key.localeCompare(a.key)).slice(0, 12);
  const openLead = (l: HkLead) => navigate(`/hub-hk/leads?lead=${l.id}`);

  return (
    <>
      {head}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Leads en cours" value={open.length} sub="ni gagnés ni perdus" onClick={() => navigate('/hub-hk/leads')} />
        <Stat label="Calls à venir" value={leads.filter((l) => hasUpcomingCall(l)).length} sub={toJudge.length ? `${toJudge.length} passé${toJudge.length > 1 ? 's' : ''} à trancher` : 'aucun call passé en suspens'} tone="text-info" />
        <Stat label="Relances dues" value={leads.filter((l) => isDue(l)).length} sub="aujourd’hui ou en retard" tone="text-warn" />
        <Stat label="Gagnés ce mois-ci" value={wonThisMonth.length} sub={wonAmount ? `${formatMoney(wonAmount, 'HKD')} la première année` : 'aucun montant noté'} tone="text-good" />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section className="surface min-w-0 self-start">
          <h2 className="eyebrow p-4 pb-2">À faire aujourd’hui · {todo.length}</h2>
          {!todo.length && <p className="px-4 pb-4 text-sm text-muted-foreground">{leads.length ? 'Rien en attente : pas de relance due ni de call à trancher.' : 'Aucun lead pour le moment. Reprends le Google Sheet depuis « Suivi des leads ».'}</p>}
          <ul className="divide-y border-t empty:hidden">
            {todo.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <button type="button" onClick={() => openLead(l)} className="min-w-0 flex-1 basis-64 text-left">
                  <span className="flex items-center gap-2"><span className="truncate font-medium hover:underline">{hkTitle(l)}</span><StageBadge stage={l.stage} /></span>
                  <span className="mt-0.5 flex flex-col gap-0.5 text-[13px]"><Signals lead={l} clamp /></span>
                </button>
                {needsOutcome(l) && (
                  <span className="flex gap-2">
                    <Button size="sm" variant="outline" className="h-8" onClick={() => update(l, stagePatch(l, 'en_discussion'))}>Venu</Button>
                    <Button size="sm" variant="outline" className="h-8" onClick={() => update(l, stagePatch(l, 'no_show'))}>No-show</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        <div className="grid min-w-0 gap-4 self-start">
          <section className="surface p-4">
            <h2 className="eyebrow">Par étape</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {HK_STAGES.filter((s) => s.key !== 'gagne' && s.key !== 'perdu').map((s) => {
                const n = open.filter((l) => l.stage === s.key).length;
                return (
                  <li key={s.key} className="grid grid-cols-[11rem_minmax(0,1fr)_2rem] items-center gap-3">
                    <span className="truncate" title={s.hint}>{s.label}</span>
                    <span className="h-1.5 overflow-hidden rounded-full bg-muted"><span className={`block h-full rounded-full ${STAGE_DOT[s.key]}`} style={{ width: `${open.length ? (n / open.length) * 100 : 0}%` }} /></span>
                    <span className="num text-right font-medium">{n}</span>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="surface p-4">
            <h2 className="eyebrow">Jusqu’où vont les leads</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {steps.map(([label, n], i) => (
                <li key={label} className="grid grid-cols-[11rem_minmax(0,1fr)_2rem_3rem] items-center gap-3">
                  <span className="truncate">{label}</span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary/70" style={{ width: `${(rate(n, funnel.leads) ?? 0) * 100}%` }} /></span>
                  <span className="num text-right font-medium">{n}</span>
                  <span className="num text-right text-xs text-muted-foreground">{i ? pct(rate(n, steps[i - 1][1])) : ''}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[11px] text-muted-foreground">Le pourcentage compare à l’étape précédente. {funnel.lost} perdu{funnel.lost > 1 ? 's' : ''} au total, comptés jusqu’où ils sont allés.</p>
          </section>
        </div>
      </div>

      {months.length > 0 && (
        <section className="surface overflow-x-auto">
          <h2 className="eyebrow p-4 pb-2">Par mois d’arrivée</h2>
          <table className="w-full text-sm">
            <thead><tr className="border-y text-left text-xs text-muted-foreground">
              {['Mois', 'Leads', 'Calls faits', 'Offres posées', 'Gagnés', 'Perdus', 'Taux de signature'].map((h, i) => <th key={h} className={`px-4 py-2.5 font-medium ${i ? 'text-right' : ''}`}>{h}</th>)}
            </tr></thead>
            <tbody>
              {months.map(({ key, funnel: f }) => (
                <tr key={key} className="border-b last:border-b-0">
                  <td className="px-4 py-2.5 first-letter:uppercase">{monthFr(key)}</td>
                  {[f.leads, f.met, f.proposed, f.won, f.lost].map((n, i) => <td key={i} className="num px-4 py-2.5 text-right">{n}</td>)}
                  <td className="num px-4 py-2.5 text-right font-medium">{pct(rate(f.won, f.leads))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
