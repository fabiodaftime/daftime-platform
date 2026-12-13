// Ratios épinglés par le conseiller (Lot 6) : 3-6 indicateurs clés à suivre, avec objectif,
// statut (sain/vigilance/alerte vs objectif) et le commentaire du conseiller (pourquoi ça compte).
// Valeur courante lue depuis le dernier dashboard visible (RLS : le client ne voit que le publié).
import { useEffect, useState } from 'react';
import { formatMoney, MISSING } from '@/lib/format';
import { supabase } from '@/integrations/supabase/client';
import { Target } from 'lucide-react';

type Pin = { metric_id: string; target: number | null; direction: string; comment: string | null; display_order: number };
type MetaRow = { value: number; label: string; unit?: string };

const fmtVal = (v: number, unit?: string, currency = 'EUR') => {
  if (unit === '%') return `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
  if (unit === 'j') return `${Math.round(v).toLocaleString('fr-FR')} j`;
  if (unit === 'x') return `${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}×`;
  if (!unit) return v.toLocaleString('fr-FR', { maximumFractionDigits: 0 });
  // « CUR » = devise du client (unité des catalogues), pas un code devise.
  return formatMoney(v, unit.length === 3 && unit !== 'CUR' ? unit : currency);
};

function statusOf(cur: number, target: number | null, dir: string): 'good' | 'warn' | 'bad' {
  if (target == null || target === 0) return 'warn';
  const ratio = dir === 'down' ? target / cur : cur / target;
  return ratio >= 1 ? 'good' : ratio >= 0.75 ? 'warn' : 'bad';
}
const stColor: Record<string, string> = { good: 'text-good', warn: 'text-warn', bad: 'text-bad' };
const stDot: Record<string, string> = { good: 'bg-good', warn: 'bg-warn', bad: 'bg-bad' };

export function KpiPins({ clientId, currency = 'EUR' }: { clientId: string; currency?: string }) {
  const [pins, setPins] = useState<Pin[] | null>(null);
  const [metrics, setMetrics] = useState<Record<string, MetaRow>>({});

  useEffect(() => {
    (async () => {
      const { data: p } = await supabase.from('client_kpi_pins' as any)
        .select('metric_id, target, direction, comment, display_order')
        .eq('client_id', clientId).order('display_order', { ascending: true });
      setPins(((p as any[]) ?? []) as Pin[]);
      // Dernier rapport publié, lu par client_reports (phase 68) : même lecture pour le client et pour l'équipe.
      const { data: rows } = await supabase.rpc('client_reports' as never, { _client_id: clientId } as never).select('data_json').limit(1);
      const d = ((rows as unknown as { data_json: unknown }[] | null) ?? [])[0];
      const map: Record<string, MetaRow> = {};
      const sections = (d as any)?.data_json?.sections ?? [];
      for (const s of sections) for (const r of (s?.rows ?? [])) if (r?.id && typeof r.value === 'number') map[r.id] = { value: r.value, label: r.label, unit: r.unit };
      setMetrics(map);
    })();
  }, [clientId]);

  if (!pins || !pins.length) return null;
  return (
    <div className="surface p-5 sm:p-6">
      <h2 className="font-semibold flex items-center gap-2"><Target className="w-4 h-4 text-primary" /> Tes indicateurs clés</h2>
      <p className="text-xs text-muted-foreground mt-0.5">Les ratios qu'on suit ensemble — avec ton objectif et pourquoi ils comptent.</p>
      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 min-[1900px]:grid-cols-4 gap-3">
        {pins.map((pin) => {
          const m = metrics[pin.metric_id];
          const st = m ? statusOf(m.value, pin.target, pin.direction) : 'warn';
          return (
            <div key={pin.metric_id} className="rounded-lg border p-3 bg-background">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs text-muted-foreground truncate">{m?.label ?? pin.metric_id}</div>
                <span className={`w-2 h-2 rounded-full shrink-0 ${stDot[st]}`} />
              </div>
              <div className="flex items-baseline gap-2 mt-1">
                <div className={`text-xl font-semibold tabular-nums ${m ? stColor[st] : ''}`}>{m ? fmtVal(m.value, m.unit, currency) : MISSING}</div>
                {pin.target != null && <div className="text-xs text-muted-foreground">obj. {fmtVal(pin.target, m?.unit, currency)}</div>}
              </div>
              {pin.comment && <p className="text-xs text-muted-foreground mt-2 leading-snug">{pin.comment}</p>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
