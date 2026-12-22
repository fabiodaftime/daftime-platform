// Textes FRANÇAIS de la landing « restauration » (/restauration). La version anglaise (/restauration-en) est dans
// content.en.ts : mêmes exports, mêmes clés ; content.ts expose ceux de la langue servie. Séparés des composants
// pour être relus et édités sans toucher au code. La page reprend les arguments des quatre pubs
// hospitality qui lui envoient du trafic (branche vidéo, video/public/data/*.verbatim.txt) :
//   ?a=1 ← hosp1  « Trois outils, trois chiffres » (caisse, banque, comptable)
//   ?a=2 ← hosp3  « Vos chiffres parlent » (50 chiffres, un seul coûte 3 000 € par mois)
//   ?a=3 ← hosp4  « Son restaurant était plein tous les soirs. Il perdait de l'argent. »
//   ?a=4 ← hosp5  « En mars, elle a vu le trou de juillet. »
//   (sans paramètre : titre générique)
//
// REGISTRE : « tu », comme dans trois pubs sur quatre et sur les autres landings.
//
// PAGE COURTE, à la demande de Fabio (3 déc. 2026) : pas de tableau comparatif ni de liste d'objections,
// les deux actions arrivent juste après l'offre. Pas de marché annoncé dans le hero : la page ne vise
// pas que Dubaï (bureaux à Dubaï, Paris, Lisbonne et Hong Kong).
//
// RIEN D'INVENTÉ : pas de nombre de clients, pas de logo, pas de prix tant qu'il
// n'y en a pas de réel. Les montants cités sont ceux des vidéos. Aucun tiret
// cadratin dans les textes affichés.

/** `sub` : sous-titre propre à la pub. Absent, la page affiche HERO_SUBTITLE. */
export type HeroVariant = { eyebrow: string; title: string; sub?: string };

const EYEBROW = 'Restaurants, cafés, hôtels';

/**
 * `?a=N` (ou la pub reconnue par son identifiant, voir config.ts) → titre du hero. 0 = arrivée sans paramètre.
 *
 * Vidéos (1 à 4) : le sous-titre PROLONGE le sujet de la vidéo que le visiteur vient de voir, puis ramène à lui.
 * Les cas racontés dans les vidéos sont des cas FICTIFS (confirmé par Fabio le 22 déc. 2026) : le sous-titre
 * décrit donc ce qu'on fait et ce que l'outil montre, jamais un résultat obtenu chez un client.
 */
export const HERO_VARIANTS: Record<number, HeroVariant> = {
  0: { eyebrow: EYEBROW, title: 'Pilote ton établissement avec des chiffres fiables, pas avec ton solde bancaire.' },
  1: {
    eyebrow: EYEBROW,
    title: 'Ta caisse, ta banque et ton comptable ne te donnent pas le même chiffre. Lequel croire ?',
    sub: 'Tant que ces trois chiffres ne sont pas rapprochés, toute analyse est fausse. Un directeur financier audite tes données, puis te livre ton dashboard.',
  },
  2: {
    eyebrow: EYEBROW,
    title: 'Ta caisse te donne 50 chiffres. Un seul peut te coûter 3 000 € par mois.',
    sub: 'Souvent, ce sont les commissions des plateformes de livraison. On cherche dans tes chiffres la ligne qui te coûte, toi, et on te dit quoi en faire.',
  },
  3: {
    eyebrow: EYEBROW,
    title: 'Salle pleine tous les soirs, et pourtant la marge fond.',
    sub: 'Caisse et banque rapprochées, on voit en 48\u00a0heures où part la marge : achats, livraison, personnel. On le fait avec tes chiffres.',
  },
  4: {
    eyebrow: EYEBROW,
    title: 'En mars, elle a vu le trou de trésorerie de juillet.',
    sub: 'Une prévision de trésorerie à 13\u00a0semaines montre le manque de cash des mois à l’avance. On construit la tienne en 48\u00a0heures, avec tes chiffres.',
  },
  // Pubs statiques (affiche et carrousels du 3 déc. 2026) : l'accroche du visuel, au « tu » de la page.
  5: { eyebrow: EYEBROW, title: 'Salle pleine, compte vide ? Ton diagnostic financier en 48 heures.' }, // Ordonnance
  6: { eyebrow: EYEBROW, title: 'Pourquoi tu as du chiffre, mais pas de cash ?' }, // CA mais pas de cash
  7: { eyebrow: EYEBROW, title: 'À partir de combien de couverts ton restaurant est-il rentable ?' }, // Point mort
  8: { eyebrow: EYEBROW, title: 'Pourquoi un DAF pour ton restaurant ? Ta caisse, ta banque et ton comptable ne disent pas la même chose.' }, // Conversation avec client
  // Pub de relance (`?a=9`) : pour qui a déjà vu une vidéo sans réserver. L'offre, sans détour.
  9: {
    eyebrow: EYEBROW,
    title: 'Ton premier diagnostic est gratuit. Tu l’as sous 48 heures.',
    sub: 'Un directeur financier rapproche ta caisse, ta banque et ta comptabilité, et te dit où part ta marge. 30\u00a0minutes en visio pour démarrer.',
  },
};

