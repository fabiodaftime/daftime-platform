// « Plusieurs mois d'un coup » (Données › Lecture) : des pièces qui couvrent une année (compte de résultat à un mois par
// colonne, exports sur 12 mois) se déposent une seule fois. Ce panneau liste les mois couverts, lit ceux qui ne le sont
// pas et valide ceux qui sont prêts, sans ouvrir les mois un par un. Un mois bloqué ou à regarder s'ouvre d'un clic.

import { useCallback, useEffect, useState } from 'react';
import { CalendarRange, Check, Loader2, Wand2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { askConfirm } from '@/components/common/ConfirmDialog';
import { periodLabel } from '@/lib/genericApi';
import { batchCount, monthLines, readyToValidate, type MonthLine, type MonthVersion } from '@/lib/monthsBatch';

const STATE: Record<MonthLine['state'], { label: string; cls: string }> = {
  non_lu: { label: 'Non lu', cls: 'bg-muted text-muted-foreground' },
  bloque: { label: 'Bloqué', cls: 'bg-destructive/10 text-destructive' },
  a_valider: { label: 'Lu, à valider', cls: 'bg-warn/15 text-warn' },
  valide: { label: 'Validé', cls: 'bg-good/15 text-good' },
};

export function MonthsBatchPanel({ clientId, months, current, origin, busy, canRead, refreshKey, group = false, onReadAll, onOpen, onChanged }: {
  clientId: string;
  months: string[];           // mois couverts par les pièces, du plus ancien au plus récent
  current: string;            // mois ouvert dans le cockpit
  origin: string;             // mois où les pièces sont déposées
  busy: boolean;              // une autre action du cockpit tourne
  canRead: boolean;
  refreshKey?: string | null; // change quand le mois ouvert est relu ou validé
  group?: boolean;            // dossier « groupe » : les mois viennent de ses dossiers membres, on consolide au lieu de lire
  onReadAll: (only: string[]) => Promise<void> | void;
  onOpen: (period: string) => void;
  onChanged: () => Promise<void> | void;   // le mois ouvert a pu changer (validation groupée)
}) {
  const [versions, setVersions] = useState<MonthVersion[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [working, setWorking] = useState(false);
  const [report, setReport] = useState<{ ok: number; failed: { period: string; why: string }[] } | null>(null);

  const load = useCallback(async () => {
    if (!months.length) return;
    const { data } = await supabase.from('standardized_data' as never)
      .select('id, period, version, meta:data->meta, controls:data->controls')
      .eq('client_id', clientId).eq('is_current', true).gte('period', months[0]).lte('period', months[months.length - 1]);
    setVersions(((data ?? []) as unknown) as MonthVersion[]);
    setLoaded(true);
  }, [clientId, months.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load().catch(() => setLoaded(true)); }, [load, refreshKey]);

  const lines = monthLines(months, versions);
  const n = batchCount(lines);
  // Groupe : un mois bloqué (dossier membre pas encore lu) se reconsolide aussi, une fois le dossier complété.
  const unread = lines.filter((l) => l.state === 'non_lu' || (group && l.state === 'bloque')).map((l) => l.period);
  const ready = readyToValidate(lines);

  const validateAll = async () => {
    const withGaps = ready.filter((l) => l.gaps.length);
    if (withGaps.length && !(await askConfirm({
      title: `Valider ${ready.length} mois, dont ${withGaps.length} avec des contrôles en écart ?`,
      description: <>
        <ul className="space-y-1">{withGaps.map((l) => <li key={l.period}><span className="font-medium">{periodLabel(l.period)}</span> : {l.gaps.join(', ')}</li>)}</ul>
        <p className="mt-2">Un écart doit être expliqué ou corrigé. Ouvre le mois pour le regarder, ou valide en connaissance de cause.</p>
      </>,
      confirmLabel: 'Valider quand même',
    }))) return;
    setWorking(true); setReport(null);
    const failed: { period: string; why: string }[] = [];
    let ok = 0;
    for (const l of ready) {
      // _seen_id : la version listée ici. Si le mois a été relu entre-temps, le serveur refuse et le mois reste à valider.
      const { error } = await supabase.rpc('validate_standardized_month' as never, { _client_id: clientId, _period: l.period, _seen_id: l.id } as never);
      if (error) failed.push({ period: l.period, why: error.message }); else ok++;
    }
    await load();
    await onChanged();
    setReport({ ok, failed });
    setWorking(false);
  };

  if (months.length < 2) return null;
  const off = busy || working;
  return (
    <div className="mb-4 rounded-lg border bg-card">
      <div className="flex items-center gap-2 flex-wrap px-4 py-3 border-b">
        <CalendarRange className="w-4 h-4 text-primary" />
        <div className="mr-auto min-w-0">
          <p className="font-medium text-sm">Plusieurs mois d'un coup : {periodLabel(months[0])} → {periodLabel(months[months.length - 1])}</p>
          <p className="text-xs text-muted-foreground">
            {group ? <>Les dossiers du groupe ont {n.total} mois de lus.</> : <>Tes pièces{origin.slice(0, 7) !== current.slice(0, 7) ? ` (déposées sur ${periodLabel(origin)})` : ''} couvrent {n.total} mois.</>}
            {loaded && <> {n.read} lu{n.read > 1 ? 's' : ''}, {n.validated} validé{n.validated > 1 ? 's' : ''}{n.blocked ? `, ${n.blocked} bloqué${n.blocked > 1 ? 's' : ''}` : ''}.</>}
          </p>
        </div>
        {unread.length > 0 && (
          <Button size="sm" variant={n.read ? 'outline' : 'default'} disabled={off || !canRead} onClick={() => onReadAll(unread)}
            title={group ? "Consolide les mois pas encore consolidés ou bloqués. Un mois déjà consolidé se relance en l'ouvrant." : "Lit seulement les mois pas encore lus. Un mois déjà lu se relit en l'ouvrant."}>
            <Wand2 className="w-3.5 h-3.5 mr-1.5" />{group ? `Consolider ${unread.length} mois` : `Lire les ${unread.length} mois non lus`}
          </Button>
        )}
        {ready.length > 0 && (
          <Button size="sm" disabled={off} onClick={validateAll}
            title="Valide les mois lus qui n'ont aucun point bloquant. Les contrôles en écart sont rappelés avant.">
            {working ? <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" /> : <Check className="w-3.5 h-3.5 mr-1.5" />}Valider les {ready.length} mois prêts
          </Button>
        )}
      </div>
      {report && (
        <div className={`px-4 py-2 text-sm border-b ${report.failed.length ? 'bg-warn/[0.07] text-warn' : 'bg-good/10 text-good'}`}>
          {report.ok} mois validé{report.ok > 1 ? 's' : ''}.
          {report.failed.map((f) => <span key={f.period} className="block">{periodLabel(f.period)} non validé : {f.why}</span>)}
        </div>
      )}
      <table className="w-full text-sm">
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr><th className="text-left font-medium px-4 py-1.5 w-40">Mois</th><th className="text-left font-medium px-2 py-1.5 w-36">État</th><th className="text-left font-medium px-2 py-1.5">À regarder</th><th className="w-24" /></tr>
        </thead>
        <tbody>
          {lines.map((l) => {
            const here = l.period.slice(0, 7) === current.slice(0, 7);
            const todo = l.blocking.length ? l.blocking : l.gaps;
            return (
              <tr key={l.period} className={`border-t ${here ? 'bg-primary/[0.04]' : ''}`}>
                <td className="px-4 py-1.5 font-medium whitespace-nowrap">{periodLabel(l.period)}{here && <span className="ml-1.5 text-xs font-normal text-muted-foreground">ouvert</span>}</td>
                <td className="px-2 py-1.5"><span className={`text-xs px-2 py-0.5 rounded-full whitespace-nowrap ${STATE[l.state].cls}`}
                  title={l.validatedBy ? `Validé par ${l.validatedBy}` : undefined}>{STATE[l.state].label}</span></td>
                <td className="px-2 py-1.5 text-xs text-muted-foreground">
                  {l.state === 'non_lu' ? '' : todo.length
                    ? <span className={l.blocking.length ? 'text-destructive' : 'text-warn'}>{l.blocking.length ? 'Bloquant : ' : 'En écart : '}{todo.join(' · ')}</span>
                    : 'Rien à signaler'}
                </td>
                <td className="px-2 py-1.5 text-right">{!here && <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={off} onClick={() => onOpen(l.period)}>Ouvrir</Button>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
