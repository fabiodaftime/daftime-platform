// Appels de la page publique /analyse/<jeton> à l'edge function prospect-analysis. La page ne parle jamais à la
// base : tout passe par la fonction, qui ne connaît le prospect que par son jeton.
import type { ProspectAdjusted, PublicProspect } from '../../supabase/functions/_shared/prospects';

const FN_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/prospect-analysis`;

export type Reply<T> = ({ ok: true } & T) | { ok: false; error: string; expired?: boolean; status: number };

/** Ouverte par l'équipe depuis l'onglet Prospection (« ?apercu=1 ») : la fonction répond mais n'enregistre rien. */
export const isTeamPreview = (): boolean =>
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('apercu') === '1';

async function call<T>(action: string, token: string, body: Record<string, unknown> = {}): Promise<Reply<T>> {
  if (isTeamPreview()) body = { ...body, apercu: true };
  try {
    const res = await fetch(FN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, token, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      return { ok: false, error: data?.error || 'La page est indisponible pour le moment.', expired: !!data?.expired, status: res.status };
    }
    return { ...data, ok: true };
  } catch {
    return { ok: false, error: 'La page est indisponible pour le moment.', status: 0 };
  }
}

export const analyseApi = {
  info: (token: string) => call<{ preview: boolean; prospect: PublicProspect }>('info', token),
  seen: (token: string) => call<object>('seen', token),
  adjust: (token: string, values: ProspectAdjusted) => call<{ adjusted: ProspectAdjusted }>('adjust', token, { ...values }),
  book: (token: string) => call<object>('book', token),
  callback: (token: string, body: { phone: string; email?: string; moment?: string }) => call<object>('callback', token, body),
  depositStart: (token: string, files: { name: string; size: number; type: string }[]) =>
    call<{ uploads: { name: string; path: string; signedUrl: string; token: string }[] }>('deposit-start', token, { files }),
  depositComplete: (token: string, paths: string[], email?: string) => call<object>('deposit-complete', token, { paths, email }),
  pdf: (token: string, email: string) => call<object>('pdf', token, { email }),
  stop: (token: string) => call<object>('stop', token, { confirm: true }),
};

/** Dépôt d'un fichier sur son adresse signée (même forme d'envoi que la page /depot). */
export function putFile(url: string, file: File, onProgress: (ratio: number) => void): Promise<boolean> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onload = () => resolve(xhr.status >= 200 && xhr.status < 300);
    xhr.onerror = () => resolve(false);
    xhr.onabort = () => resolve(false);
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('', file);
    xhr.send(body);
  });
}

export const DEPOSIT_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'heic', 'csv', 'xls', 'xlsx'];
export const DEPOSIT_MAX_FILES = 5;
export const DEPOSIT_MAX_BYTES = 25 * 1024 * 1024;