/** La personne avec qui on prend rendez-vous (ligne sous le sous-titre du hero). */
export const ADVISOR = { name: 'Fabio Vieira', role: 'Partner', photo: '/consultation/fabio.webp' } as const;

export const HERO_SUBTITLE =
  'Un directeur financier audite tes chiffres, te livre ton dashboard et te dit quoi décider. ' +
  'Premier diagnostic de fiabilité et de marge sous 48 heures.';

/** <title> du document. */
export const DOC_TITLE = 'Pilotage financier pour la restauration et l’hôtellerie · Daftime Advisory';
/** Étiquette de l'en-tête, à côté du logo. */
export const HEADER_LABEL = 'Restauration';

/** Les deux actions de la page : mêmes libellés partout. */
export const CTA = {
  booking: 'Prendre rendez-vous',
  documents: 'Envoyer mes documents',
  /** Libellés courts de la barre collante mobile (deux boutons côte à côte sur 375 px). */
  bookingShort: 'Rendez-vous',
  documentsShort: 'Mes documents',
} as const;

/** Ligne de réassurance sous les boutons du hero. Courte : sur un écran de téléphone, les deux boutons, cette
 *  ligne et le lien e-book doivent tenir sans défiler. Les boutons disent déjà quelles sont les deux façons. */
export const HERO_REASSURANCE = {
  // Gratuité du premier diagnostic confirmée par Fabio le 22 déc. 2026 : c'est le début de la phrase, en clair.
  strong: 'Premier diagnostic gratuit',
  rest: ', sous 48\u00a0heures. 30\u00a0minutes en visio, sans engagement.',
} as const;

/** Micro-réassurance sous les CTA de milieu et de fin de page. */
export const CTA_REASSURANCE =
  'Gratuit et sans engagement. Tu repars avec une lecture claire de tes chiffres, même si tu ne travailles pas avec nous.';

/** Bandeau de preuve, juste sous le hero. */
export const PROOF: { label: string; detail: string }[] = [
  { label: 'Un directeur financier', detail: 'Pas un logiciel de plus : quelqu’un qui lit tes chiffres et te dit quoi en faire.' },
  { label: 'Ton secteur', detail: 'Food cost, masse salariale, livraison, saisonnalité : on ne parle que de ça.' },
  { label: '48 heures', detail: 'Entre la réception de tes documents et ton premier diagnostic.' },
  { label: 'Quatre bureaux', detail: 'Dubaï, Paris, Lisbonne et Hong Kong. Et tout peut se faire à distance.' },
];

/** Le visuel du hero : un écran de caisse, une seule ligne allumée (repris de la pub hosp3). */
export const KPI_PREVIEW = {
  title: 'Caisse',
  badge: '50 chiffres',
  /** Valeurs d'illustration, identiques à celles de la pub. */
  cells: [
    ['Chiffre d’affaires', '68 400 €'],
    ['Couverts', '2 310'],
    ['Ticket moyen', '29,60 €'],
    ['Remises', '1 180 €'],
    ['Annulations', '410 €'],
    ['Livraison', '19 150 €'],
  ] as [string, string][],
  hot: { label: 'Commissions plateformes', value: '- 3 000 €' },
  caption: 'Illustration. Sur ton écran, la ligne qui coûte n’est pas en rouge : c’est notre travail de la trouver.',
} as const;

