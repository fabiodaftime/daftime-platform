// Textes des landings e-books. Séparés des composants pour être relus et modifiés sans toucher au code.
//
// REGISTRE : « tu » (règle Daftime pour tout texte vu par un prospect), même si les e-books sont au « vous ».
// RIEN D'INVENTÉ : chiffres et exemples repris des e-books (restaurant exemple de 60 places), montants convertis
// en ordre de grandeur (1 € ≈ 4,2 AED ≈ 9 HKD). Pas de nombre de clients, pas de témoignage, pas de logo.
// Aucun tiret cadratin dans les textes affichés.
import type { Country, EbookKey, HookKey, Market } from './config';

type Money = { EUR: string; AED: string; HKD: string };

export type MenuLine = { name: string; target: string };
export type EbookContent = {
  docTitle: string;
  label: string;                 // court, pour les boutons et l'en-tête
  title: [string, string];       // deux temps : le second prend la couleur d’accent (jamais d’italique)
  subtitle: string;
  bullets: string[];
  meta: string;                  // PDF · pages · lecture
  cover: string;
  quote: { text: string; after: string };
  stats: { value: string | Money; label: string }[];
  previews: { src: string; caption: string }[];
  /** Bloc central : la carte « menu du lundi » (10 chiffres) ou les 12 pièges (trésorerie). */
  inside: { eyebrow: string; title: string; intro: string };
  menu?: { section: string; lines: MenuLine[] }[];
  traps?: string[];
  forecast?: { intro: Money; low: Money; note: Money };
  cta: string;
  other: { key: EbookKey; label: string; pitch: string };
};

const CTA = 'Recevoir l’e-book gratuit';

