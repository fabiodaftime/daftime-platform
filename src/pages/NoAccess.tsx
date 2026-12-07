// Compte connecté qui n'est ni de l'équipe ni rattaché à un dossier client (par exemple un ancien accès « société » de
// l'application historique). Avant le 7 déc. 2026, il arrivait sur l'accueil de l'équipe, vide.
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';

export default function NoAccess() {
  const { signOut } = useAuth();
  return (
    <AppShell title="Daftime">
      <div className="max-w-2xl space-y-3 py-2">
        <h1 className="text-lg font-semibold">Ton compte n'est rattaché à aucun dossier</h1>
        <p className="text-sm text-muted-foreground">
          Ton accès n'ouvre aucun espace pour l'instant. Écris à ton équipe Daftime : elle te rattache à ton dossier, et tu retrouves ici ton rapport du mois et tes pièces.
        </p>
        <Button size="sm" variant="outline" onClick={() => signOut()}>Se déconnecter</Button>
      </div>
    </AppShell>
  );
}
