// Page publique /desinscription?t=<jeton> (phase 73) : le lecteur d'un mail de séquence demande à ne plus en
// recevoir. Un clic de confirmation (un lien ouvert par un antivirus de messagerie ne désinscrit personne), puis
// l'edge function mail-unsubscribe note l'adresse. Rédaction pour le prospect : tutoiement, pas de tiret long.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DaftimeLogo } from '@/components/brand/Logo';
import { useV2Theme } from '@/components/layout/theme';

const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/mail-unsubscribe`;
type Step = 'chargement' | 'confirmer' | 'envoi' | 'fait' | 'invalide';

async function call(body: unknown): Promise<{ ok?: boolean; done?: boolean; essai?: boolean; error?: string; status: number }> {
  const res = await fetch(FN_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { ...(await res.json().catch(() => ({}))), status: res.status };
}

export default function Desinscription() {
  const [params] = useSearchParams();
  const token = params.get('t') ?? '';
  const [step, setStep] = useState<Step>('chargement');
  const [error, setError] = useState<string | null>(null);
  const [essai, setEssai] = useState(false);
  useV2Theme();

  useEffect(() => {
    let alive = true;
    call({ token, action: 'info' })
      .then((r) => { if (!alive) return; setEssai(!!r.essai); setStep(r.ok ? (r.done ? 'fait' : 'confirmer') : 'invalide'); })
      .catch(() => alive && setStep('invalide'));
    return () => { alive = false; };
  }, [token]);

  const confirm = async () => {
    setStep('envoi'); setError(null);
    try {
      const r = essai ? { ok: true, status: 200 } : await call({ token, action: 'unsubscribe' });
      if (r.ok) setStep('fait');
      else { setError(('error' in r && r.error) || 'La désinscription est indisponible pour le moment.'); setStep('confirmer'); }
    } catch {
      setError('La désinscription est indisponible pour le moment. Réponds simplement à notre mail, on s’en occupe.'); setStep('confirmer');
    }
  };

  return (
    <div className="v2 min-h-screen">
      <header className="sur-nuit sticky top-0 z-30 border-b">
        <div className="px-4 sm:px-6 lg:px-8 h-16 flex items-center gap-3">
          <DaftimeLogo className="h-[20px] w-auto shrink-0" />
          <div className="font-medium text-sm md:text-[15px] border-l pl-3 truncate text-foreground/90">Désinscription</div>
        </div>
      </header>
      <main className="px-4 sm:px-6 lg:px-8 pt-6 pb-10"><div className="max-w-xl">
        {step === 'chargement' && <div className="py-20" aria-busy="true" aria-label="Chargement"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>}
        {step === 'invalide' && (
          <div className="surface p-6">
            <h1 className="text-lg font-semibold">Ce lien ne fonctionne pas</h1>
            <p className="mt-1 text-sm text-muted-foreground">Réponds simplement « stop » à notre dernier mail : on te retire de la liste à la main.</p>
          </div>
        )}
        {(step === 'confirmer' || step === 'envoi') && (
          <div className="surface p-6">
            <h1 className="text-lg font-semibold">Ne plus recevoir nos mails ?</h1>
            <p className="mt-1 text-sm text-muted-foreground">Un clic, et on ne t’écrit plus. Tu pourras toujours nous contacter quand tu veux.</p>
            {essai && <p className="mt-2 text-sm text-muted-foreground">Ce lien vient d’un mail d’essai : rien ne sera enregistré.</p>}
            {error && <p className="mt-3 text-sm text-destructive" role="alert">{error}</p>}
            <Button className="mt-4" onClick={confirm} disabled={step === 'envoi'}>
              {step === 'envoi' && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}Me désinscrire
            </Button>
          </div>
        )}
        {step === 'fait' && (
          <div className="surface p-6" role="status">
            <h1 className="text-lg font-semibold">C’est fait</h1>
            <p className="mt-1 text-sm text-muted-foreground">Tu ne recevras plus nos mails. Si c’était une erreur, réponds à l’un d’eux et on te réinscrit.</p>
          </div>
        )}
      </div></main>
    </div>
  );
}