export const EBOOKS: Record<EbookKey, EbookContent> = {
  '10-chiffres': {
    docTitle: 'Les 10 chiffres qu’un restaurateur doit regarder chaque semaine · E-book gratuit Daftime',
    label: 'Les 10 chiffres',
    title: ['Les 10 chiffres qu’un restaurateur doit regarder', 'chaque semaine.'],
    subtitle:
      'Formules, bons niveaux, exemples chiffrés et quoi faire lundi s’ils dérapent. ' +
      '20 minutes de lecture pour reprendre la main sur ta marge.',
    bullets: [
      'Food cost, beverage cost, coût du personnel, prime cost : les bons niveaux',
      'Le seuil de rentabilité en couverts par jour, à afficher en cuisine',
      'Le rituel du lundi en 30 minutes, tel qu’on le pratique avec nos clients',
    ],
    meta: 'PDF · 16 pages · 20 min de lecture',
    cover: '/ebooks/apercus/10-chiffres-p01.webp',
    quote: {
      text: '« On a du monde tous les soirs, mais il ne reste rien à la fin du mois. »',
      after: 'Si cette phrase te parle, le problème n’est presque jamais le manque de clients. Il se cache dans quelques chiffres que personne ne regarde assez souvent.',
    },
    stats: [
      { value: '60 %', label: 'du chiffre d’affaires part en matières et en personnel' },
      { value: { EUR: '6 700 €', AED: '28 000 AED', HKD: '60 000 HKD' }, label: 'perdus par an pour 1 point de food cost en trop (restaurant de 60 places)' },
      { value: '2 à 4 mois', label: 'de retard des comptes annuels : trop tard pour corriger' },
    ],
    previews: [
      { src: '/ebooks/apercus/10-chiffres-p03.webp', caption: 'Les 10 chiffres en un coup d’œil' },
      { src: '/ebooks/apercus/10-chiffres-p06.webp', caption: 'Chaque chiffre : formule, repère, cas réel, actions' },
      { src: '/ebooks/apercus/10-chiffres-p14.webp', caption: 'Le rituel du lundi et les trois zones de décision' },
    ],
    inside: {
      eyebrow: 'Au menu',
      title: 'Les 10 chiffres de la semaine',
      intro: 'Servis avec leur formule, le bon niveau et quoi faire s’ils dérapent. Tous les exemples suivent le même restaurant de 60 places.',
    },
    menu: [
      { section: 'Entrées', lines: [{ name: 'Couverts', target: '≥ N-1' }, { name: 'Ticket moyen', target: '≥ inflation' }] },
      {
        section: 'Plats',
        lines: [
          { name: 'Food cost', target: '28-32 %' },
          { name: 'Beverage cost', target: '< 28 %' },
          { name: 'Coût du personnel', target: '25-35 %' },
          { name: 'Prime cost', target: '< 65 %' },
        ],
      },
      {
        section: 'Desserts',
        lines: [
          { name: 'CA par heure travaillée', target: 'par créneau' },
          { name: 'Seuil de rentabilité', target: 'marge > 15 %' },
          { name: 'Marge par canal', target: 'connue' },
          { name: 'Jours de trésorerie', target: '≥ 30 j' },
        ],
      },
    ],
    cta: CTA,
    other: { key: 'tresorerie', label: 'Trésorerie : ne plus jamais être surpris à 3 mois', pitch: 'La méthode des 13 semaines et les 12 pièges de trésorerie en restauration.' },
  },

  tresorerie: {
    docTitle: 'Trésorerie : ne plus jamais être surpris à 3 mois · E-book gratuit Daftime',
    label: 'Trésorerie à 3 mois',
    title: ['Trésorerie : ne plus jamais être surpris', 'à 3 mois.'],
    subtitle:
      'La méthode de prévision à 13 semaines et les 12 pièges de trésorerie les plus fréquents en restauration, ' +
      'avec pour chacun comment le résoudre. 25 minutes de lecture.',
    bullets: [
      'Ta prévision à 13 semaines en 5 étapes, avec une simple feuille de calcul',
      'Les 12 pièges : taxes, primes, basse saison, fournisseurs, stock, travaux…',
      'Le plan d’action si ta prévision passe sous zéro, du levier le plus rapide au plus lent',
    ],
    meta: 'PDF · 21 pages · 25 min de lecture',
    cover: '/ebooks/apercus/tresorerie-p01.webp',
    quote: {
      text: '« Je ne savais pas que février serait aussi serré. »',
      after: 'Presque tous les problèmes de trésorerie d’un restaurant sont prévisibles. Ils se voient trois mois à l’avance, à condition de regarder.',
    },
    stats: [
      { value: '59 %', label: 'du solde du restaurant exemple est déjà dû (taxes, charges, primes)' },
      { value: '4 sem.', label: 'd’écart entre l’encaissement client et le paiement fournisseur' },
      { value: '13 sem.', label: 'l’horizon pour voir venir et agir à temps' },
    ],
    previews: [
      { src: '/ebooks/apercus/tresorerie-p05.webp', caption: 'Le cas fil rouge : 38 000 € en banque, 200 € en février' },
      { src: '/ebooks/apercus/tresorerie-p07.webp', caption: 'Chaque piège : le signal d’alerte et comment le résoudre' },
      { src: '/ebooks/apercus/tresorerie-p18.webp', caption: 'Le plan d’action si la prévision passe sous zéro' },
    ],
    inside: {
      eyebrow: 'Au programme',
      title: 'Les 12 pièges qui vident une trésorerie',
      intro: 'Pour chacun : le signal d’alerte, sa ligne dans ta prévision à 13 semaines, et comment le résoudre.',
    },
    traps: [
      'Rentable, mais sans cash',
      'L’argent qui n’est pas à toi',
      'La basse saison qui arrive trop vite',
      'Le décalage des fournisseurs',
      'Les mois à double salaire',
      'Les grosses échéances oubliées',
      'Les encaissements qui traînent',
      'Le stock qui dort',
      'La panne ou les travaux qui tombent mal',
      'L’emprunt et le découvert qui étouffent',
      'La rémunération prise au fil de l’eau',
      'La croissance qui mange le cash',
    ],
    forecast: {
      intro: {
        EUR: 'Le restaurant exemple a 38 000 € en banque début décembre. Les fêtes s’annoncent bien. Voici ce que montre sa prévision.',
        AED: 'Le restaurant exemple a environ 160 000 AED en banque début décembre. Les fêtes s’annoncent bien. Voici ce que montre sa prévision.',
        HKD: 'Le restaurant exemple a environ 340 000 HKD en banque début décembre. Les fêtes s’annoncent bien. Voici ce que montre sa prévision.',
      },
      low: { EUR: '200 €', AED: '800 AED', HKD: '1 800 HKD' },
      note: {
        EUR: 'Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent la TVA des fêtes et les factures différées.',
        AED: 'Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent la TVA du trimestre, le loyer et les factures différées.',
        HKD: 'Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent le double salaire, l’impôt provisionnel et les factures différées.',
      },
    },
    cta: CTA,
    other: { key: '10-chiffres', label: 'Les 10 chiffres qu’un restaurateur doit regarder chaque semaine', pitch: 'Food cost, prime cost, seuil de rentabilité : les repères du lundi.' },
  },
};

