// Écran d'équipe /prospection/impression?ids=a,b,c : les analyses d'une tournée papier, quatre feuilles A4 par
// restaurant, prêtes à imprimer. Chaque feuille porte un QR code vers la version en ligne du restaurant, où le
// patron ajuste ses chiffres. Ouvert depuis l'onglet Prospection (vue « Tournée papier »).
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { BoutonCharte } from '@/components/brand/charte';
import { usePageTitle } from '@/components/layout/RouteTitle';
import { AnalyseDocument } from '@/analyse/AnalyseDocument';
import { PUBLIC_SITE_URL, analysisUrl, toPublic, type ProspectRow } from '../../supabase/functions/_shared/prospects';


export default function ProspectionImpression() {
  const [params] = useSearchParams();
  const ids = useMemo(() => (params.get('ids') ?? '').split(',').map((s) => s.trim()).filter(Boolean), [params]);
  const [rows, setRows] = useState<ProspectRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  usePageTitle('Tournée papier', 'Prospection');

  useEffect(() => {
    let alive = true;
    if (!ids.length) { setRows([]); return; }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- table hors des types générés
    (supabase.from('prospects' as any) as any).select('*').in('id', ids).then(({ data, error: e }: { data: ProspectRow[] | null; error: { message: string } | null }) => {
      if (!alive) return;
      if (e) { setError(e.message); setRows([]); return; }
      // Même ordre que la liste de la tournée (quartier par quartier), et rien d'autre que les fiches demandées.
      const byId = new Map((data ?? []).map((p) => [p.id, p]));
      setRows(ids.map((id) => byId.get(id)).filter((p): p is ProspectRow => !!p));
    });
    return () => { alive = false; };
  }, [ids]);

  return (
    <div className="v2 sur-coton ana-tirage">
      <div className="ana-tirage-barre">
        <div>
          <p className="titre text-2xl">Tournée papier</p>
          <p className="text-sm text-marine">
            {rows === null ? 'Chargement des analyses.' : rows.length === 0 ? 'Aucune analyse à imprimer.' : `${rows.length} analyse${rows.length > 1 ? 's' : ''}, ${rows.length * 4} feuilles. Dans la fenêtre d’impression : format A4, marges « aucune », graphiques d’arrière-plan cochés.`}
          </p>
        </div>
        <BoutonCharte onClick={() => window.print()} disabled={!rows?.length}>Imprimer le lot</BoutonCharte>
      </div>
      {error && <p className="px-6 pt-6 text-rouille" role="alert">Les fiches n’ont pas pu être lues : {error}</p>}
      {rows === null && <p className="flex items-center gap-3 px-6 pt-6"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Préparation des feuilles.</p>}
      <div className="ana-tirage-feuilles">
        {rows?.map((p) => (
          <AnalyseDocument key={p.id} prospect={toPublic(p)} adjusted={p.adjusted} mode="papier" url={analysisUrl(PUBLIC_SITE_URL, p.token)} />
        ))}
      </div>
    </div>
  );
}
