// Départ d'une connexion Airwallex (OAuth du programme partenaire, hors Nango) : adresse d'autorisation liée au
// dossier, page de retour mémorisée pour après le passage chez Airwallex (/connect/airwallex/callback).
import { invokeFn } from '@/lib/genericApi';

export const AIRWALLEX_RETURN_KEY = 'airwallex:return';

export async function startAirwallexConnect(clientId: string, returnTo: string) {
  const r = await invokeFn<{ url?: string; error?: string }>('airwallex-connect', { action: 'start', client_id: clientId });
  if (!r?.url) throw new Error(r?.error ?? 'Connexion Airwallex indisponible.');
  sessionStorage.setItem(AIRWALLEX_RETURN_KEY, returnTo);
  window.location.assign(r.url);
}