/** Accroches des pubs (visuels v2), reprises mot pour mot en titre de page quand le lien porte `?a=`.
 *  Deux temps comme le titre du livre : le second prend la couleur d'accent. Trésorerie : une accroche par marché. */
type Hook = { title: [string, string]; signature?: string };
const HOOKS: Record<Exclude<HookKey, 'treso'>, Hook> = {
  menu: { title: ['Un café, 20 minutes.', 'Tes 10 chiffres en main.'] },
  salle: { title: ['Salle pleine.', 'Et ta marge ?'] },
  chef: { title: ['Tu gères le coup de feu.', 'Qui gère ta marge ?'] },
  fabio: { title: ['Les 10 chiffres que je regarde', 'en premier dans un restaurant.'], signature: 'Fabio · Daftime Advisory' },
};
const HOOKS_TRESO: Record<Market, Hook> = {
  pt: { title: ['14 salaires par an.', 'Ta trésorerie est prête ?'] },
  ae: { title: ['Loyer en chèques, TVA, visas.', 'La même semaine ?'] },
  hk: { title: ['Double salaire, loyer, impôt.', 'Ta trésorerie tient ?'] },
};
export function hookOf(key: HookKey | null, market: Market | null): Hook | null {
  if (!key) return null;
  if (key === 'treso') return market ? HOOKS_TRESO[market] : null;
  return HOOKS[key];
}
/** Sous une accroche de pub : la phrase qui dit que la réponse est dans l'e-book. */
export const HOOK_INTRO: Record<EbookKey, string> = {
  '10-chiffres': 'La réponse tient dans un e-book gratuit : les 10 chiffres à regarder chaque semaine, leur bon niveau et quoi faire lundi s’ils dérapent.',
  tresorerie: 'La réponse tient dans un e-book gratuit : la prévision à 13 semaines et les 12 pièges de trésorerie, avec comment les résoudre.',
};

/** Un visage près du formulaire. Rien d'inventé : la phrase reprend le texte de pub validé par Fabio (10 chiffres)
 *  et la présentation du cabinet (trésorerie). */
export const PROOF = {
  photo: '/ebooks/fabio-evenement.jpg', // en conférence, micro en main : la même que la carte de contact de la newsletter Portugal
  name: 'Fabio · Daftime Advisory',
  quote: {
    '10-chiffres': 'Quand j’ouvre les comptes d’un restaurant, je regarde toujours ces 10 chiffres en premier.',
    tresorerie: 'La prévision à 13 semaines, c’est la méthode qu’on applique avec nos clients restaurateurs.',
  } as Record<EbookKey, string>,
};

