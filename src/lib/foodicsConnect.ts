// Départ d'une connexion Foodics (branchement direct, hors Nango) : adresse d'autorisation liée au dossier,
// page de retour mémorisée pour après le passage chez Foodics (/connect/foodics/callback).
import { invokeFn } from '@/lib/genericApi';

export const FOODICS_RETURN_KEY = 'foodics:return';

export async function startFoodicsConnect(clientId: string, returnTo: string) {
  const r = await invokeFn<{ url?: string; error?: string }>('foodics-connect', { action: 'start', client_id: clientId });
  if (!r?.url) throw new Error(r?.error ?? 'Connexion Foodics indisponible.');
  sessionStorage.setItem(FOODICS_RETURN_KEY, returnTo);
  window.location.assign(r.url);
}
