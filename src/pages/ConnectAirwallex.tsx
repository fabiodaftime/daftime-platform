// Retour d'AIRWALLEX après l'autorisation du client (/connect/airwallex/callback?code=…&state=…), adresse à faire
// déclarer chez Airwallex. Le code est échangé côté serveur (airwallex-connect), première lecture du compte
// (airwallex-sync), puis retour au dossier. Page réservée aux comptes connectés : aucune donnée n'y est affichée.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { invokeFn } from '@/lib/genericApi';
import { AIRWALLEX_RETURN_KEY as RETURN_KEY } from '@/lib/airwallexConnect';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';

type SyncRes = { ok?: boolean; months?: string[]; accounts?: string[]; error?: string };

export default function ConnectAirwallex() {
  const { isStaff } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ accounts: string[]; months: number; back: string } | null>(null);
  const ran = useRef(false);

  const backTo = (clientId: string) => isStaff ? `/admin/clients/${clientId}?tab=sources` : `/client/${clientId}?tab=connexions`;

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const q = new URLSearchParams(window.location.search);
    const code = q.get('code'), state = q.get('state');
    if (!code || !state) { setErr('Connexion annulée chez Airwallex : rien n’a été lu. Tu peux la relancer depuis ton dossier.'); return; }
    (async () => {
      try {
        const c = await invokeFn<{ ok?: boolean; client_id?: string; error?: string }>('airwallex-connect', { action: 'callback', code, state });
        if (!c?.ok || !c.client_id) throw new Error(c?.error ?? 'Connexion refusée.');
        const back = sessionStorage.getItem(RETURN_KEY) ?? backTo(c.client_id);
        sessionStorage.removeItem(RETURN_KEY);
        let months = 0, accounts: string[] = [];
        try {
          const s = await invokeFn<SyncRes>('airwallex-sync', { client_id: c.client_id });
          months = s?.months?.length ?? 0; accounts = s?.accounts ?? [];
        } catch (e) { console.warn('première lecture Airwallex :', e); } // la connexion reste faite ; « Synchroniser » relancera
        setDone({ accounts, months, back });
      } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="max-w-md w-full border rounded-xl p-6 space-y-3 bg-card">
        <h1 className="text-lg font-semibold">Daftime × Airwallex</h1>
        {!done && !err && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Connexion de ton compte et lecture de tes mouvements…</p>}
        {done && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-emerald-700">C’est connecté{done.accounts.length ? ` : ${done.accounts.join(', ')}` : ''}.</p>
            <p className="text-sm text-muted-foreground">{done.months ? `${done.months} mois de mouvements récupérés.` : 'Les mouvements seront lus dans quelques minutes.'} Ton conseiller s’en sert pour tes prochains rapports.</p>
            <Button asChild size="sm"><Link to={done.back}>Revenir au dossier</Link></Button>
          </div>
        )}
        {err && <p className="text-sm text-destructive">{err}</p>}
        {err && <Button asChild size="sm" variant="outline"><Link to={sessionStorage.getItem(RETURN_KEY) ?? '/'}>Revenir au dossier</Link></Button>}
        <p className="text-xs text-muted-foreground pt-2 border-t">
          Lecture seule des mouvements et des soldes : Daftime ne peut ni payer, ni virer, ni rien modifier sur ton compte. Tu peux retirer l’accès à tout moment dans Airwallex (Settings → Connections).{' '}
          <a href="/confidentialite" className="underline">Politique de confidentialité</a>
        </p>
      </div>
    </main>
  );
}
