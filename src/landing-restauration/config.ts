// ═══════════════════════════════════════════════════════════════════════════
//  DAFTIME ADVISORY — landing « restauration » (Meta Ads, pubs hospitality)
//
//    /restauration        une seule page pour les quatre pubs ; `?a=1..4`
//                         change uniquement le titre du hero (voir content.ts).
//    /restauration-en     la même page en anglais, pour les flyers imprimés (voir locale.ts).
//
//  Deux actions, comme dans les vidéos :
//    1. prendre rendez-vous (cal.com, RDV découverte 30 min, pixel inchangé) ;
//    2. envoyer ses documents directement (formulaire + dépôt de fichiers).
//  Et une porte de sortie pour qui n'est prêt à aucune des deux : l'e-book gratuit (page /ebook/…).
//
//  ⚙️  TOUT CE QU'IL Y A À RENSEIGNER AVANT LA MISE EN LIGNE EST DANS CE FICHIER.
//      Les textes sont dans content.ts ; les composants ne contiennent aucune valeur.
// ═══════════════════════════════════════════════════════════════════════════
import { BOOKINGS } from '@/lib/config';
import { LANG } from './locale';

const EN = LANG === 'en';

/** Adresse publique (canonical / Open Graph). */
export const SITE_URL = 'https://www.daftime-advisory-platform.com';
export const PAGE_PATH = EN ? '/restauration-en' : '/restauration';
/**
 * Clé de la page : préfixe des sources Lead / Schedule / faq_open, `page` de l'envoi de documents et
 * `metadata[origin]` du rendez-vous. La version anglaise a SA clé : ses leads se distinguent dans le suivi
 * commercial (« Restauration (EN) »), et Make lui envoie ses propres mails automatiques, en anglais
 * (relances avant rendez-vous et confirmation d'envoi de documents, depuis le 19 déc. 2026).
 */
export const PAGE_KEY = EN ? 'restauration-en' : 'restauration';

// ───────────────────────────────────────────────────────────────── Cal.com ──
/**
 * Page française : même event que les landings dashboard, « Rendez-vous découverte Daftime Advisory (30 min) ».
 * Page anglaise : sa copie en anglais, « Discovery call - Daftime Advisory (30min) ». L'event français force la
 * langue de tout le calendrier (réglage « Interface language » de cal.com), d'où un event à part. Son intitulé
 * doit garder « Daftime Advisory » : le scénario Make des réservations s'en sert pour envoyer le premier mail.
 */
export type Cal = { url: string; fullUrl: string };
const BOOKING_EVENT = EN ? BOOKINGS.en : BOOKINGS.default;
export const CAL: Cal = { url: BOOKING_EVENT.url, fullUrl: BOOKING_EVENT.fullUrl };

/**
 * Ce que la page transmet à cal.com avec la réservation, pour le suivi commercial (onglet Commercial
 * de la plateforme). cal.com recopie les `metadata[...]` tels quels dans son webhook ; Make les passe à
 * l'edge function lead-intake. Le lead sait ainsi qu'il vient de /restauration, de quelle pub (`?a=`,
 * ou la pub statique reconnue par son identifiant)
 * et de quelle campagne (utm_*). Une adresse illisible ne doit jamais empêcher la prise de rendez-vous.
 */
const FORWARDED_UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term'] as const;

/**
 * Pubs statiques de l'ensemble « Restauration Statique » : leur lien ne porte pas forcément de `?a=`,
 * mais Meta y met l'identifiant de la publicité (utm_content). On retrouve ainsi l'accroche du visuel
 * sans rien modifier côté Meta. Une pub dupliquée change d'identifiant : l'ajouter ici, ou mettre
 * `?a=5..8` dans son lien.
 */
export const AD_VARIANTS: Record<string, number> = {
  '120250976502820352': 5, // Ordonnance
  '120250974608510352': 6, // CA mais pas de cash
  '120250976578330352': 7, // Point mort
  '120250976561980352': 8, // Conversation avec client
};

/** Numéro de variante du hero : `?a=N` s'il est là, sinon la pub reconnue par utm_content, sinon 0. */
export function heroVariantOf(search?: string): number {
  try {
    const from = new URLSearchParams(search ?? window.location.search);
    const a = Number(from.get('a'));
    if (Number.isInteger(a) && a >= 1) return a;
    return AD_VARIANTS[from.get('utm_content')?.trim() ?? ''] ?? 0;
  } catch {
    return 0;
  }
}
/**
 * Variantes dont l'arrivée sur téléphone montre l'écran de caisse sous le hero : l'arrivée sans paramètre et la
 * vidéo « Vos chiffres parlent » (?a=2), la seule dont c'est le visuel. Pour les autres pubs il n'a rien à voir
 * avec ce que le visiteur vient de regarder, et il repousse la preuve et les deux options d'un écran entier.
 * Sur ordinateur il reste à droite du texte pour toutes.
 */
export const KPI_ON_PHONE: ReadonlySet<number> = new Set([0, 2]);

/** Extraits du rapport montrés en exemple (content, EXAMPLE). Tailles réelles des fichiers, pour réserver la place. */
export type ExampleKey = 'points' | 'indicateurs' | 'tresorerie';
export const EXAMPLE_IMAGES: Record<ExampleKey, { src: string; width: number; height: number }> = {
  points: { src: '/restauration/exemple-points.webp', width: 816, height: 942 },
  indicateurs: { src: '/restauration/exemple-indicateurs.webp', width: 816, height: 1024 },
  tresorerie: { src: '/restauration/exemple-tresorerie.webp', width: 816, height: 914 },
};