/** Accroche du marché (au-dessus du titre) et phrase locale sous les puces. */
export const MARKETS: Record<Market | 'default', { eyebrow: string; local: Record<EbookKey, string> }> = {
  default: {
    eyebrow: 'E-book gratuit · Restaurateurs',
    local: {
      '10-chiffres': 'Écrit par un cabinet d’expertise comptable qui pilote des restaurants à Dubaï, Hong Kong, Lisbonne et Paris.',
      tresorerie: 'Les montants sont en euros pour l’illustration : la méthode est la même dans toutes les devises.',
    },
  },
  ae: {
    eyebrow: 'Restaurateurs à Dubaï et aux Émirats',
    local: {
      '10-chiffres': 'Exemples convertis en dirhams : 1 point de food cost en trop, c’est environ 28 000 AED par an pour un restaurant de 60 places.',
      tresorerie: 'À Dubaï, le loyer part en quelques chèques, la TVA tombe chaque trimestre et l’été vide les salles : la prévision à 13 semaines met chaque échéance face à ton solde.',
    },
  },
  hk: {
    eyebrow: 'Restaurateurs à Hong Kong',
    local: {
      '10-chiffres': 'Avec les loyers de Hong Kong, le seuil de rentabilité en couverts par jour n’est pas une option. Exemples convertis en HKD.',
      tresorerie: 'Double salaire du Nouvel An chinois, loyer, impôt provisionnel, mois creux : à Hong Kong aussi, tout se voit trois mois à l’avance.',
    },
  },
  pt: {
    eyebrow: 'Restaurateurs à Lisbonne, Porto et au Portugal',
    local: {
      '10-chiffres': 'Les repères de l’e-book s’appliquent tels quels au Portugal, exemples en euros.',
      tresorerie: 'Au Portugal, 14 salaires par an : le subsídio de férias et le subsídio de Natal se préparent des mois à l’avance, comme l’IVA.',
    },
  },
};

/** Libellés du formulaire. Les clés des réponses sont celles de la grille de notation (_shared/ebookScore.ts). */
export const FORM = {
  step1Title: 'Reçois l’e-book gratuitement',
  step1Hint: 'Tu le télécharges tout de suite, et on te l’envoie aussi par e-mail.',
  firstName: 'Prénom',
  email: 'E-mail',
  country: 'Ton restaurant est…',
  countryKnown: 'Pays du restaurant :',
  countryChange: 'Changer',
  next: 'Recevoir l’e-book',
  trust: 'Gratuit · Aucun spam · Données jamais revendues',
  step2Title: 'Dernière étape, 10 secondes',
  step2Hint: 'Pour qu’on sache à qui on parle (et pour t’envoyer les repères adaptés à ton restaurant).',
  company: 'Nom de ton restaurant',
  companyOptional: 'facultatif',
  role: 'Tu es…',
  sites: 'Combien d’établissements ?',
  revenue: 'Chiffre d’affaires mensuel HT',
  recontactTitle: 'Veux-tu qu’un expert Daftime regarde tes chiffres avec toi ?',
  recontactHint: '30 minutes offertes, en visio, en français. Tu repars avec tes priorités.',
  phone: 'Ton WhatsApp (ou téléphone)',
  submit: 'Télécharger l’e-book',
  back: 'Retour',
  consent: 'En téléchargeant, tu acceptes de recevoir l’e-book et nos conseils par e-mail, et qu’un expert Daftime te contacte sur WhatsApp ou par téléphone. Tes réponses restent chez Daftime, voir notre politique de',
  roles: [
    { key: 'proprietaire', label: 'Propriétaire ou associé' },
    { key: 'gerant', label: 'Gérant ou directeur' },
    { key: 'finance', label: 'Finance ou compta' },
    { key: 'autre', label: 'Autre' },
  ],
  sitesOptions: [
    { key: '1', label: '1' },
    { key: '2-3', label: '2 ou 3' },
    { key: '4+', label: '4 ou plus' },
    { key: 'projet', label: 'En projet' },
  ],
  revenueBands: {
    EUR: ['Moins de 30 k€', '30 à 80 k€', '80 à 200 k€', 'Plus de 200 k€'],
    AED: ['Moins de 120 k AED', '120 à 350 k AED', '350 à 850 k AED', 'Plus de 850 k AED'],
    HKD: ['Moins de 250 k HKD', '250 à 700 k HKD', '0,7 à 1,8 M HKD', 'Plus de 1,8 M HKD'],
  },
  revenueNsp: 'Je préfère ne pas le dire',
  recontact: [
    { key: 'semaine', label: 'Oui, cette semaine' },
    { key: 'plus_tard', label: 'Oui, plus tard' },
    { key: 'non', label: 'Non merci, juste l’e-book' },
  ],
  errors: {
    firstName: 'Indique ton prénom.',
    email: 'Cet e-mail ne semble pas valide.',
    country: 'Choisis le pays de ton restaurant.',
    answers: 'Réponds aux questions, ça prend 10 secondes.',
    phone: 'Indique ton numéro WhatsApp ou téléphone, avec l’indicatif du pays.',
    generic: 'Le téléchargement n’a pas abouti. Réessaie dans une minute.',
  },
} as const;