/**
 * L'exemple de rapport, juste après le bandeau de preuve : le visiteur voit ce qu'il recevra avant qu'on lui
 * demande un rendez-vous. Trois extraits du VRAI rapport de la plateforme, rendu sur le dossier de démonstration
 * « Le Pavillon Démo » (données fictives, HKD). Images : public/restauration/exemple-*.webp (config.ts).
 * Pour les refaire : rendre le rapport du dossier fictif avec le moteur, le capturer à 430 px de large.
 */
export const EXAMPLE = {
  eyebrow: 'Exemple',
  title: 'Voilà à quoi ressemble ton rapport',
  intro:
    'Trois extraits du rapport mensuel, tel qu’on le livre. Le restaurant est un dossier de démonstration : ' +
    'ses chiffres sont fictifs, la présentation est la vraie.',
  items: [
    {
      key: 'points' as const,
      label: 'Les 3 points du mois',
      detail: 'Ce qu’il faut retenir et décider, en clair, avant le moindre tableau.',
      alt: 'Extrait du rapport : les trois points du mois, rédigés en phrases.',
    },
    {
      key: 'indicateurs' as const,
      label: 'Tes indicateurs',
      detail: 'Résultat, prime cost, couverts par jour, trésorerie : chacun avec son repère.',
      alt: 'Extrait du rapport : six indicateurs avec leur évolution sur le mois.',
    },
    {
      key: 'tresorerie' as const,
      label: 'Ta trésorerie à 13 semaines',
      detail: 'Le point bas à venir, pour décider avant d’y être.',
      alt: 'Extrait du rapport : courbe de la trésorerie prévue sur 13 semaines.',
    },
  ],
  note: 'Dossier de démonstration, données fictives, en dollars de Hong Kong.',
} as const;

/**
 * Le contact à faible effort : un message WhatsApp, pour qui n'est prêt ni au rendez-vous ni à l'envoi de
 * documents. Affiché seulement si un numéro est renseigné (config.ts, WHATSAPP_NUMBER).
 */
export const WHATSAPP = {
  /** Lien court du hero, à côté de l'e-book. */
  heroLink: 'WhatsApp',
  /** Sous le calendrier. */
  calBefore: 'Aucun créneau ne te convient ? ',
  /** Après la FAQ. */
  footerBefore: 'Une question d’abord ? ',
  link: 'Écris-nous sur WhatsApp',
  /** Message prérempli dans WhatsApp. */
  message: 'Bonjour, je viens de la page restauration de Daftime Advisory. J’aimerais mon premier diagnostic gratuit.',
} as const;

/** Les deux façons de démarrer, telles qu'annoncées dans les vidéos. */
export const OPTIONS = {
  title: 'Deux façons de démarrer',
  intro: 'Comme annoncé dans la vidéo : tu choisis celle qui te convient. Dans les deux cas, ton premier diagnostic est gratuit et tu le reçois sous 48 heures.',
  items: [
    {
      step: 'Option 1',
      label: 'Tu prends rendez-vous',
      body:
        '30 minutes en visio, en français. On regarde ta situation, on récupère tes documents pendant l’appel, ' +
        'et 48 heures plus tard tu reçois ton diagnostic de fiabilité et de marge.',
      cta: 'booking' as const,
    },
    {
      step: 'Option 2',
      label: 'Tu envoies tes documents',
      body:
        'Tu déposes ici ce que tu as : exports de caisse, relevés bancaires, rapports de livraison. ' +
        'S’il manque quelque chose, on te le demande. Diagnostic sous 48 heures, sans appel préalable.',
      cta: 'documents' as const,
    },
  ],
} as const;

/**
 * La porte de sortie : l'e-book gratuit, pour qui n'est prêt ni au rendez-vous ni à l'envoi de documents.
 * Un lien sous les boutons du hero, une ligne sous les deux options, un rappel après la FAQ. Quel e-book :
 * celui qui suit l'accroche de la pub (config.ts, ebookForVariant). Titres et formats repris des landings e-book.
 */
