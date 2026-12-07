// Retour de FINVERSE après la connexion d'une banque de Hong Kong (/connect/finverse/callback?code=…&state=…,
// ou ?ok=1&login_identity_id=… quand finverse-callback a déjà terminé la connexion : le dossier n'est alors pas dans
// l'adresse, il est repris de la session du navigateur, mémorisé au départ de la connexion). Sinon le code est échangé côté serveur (finverse-connect), première lecture
// de la banque (finverse-sync), puis retour au dossier. Page réservée aux comptes connectés.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { invokeFn } from '@/lib/genericApi';
import { FINVERSE_CLIENT_KEY as CLIENT_KEY, FINVERSE_RETURN_KEY as RETURN_KEY } from '@/lib/finverseConnect';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';

type SyncRes = { ok?: boolean; months?: string[]; accounts?: string[]; banks?: { bank?: string; pending?: boolean }[]; error?: string };

export default function ConnectFinverse() {
  const { isStaff } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ bank: string; accounts: string[]; months: number; pending: boolean; back: string } | null>(null);
  const ran = useRef(false);

  const backTo = (clientId: string) => isStaff ? `/admin/clients/${clientId}?tab=sources` : `/client/${clientId}?tab=connexions`;

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const q = new URLSearchParams(window.location.search);
    const code = q.get('code'), state = q.get('state');
    // Retour déjà traité par finverse-callback (ok, banque reliée) ; sinon ancien retour avec code et state.
    // Le dossier vient de la session du navigateur (ou de l'adresse, ancien format).
    const savedClient = sessionStorage.getItem(CLIENT_KEY);
    const relayedClient = q.get('client_id') ?? savedClient;
    const relayed = q.get('ok') === '1' && relayedClient ? { client_id: relayedClient, bank: q.get('bank') ?? undefined, login_identity_id: q.get('login_identity_id') ?? undefined } : null;
    if (q.get('ok') === '1' && !relayed) { setErr('Ta banque est reliée. Reviens à ton dossier et clique sur « Synchroniser » pour lire tes mouvements.'); return; }
    if (!relayed && (!code || !state)) { setErr(q.get('error') || 'Connexion annulée : rien n’a été lu. Tu peux la relancer depuis ton dossier.'); return; }
    (async () => {
      try {
        type Res = { ok?: boolean; client_id?: string; bank?: string; login_identity_id?: string; error?: string };
        const c: Res | null = relayed ?? await invokeFn<Res>('finverse-connect', { action: 'callback', code, state });
        if (!c?.client_id || (!relayed && !c.ok)) throw new Error(c?.error ?? 'Connexion refusée.');
        const back = sessionStorage.getItem(RETURN_KEY) ?? backTo(c.client_id);
        sessionStorage.removeItem(RETURN_KEY);
        sessionStorage.removeItem(CLIENT_KEY);
        let months = 0, accounts: string[] = [], pending = false, bank = c.bank;
        try {
          const s = await invokeFn<SyncRes>('finverse-sync', { client_id: c.client_id, login_identity_id: c.login_identity_id });
          months = s?.months?.length ?? 0; accounts = s?.accounts ?? []; pending = !!s?.banks?.some((b) => b.pending);
          bank = bank ?? s?.banks?.[0]?.bank;
        } catch (e) { console.warn('première lecture Finverse :', e); } // la banque reste reliée ; « Synchroniser » relancera
        setDone({ bank: bank ?? 'Ta banque', accounts, months, pending, back });
      } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="max-w-md w-full border rounded-xl p-6 space-y-3 bg-card">
        <h1 className="text-lg font-semibold">Daftime × ta banque</h1>
        {!done && !err && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Connexion de ta banque et lecture de tes mouvements…</p>}
        {done && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-emerald-700">{done.bank} est connectée{done.accounts.length ? ` : ${done.accounts.join(', ')}` : ''}.</p>
            <p className="text-sm text-muted-foreground">
              {done.months ? `${done.months} mois de mouvements récupérés.` : done.pending ? 'Ta banque envoie encore ses données : elles seront lues dans quelques minutes.' : 'Les mouvements seront lus dans quelques minutes.'}{' '}
              Ton conseiller s’en sert pour tes prochains rapports.
            </p>
            <Button asChild size="sm"><Link to={done.back}>Revenir au dossier</Link></Button>
          </div>
        )}
        {err && <p className="text-sm text-destructive">{err}</p>}
        {err && <Button asChild size="sm" variant="outline"><Link to={sessionStorage.getItem(RETURN_KEY) ?? '/'}>Revenir au dossier</Link></Button>}
        <p className="text-xs text-muted-foreground pt-2 border-t">
          Lecture seule des comptes, soldes et mouvements, par Finverse (open banking) : Daftime ne peut ni payer, ni virer, ni rien modifier. Tu peux délier ta banque à tout moment depuis ton dossier.{' '}
          <a href="/confidentialite" className="underline">Politique de confidentialité</a>
        </p>
      </div>
    </main>
  );
}