export const SUCCESS = {
  title: (firstName: string) => `C’est parti, ${firstName} !`,
  ready: 'Ton e-book est prêt. Le téléchargement démarre tout seul, sinon :',
  download: 'Télécharger le PDF',
  email: 'On te l’a aussi envoyé par e-mail (pense à regarder tes spams si tu ne le vois pas).',
  callSoon: 'Clément, de l’équipe Daftime, t’écrit sur WhatsApp dans les 24 heures ouvrées pour caler vos 30 minutes.',
  callLater: 'Bien noté : on te recontacte plus tard, sans insister.',
  pickSlot: 'Tu préfères choisir ton créneau tout de suite ?',
  pickSlotHint: '30 minutes en visio avec un expert Daftime. Tu repars avec tes chiffres clés et tes 3 priorités.',
  otherTitle: 'Tu veux aussi l’autre e-book ?',
  otherCta: 'Oui, envoie-le moi',
  otherDone: 'C’est envoyé. Télécharger :',
};

export const FAQ: { q: string; a: string }[] = [
  { q: 'C’est vraiment gratuit ?', a: 'Oui. Tu télécharges le PDF tout de suite, sans carte bancaire ni engagement. On te propose ensuite un échange de 30 minutes, seulement si tu le souhaites.' },
  { q: 'Mon restaurant est à Dubaï, Hong Kong ou Lisbonne : ça s’applique ?', a: 'Oui. Les repères sont des ordres de grandeur issus de benchmarks internationaux et les exemples sont en euros pour l’illustration : la logique est la même dans toutes les devises. On accompagne des restaurateurs dans ces trois pays.' },
  { q: 'Qui est derrière l’e-book ?', a: 'Daftime Advisory, un cabinet d’expertise comptable et de pilotage financier avec des bureaux à Dubaï, Hong Kong, Lisbonne et Paris. On construit les tableaux de bord financiers de nos clients restaurateurs.' },
  { q: 'Que faites-vous de mes coordonnées ?', a: 'Elles servent à t’envoyer l’e-book et, si tu l’as demandé, à te recontacter. Elles ne sont ni vendues ni partagées. Tu peux te désinscrire à tout moment en répondant à n’importe lequel de nos e-mails.' },
];

export const ABOUT = {
  eyebrow: 'Qui sommes-nous',
  title: 'Un cabinet d’expertise comptable pensé pour les restaurateurs',
  text:
    'Daftime Advisory construit les tableaux de bord financiers de restaurants, cafés et hôtels : ' +
    'marge réelle, food cost, coût du personnel, trésorerie à 13 semaines. Cet e-book reprend la méthode ' +
    'qu’on applique avec nos clients, en français, où qu’ils soient.',
  offices: ['Dubaï', 'Hong Kong', 'Lisbonne', 'Paris'],
};

export const money = (m: string | Money, currency: keyof Money) => (typeof m === 'string' ? m : m[currency]);
export const currencyFor = (c: Country | Market | null): keyof Money => (c === 'ae' ? 'AED' : c === 'hk' ? 'HKD' : 'EUR');
