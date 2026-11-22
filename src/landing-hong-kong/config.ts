// ═══════════════════════════════════════════════════════════════════════════
//  DAFTIME HONG KONG — landings publicitaires (Meta Ads), 3 angles :
//    /hong-kong/emirats   → e-commerçants installés aux Émirats (LLC US, banking)
//    /hong-kong/portugal  → entrepreneurs au Portugal (sortie de liste noire)
//    /hong-kong           → résidents Émirats / France / Portugal (la bonne structure)
//
//  ⚙️  TOUT CE QU'IL Y A À RENSEIGNER AVANT LA MISE EN LIGNE EST DANS CE FICHIER.
//      Les textes sont dans content.ts ; les composants ne contiennent aucune valeur.
// ═══════════════════════════════════════════════════════════════════════════

export type Angle = 'emirats' | 'portugal' | 'structure';

/** Adresse publique (canonical / Open Graph). */
export const SITE_URL = 'https://www.daftime-advisory-platform.com';
export const PAGE_PATH: Record<Angle, string> = {
  emirats: '/hong-kong/emirats',
  portugal: '/hong-kong/portugal',
  structure: '/hong-kong',
};

// ───────────────────────────────────────────────────────────────── Cal.com ──
const CAL_USER = 'fabio-vieira-daftime-advisory';
/**
 * Un event cal.com PAR ANGLE, pour attribuer les RDV à la bonne campagne.
 * Trois events « Intro Call - Daftime Hong Kong … (20min) » créés le 22 nov. 2026
 * par duplication de « Intro Call - Daftime Portugal (20min) » (Google Meet, 20 min).
 */
const CAL_EVENT: Record<Angle, string> = {
  emirats: 'intro-call-daftime-hong-kong-emirats-20min',
  portugal: 'intro-call-daftime-hong-kong-portugal-20min',
  structure: 'intro-call-daftime-hong-kong-20min',
};
export type Cal = { url: string; fullUrl: string };
export const calFor = (angle: Angle): Cal => ({
  url: `https://cal.com/${CAL_USER}/${CAL_EVENT[angle]}?embed=true&theme=light`, // iframe embed thémé
  fullUrl: `https://cal.com/${CAL_USER}/${CAL_EVENT[angle]}`,                    // repli plein onglet (webviews)
});

// ────────────────────────────────────────────────────────────── Meta Pixel ──
// L'ID du pixel n'est PAS ici : le snippet se pose dans index.html, avant React.
// Les événements (Lead, Schedule, ViewContent, faq_open) passent par tracking.ts.

// ───────────────────────────────────────────────────────────────── Tarifs ──
/**
 * Aucun prix n'est annoncé dans les vidéos (« on te fait une proposition
 * tarifaire »). `from` reste donc null : le bloc offre affiche le périmètre du
 * package et renvoie à la proposition. Renseigner un montant ici l'affiche
 * automatiquement dans le bloc offre et dans la FAQ.
 */
export const PRICING = {
  from: null as number | null,
  currency: '$',
  period: '/ an',
  footnote:
    'Le tarif dépend de ta structure et de ton volume d’activité. Il t’est annoncé dans la ' +
    'proposition tarifaire, à l’issue de l’appel. Un seul prestataire pour les deux pays ' +
    'revient moins cher que trois.',
} as const;

// ───────────────────────────────────────────────────────────────── Dates ──
/**
 * Sortie de Hong Kong de la liste noire portugaise (Portaria n.º 150/2004).
 * Confirmé le 22 nov. 2026 : Portaria n.º 292/2025/1 du 5 septembre 2025, en
 * vigueur le 6 septembre 2025, effets au 1er janvier 2026 — Hong Kong,
 * Liechtenstein et Uruguay retirés, aucune juridiction ajoutée.
 * Veille : Proposta de Lei n.º 90/XVII (juillet 2026) pour aligner la liste
 * nationale sur la liste UE ; Hong Kong n'y figure pas, sans effet attendu.
 */
export const BLACKLIST_EXIT = '1er janvier 2026';

// ────────────────────────────────────────────────────────── Interrupteurs ──
export const FLAGS = {
  /** Barre CTA collante en bas d'écran mobile, à partir de 60 % de viewport scrollé. */
  stickyMobileCta: true,
} as const;

// ───────────────────────────────────────────────────────── Implantations ──
export const OFFICES = {
  uae: 'Dubaï',
  pt: 'Lisbonne et région de Porto',
  fr: 'Paris',
  hk: 'Hong Kong',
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
