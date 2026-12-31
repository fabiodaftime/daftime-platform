// ═══════════════════════════════════════════════════════════════════════════
//  DAFTIME ADVISORY — landings « e-book » (Meta Ads, campagne restaurateurs)
//
//    /ebook/10-chiffres    Piloter son restaurant : 10 indicateurs à lire ensemble (a remplacé « Les 10 chiffres »)
//    /ebook/tresorerie     Trésorerie : ne plus jamais être surpris à 3 mois
//
//  `?m=ae|hk|pt` (posé dans le lien de chaque pub) adapte l'accroche au marché et présélectionne le pays
//  du formulaire ; les montants d'exemple passent dans la devise locale. Sans paramètre : page générique.
//  `?a=` (voir HookKey) reprend en titre l'accroche de la pub d'où vient le visiteur.
//
//  Le formulaire part vers l'edge function ebook-intake (note du lead, suivi commercial, puis Make :
//  Google Sheet de l'équipe + e-mail avec l'e-book). Les textes sont dans content.ts.
// ═══════════════════════════════════════════════════════════════════════════
import { BOOKINGS } from '@/lib/config';
export { HOST, LEGAL, LINKS } from '@/landing-restauration/config';

export const SITE_URL = 'https://www.daftime-advisory-platform.com';
export const INTAKE_URL = 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/ebook-intake';

export type EbookKey = '10-chiffres' | 'tresorerie';
export type Market = 'ae' | 'hk' | 'pt';
export type Country = Market | 'fr' | 'autre';

/** Clé de l'e-book d'après l'URL (/ebook/tresorerie → tresorerie ; tout le reste → 10-chiffres). */
export function ebookFromPath(pathname = window.location.pathname): EbookKey {
  return /\/ebook\/tresorerie/.test(pathname) ? 'tresorerie' : '10-chiffres';
}
export function marketFromSearch(search = window.location.search): Market | null {
  try {
    const m = new URLSearchParams(search).get('m')?.trim().toLowerCase();
    return m === 'ae' || m === 'hk' || m === 'pt' ? m : null;
  } catch {
    return null;
  }
}

/** Accroche de la pub, reprise en titre de la page (`?a=` dans le lien de la pub) : le visiteur retrouve la
 *  promesse sur laquelle il vient de cliquer. Sans paramètre, ou s'il ne correspond pas à l'e-book : titre du livre. */
export type HookKey = 'menu' | 'salle' | 'chef' | 'fabio' | 'agenda' | 'resolutions' | 'ecran' | 'minutes' | 'recette' | 'samedi' | 'treso';
const HOOK_EBOOK: Record<HookKey, EbookKey> = {
  menu: '10-chiffres', salle: '10-chiffres', chef: '10-chiffres', fabio: '10-chiffres',
  agenda: '10-chiffres', resolutions: '10-chiffres', ecran: '10-chiffres', minutes: '10-chiffres', recette: '10-chiffres', samedi: '10-chiffres',
  treso: 'tresorerie',
};
export function hookFromSearch(ebook: EbookKey, search = window.location.search): HookKey | null {
  try {
    const a = new URLSearchParams(search).get('a')?.trim().toLowerCase() ?? '';
    return Object.prototype.hasOwnProperty.call(HOOK_EBOOK, a) && HOOK_EBOOK[a as HookKey] === ebook ? (a as HookKey) : null;
  } catch {
    return null;
  }
}

/** Le PDF servi après le formulaire (copie dans public/ebooks/). L'ancien « 10 chiffres » y reste : les e-mails déjà
 *  envoyés pointent dessus. */
export const PDF: Record<EbookKey, string> = {
  '10-chiffres': '/ebooks/piloter-son-restaurant-daftime.pdf',
  tresorerie: '/ebooks/tresorerie-3-mois-restaurateur-daftime.pdf',
};

/** Pays proposés dans le formulaire (mêmes clés que la grille de notation, _shared/ebookScore.ts). */
export const COUNTRIES: { key: Country; label: string; dial: string; currency: 'AED' | 'HKD' | 'EUR' }[] = [
  { key: 'ae', label: 'Émirats', dial: '+971', currency: 'AED' },
  { key: 'hk', label: 'Hong Kong', dial: '+852', currency: 'HKD' },
  { key: 'pt', label: 'Portugal', dial: '+351', currency: 'EUR' },
  { key: 'fr', label: 'France', dial: '+33', currency: 'EUR' },
  { key: 'autre', label: 'Autre pays', dial: '+', currency: 'EUR' },
];
export const countryOf = (k: Country) => COUNTRIES.find((c) => c.key === k)!;

/** Ordre de grandeur pour les exemples de la page : 1 € ≈ 4,2 AED ≈ 9 HKD. */
export const FX: Record<'EUR' | 'AED' | 'HKD', number> = { EUR: 1, AED: 4.2, HKD: 9 };

/** Rendez-vous proposé après le téléchargement : même event que les autres landings (30 min). */
export const CAL = { url: BOOKINGS.default.url, fullUrl: BOOKINGS.default.fullUrl };

const FORWARDED_UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term'] as const;

/** Les utm_* de l'arrivée, transmis au formulaire (rattachement du lead à la pub Meta). */
export function utmOf(search = window.location.search): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const q = new URLSearchParams(search);
    for (const k of FORWARDED_UTM) {
      const v = q.get(k)?.trim().slice(0, 120);
      if (v) out[k] = v;
    }
  } catch { /* adresse illisible : rien à transmettre */ }
  return out;
}

/** Lien cal.com avec l'origine du lead (onglet Commercial) et les utm_*. */
export function withLeadContext(url: string, ebook: EbookKey, market: Market | null): string {
  try {
    const u = new URL(url);
    u.searchParams.set('metadata[origin]', `ebook-${ebook}`);
    if (market) u.searchParams.set('metadata[variant]', market);
    for (const [k, v] of Object.entries(utmOf())) {
      u.searchParams.set(k, v);
      u.searchParams.set(`metadata[${k}]`, v);
    }
    return u.toString();
  } catch {
    return url;
  }
}
