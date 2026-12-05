// E-mails écrits par l'équipe : on ouvre la rédaction Gmail (Google Workspace de Daftime) dans un nouvel onglet, plutôt
// qu'un lien mailto: qui lance l'application de messagerie du Mac (Apple Mail), souvent pas configurée.
import { useAuth } from '@/hooks/useAuth';

/** Lien de rédaction Gmail. `account` : adresse du compte Google à utiliser (sinon le compte Google par défaut). */
export function gmailComposeUrl(i: { to: string; subject?: string; body?: string; account?: string | null }): string {
  // encodeURIComponent (espaces en %20) : le corps du message garde ses « + » et ses retours à la ligne.
  const q = [['view', 'cm'], ['fs', '1'], ['to', i.to], ['su', i.subject], ['body', i.body]]
    .filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join('&');
  return `https://mail.google.com/mail/u/${encodeURIComponent(i.account || '0')}/?${q}`;
}

/** Même lien, ouvert avec le compte Google de la personne connectée (ex. fabio@daftime.ae). */
export function useGmailCompose() {
  const { user } = useAuth();
  return (i: { to: string; subject?: string; body?: string }) => gmailComposeUrl({ ...i, account: user?.email ?? null });
}
