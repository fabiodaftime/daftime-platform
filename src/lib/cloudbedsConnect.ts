// Départ d'une connexion Cloudbeds (logiciel hôtelier, branchement direct hors Nango) : page d'accord Cloudbeds liée au
// dossier, page de retour et dossier mémorisés pour après le passage chez Cloudbeds (/connect/cloudbeds/callback).
import { invokeFn } from '@/lib/genericApi';

export const CLOUDBEDS_RETURN_KEY = 'cloudbeds:return';
// Dossier de la connexion en cours : le retour de Cloudbeds (navigateur sans session) ne le transporte pas.
export const CLOUDBEDS_CLIENT_KEY = 'cloudbeds:client';

export async function startCloudbedsConnect(clientId: string, returnTo: string) {
  const r = await invokeFn<{ url?: string; error?: string }>('cloudbeds-connect', { action: 'start', client_id: clientId });
  if (!r?.url) throw new Error(r?.error ?? 'Connexion Cloudbeds indisponible.');
  sessionStorage.setItem(CLOUDBEDS_RETURN_KEY, returnTo);
  sessionStorage.setItem(CLOUDBEDS_CLIENT_KEY, clientId);
  window.location.assign(r.url);
}
