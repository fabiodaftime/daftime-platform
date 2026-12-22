// Retour d'ENABLE BANKING après l'accord donné à une banque portugaise (/connect/enablebanking/callback?code=…&state=…,
// ou ?error=… si le client a refusé). Le code est échangé côté serveur (enablebanking-connect), la banque est lue une
// première fois tout de suite (certaines ne rendent l'historique complet que dans l'heure qui suit l'accord), puis
// retour au dossier. Page réservée aux comptes connectés.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { invokeFn } from '@/lib/genericApi';
import { ENABLEBANKING_RETURN_KEY as RETURN_KEY } from '@/lib/enableBankingConnect';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { ConnectFrame } from '@/components/layout/ConnectFrame';

export default function ConnectEnableBanking() {
  const { isStaff } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ bank: string; accounts: string[]; months: number; back: string } | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const q = new URLSearchParams(window.location.search);
    const code = q.get('code'), state = q.get('state');
    if (!code || !state) { setErr('Connexion annulée : rien n’a été lu. Tu peux la relancer depuis ton dossier.'); return; }
    (async () => {
      try {
        const c = await invokeFn<{ ok?: boolean; client_id?: string; bank?: string; connection_id?: string; error?: string }>('enablebanking-connect', { action: 'callback', code, state });
        if (!c?.ok || !c.client_id) throw new Error(c?.error ?? 'Connexion refusée.');
        const back = sessionStorage.getItem(RETURN_KEY) ?? (isStaff ? `/admin/clients/${c.client_id}?tab=sources` : `/client/${c.client_id}?tab=connexions`);
        sessionStorage.removeItem(RETURN_KEY);
        let months = 0, accounts: string[] = [];
        try {
          const s = await invokeFn<{ months?: string[]; accounts?: string[] }>('enablebanking-sync', { client_id: c.client_id, connection_id: c.connection_id });
          months = s?.months?.length ?? 0; accounts = s?.accounts ?? [];
        } catch (e) { console.warn('première lecture de la banque :', e); } // la banque reste reliée ; la synchro de nuit relancera
        setDone({ bank: c.bank ?? 'Ta banque', accounts, months, back });
      } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ConnectFrame provider="ta banque">
      {!done && !err && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Connexion de ta banque et lecture de tes mouvements…</p>}
      {done && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-good">{done.bank} est connectée{done.accounts.length ? ` : ${done.accounts.join(', ')}` : ''}.</p>
          <p className="text-sm text-muted-foreground">{done.months ? `${done.months} mois de mouvements récupérés.` : 'Les mouvements seront lus dans la nuit.'} Ton conseiller s’en sert pour tes prochains rapports.</p>
          <Button asChild size="sm"><Link to={done.back}>Revenir au dossier</Link></Button>
        </div>
      )}
      {err && <p role="alert" className="text-sm text-bad">{err}</p>}
      {err && <Button asChild size="sm" variant="outline"><Link to={sessionStorage.getItem(RETURN_KEY) ?? '/'}>Revenir au dossier</Link></Button>}
      <p className="text-xs text-muted-foreground pt-2 border-t">
        Lecture seule des comptes, soldes et mouvements, par Enable Banking (open banking européen) : Daftime ne peut ni payer, ni virer, ni rien modifier. Ton accord dure 180 jours au plus ; tu peux délier ta banque à tout moment depuis ton dossier.{' '}
        <a href="/confidentialite" className="underline">Politique de confidentialité</a>
      </p>
    </ConnectFrame>
  );
}
