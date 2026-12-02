// Textes de la landing « restauration ». Séparés des composants pour être relus
// et édités sans toucher au code. La page reprend les arguments des quatre pubs
// hospitality qui lui envoient du trafic (branche vidéo, video/public/data/*.verbatim.txt) :
//   ?a=1 ← hosp1  « Trois outils, trois chiffres » (caisse, banque, comptable)
//   ?a=2 ← hosp3  « Vos chiffres parlent » (50 chiffres, un seul coûte 3 000 € par mois)
//   ?a=3 ← hosp4  « Son restaurant était plein tous les soirs. Il perdait de l'argent. »
//   ?a=4 ← hosp5  « En mars, elle a vu le trou de juillet. »
//   (sans paramètre : titre générique)
//
// REGISTRE : « tu », comme dans trois pubs sur quatre et sur les autres landings.
//
// RIEN D'INVENTÉ : pas de nombre de clients, pas de logo, pas de prix tant qu'il
// n'y en a pas de réel. Les montants cités sont ceux des vidéos. Aucun tiret
// cadratin dans les textes affichés.

export type HeroVariant = { eyebrow: string; title: string };

const EYEBROW = 'Restaurants, cafés, hôtels · Dubaï et Émirats';

/** `?a=N` → titre du hero. 0 = arrivée sans paramètre. */
export const HERO_VARIANTS: Record<number, HeroVariant> = {
  0: { eyebrow: EYEBROW, title: 'Pilote ton établissement avec des chiffres fiables, pas avec ton solde bancaire.' },
  1: { eyebrow: EYEBROW, title: 'Ta caisse, ta banque et ton comptable ne te donnent pas le même chiffre. Lequel croire ?' },
  2: { eyebrow: EYEBROW, title: 'Ta caisse te donne 50 chiffres. Un seul peut te coûter 3 000 € par mois.' },
  3: { eyebrow: EYEBROW, title: 'Salle pleine tous les soirs, et pourtant la marge fond.' },
  4: { eyebrow: EYEBROW, title: 'En mars, elle a vu le trou de trésorerie de juillet.' },
};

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

/** Ligne de réassurance sous les boutons du hero. */
export const HERO_REASSURANCE =
  'Deux façons de démarrer : 30 minutes en visio, ou tes documents déposés ici. Sans engagement.';

/** Micro-réassurance sous les CTA de milieu et de fin de page. */
export const CTA_REASSURANCE =
  'Sans engagement. Tu repars avec une lecture claire de tes chiffres, même si tu ne travailles pas avec nous.';

