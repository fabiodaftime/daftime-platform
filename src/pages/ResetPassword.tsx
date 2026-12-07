// Mot de passe oublié : même cadre que la page de connexion (visuel v2), tutoiement.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { ArrowLeft, Loader2, Mail } from 'lucide-react';
import { z } from 'zod';
import { AuthFrame } from '@/components/layout/AuthFrame';

const emailSchema = z.string().email('Email invalide');

export default function ResetPassword() {
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const { toast } = useToast();

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      emailSchema.parse(email);
    } catch (error) {
      if (error instanceof z.ZodError) {
        toast({ title: 'Erreur de validation', description: error.errors[0].message, variant: 'destructive' });
        return;
      }
    }

    setIsLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/update-password`,
    });
    setIsLoading(false);

    if (error) toast({ title: 'Erreur', description: error.message, variant: 'destructive' });
    else setEmailSent(true);
  };

  const back = (
    <Button asChild variant="ghost" className="w-full h-11 rounded-xl">
      <Link to="/auth"><ArrowLeft className="h-4 w-4 mr-2" /> Retour à la connexion</Link>
    </Button>
  );

  if (emailSent) {
    return (
      <AuthFrame title="Regarde tes e-mails" intro={<>On vient d'envoyer un lien de réinitialisation à <strong className="text-foreground">{email}</strong>.</>}>
        <div className="surface p-5 flex items-start gap-3 text-sm">
          <Mail className="w-5 h-5 shrink-0 text-primary mt-0.5" />
          <p>Clique sur le lien de l'e-mail pour choisir un nouveau mot de passe. Il reste valable une heure. Rien reçu ? Regarde dans les indésirables.</p>
        </div>
        <div className="mt-4">{back}</div>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title="Mot de passe oublié" intro="Indique ton e-mail : tu recevras un lien pour choisir un nouveau mot de passe.">
      <form onSubmit={handleResetPassword} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" placeholder="toi@tonshop.com" className="h-11 rounded-xl bg-card"
            value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <Button type="submit" className="w-full h-11 text-[15px] rounded-xl" disabled={isLoading}>
          {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Recevoir le lien'}
        </Button>
        {back}
      </form>
    </AuthFrame>
  );
}