export const EBOOK = {
  /** Sous les boutons du hero : « Pas encore prêt ? Commence par l'e-book gratuit ». */
  heroBefore: 'Pas encore prêt ? ',
  heroLink: 'Commence par l’e-book gratuit',
  /** Version courte, quand le lien WhatsApp partage la ligne. */
  heroLinkShort: 'E-book gratuit',
  /** Ligne sous les deux options. */
  eyebrow: 'Pas encore prêt ?',
  title: 'Commence par l’e-book gratuit',
  cta: 'Recevoir l’e-book gratuit',
  /** Après la FAQ, sous les deux boutons. */
  footerBefore: 'Tu préfères lire d’abord ? ',
  books: {
    '10-chiffres': {
      name: 'Les 10 chiffres qu’un restaurateur doit regarder chaque semaine',
      pitch: 'Les bons niveaux de food cost, de personnel et de prime cost, ton seuil de rentabilité en couverts par jour, et quoi faire lundi s’ils dérapent.',
      meta: 'PDF · 16 pages · 20 min de lecture',
    },
    tresorerie: {
      name: 'Trésorerie : ne plus jamais être surpris à 3 mois',
      pitch: 'La méthode de prévision à 13 semaines et les 12 pièges de trésorerie les plus fréquents en restauration, avec pour chacun comment le résoudre.',
      meta: 'PDF · 21 pages · 25 min de lecture',
    },
  },
} as const;

/** Le bloc offre (seul objet encadré de la page). */
export const OFFER = {
  title: 'Ce que tu reçois',
  intro: 'Pas un rapport de plus à ranger. Un accompagnement par un directeur financier, du premier audit aux décisions.',
  headline: 'Un audit, un dashboard, un directeur financier.',
  included: [
    'Un audit de fiabilité de tes chiffres : caisse, banque et comptabilité rapprochées.',
    'Ton dashboard de pilotage : marge, food cost, staff cost, livraison, trésorerie à 13 semaines.',
    'Une restitution par un directeur financier, qui te présente le dashboard et ce qu’il en lit.',
    'Des recommandations chiffrées, à appliquer dans ton établissement.',
  ],
  footnote:
    'Le tarif de l’accompagnement dépend de la taille de ton établissement et du nombre de sites. ' +
    'Il t’est annoncé après le premier diagnostic, qui est gratuit.',
} as const;

export const FAQ: { q: string; a: string }[] = [
  {
    q: 'Quels documents dois-je envoyer ?',
    a:
      'Dans l’idéal : les exports de ta caisse sur les 3 à 12 derniers mois, tes relevés bancaires, les rapports de tes ' +
      'plateformes de livraison, ta masse salariale, et ton dernier compte de résultat si tu en as un. ' +
      'Envoie ce que tu as sous la main : on te demande le reste.',
  },
  {
    q: 'C’est pour quel type d’établissement ?',
    a:
      'Restaurants, cafés, bars, dark kitchens, hôtels, et groupes de plusieurs sites. ' +
      'Du moment que tu as une caisse, une banque et l’envie de savoir où part ta marge.',
  },
  {
    q: 'Où intervenez-vous ?',
    a:
      'Partout. Nos bureaux sont à Dubaï, Paris, Lisbonne et Hong Kong, et tout peut se faire à distance : ' +
      'documents en ligne, restitution en visio. Les repères changent d’un pays à l’autre, la méthode non.',
  },
  {
    q: 'Vous remplacez mon comptable ?',
    a:
      'Non. Ton comptable tient ta comptabilité et tes obligations. Nous, on s’occupe du pilotage : ' +
      'lire tes chiffres chaque mois, repérer ce qui coûte, et t’aider à décider. On travaille avec ses chiffres, pas contre lui.',
  },
  {
    q: 'Mes documents sont-ils en sécurité ?',
    a:
      'Ils sont déposés dans un espace de stockage privé, accessible uniquement à l’équipe Daftime, et ne servent ' +
      'qu’à établir ton diagnostic. Ils ne sont transmis à personne. Tu peux en demander la suppression à tout moment par e-mail.',
  },
  {
    q: 'Combien ça coûte ?',
    a:
      'Le premier diagnostic est gratuit et ne t’engage à rien. Le tarif de l’accompagnement dépend de la taille de ton établissement ' +
      'et du nombre de sites : il t’est annoncé après le premier diagnostic, avant toute décision de ta part.',
  },
];