/** Bandeau de preuve, juste sous le hero. */
export const PROOF: { label: string; detail: string }[] = [
  { label: 'Un directeur financier', detail: 'Pas un logiciel de plus : quelqu’un qui lit tes chiffres et te dit quoi en faire.' },
  { label: 'Ton secteur', detail: 'Food cost, masse salariale, livraison, saisonnalité : on ne parle que de ça.' },
  { label: '48 heures', detail: 'Entre la réception de tes documents et ton premier diagnostic.' },
  { label: 'Dubaï et Émirats', detail: 'Cabinet installé à Dubaï. On accompagne aussi des établissements ailleurs.' },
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

/** Tableau « ce que tu regardes / ce qu'on te montre ». */
export const COMPARISON = {
  title: 'Ce que ton solde bancaire ne te dit pas',
  cols: ['Ce que tu regardes aujourd’hui', 'Ce qu’on te montre'] as [string, string],
  rows: [
    {
      label: 'Rentabilité',
      a: 'Le chiffre d’affaires, et ce qu’il reste sur le compte à la fin du mois.',
      b: 'Ta marge réelle, canal par canal : salle, livraison, événements.',
    },
    {
      label: 'Livraison',
      a: 'Du volume en plus, donc une bonne nouvelle.',
      b: 'Ce qu’il te reste après les commissions des plateformes, et les créneaux où elles te coûtent plus qu’elles ne rapportent.',
    },
    {
      label: 'Équipe',
      a: 'Une masse salariale qu’on constate en fin de mois.',
      b: 'Ton staff cost en pourcentage du chiffre d’affaires, suivi chaque mois, avec le seuil à ne pas dépasser.',
    },
    {
      label: 'Trésorerie',
      a: 'Le solde du jour.',
      b: 'Une prévision à 13 semaines : le creux de l’été, vu dès le printemps.',
    },
    {
      label: 'Fiabilité',
      a: 'Trois chiffres différents entre la caisse, la banque et le comptable.',
      b: 'Un seul chiffre, rapproché entre tes sources et audité avant toute analyse.',
    },
  ],
  caveat:
    'Exemples tirés de situations rencontrées chez des restaurateurs. Les montants sont arrondis et les prénoms modifiés.',
} as const;

/** Friction → réponse : ce qu'on entend chez les restaurateurs, et ce qu'on en fait. */
export const FRICTIONS: { quote: string; answer: string; detail: string }[] = [
  {
    quote: '« Mon restaurant est plein, et à la fin du mois il ne reste rien. »',
    answer: 'On cherche les fuites de marge',
    detail:
      'Des achats qui montent sans que la carte suive, une livraison vendue à perte, un staff cost au-dessus de 35 %. ' +
      'Trois fuites classiques, invisibles dans un chiffre d’affaires qui progresse.',
  },
  {
    quote: '« Mon comptable m’envoie les chiffres deux mois après. »',
    answer: 'Tu pilotes sur le mois en cours',
    detail:
      'On part de ta caisse et de ta banque, pas du bilan. Tu décides sur des chiffres récents, au moment où tu peux encore agir.',
  },
  {
    quote: '« J’ai déjà une caisse qui sort tous les rapports. »',
    answer: 'Un tableau ne prend pas de décision',
    detail:
      'Chiffre d’affaires, ticket moyen, remises, annulations : tu les as tous à l’écran. Le directeur financier te dit lesquels regarder, et quoi changer.',
  },
  {
    quote: '« L’été à Dubaï, je serre les dents et j’attends septembre. »',
    answer: 'On voit le creux 13 semaines avant',
    detail:
      'Décaler des travaux, mensualiser un loyer, recruter à la fin de l’été plutôt qu’au début : ces décisions se prennent au printemps, pas en juillet.',
  },
];

/** Les deux façons de démarrer, telles qu'annoncées dans les vidéos. */
export const OPTIONS = {
  title: 'Deux façons de démarrer',
  intro: 'Comme annoncé dans la vidéo : tu choisis celle qui te convient. Dans les deux cas, tu reçois ton premier diagnostic sous 48 heures.',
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
    'Il t’est annoncé après le premier diagnostic.',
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
    q: 'Je ne suis pas à Dubaï, ça fonctionne quand même ?',
    a:
      'Oui. On est installés à Dubaï, mais tout se fait à distance : ' +
      'documents en ligne, restitution en visio. Les repères changent d’un pays à l’autre, la méthode non.',
  },
  {
    q: 'Vous remplacez mon comptable ?',
    a:
      'Non. Ton comptable tient ta comptabilité et tes obligations. Nous, on s’occupe du pilotage : ' +
      'lire tes chiffres chaque mois, repérer ce qui coûte, et t’aider à décider. On travaille avec ses chiffres, pas contre lui.',
  },
  {
    q: 'En combien de temps ai-je un retour ?',
    a:
      '48 heures après réception de documents exploitables. Si on ne peut pas les traiter en l’état, ' +
      'on te fait une demande complémentaire et le délai repart de là.',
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
      'Le premier échange ne t’engage à rien. Le tarif de l’accompagnement dépend de la taille de ton établissement ' +
      'et du nombre de sites : il t’est annoncé après le premier diagnostic, avant toute décision de ta part.',
  },
];

export const FINAL = {
  title: 'Tes chiffres parlent. Encore faut-il savoir les écouter.',
  body: 'Un tableau ne prend pas de décision. Un directeur financier, si. Choisis ta façon de démarrer.',
} as const;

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
  cityPlaceholder: 'Dubaï',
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
