// Anciens tableaux de bord sur mesure (Prime Circle, Digit, PC Group, Labarile, Skalis, Richissime, Nowmade, CW Partners,
// Bocuse, Nexus, Hotel X, Ampfora) : retirés du site de la plateforme le 7 déc. 2026.
// Leurs chiffres étaient écrits dans le code, et tout code d'une page part dans des fichiers publics que n'importe qui peut
// télécharger, connecté ou non. Aucun client de ces sociétés ne s'était jamais connecté (vérifié en base le 7 déc.).
// Le code reste dans l'historique git ; ces tableaux restent dans l'application historique Lovable.
// Cette page remplace toutes les adresses /dashboard-…/:id et les outils d'équipe de ces tableaux, sans rien charger
// de leurs données.
// Sans session : rien n'est dit de la société, la page invite seulement à se connecter.
import { useEffect, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { ArrowRight, Archive } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { AppLoading } from '@/components/layout/AppLoading';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';

type Linked = { id: string; name: string };

export default function LegacyDashboardRetired({ tool = false }: { tool?: boolean }) {
  const { id } = useParams<{ id: string }>();
  const { user, loading, isStaff } = useAuth();
  const [linked, setLinked] = useState<Linked[] | null>(null);

  // Pour l'équipe : le dossier de la plateforme rattaché à cette ancienne société, s'il existe.
  useEffect(() => {
    if (!isStaff || !id || !/^[0-9a-f-]{36}$/i.test(id)) { setLinked([]); return; }
    let off = false;
    supabase.from('clients' as never).select('id, name').eq('legacy_company_id', id)
      .then(({ data }) => { if (!off) setLinked(((data as unknown as Linked[] | null) ?? [])); });
    return () => { off = true; };
  }, [id, isStaff]);

  if (loading) return <AppLoading nav />;
  if (!user) return <Navigate to="/auth" replace />;

  return (
    <AppShell title={tool ? 'Outil retiré' : 'Tableau de bord retiré'}>
      <div className="max-w-2xl space-y-4 py-2">
        <div className="flex items-start gap-3">
          <Archive className="h-5 w-5 mt-0.5 text-muted-foreground shrink-0" aria-hidden />
          <div className="space-y-2">
            <h1 className="text-lg font-semibold">{tool ? "Cet outil n'est plus disponible ici" : "Ce tableau de bord n'est plus disponible ici"}</h1>
            {isStaff ? (
              <p className="text-sm text-muted-foreground">
                Les anciens tableaux de bord sur mesure et leurs outils (imports PC Group, saisies Digit, diagnostics,
                import Labarile) ont été retirés du site de la plateforme : leurs chiffres étaient écrits dans le code
                des pages, que n'importe qui pouvait télécharger. Ils restent dans l'application historique, et leur code
                dans l'historique du dépôt.
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Ton conseiller Daftime t'envoie désormais tes chiffres dans ton espace. Écris-lui si tu cherches un ancien
                rapport : il te le transmet.
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pl-8">
          {isStaff && (linked ?? []).map((c) => (
            <Button key={c.id} asChild size="sm">
              <Link to={`/admin/clients/${c.id}`}>Ouvrir le dossier {c.name} <ArrowRight className="h-4 w-4 ml-1" /></Link>
            </Button>
          ))}
          <Button asChild size="sm" variant="outline"><Link to="/">Retour à l'accueil</Link></Button>
        </div>
      </div>
    </AppShell>
  );
}
