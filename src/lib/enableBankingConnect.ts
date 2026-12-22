// Départ d'une connexion Enable Banking (banques du Portugal) : liste des banques, page de la banque choisie, page de
// retour mémorisée pour après le passage chez la banque (/connect/enablebanking/callback).
import { invokeFn } from '@/lib/genericApi';

export const ENABLEBANKING_RETURN_KEY = 'enablebanking:return';
export type PtBank = { name: string; days: number; beta: boolean };

export async function listPtBanks(clientId: string): Promise<PtBank[]> {
  const r = await invokeFn<{ banks?: PtBank[]; error?: string }>('enablebanking-connect', { action: 'banks', client_id: clientId });
  if (!r?.banks) throw new Error(r?.error ?? 'Liste des banques indisponible.');
  return r.banks;
}

export async function startEnableBankingConnect(clientId: string, bank: string, returnTo: string) {
  const r = await invokeFn<{ url?: string; error?: string }>('enablebanking-connect', { action: 'start', client_id: clientId, bank });
  if (!r?.url) throw new Error(r?.error ?? 'Connexion à la banque indisponible.');
  sessionStorage.setItem(ENABLEBANKING_RETURN_KEY, returnTo);
  window.location.assign(r.url);
}
