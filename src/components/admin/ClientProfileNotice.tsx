// Profil du dossier incomplet ou inhabituel (audit de production, chantier P7, constat C21) : devise ou fuseau horaire
// non choisis, ou différents de ceux du pays. Affiché en tête du cockpit, sur tous les onglets sauf les réglages.
// La devise manquante arrête la lecture du mois et le rapport (rouge) ; le fuseau manquant ne bloque rien (orange) ;
// une devise ou un fuseau inhabituels pour le pays sont seulement dits (bleu).
import { AlertCircle, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { profileIssues, type ProfileIssue } from '@/lib/clientProfile';

const TONE: Record<ProfileIssue['tone'], { box: string; icon: string }> = {
  bad: { box: 'border-[hsl(var(--bad)/0.35)] bg-[hsl(var(--bad)/0.06)]', icon: 'text-[hsl(var(--bad))]' },
  warn: { box: 'border-warn/40 bg-warn/[0.07]', icon: 'text-warn' },
  info: { box: 'border-[hsl(var(--info)/0.3)] bg-[hsl(var(--info)/0.05)]', icon: 'text-[hsl(var(--info))]' },
};

export function ClientProfileNotice({ client, onSettings }: {
  client: { currency?: string | null; timezone?: string | null; location?: string | null } | null | undefined;
  onSettings: () => void;
}) {
  const issues = profileIssues(client);
  if (!issues.length) return null;
  const worst = issues[0].tone;
  const t = TONE[worst];
  const Icon = worst === 'info' ? Info : AlertCircle;
  return (
    <div role={worst === 'bad' ? 'alert' : 'status'} className={`surface ${t.box} p-4 mb-4 flex flex-wrap items-start gap-3`}>
      <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${t.icon}`} />
      <div className="flex-1 min-w-[220px] text-sm space-y-1.5">
        {issues.map((i) => (
          <p key={i.key}><span className="font-medium">{i.title}.</span> <span className="text-muted-foreground">{i.text}</span></p>
        ))}
      </div>
      <Button size="sm" variant="outline" className="shrink-0" onClick={onSettings}>Ouvrir les réglages</Button>
    </div>
  );
}
