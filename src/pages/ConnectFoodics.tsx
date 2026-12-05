// Connexion de la caisse FOODICS (branchement direct, hors Nango) — deux adresses déclarées chez Foodics :
//  - /connect/foodics : « install URL ». Ouverte depuis la boutique d'applis Foodics : on choisit le dossier
//    à relier, puis on part chez Foodics autoriser la lecture.
//  - /connect/foodics/callback : retour de Foodics (?code=…&state=…). Le code est échangé côté serveur
//    (foodics-connect), première lecture des ventes (foodics-sync), puis retour au dossier.
// Pages réservées aux comptes connectés (équipe ou client) : aucune donnée n'y est affichée.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { FOODICS_RETURN_KEY as RETURN_KEY, startFoodicsConnect } from '@/lib/foodicsConnect';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';

type Dossier = { id: string; name: string };

export default function ConnectFoodics({ callback = false }: { callback?: boolean }) {
  const { isStaff } = useAuth();
  const [dossiers, setDossiers] = useState<Dossier[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ business: string; months: number; back: string } | null>(null);
  const ran = useRef(false);

  const backTo = (clientId: string) => isStaff ? `/admin/clients/${clientId}?tab=sources` : `/client/${clientId}?tab=connexions`;

  // Adresse d'installation : dossiers accessibles (le RLS ne renvoie que ceux de l'utilisateur).
  useEffect(() => {
    if (callback) return;
    supabase.from('clients').select('id, name').order('name').then(({ data }) => setDossiers((data ?? []) as Dossier[]));
  }, [callback]);

  // Retour de Foodics : échange du code, première lecture, retour au dossier.
  useEffect(() => {
    if (!callback || ran.current) return;
    ran.current = true;
    const q = new URLSearchParams(window.location.search);
    const code = q.get('code'), state = q.get('state');
    if (!code || !state) { setErr('Connexion annulée chez Foodics : rien n’a été lu. Tu peux la relancer depuis ton dossier.'); return; }
    (async () => {
      try {
        const c = await invokeFn<{ ok?: boolean; client_id?: string; business?: string; error?: string }>('foodics-connect', { action: 'callback', code, state });
        if (!c?.ok || !c.client_id) throw new Error(c?.error ?? 'Connexion refusée.');
        const back = sessionStorage.getItem(RETURN_KEY) ?? backTo(c.client_id);
        sessionStorage.removeItem(RETURN_KEY);
        let months = 0;
        try {
          const s = await invokeFn<{ months?: string[] }>('foodics-sync', { client_id: c.client_id });
          months = s?.months?.length ?? 0;
        } catch (e) { console.warn('première lecture Foodics :', e); } // la connexion reste faite ; « Synchroniser » relancera
        setDone({ business: c.business ?? 'Foodics', months, back });
      } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callback]);

  const start = async (d: Dossier) => {
    setBusy(d.id); setErr(null);
    try { await startFoodicsConnect(d.id, backTo(d.id)); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(null); }
  };

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="max-w-md w-full border rounded-xl p-6 space-y-3 bg-card">
        <h1 className="text-lg font-semibold">Daftime × Foodics</h1>
        {callback && !done && !err && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Connexion de ta caisse et lecture de tes ventes…</p>}
        {done && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-emerald-700">C’est connecté : {done.business}.</p>
            <p className="text-sm text-muted-foreground">{done.months ? `${done.months} mois de ventes récupérés.` : 'Les ventes seront lues dans quelques minutes.'} Ton conseiller s’en sert pour tes prochains rapports.</p>
            <Button asChild size="sm"><Link to={done.back}>Revenir au dossier</Link></Button>
          </div>
        )}
        {!callback && (
          <>
            <p className="text-sm text-muted-foreground">Choisis le dossier à relier à ta caisse Foodics. Tu autoriseras ensuite une lecture seule chez Foodics.</p>
            {dossiers === null && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Chargement…</p>}
            {dossiers?.length === 0 && <p className="text-sm">Aucun dossier n’est relié à ton compte. Demande à ton conseiller Daftime de t’inviter.</p>}
            <div className="flex flex-col gap-2">
              {dossiers?.map((d) => (
                <Button key={d.id} variant="outline" className="justify-start" disabled={!!busy} onClick={() => start(d)}>
                  {busy === d.id && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}{d.name}
                </Button>
              ))}
            </div>
          </>
        )}
        {err && <p className="text-sm text-destructive">{err}</p>}
        {err && callback && <Button asChild size="sm" variant="outline"><Link to={sessionStorage.getItem(RETURN_KEY) ?? '/'}>Revenir au dossier</Link></Button>}
        <p className="text-xs text-muted-foreground pt-2 border-t">
          Lecture seule des ventes, remises, couverts et commandes : Daftime ne peut rien modifier dans ta caisse. Tu peux retirer l’accès à tout moment depuis ta console Foodics.{' '}
          <a href="/confidentialite" className="underline">Politique de confidentialité</a>
        </p>
      </div>
    </main>
  );
}