/**
 * Numéro WhatsApp affiché sur la page, au format international sans « + » ni espace (ex. 9715XXXXXXXX).
 * VIDE = aucun lien WhatsApp n'apparaît. Numéro de Fabio, choisi par lui le 22 déc. 2026 (« Le mien »),
 * repris de sa fiche conseiller de la plateforme (table advisors).
 */
export const WHATSAPP_NUMBER = '971585608944';

/** Lien wa.me avec le message prérempli, ou `null` sans numéro. */
export function whatsappUrl(message: string, number: string = WHATSAPP_NUMBER): string | null {
  const digits = number.replace(/[^0-9]/g, '');
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null;
}

export function withLeadContext(url: string, search?: string): string {
  try {
    const from = new URLSearchParams(search ?? window.location.search);
    const u = new URL(url);
    u.searchParams.set('metadata[origin]', PAGE_KEY);
    const fromAd = AD_VARIANTS[from.get('utm_content')?.trim() ?? ''];
    const variant = from.get('a')?.trim().slice(0, 8) || (fromAd ? String(fromAd) : '');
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

// ─────────────────────────────────────────────────────────────── E-book ──
/**
 * Troisième voie, sans engagement (22 déc. 2026) : sur décembre, 82 visites venues des vidéos n'ont donné que
 * 2 clics sur un bouton. Qui n'est prêt ni au rendez-vous ni à l'envoi de documents peut repartir avec l'e-book,
 * et entre ainsi dans la séquence de mails. Le lien mène à la landing e-book existante (formulaire, note du lead,
 * Sheet, mails) : rien n'est collecté ici.
 *
 * L'e-book suit l'accroche de la pub : les deux qui parlent de trésorerie (vidéo « le trou de juillet », statique
 * « du chiffre, mais pas de cash ») mènent à l'e-book trésorerie, toutes les autres à « Piloter son restaurant » (clé 10-chiffres).
 * Les e-books n'existent qu'en français : la version anglaise de la page n'affiche pas cette option (content.en.ts).
 */
export type EbookKey = '10-chiffres' | 'tresorerie';
const TREASURY_VARIANTS = new Set([4, 6]);
export const ebookForVariant = (variant: number): EbookKey => (TREASURY_VARIANTS.has(variant) ? 'tresorerie' : '10-chiffres');
export const EBOOK_COVER: Record<EbookKey, string> = {
  '10-chiffres': '/ebooks/apercus/piloter-p01.webp',
  tresorerie: '/ebooks/apercus/tresorerie-p01.webp',
};
/**
 * Adresse de la landing e-book, avec les utm_* de l'arrivée : le téléchargement reste rattaché à la pub d'où vient
 * le visiteur (utm_content = identifiant Meta de la pub), comme le rendez-vous et l'envoi de documents.
 * `?a=` n'est pas transmis : sur la landing e-book il désigne les accroches des pubs e-book, pas celles d'ici.
 */
export function ebookUrl(ebook: EbookKey, search?: string): string {
  const path = `/ebook/${ebook}`;
  try {
    const from = new URLSearchParams(search ?? window.location.search);
    const to = new URLSearchParams();
    for (const k of FORWARDED_UTM) {
      const v = from.get(k)?.trim().slice(0, 120);
      if (v) to.set(k, v);
    }
    const q = to.toString();
    return q ? `${path}?${q}` : path;
  } catch {
    return path;
  }
}

// ────────────────────────────────────────────────────────────── Meta Pixel ──
// L'ID du pixel n'est PAS ici : le snippet se pose dans restauration/index.html,
// avant React. Les événements passent par src/lib/tracking.ts :
//   Lead      → clic sur un CTA (intention), ET envoi réussi du formulaire documents
//   Schedule  → rendez-vous réellement confirmé dans cal.com
//   ViewContent → 50 % de la page scrollée
//   ebook_option_click (événement personnalisé) → clic vers la landing e-book. Pas un « Lead » : la landing
//   e-book envoie le sien quand le formulaire est validé, on ne compte pas deux fois.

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
  /** Extensions acceptées (minuscules, sans point). xml : le SAF-T, l'export de caisse portugais. */
  extensions: ['pdf', 'xls', 'xlsx', 'xlsm', 'csv', 'txt', 'xml', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'heic', 'webp'],
} as const;

/**
 * Types d'établissement proposés dans le formulaire. Ce sont les VALEURS enregistrées, les mêmes dans les
 * deux langues (l'équipe lit du français, et le secteur du dossier essai s'en déduit) ; la version anglaise
 * n'en traduit que le libellé affiché (KIND_LABELS, content.en.ts).
 */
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
  qualifier: EN ? 'Licence No. 80085' : 'Licence n° 80085',
  address: 'Jumeirah Terrace Building, Office 411, 4th Floor, Dubai',
  country: EN ? 'United Arab Emirates' : 'Émirats arabes unis',
  email: 'fabio@daftime.ae',
} as const;

/** Hébergeur — mention obligatoire. */
export const HOST = `Vercel Inc., 340 S Lemon Ave #4133, Walnut, CA 91789, ${EN ? 'United States' : 'États-Unis'}`;

export const LINKS = {
  mainSite: 'https://www.daftime.ae',
  /** Politique de confidentialité de l'application (route /confidentialite de la plateforme, en français seulement). */
  privacy: '/confidentialite',
} as const;
