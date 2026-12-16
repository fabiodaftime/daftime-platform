// Provenance : d'où viennent les leads, et surtout jusqu'où chaque source les amène.
import { useState } from 'react';
import { groupFunnel, originKey, rate, sourceKey } from '@/lib/hkLeads';
import { useHkLeads } from './api';
import { PageHead } from './ui';

const VIEWS = [['source', 'Source', sourceKey], ['origin', 'Landing', originKey]] as const;
const pct = (v: number | null) => (v == null ? '—' : `${Math.round(v * 100)} %`);

export function Acquisition() {
  const q = useHkLeads();
  const [view, setView] = useState<'source' | 'origin'>('source');
  const [, label, keyOf] = VIEWS.find((v) => v[0] === view)!;
  const groups = groupFunnel(q.data ?? [], keyOf);
  return (
    <>
      <PageHead group="Marketing" title="Provenance" intro="D’où viennent les leads Hong Kong, et jusqu’où chaque source les amène." />
      <div className="flex gap-1.5" role="group" aria-label="Regrouper par">
        {VIEWS.map(([k, l]) => <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`rounded-full border px-3 py-1 text-[13px] transition ${view === k ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:bg-muted'}`}>{l}</button>)}
      </div>
      {q.isLoading ? <p className="text-sm text-muted-foreground">Chargement…</p> : q.error ? <p className="text-sm text-destructive">Lecture des leads impossible : {(q.error as Error).message}</p> : !groups.length ? <p className="surface p-6 text-sm text-muted-foreground">Aucun lead pour le moment.</p> : (
        <section className="surface overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs text-muted-foreground">
              {[label, 'Leads', 'Calls faits', 'Présence', 'Offres posées', 'Gagnés', 'Perdus', 'Taux de signature'].map((h, i) => <th key={h} className={`whitespace-nowrap px-4 py-2.5 font-medium ${i ? 'text-right' : ''}`}>{h}</th>)}
            </tr></thead>
            <tbody>
              {groups.map(({ key, funnel: f }) => (
                <tr key={key} className="border-b last:border-b-0">
                  <td className="px-4 py-2.5 font-medium">{key}</td>
                  <td className="num px-4 py-2.5 text-right">{f.leads}</td>
                  <td className="num px-4 py-2.5 text-right">{f.met}</td>
                  <td className="num px-4 py-2.5 text-right text-muted-foreground">{pct(rate(f.met, f.met + f.absent))}</td>
                  <td className="num px-4 py-2.5 text-right">{f.proposed}</td>
                  <td className="num px-4 py-2.5 text-right">{f.won}</td>
                  <td className="num px-4 py-2.5 text-right">{f.lost}</td>
                  <td className="num px-4 py-2.5 text-right font-medium">{pct(rate(f.won, f.leads))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <p className="text-xs text-muted-foreground">Présence = calls faits sur calls dont l’issue est connue : les calls à venir ou à trancher n’y comptent pas. La landing n’est connue que pour les rendez-vous arrivés directement de cal.com, pas pour les fiches reprises du Sheet.</p>
    </>
  );
}
