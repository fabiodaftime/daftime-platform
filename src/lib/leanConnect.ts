// Banque des Émirats reliée en direct par LEAN (open finance) : fenêtre Lean (Link SDK) ouverte pour un dossier.
// Banque en open finance : le client valide dans l'appli de sa banque, puis revient sur /connect/lean/callback
// (Lean.captureRedirect). Autres banques : la fenêtre se referme et appelle `onDone` directement.
import { invokeFn } from '@/lib/genericApi';

export const LEAN_RETURN_KEY = 'lean:return';
const SDK = 'https://cdn.leantech.me/link/loader/prod/ae/latest/lean-link-loader.min.js';
// Accès demandés : comptes, soldes et mouvements (pas l'identité ni les paiements).
const PERMISSIONS = ['accounts', 'balance', 'transactions'];

export type LeanResult = { status?: 'SUCCESS' | 'CANCELLED' | 'ERROR' | string; message?: string; secondary_status?: string; exit_point?: string };
type LeanSdk = {
  connect(o: Record<string, unknown>): void;
  reconnect(o: Record<string, unknown>): void;
  captureRedirect(o: Record<string, unknown>): void;
};
declare global { interface Window { Lean?: LeanSdk } }

let loading: Promise<LeanSdk> | null = null;
export function loadLeanSdk(): Promise<LeanSdk> {
  if (window.Lean) return Promise.resolve(window.Lean);
  loading ??= new Promise<LeanSdk>((ok, ko) => {
    const s = document.createElement('script');
    s.src = SDK; s.async = true;
    s.onload = () => (window.Lean ? ok(window.Lean) : ko(new Error('Fenêtre Lean indisponible.')));
    s.onerror = () => { loading = null; ko(new Error('Fenêtre Lean injoignable (connexion ou bloqueur de publicités).')); };
    document.head.appendChild(s);
  });
  return loading;
}

type Start = { app_token: string; customer_id: string; access_token: string; sandbox: boolean; success_redirect_url: string; fail_redirect_url: string; error?: string };

// Connexion d'une nouvelle banque, ou reconnexion d'une banque qui la demande (reconnectId).
export async function startLeanConnect(clientId: string, returnTo: string, onDone: (r: LeanResult) => void, reconnectId?: string | null) {
  const r = await invokeFn<Start>('lean-connect', { action: 'start', client_id: clientId });
  if (!r?.access_token) throw new Error(r?.error ?? 'Connexion Lean indisponible.');
  const lean = await loadLeanSdk();
  sessionStorage.setItem(LEAN_RETURN_KEY, returnTo);
  const common = { app_token: r.app_token, access_token: r.access_token, sandbox: r.sandbox, callback: onDone };
  if (reconnectId) lean.reconnect({ ...common, reconnect_id: reconnectId });
  else lean.connect({ ...common, customer_id: r.customer_id, permissions: PERMISSIONS, language: 'en',
    success_redirect_url: r.success_redirect_url, fail_redirect_url: r.fail_redirect_url });
}
