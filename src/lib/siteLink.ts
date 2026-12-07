// Le site web du client sert deux fois : au Contexte (ce que le client dit de lui) et à la Personnalisation
// (sa charte graphique). Une seule adresse pour le dossier : donnée d'un côté, elle sert aussi à l'autre.

/** Adresse saisie → URL complète (« www.exemple.com » accepté). Chaîne vide si elle est inutilisable. */
export function fullSiteUrl(raw: string | null | undefined): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.hostname.includes('.') ? u.href : '';
  } catch { return ''; }
}

const host = (raw: string | null | undefined) => {
  const u = fullSiteUrl(raw);
  return u ? new URL(u).hostname.toLowerCase().replace(/^www\./, '') : '';
};

/** Même site : avec ou sans https, www, barre finale ou page précise, c'est la même maison. */
export function sameSite(a: string | null | undefined, b: string | null | undefined): boolean {
  const ha = host(a);
  return !!ha && ha === host(b);
}

export type SiteSide = 'context' | 'brand';
/** Ce qu'on lit de la charte du dossier (clients.brand). */
type Brand = { colors?: { primary?: string } | null; palette?: unknown; site_url?: string | null } | null | undefined;

/** La charte du dossier est-elle déjà posée (déduite d'une source ou réglée à la main) ? */
export const brandIsSet = (brand: Brand): boolean =>
  !!(brand?.colors?.primary || (Array.isArray(brand?.palette) && brand.palette.length));

/**
 * Ce qu'il reste à lancer de l'AUTRE côté quand le site est donné d'un côté. null = rien :
 *  - depuis le Contexte : la charte est déduite du site si le dossier n'en a pas, ou si elle venait d'un autre site.
 *    Une charte réglée à la main ou tirée d'une capture n'est jamais écrasée sans qu'on le demande ;
 *  - depuis la Personnalisation : le site est lu pour le contexte s'il ne l'a pas encore été.
 */
export function siteFollowUp(from: SiteSide, url: string, state: { brand?: Brand; contextSiteUrl?: string | null }): SiteSide | null {
  if (!fullSiteUrl(url)) return null;
  if (from === 'context') {
    const prev = state.brand?.site_url;
    return !brandIsSet(state.brand) || (!!prev && !sameSite(prev, url)) ? 'brand' : null;
  }
  return sameSite(state.contextSiteUrl, url) ? null : 'context';
}
