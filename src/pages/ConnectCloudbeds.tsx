// Retour de CLOUDBEDS (logiciel hôtelier) après l'accord de l'hôtel — /connect/cloudbeds/callback :
//  - ?ok=1 : cloudbeds-callback a déjà échangé le code (connexion lancée depuis la plateforme) ; le dossier vient de la
//    session du navigateur (mémorisé au départ) → première lecture (cloudbeds-sync, mois par mois), puis retour au dossier ;
//  - ?code=… : connexion lancée depuis la Marketplace Cloudbeds ou le lien direct (pas de dossier connu) ; on choisit le
//    dossier, le code est échangé côté serveur (cloudbeds-connect « finish », 10 minutes, usage unique), puis lecture ;
//  - ?error=… : refus ou annulation.
// Page réservée aux comptes connectés (équipe ou client) : seuls les dossiers ouverts à l'utilisateur sont proposés.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { CLOUDBEDS_CLIENT_KEY as CLIENT_KEY, CLOUDBEDS_RETURN_KEY as RETURN_KEY } from '@/lib/cloudbedsConnect';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { ConnectFrame } from '@/components/layout/ConnectFrame';

type Dossier = { id: string; name: string };
type SyncRes = { ok?: boolean; more?: boolean; months?: string[]; read?: number; property?: string; error?: string };

export default function ConnectCloudbeds() {
  const { isStaff } = useAuth();
  const [err, setErr] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [dossiers, setDossiers] = useState<Dossier[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<{ hotel: string; months: number; back: string } | null>(null);
  const ran = useRef(false);

  const backTo = (clientId: string) => isStaff ? `/admin/clients/${clientId}?tab=sources` : `/client/${clientId}?tab=connexions`;

  // Première lecture : 13 mois, un mois par étape ; chaque appel lit ~100 s au plus et dit s'il reste des mois.
  const firstRead = async (clientId: string, hotel?: string) => {
    const back = sessionStorage.getItem(RETURN_KEY) ?? backTo(clientId);
    sessionStorage.removeItem(RETURN_KEY);
    sessionStorage.removeItem(CLIENT_KEY);
    const months = new Set<string>();
    let name = hotel;
    try {
      let s: SyncRes | null = null;
      for (let pass = 0; pass < 40 && (pass === 0 || s?.more); pass++) {
        s = await invokeFn<SyncRes>('cloudbeds-sync', { client_id: clientId });
        (s?.months ?? []).forEach((m) => months.add(m));
        name = name ?? s?.property;
        if (s?.more) setProgress(`Lecture de l’hôtel… ${months.size} mois lus, ça continue.`);
      }
    } catch (e) { console.warn('première lecture Cloudbeds :', e); } // l'hôtel reste relié ; la lecture de nuit reprendra
    setDone({ hotel: name ?? 'Ton hôtel', months: months.size, back });
  };

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const q = new URLSearchParams(window.location.search);
    const c = q.get('code');
    if (c) {
      // Le code ne reste pas dans l'adresse (historique, partage d'écran) : il est gardé en mémoire de la page.
      window.history.replaceState(null, '', window.location.pathname);
      setCode(c);
      supabase.rpc('client_dossiers' as never).then(({ data }) => setDossiers(((data as unknown as Dossier[] | null) ?? [])));
      return;
    }
    if (q.get('ok') === '1') {
      const saved = sessionStorage.getItem(CLIENT_KEY);
      if (!saved) { setErr('Ton hôtel est relié. Reviens à ton dossier : ses chiffres seront lus cette nuit, ou tout de suite avec « Synchroniser ».'); return; }
      void firstRead(saved);
      return;
    }
    setErr(q.get('error') || 'Connexion annulée : rien n’a été lu. Tu peux la relancer depuis ton dossier.');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const attach = async (d: Dossier) => {
    if (!code) return;
    setBusy(d.id); setErr(null);
    try {
      const r = await invokeFn<{ ok?: boolean; property?: string; error?: string }>('cloudbeds-connect', { action: 'finish', client_id: d.id, code });
      if (!r?.ok) throw new Error(r?.error ?? 'Connexion refusée.');
      setCode(null); setBusy(null);
      await firstRead(d.id, r.property);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setCode(null); setBusy(null); }
  };

  return (
    <ConnectFrame provider="Cloudbeds">
        {!done && !err && !code && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />{progress ?? 'Connexion de ton hôtel et lecture de tes chiffres…'}</p>}
        {code && !busy && (
          <>
            <p className="text-sm text-muted-foreground">Choisis le dossier à relier à cet hôtel Cloudbeds (lecture seule). À faire dans les 10 minutes : passé ce délai, l’accord est à refaire.</p>
            {dossiers === null && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Chargement…</p>}
            {dossiers?.length === 0 && <p className="text-sm">Aucun dossier n’est relié à ton compte. Demande à ton conseiller Daftime de t’inviter.</p>}
            <div className="flex flex-col gap-2">
              {dossiers?.map((d) => (
                <Button key={d.id} variant="outline" className="justify-start" disabled={!!busy} onClick={() => attach(d)}>{d.name}</Button>
              ))}
            </div>
          </>
        )}
        {busy && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Connexion de ton hôtel…</p>}
        {done && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-good">{done.hotel} est connecté.</p>
            <p className="text-sm text-muted-foreground">
              {done.months ? `${done.months} mois de chiffres récupérés.` : 'Les chiffres seront lus dans quelques minutes.'}{' '}
              Ton conseiller s’en sert pour tes prochains rapports.
            </p>
            <Button asChild size="sm"><Link to={done.back}>Revenir au dossier</Link></Button>
          </div>
        )}
        {err && <p role="alert" className="text-sm text-bad">{err}</p>}
        {err && <Button asChild size="sm" variant="outline"><Link to={sessionStorage.getItem(RETURN_KEY) ?? '/'}>Revenir au dossier</Link></Button>}
        <p className="text-xs text-muted-foreground pt-2 border-t">
          Lecture seule des transactions, des encaissements et des chambres de ton hôtel dans Cloudbeds : Daftime ne peut ni réserver, ni facturer, ni rien modifier. Tu peux délier ton hôtel à tout moment depuis ton dossier, ou retirer l’application dans Cloudbeds.{' '}
          <a href="/confidentialite" className="underline">Politique de confidentialité</a>
        </p>
    </ConnectFrame>
  );
}
