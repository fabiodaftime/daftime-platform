// Départ d'une connexion Finverse (banques de Hong Kong en open banking) : page Finverse Link liée au dossier,
// page de retour mémorisée pour après le passage chez la banque (/connect/finverse/callback).
import { invokeFn } from '@/lib/genericApi';

export const FINVERSE_RETURN_KEY = 'finverse:return';
// Dossier de la connexion en cours : le retour de Finverse (appelant non connecté) ne le transporte plus.
export const FINVERSE_CLIENT_KEY = 'finverse:client';

export async function startFinverseConnect(clientId: string, returnTo: string) {
  const r = await invokeFn<{ url?: string; error?: string }>('finverse-connect', { action: 'start', client_id: clientId });
  if (!r?.url) throw new Error(r?.error ?? 'Connexion Finverse indisponible.');
  sessionStorage.setItem(FINVERSE_RETURN_KEY, returnTo);
  sessionStorage.setItem(FINVERSE_CLIENT_KEY, clientId);
  window.location.assign(r.url);
}
