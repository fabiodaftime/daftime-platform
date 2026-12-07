// Nouveau mot de passe (lien reçu par e-mail) : même cadre que la page de connexion (visuel v2), tutoiement.
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { ArrowRight, CheckCircle2, Loader2 } from 'lucide-react';
import { z } from 'zod';
import { AuthFrame } from '@/components/layout/AuthFrame';

const passwordSchema = z.string().min(6, 'Le mot de passe doit contenir au moins 6 caractères');

export default function UpdatePassword() {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    // Le lien de l'e-mail ouvre une session de récupération : sans elle, le lien a expiré.
    const checkSession = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        toast({ title: 'Lien expiré', description: 'Ce lien a expiré. Demande un nouveau lien ci-dessous.', variant: 'destructive' });
        navigate('/auth/reset-password');
      }
    };
    checkSession();
  }, [navigate, toast]);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      passwordSchema.parse(newPassword);
    } catch (error) {
      if (error instanceof z.ZodError) {
        toast({ title: 'Erreur de validation', description: error.errors[0].message, variant: 'destructive' });
        return;
      }
    }
    if (newPassword !== confirmPassword) {
      toast({ title: 'Erreur', description: 'Les deux mots de passe ne correspondent pas.', variant: 'destructive' });
      return;
    }

    setIsLoading(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setIsLoading(false);
    if (error) toast({ title: 'Erreur', description: error.message, variant: 'destructive' });
    else setIsSuccess(true);
  };

  if (isSuccess) {
    return (
      <AuthFrame title="Mot de passe modifié" intro="Ton nouveau mot de passe est enregistré.">
        <div className="surface p-5 flex items-start gap-3 text-sm">
          <CheckCircle2 className="w-5 h-5 shrink-0 text-[hsl(var(--good))] mt-0.5" />
          <p>Tu l'utiliseras à ta prochaine connexion.</p>
        </div>
        <Button className="w-full h-11 text-[15px] rounded-xl mt-4 group" onClick={() => navigate('/')}>
          Ouvrir mon espace <ArrowRight className="w-4 h-4 ml-1.5 transition group-hover:translate-x-0.5" />
        </Button>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title="Nouveau mot de passe" intro="Choisis un nouveau mot de passe pour ton compte (6 caractères au moins).">
      <form onSubmit={handleUpdatePassword} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="new-password">Nouveau mot de passe</Label>
          <Input id="new-password" type="password" autoComplete="new-password" placeholder="••••••••" className="h-11 rounded-xl bg-card"
            value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
        </div>
        <div className="space-y-2">
          <Label htmlFor="confirm-password">Confirme le mot de passe</Label>
          <Input id="confirm-password" type="password" autoComplete="new-password" placeholder="••••••••" className="h-11 rounded-xl bg-card"
            value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
        </div>
        <Button type="submit" className="w-full h-11 text-[15px] rounded-xl" disabled={isLoading}>
          {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Enregistrer le mot de passe'}
        </Button>
      </form>
    </AuthFrame>
  );
}
