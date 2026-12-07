// « Sources modifiées depuis la dernière lecture » (chantier connecteurs, lot 7).
// Les sources connectées (banques, comptabilités, caisses, boutique) sont relues chaque nuit, mais la lecture du mois
// n'est JAMAIS relancée toute seule. Quand les données d'une source ont vraiment changé pour ce mois (ligne ajoutée,
// retirée ou modifiée : table source_month_changes, tenue par les fonctions d'écriture des connecteurs) après la
// dernière lecture, l'équipe le voit ici et relance la lecture quand elle le décide.

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { changedSources, type SourceChange as Change } from '@/lib/sourceChanges';

const fmt = (iso: string) => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * refreshKey : à changer quand une version du mois est enregistrée (id de la version courante), pour relire la date
 * de la dernière lecture. Seule une LECTURE (version « ai ») compte : un enregistrement à la main ne relit pas les
 * sources.
 */
export function SourcesChangedNotice({ clientId, period, refreshKey, onRead }: {
  clientId: string; period: string; refreshKey?: string | null; onRead: () => void;
}) {
  const [readAt, setReadAt] = useState<string | null>(null);
  const [rows, setRows] = useState<Change[]>([]);
  useEffect(() => {
    let live = true;
    setReadAt(null); setRows([]);
    (async () => {
      const { data: last } = await supabase.from('standardized_data' as any).select('created_at')
        .eq('client_id', clientId).eq('period', period).eq('source', 'ai').order('created_at', { ascending: false }).limit(1).maybeSingle();
      const at = (last as { created_at?: string } | null)?.created_at ?? null;
      if (!live || !at) return;
      const { data } = await supabase.from('source_month_changes' as any).select('source, kind, changed_at')
        .eq('client_id', clientId).eq('period', period).gt('changed_at', at);
      if (!live) return;
      setReadAt(at); setRows(((data ?? []) as unknown) as Change[]);
    })();
    return () => { live = false; };
  }, [clientId, period, refreshKey]);

  if (!readAt) return null;
  const list = changedSources(rows, readAt);
  if (!list.length) return null;
  return (
    <div className="surface border-warn/40 bg-warn/[0.07] p-4 mb-4 flex flex-wrap items-start gap-3">
      <RefreshCw className="w-5 h-5 text-warn shrink-0 mt-0.5" />
      <div className="flex-1 min-w-[220px] text-sm">
        <p className="font-medium">Sources modifiées depuis la dernière lecture ({fmt(readAt)})</p>
        <p className="text-muted-foreground mt-0.5">
          {list.join(' ; ')}. La lecture du mois n'est pas relancée toute seule : relance-la pour que les chiffres et le rapport en tiennent compte.
        </p>
      </div>
      <Button size="sm" variant="outline" className="shrink-0" onClick={onRead}>Aller à la lecture</Button>
    </div>
  );
}
