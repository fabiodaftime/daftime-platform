// Paramètres de campagne transmis à cal.com (iframe ET lien plein onglet) :
// cal.com enregistre les utm_* sur la réservation, on retrouve la pub dans le
// détail du RDV et dans Commercial → Publicités (leads rattachés par utm_*).
// Même mécanisme que src/landing-consultation/params.ts.
import type { Cal } from './config';

const FORWARDED_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid'] as const;

export function withForwardParams(url: string): string {
  try {
    const sp = new URLSearchParams(window.location.search);
    const u = new URL(url);
    for (const k of FORWARDED_PARAMS) {
      const v = sp.get(k);
      if (v) u.searchParams.set(k, v.slice(0, 200));
    }
    return u.toString();
  } catch {
    return url;
  }
}

/** Les deux URLs cal.com d'un angle, avec les paramètres de campagne de la page. */
export function calWithParams(cal: Cal): Cal {
  return { url: withForwardParams(cal.url), fullUrl: withForwardParams(cal.fullUrl) };
}
