// ═══════════════════════════════════════════════════════════════════════════
//  DAFTIME ADVISORY — landing « restauration » (Meta Ads, pubs hospitality)
//
//    /restauration        une seule page pour les quatre pubs ; `?a=1..4`
//                         change uniquement le titre du hero (voir content.ts).
//
//  Deux actions, comme dans les vidéos :
//    1. prendre rendez-vous (cal.com, RDV découverte 30 min, pixel inchangé) ;
//    2. envoyer ses documents directement (formulaire + dépôt de fichiers).
//
//  ⚙️  TOUT CE QU'IL Y A À RENSEIGNER AVANT LA MISE EN LIGNE EST DANS CE FICHIER.
//      Les textes sont dans content.ts ; les composants ne contiennent aucune valeur.
// ═══════════════════════════════════════════════════════════════════════════
import { BOOKINGS } from '@/lib/config';

/** Adresse publique (canonical / Open Graph). */
export const SITE_URL = 'https://www.daftime-advisory-platform.com';
export const PAGE_PATH = '/restauration';
/** Clé de tracking : préfixe des sources Lead / Schedule / faq_open. */
export const PAGE_KEY = 'restauration';

// ───────────────────────────────────────────────────────────────── Cal.com ──
/**
 * Même event que les landings dashboard : « Rendez-vous découverte Daftime
 * Advisory (30 min) ». Rien à créer côté cal.com.
 */
export type Cal = { url: string; fullUrl: string };
export const CAL: Cal = { url: BOOKINGS.default.url, fullUrl: BOOKINGS.default.fullUrl };

/**
 * Ce que la page transmet à cal.com avec la réservation, pour le suivi commercial (onglet Commercial
 * de la plateforme). cal.com recopie les `metadata[...]` tels quels dans son webhook ; Make les passe à
 * l'edge function lead-intake. Le lead sait ainsi qu'il vient de /restauration, de quelle pub (`?a=`)
 * et de quelle campagne (utm_*). Une adresse illisible ne doit jamais empêcher la prise de rendez-vous.
 */
const FORWARDED_UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term'] as const;
export function withLeadContext(url: string, search?: string): string {
  try {
    const from = new URLSearchParams(search ?? window.location.search);
    const u = new URL(url);
    u.searchParams.set('metadata[origin]', PAGE_KEY);
    const variant = from.get('a')?.trim().slice(0, 8);
    if (variant) u.searchParams.set('metadata[variant]', variant);
    for (const k of FORWARDED_UTM) {
      const v = from.get(k)?.trim().slice(0, 200);
      if (!v) continue;
      u.searchParams.set(k, v);
      u.searchParams.set(`metadata[${k}]`, v);
    }
    return u.toString();
  } catch {
    return url;
  }
}

// ────────────────────────────────────────────────────────────── Meta Pixel ──
// L'ID du pixel n'est PAS ici : le snippet se pose dans restauration/index.html,
// avant React. Les événements passent par src/lib/tracking.ts :
//   Lead      → clic sur un CTA (intention), ET envoi réussi du formulaire documents
//   Schedule  → rendez-vous réellement confirmé dans cal.com
//   ViewContent → 50 % de la page scrollée

// ──────────────────────────────────────────────────── Envoi de documents ──
/**
 * Edge function publique (sans session) qui enregistre la demande et délivre
 * une adresse de dépôt signée par fichier. Les fichiers partent directement du
 * navigateur vers un espace de stockage PRIVÉ (bucket `prospect-uploads`).
 * Voir supabase/functions/prospect-intake et la migration phase46.
 */
export const INTAKE_URL = 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/prospect-intake';

/** Limites affichées au visiteur et revérifiées côté serveur (garder alignées avec la fonction). */
export const UPLOAD = {
  maxFiles: 10,
  maxFileMb: 25,
  /** Extensions acceptées (minuscules, sans point). */
  extensions: ['pdf', 'xls', 'xlsx', 'xlsm', 'csv', 'txt', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'heic', 'webp'],
} as const;

/** Types d'établissement proposés dans le formulaire. */
export const KINDS = [
  'Restaurant',
  'Café / coffee shop',
  'Bar / lounge',
  'Hôtel',
  'Dark kitchen / livraison',
  'Groupe multi-sites',
  'Autre',
] as const;

// ────────────────────────────────────────────────────────── Interrupteurs ──
export const FLAGS = {
  /** Barre collante en bas d’écran mobile (les deux actions), dès que les boutons du hero sortent de l’écran. */
  stickyMobileCta: true,
} as const;

// ─────────────────────────────────────────────────────────────── Mentions ──
/** Éditeur de la page et responsable du traitement — identique à /mentions-legales. */
export const LEGAL = {
  name: 'Daftime Advisory - FZCO',
  qualifier: 'Licence n° 80085',
  address: 'Jumeirah Terrace Building, Office 411, 4th Floor, Dubai',
  country: 'Émirats arabes unis',
  email: 'fabio@daftime.ae',
} as const;

/** Hébergeur — mention obligatoire. */
export const HOST = 'Vercel Inc., 340 S Lemon Ave #4133, Walnut, CA 91789, États-Unis';

export const LINKS = {
  mainSite: 'https://www.daftime.ae',
  /** Politique de confidentialité de l'application (route /confidentialite de la plateforme). */
  privacy: '/confidentialite',
} as const;