/** Section « envoyer mes documents ». */
export const DOCS = {
  title: 'Envoie tes documents',
  sub: 'Trois minutes. Tu déposes ce que tu as, on te demande le reste si besoin, et tu reçois ton diagnostic sous 48 heures.',
  checklistTitle: 'Ce qui nous est utile',
  checklist: [
    'Exports de caisse (3 à 12 derniers mois)',
    'Relevés bancaires',
    'Rapports des plateformes de livraison',
    'Masse salariale, dernier compte de résultat',
  ],
  fields: {
    name: 'Prénom et nom',
    establishment: 'Nom de l’établissement',
    kind: 'Type d’établissement',
    city: 'Ville',
    email: 'E-mail',
    whatsapp: 'WhatsApp ou téléphone',
    message: 'Un mot sur ta situation (facultatif)',
  },
  whatsappHint: 'Pour te joindre plus vite s’il manque un document.',
  filesLabel: 'Tes documents',
  filesCta: 'Choisir des fichiers',
  filesHint: (maxFiles: number, maxMb: number) =>
    `PDF, Excel, CSV, Word ou photos. ${maxFiles} fichiers au plus, ${maxMb} Mo chacun.`,
  noFilesNote: 'Pas tes documents sous la main ? Envoie quand même : on te recontacte pour les récupérer.',
  submit: 'Envoyer',
  submitNoFiles: 'Envoyer ma demande',
  sending: 'Envoi en cours…',
  consent:
    'En envoyant ce formulaire, tu acceptes que Daftime Advisory traite ces informations et ces documents pour établir ton diagnostic.',
  successTitle: 'Bien reçu.',
  successWithFiles: 'Tes documents sont arrivés. Tu reçois ton diagnostic sous 48 heures, ou une demande complémentaire s’il nous manque quelque chose.',
  successNoFiles: 'Ta demande est enregistrée. On te recontacte rapidement pour récupérer tes documents.',
  successPartial: (n: number) =>
    `Ta demande est enregistrée, mais ${n} fichier${n > 1 ? 's n’ont' : ' n’a'} pas pu être envoyé${n > 1 ? 's' : ''}. On te recontacte pour ${n > 1 ? 'les' : 'le'} récupérer.`,
  errors: {
    required: 'Remplis ton nom, ton établissement et ton e-mail.',
    email: 'Cet e-mail ne semble pas valide.',
    tooMany: (max: number) => `${max} fichiers au plus par envoi.`,
    tooBig: (name: string, maxMb: number) => `« ${name} » dépasse ${maxMb} Mo.`,
    badType: (name: string) => `« ${name} » : format non accepté (PDF, Excel, CSV, Word ou photo).`,
    generic: 'L’envoi n’a pas abouti. Réessaie dans une minute, ou écris-nous par e-mail.',
    rate: 'Trop d’envois depuis cette connexion. Réessaie plus tard, ou écris-nous par e-mail.',
  },
} as const;

/** Section réservation. */
export const BOOKING = {
  title: 'Choisis ton créneau',
  sub: '30 minutes, en visio, en français. Nom et e-mail suffisent.',
  confirmed: 'Rendez-vous confirmé. Tu reçois l’invitation et le lien de visio par e-mail.',
} as const;

/** Libellés des types d'établissement, si différents des valeurs enregistrées (config.ts, KINDS). */
export const KIND_LABELS: Record<string, string> = {};

/** Petits textes d'interface (hero, calendrier, formulaire, pied de page). */
export const UI = {
  /** « Avec Fabio Vieira, Partner chez Daftime Advisory » : le nom est mis en avant entre les deux morceaux. */
  advisorBefore: 'Avec ',
  advisorAfter: (role: string) => `, ${role} chez Daftime Advisory`,
  faqTitle: 'Questions fréquentes',
  hosting: 'Hébergement :',
  discover: 'Découvrir Daftime',
  privacy: 'Politique de confidentialité',
  rights: (year: number, name: string) =>
    `© ${year} ${name}. Tous droits réservés. Les montants cités sur cette page sont des exemples et ne constituent ni une promesse de résultat ni un conseil personnalisé.`,
  cal: {
    inApp: '📱 Le calendrier ne s’affiche pas ? Appuie ici pour l’ouvrir →',
    loading: 'Chargement du calendrier…',
    iframeTitle: 'Prendre rendez-vous avec Daftime Advisory (30 minutes)',
    fallback: 'Le calendrier ne s’affiche pas ?',
    fallbackAction: 'Ouvrir dans ton navigateur →',
  },
  form: {
    honeypot: 'Site web',
    sent: 'Envoyé',
    failed: 'Échec',
    remove: (name: string) => `Retirer ${name}`,
    /** Taille d'un fichier : unités et séparateur décimal. */
    mb: 'Mo',
    kb: 'Ko',
    decimal: ',',
  },
};
