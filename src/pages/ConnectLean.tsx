// Retour de la banque après une connexion LEAN en open finance (Al Tareq) — adresses déclarées chez Lean :
//  - /connect/lean/callback : accord donné (?entity_id, customer_id, consent_attempt_id…). Lean.captureRedirect
//    clôt le parcours chez Lean ; les banques reliées sont relues, leurs comptes lus, puis retour au dossier.
//  - /connect/lean/callback/echec : accord refusé ou interrompu (granular_status_code).
// Page réservée aux comptes connectés (équipe ou client du dossier) : aucune donnée n'y est affichée.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { invokeFn } from '@/lib/genericApi';
import { LEAN_RETURN_KEY as RETURN_KEY, loadLeanSdk } from '@/lib/leanConnect';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';

type Banks = { bank: string; status: string }[];
type SyncRes = { months?: string[]; banks?: { bank: string; pending?: boolean }[] };

export default function ConnectLean({ failed = false }: { failed?: boolean }) {
  const { isStaff } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ banks: string; months: number; pending: boolean; back: string } | null>(null);
  const [back, setBack] = useState<string>(sessionStorage.getItem(RETURN_KEY) ?? '/');
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const q = new URLSearchParams(window.location.search);
    const customerId = q.get('customer_id'), consentAttempt = q.get('consent_attempt_id');
    (async () => {
      let clientId: string | null = null;
      try {
        if (!customerId) throw new Error('Retour de la banque incomplet. Relance la connexion depuis ton dossier.');
        const r = await invokeFn<{ client_id?: string; app_token?: string; access_token?: string; sandbox?: boolean; error?: string }>('lean-connect', { action: 'resume', customer_id: customerId });
        if (!r?.client_id) throw new Error(r?.error ?? 'Connexion bancaire inconnue.');
        clientId = r.client_id;
        const to = sessionStorage.getItem(RETURN_KEY) ?? (isStaff ? `/admin/clients/${clientId}?tab=sources` : `/client/${clientId}?tab=connexions`);
        sessionStorage.removeItem(RETURN_KEY); setBack(to);
        // Lean enregistre l'issue du parcours (obligatoire en open finance), qu'il ait abouti ou non.
        try {
          const lean = await loadLeanSdk();
          lean.captureRedirect({ app_token: r.app_token, access_token: r.access_token, customer_id: customerId, consent_attempt_id: consentAttempt, sandbox: r.sandbox, language: 'en' });
        } catch (e) { console.warn('Lean.captureRedirect :', e); }
        if (failed) {
          const code = q.get('granular_status_code');
          throw new Error(`La banque n'a pas donné l'accord${code ? ` (${code})` : ''}. Rien n'a été lu ; tu peux relancer la connexion depuis ton dossier.`);
        }
        const b = await invokeFn<{ banks?: Banks; error?: string }>('lean-connect', { action: 'banks', client_id: clientId });
        if (b?.error) throw new Error(b.error);
        let months = 0, pending = true;
        try {
          const s = await invokeFn<SyncRes>('lean-sync', { client_id: clientId });
          months = s?.months?.length ?? 0; pending = !!s?.banks?.some((x) => x.pending) || !months;
        } catch (e) { console.warn('première lecture Lean :', e); } // la banque reste reliée ; Lean prévient quand les données sont prêtes
        setDone({ banks: (b?.banks ?? []).filter((x) => x.status === 'active').map((x) => x.bank).join(', ') || 'ta banque', months, pending, back: to });
      } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="max-w-md w-full border rounded-xl p-6 space-y-3 bg-card">
        <h1 className="text-lg font-semibold">Daftime × ta banque</h1>
        {!done && !err && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Retour de ta banque, lecture de tes comptes…</p>}
        {done && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-emerald-700">C’est relié : {done.banks}.</p>
            <p className="text-sm text-muted-foreground">
              {done.months ? `${done.months} mois de mouvements récupérés.` : ''}{done.pending ? ' Ta banque transmet encore des données : elles arrivent toutes seules dans quelques minutes.' : ''} Ton conseiller s’en sert pour tes prochains rapports.
            </p>
            <Button asChild size="sm"><Link to={done.back}>Revenir au dossier</Link></Button>
          </div>
        )}
        {err && <p className="text-sm text-destructive">{err}</p>}
        {err && <Button asChild size="sm" variant="outline"><Link to={back}>Revenir au dossier</Link></Button>}
        <p className="text-xs text-muted-foreground pt-2 border-t">
          Lecture seule de tes comptes, soldes et mouvements, par Lean dans le cadre open finance de la Banque centrale des Émirats (Al Tareq) : Daftime ne voit jamais tes identifiants bancaires et ne peut faire aucun paiement. Tu peux retirer l’accord à tout moment depuis l’appli de ta banque.{' '}
          <a href="/confidentialite" className="underline">Politique de confidentialité</a>
        </p>
      </div>
    </main>
  );
}
