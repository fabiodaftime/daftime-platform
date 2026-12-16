// Provenance de la réservation transmise à cal.com (iframe ET lien plein onglet), pour les trois pages Hong Kong.
//
// Chaque utm_* présent dans l'adresse de la page part sous deux formes :
//   - utm_x=…            cal.com l'enregistre sur la réservation (détail du RDV) ;
//   - metadata[utm_x]=…  cal.com le recopie tel quel dans son webhook : c'est ce que Make lit et passe à
//                        hk-lead-intake, pour rattacher le lead à sa publicité dans /hub-hk → Publicités.
// S'y ajoutent la page (`metadata[origin]`, clés de HK_ORIGIN) et l'accroche de la pub (`?a=`, `metadata[variant]`).
// Même mécanisme que src/landing-restauration/config.ts.
import type { Angle, Cal } from './config';

const FORWARDED_UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term'] as const;
const ORIGIN: Record<Angle, string> = { structure: 'hong-kong', emirats: 'hong-kong-emirats', portugal: 'hong-kong-portugal' };

/** `search` : la partie « ?… » de l'adresse de la page (par défaut celle du navigateur). */
export function withLeadContext(url: string, angle: Angle, search?: string): string {
  try {
    const from = new URLSearchParams(search ?? window.location.search);
    const u = new URL(url);
    u.searchParams.set('metadata[origin]', ORIGIN[angle]);
    const variant = from.get('a')?.trim().slice(0, 8);
    if (variant) u.searchParams.set('metadata[variant]', variant);
    for (const k of FORWARDED_UTM) {
      const v = from.get(k)?.trim().slice(0, 200);
      if (!v) continue;
      u.searchParams.set(k, v);
      u.searchParams.set(`metadata[${k}]`, v);
    }
    const click = from.get('fbclid')?.slice(0, 200);
    if (click) u.searchParams.set('fbclid', click);
    return u.toString();
  } catch {
    // Une adresse qui ne se lit pas ne doit jamais empêcher la prise de rendez-vous.
    return url;
  }
}

/** Les deux URLs cal.com d'un angle, avec la provenance de la page. */
export function calWithParams(cal: Cal, angle: Angle, search?: string): Cal {
  return { url: withLeadContext(cal.url, angle, search), fullUrl: withLeadContext(cal.fullUrl, angle, search) };
}
