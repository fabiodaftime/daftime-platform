// Textes des trois landings Hong Kong. Séparés des composants pour être relus
// et édités sans toucher au code. Chaque angle reprend MOT POUR MOT les
// arguments de la vidéo qui lui envoie du trafic (video/public/data/*.verbatim.txt) :
//   emirats   ← hk3320 (LLC US vs Hong Kong) + v3342 (compte bancaire à Dubaï)
//   portugal  ← hk3329 / hk3333 (sortie de liste noire portugaise)
//   structure ← v3345 (la bonne structure à Hong Kong, résidents UAE / FR / PT)
//
// REGISTRE : « tu », comme dans les vidéos et la landing Portugal — le visiteur
// doit retrouver à l'arrivée la voix qu'il vient d'entendre.
//
// RIEN D'INVENTÉ : pas de chiffre d'accompagnement, pas de logo, pas de prix
// tant qu'il n'y en a pas de réel. Les affirmations fiscales sont celles des
// vidéos, résumées ; le pied de page rappelle qu'elles sont indicatives.

import { type Angle, BLACKLIST_EXIT, OFFICES, PRICING } from './config';

export type HeroVariant = { eyebrow: string; title: string };
export type AngleContent = {
  /** Clé de tracking (préfixe des sources Lead / Schedule / faq_open). */
  key: string;
  /** Étiquette de l'en-tête, à côté du logo. */
  label: string;
  /** <title> du document. */
  docTitle: string;
  /** Villes à relier sur la carte (toujours vers Hong Kong). */
  cities: string[];
  mapCaption: string;
  hero: { variants: Record<number, HeroVariant>; subtitle: string };
  proof: { label: string; detail: string }[];
  comparison: {
    title: string;
    cols: [string, string];
    rows: { label: string; a: string; b: string }[];
    caveat: string;
  };
  frictions: { quote: string; answer: string; detail: string }[];
  offer: { title: string; intro: string; included: string[] };
  team: { title: string; members: { label: string; body: string }[] };
  faq: { q: string; a: string }[];
  final: { title: string; body: string };
};

/** Libellé unique du CTA — identique partout sur la page, et dans la vidéo (« 20 minutes »). */
export const CTA_LABEL = 'Réserver 20 minutes';

/** Ligne de réassurance sous le bouton du hero. */
export const HERO_REASSURANCE =
  '20 minutes en visio, en français. Sans engagement, et sans rien avoir à changer avant.';

/** Micro-réassurance sous les CTA de milieu et de fin de page. */
export const CTA_REASSURANCE =
  'Sans engagement. Tu repars avec une réponse claire, même si tu ne travailles pas avec nous.';

/** Section réservation — commune aux trois angles. */
export const BOOKING = {
  title: 'Choisis ton créneau',
  sub: '20 minutes, en visio, en français. Nom et e-mail suffisent.',
  confirmed: 'Rendez-vous confirmé. Tu reçois l’invitation et le lien de visio par e-mail.',
} as const;

/** Phrase de prix, dérivée de PRICING : affichée dans le bloc offre et la FAQ. */
export const PRICE_LINE = PRICING.from
  ? `À partir de ${PRICING.from} ${PRICING.currency} ${PRICING.period}, tout compris.`
  : 'Package global, tarif annoncé dans la proposition qui suit l’appel.';

const HK_OFFICE = {
  label: 'Daftime à Hong Kong',
  body:
    'Notre bureau à Hong Kong crée la société, tient le secrétariat, la comptabilité et ' +
    'l’audit annuel, et porte la demande de régime offshore auprès de l’administration ' +
    'hongkongaise. On connaît l’administration et sa façon de fonctionner.',
};

const FAQ_PRICE = {
  q: 'Combien ça coûte ?',
  a:
    `${PRICE_LINE} Le package couvre la création, le secrétariat, la comptabilité et l’audit à ` +
    'Hong Kong, plus la déclaration dans ton pays de résidence. Le tarif dépend de ta structure ' +
    'et de ton volume ; il ne bouge pas en cours d’année. Un seul prestataire revient moins cher ' +
    'que trois.',
};

const FAQ_EXISTING = {
  q: 'J’ai déjà une société à Hong Kong créée seul, vous la reprenez ?',
  a:
    'Oui. On vérifie son état : régime offshore demandé ou non, comptes et audits à jour, ' +
    'secrétaire en place, registre renouvelé. On régularise ce qui doit l’être, puis on la déclare ' +
    'correctement dans ton pays de résidence.',
};

const FAQ_OFFSHORE = {
  q: 'Le régime offshore est-il automatique ?',
  a:
    'Non. Il se demande auprès de l’administration fiscale de Hong Kong, et il faut pouvoir ' +
    'montrer que l’activité n’est pas exercée depuis Hong Kong : pas de direction sur place, pas ' +
    'd’équipe, pas de clients locaux. On monte le dossier et on tient les justificatifs d’année ' +
    'en année. Créée seule en ligne, la société n’en bénéficie pas.',
};

// ═══════════════════════════════════════════════════════════════════════════
//  ANGLE 1 — ÉMIRATS → HONG KONG
// ═══════════════════════════════════════════════════════════════════════════
const EMIRATS: AngleContent = {
  key: 'hk_emirats',
  label: 'Émirats · Hong Kong',
  docTitle: 'Société à Hong Kong depuis les Émirats — Daftime',
  cities: [OFFICES.uae, OFFICES.hk],
  mapCaption: 'Un bureau à Dubaï, un bureau à Hong Kong.',
  hero: {
    variants: {
      // Pub hk3320 — LLC US vs Hong Kong (valeur par défaut)
      1: {
        eyebrow: 'LLC US ou société à Hong Kong',
        title:
          'Tu diriges une LLC US depuis les Émirats ? Une société à Hong Kong te donne le même résultat, plus près de tes fournisseurs.',
      },
      // Pub v3342 — le compte bancaire à Dubaï
      2: {
        eyebrow: 'E-commerce aux Émirats',
        title:
          'À Dubaï, le problème d’un e-commerçant n’est pas l’impôt. C’est le compte bancaire.',
      },
    },
    subtitle:
      'Régime offshore : 0 % à Hong Kong, imposée aux Émirats où tu la diriges. Comptes multi-devises ' +
      'sans solde minimum, fournisseurs payés en yuan, PSP qui tiennent. Daftime est installé à Dubaï ' +
      'et à Hong Kong.',
  },
  proof: [
    { label: 'Un bureau à Dubaï, un à Hong Kong', detail: 'Les deux juridictions, les deux administrations' },
    { label: 'Régime offshore déclaré', detail: '0 % à Hong Kong, imposée aux Émirats : déclarée des deux côtés' },
    { label: 'Création, secrétariat, compta, audit', detail: 'Tout Hong Kong dans un package, plus la déclaration aux Émirats' },
    { label: 'Un seul interlocuteur', detail: 'En français, qui connaît ta structure de bout en bout' },
  ],
  comparison: {
    title: 'LLC US ou société à Hong Kong, dirigée depuis les Émirats',
    cols: ['LLC US', 'Société à Hong Kong'],
    rows: [
      { label: 'Impôt dans le pays d’immatriculation', a: '0 %, non taxée aux États-Unis', b: '0 % sous régime offshore, à demander' },
      { label: 'Imposition', a: 'Aux Émirats, où elle est dirigée', b: 'Aux Émirats, où elle est dirigée' },
      { label: 'Banking', a: 'Solide, en dollars', b: 'Multi-devises non résident, Airwallex et équivalents, sans solde minimum' },
      { label: 'PSP', a: 'Stables', b: 'Moins de blocages, compliance allégée' },
      { label: 'Fournisseurs en Chine', a: 'À distance, en dollars', b: 'Proximité, paiement direct en yuan' },
      { label: 'Obligations annuelles', a: 'Déclarations US annuelles', b: 'Comptes, audit et secrétaire : inclus dans le package' },
    ],
    caveat: 'Résumé indicatif, tiré de ce qu’on voit chez nos clients. Ta situation se regarde pendant l’appel.',
  },
  frictions: [
    {
      quote: '« Wio me demande un justificatif à chaque transaction, puis bloque le compte. »',
      answer: 'Un compte multi-devises non résident',
      detail:
        'Avec la société à Hong Kong, tu ouvres chez Airwallex ou équivalent : compliance allégée ' +
        'par rapport à Dubaï, moins de blocages, taux de change compétitifs.',
    },
    {
      quote: '« Emirates NBD, Mashreq : des dépôts énormes et un solde minimum que mon BFR ne permet pas. »',
      answer: 'Pas de solde minimum qui gèle ta trésorerie',
      detail:
        'Les comptes multi-devises non résidents ne demandent pas ces dépôts. Ton cash reste ' +
        'disponible pour le stock et la pub.',
    },
    {
      quote: '« Mes fournisseurs sont en Chine. Je paie en dollars, avec des frais à chaque fois. »',
      answer: 'Tes fournisseurs payés en yuan, directement',
      detail:
        'Une société à Hong Kong commerce dans la devise de ses fournisseurs. Moins de frais sur le ' +
        'change, et une proximité qui compte quand il faut négocier.',
    },
    {
      quote: '« J’ai vu des montages offshore à Hong Kong qui ne paient d’impôt nulle part. »',
      answer: 'Un schéma déclaré des deux côtés',
      detail:
        'La société est déclarée offshore à Hong Kong, et déclarée comme société étrangère détenue ' +
        'et dirigée depuis les Émirats, donc imposée aux Émirats. Complètement légal, et c’est ce ' +
        'qui tient dans le temps.',
    },
    {
      quote: '« Je ne veux pas gérer trois prestataires dans deux pays. »',
      answer: 'Un package global, un interlocuteur',
      detail:
        'Création, secrétariat, comptabilité et audit à Hong Kong ; déclaration et comptabilité aux ' +
        'Émirats. Daftime gère toute la structure, de la création au compte bancaire.',
    },
  ],
  offer: {
    title: 'Ce que Daftime prend en charge',
    intro:
      'Tous les avantages de ta LLC US dirigée depuis les Émirats, avec la proximité de tes ' +
      'fournisseurs en plus. Un package global, un seul interlocuteur.',
    included: [
      'Création de la société à Hong Kong et demande du régime offshore',
      'Secrétariat de société et registre',
      'Comptabilité annuelle et audit à Hong Kong',
      'Ouverture des comptes multi-devises, Airwallex et équivalents',
      'Déclaration et comptabilité de la société aux Émirats',
      'Un interlocuteur en français, à Dubaï et à Hong Kong',
    ],
  },
  team: {
    title: 'Installés aux Émirats et à Hong Kong',
    members: [
      {
        label: 'Daftime à Dubaï',
        body:
          'Daftime Advisory accompagne des e-commerçants et des dirigeants installés aux Émirats : ' +
          'structure, comptabilité, déclarations. C’est ici qu’on déclare ta société hongkongaise ' +
          'comme détenue et dirigée depuis les Émirats, et qu’on tient sa comptabilité.',
      },
      HK_OFFICE,
    ],
  },
  faq: [
    FAQ_OFFSHORE,
    {
      q: 'Je garde ma LLC US ?',
      a:
        'Pas forcément. Pendant l’appel, on compare les deux : coût de fonctionnement, banking, PSP, ' +
        'fournisseurs. Si la LLC reste le bon outil pour toi, on te le dit. Si Hong Kong fait mieux, ' +
        'on organise la bascule.',
    },
    {
      q: 'Et aux Émirats, qu’est-ce que ça change ?',
      a:
        'La société hongkongaise est déclarée comme société étrangère détenue et dirigée depuis les ' +
        'Émirats. Elle y est donc imposée, comme l’est ta LLC aujourd’hui. On s’occupe de cette ' +
        'déclaration et de la comptabilité qui va avec.',
    },
    {
      q: 'Quelles banques et quels PSP ?',
      a:
        'Des comptes multi-devises non résidents chez Airwallex et équivalents, avec une compliance ' +
        'plus légère que les banques émiraties et sans solde minimum. Côté encaissement, les ' +
        'principaux PSP opèrent à Hong Kong et bloquent nettement moins.',
    },
    {
      q: 'Quelles obligations annuelles à Hong Kong ?',
      a:
        'Des comptes annuels, un audit obligatoire chaque année, un secrétaire de société et le ' +
        'renouvellement du registre. C’est ce qui bloque les sociétés créées seules en ligne ; chez ' +
        'nous, tout est dans le package.',
    },
    FAQ_PRICE,
    FAQ_EXISTING,
  ],
  final: {
    title: 'Vingt minutes pour comparer les deux',
    body:
      'On regarde ta LLC, ton banking, tes fournisseurs, et on te dit si Hong Kong fait mieux pour ' +
      'toi. En français. Tu repars avec une réponse claire, que tu travailles avec nous ou non.',
  },
};

// ═══════════════════════════════════════════════════════════════════════════
//  ANGLE 2 — PORTUGAL → HONG KONG
// ═══════════════════════════════════════════════════════════════════════════
const PORTUGAL: AngleContent = {
  key: 'hk_portugal',
  label: 'Portugal · Hong Kong',
  docTitle: 'Société à Hong Kong depuis le Portugal — Daftime',
  cities: ['Lisbonne', OFFICES.hk],
  mapCaption: 'Un bureau au Portugal, un bureau à Hong Kong.',
  hero: {
    variants: {
      // Pub hk3333 — la sortie de liste noire (valeur par défaut)
      1: {
        eyebrow: 'Hong Kong sort de la liste noire portugaise',
        title: `Entrepreneur au Portugal avec une société à Hong Kong ? Depuis le ${BLACKLIST_EXIT}, tout a changé.`,
      },
      // Pub hk3329 — ceux qui ont fermé ou remodelé
      2: {
        eyebrow: 'Société à Hong Kong depuis le Portugal',
        title:
          'Tu as fermé ta société à Hong Kong à cause de la liste noire portugaise ? C’est le moment de rouvrir le sujet.',
      },
    },
    subtitle:
      'Fin des dividendes surtaxés à 35 %, fin de la justification de chaque transaction : on revient ' +
      'au régime classique. Le régime offshore hongkongais, lui, est toujours là. Daftime est installé ' +
      'au Portugal et à Hong Kong.',
  },
  proof: [
    { label: 'Un bureau au Portugal, un à Hong Kong', detail: `${OFFICES.pt} ; Hong Kong. Les deux administrations` },
    { label: `Hors liste noire depuis le ${BLACKLIST_EXIT}`, detail: 'Retour au régime classique côté portugais' },
    { label: 'Régime offshore toujours disponible', detail: '0 % à Hong Kong si la société n’y est pas dirigée' },
    { label: 'Structure déclarée au Portugal', detail: 'Établissement étranger déclaré, imposé au Portugal' },
  ],
  comparison: {
    title: `Avant et depuis le ${BLACKLIST_EXIT}`,
    cols: ['Avant, sur liste noire', `Depuis le ${BLACKLIST_EXIT}`],
    rows: [
      { label: 'Dividendes de la société hongkongaise', a: 'Taxés à 35 % au lieu de 28 %', b: 'Régime classique, 28 %' },
      { label: 'Fournisseur ou client à Hong Kong', a: 'Chaque transaction à justifier, sinon présumée et surtaxée à 35 %', b: 'Plus de présomption liée à la liste noire' },
      { label: 'Société à Hong Kong depuis le Portugal', a: 'Beaucoup l’ont fermée ou remodelée', b: 'Redevient un outil normal, à condition de la déclarer' },
      { label: 'Régime offshore à Hong Kong', a: 'Disponible', b: 'Toujours disponible : 0 % si non dirigée depuis Hong Kong' },
    ],
    caveat: 'Résumé indicatif des changements évoqués dans la vidéo. Ta situation exacte se regarde pendant l’appel.',
  },
  frictions: [
    {
      quote: '« J’ai fermé ma société à Hong Kong, c’était devenu ingérable depuis le Portugal. »',
      answer: 'On peut la recréer, ou en réintégrer une',
      detail:
        'Hors liste noire, la société hongkongaise retrouve sa place dans un schéma portugais. On ' +
        'regarde s’il faut la recréer, ou réorganiser le rôle de celle que tu as gardée.',
    },
    {
      quote: '« Je me suis fait surtaxer à 35 % sur mes dividendes. »',
      answer: 'Retour au régime classique',
      detail:
        'Les dividendes reviennent au traitement de droit commun. On vérifie comment tes ' +
        'distributions à venir se déclarent, et ce que ça change pour celles du passé.',
    },
    {
      quote: '« Je passais mon temps à prouver que mes achats à Hong Kong étaient réels. »',
      answer: 'Fin de la présomption liée à la liste',
      detail:
        'Les relations avec des fournisseurs à Hong Kong ou en Chine redeviennent des relations ' +
        'commerciales normales. On garde une documentation propre, sans l’enfer d’avant.',
    },
    {
      quote: '« Je fais du e-commerce, mes fournisseurs sont en Chine. »',
      answer: 'Banking facilité, proximité des fournisseurs',
      detail:
        'Une société à Hong Kong paie en yuan, ouvre des comptes multi-devises et parle la langue de ' +
        'tes fournisseurs. C’est pour ça qu’elle reste très pratique pour certains business.',
    },
    {
      quote: '« Ma société est à Hong Kong mais je la dirige du Portugal. Je suis imposé où ? »',
      answer: 'Au Portugal, par un établissement déclaré',
      detail:
        'À Hong Kong, 0 % sous régime offshore. Au Portugal, on déclare un établissement étranger et ' +
        'l’activité y est imposée. Déclaré des deux côtés, sans zone grise.',
    },
  ],
  offer: {
    title: 'Ce que Daftime prend en charge',
    intro:
      'Une seule maison des deux côtés : la société à Hong Kong, et sa déclaration au Portugal. ' +
      'Un package global, un seul interlocuteur.',
    included: [
      'Création ou reprise de la société à Hong Kong, demande du régime offshore',
      'Secrétariat de société, comptabilité annuelle et audit à Hong Kong',
      'Ouverture des comptes multi-devises',
      'Déclaration de l’établissement étranger au Portugal et suivi avec l’Autoridade Tributária',
      'Articulation avec ta comptabilité portugaise, tenue par le cabinet du groupe à Lisbonne',
      'Un interlocuteur en français, à Lisbonne et à Hong Kong',
    ],
  },
  team: {
    title: 'Installés au Portugal et à Hong Kong',
    members: [
      {
        label: 'Daftime Portugal',
        body:
          `À ${OFFICES.pt}, l’équipe tient la comptabilité portugaise de dirigeants francophones, ` +
          'avec une contabilista certificada inscrite à l’OCC. C’est elle qui déclare l’établissement ' +
          'étranger au Portugal et qui connaît l’Autoridade Tributária.',
      },
      HK_OFFICE,
    ],
  },
  faq: [
    {
      q: 'Hong Kong est vraiment sorti de la liste noire portugaise ?',
      a:
        `Oui, depuis le ${BLACKLIST_EXIT}. Concrètement, les mesures qui visaient les juridictions ` +
        'listées, dividendes surtaxés à 35 % et présomption sur les transactions, ne s’appliquent plus ' +
        'à Hong Kong. On revient au régime classique.',
    },
    {
      q: 'J’ai gardé ma société à Hong Kong, qu’est-ce que je dois faire ?',
      a:
        'Refaire un point sur son rôle dans ta structure. On vérifie son état à Hong Kong, régime ' +
        'offshore, comptes, audit, et sa déclaration au Portugal, puis on voit si elle peut reprendre ' +
        'un rôle plus actif.',
    },
    {
      q: 'Je l’avais fermée, je peux en recréer une ?',
      a:
        'Oui. La création est rapide ; ce qui compte, c’est d’obtenir d’emblée la bonne structure : ' +
        'régime offshore demandé, secrétaire nommé, calendrier des comptes et de l’audit, et ' +
        'déclaration de l’établissement au Portugal.',
    },
    {
      q: 'Le régime offshore, ça marche comment ?',
      a:
        'Si la société n’est pas dirigée depuis Hong Kong, elle y est imposée à 0 %. Elle est imposée ' +
        'là où elle est dirigée : au Portugal, via un établissement étranger déclaré. Ce régime se ' +
        'demande et se justifie chaque année, il n’est pas automatique.',
    },
    FAQ_PRICE,
    {
      q: 'Je suis au Portugal mais pas e-commerçant, c’est pertinent ?',
      a:
        'La société à Hong Kong est surtout utile quand tu as des fournisseurs, des clients ou des ' +
        'partenaires en Asie. Si ce n’est pas ton cas, on te le dira pendant l’appel : la réponse ' +
        'peut être qu’il n’y a rien à changer.',
    },
  ],
  final: {
    title: 'Vingt minutes pour refaire le point sur ta structure',
    body:
      'On regarde ce que tu avais, ce que tu as gardé et ce que la sortie de liste noire change pour ' +
      'toi. En français. Tu repars avec une réponse claire, que tu travailles avec nous ou non.',
  },
};

// ═══════════════════════════════════════════════════════════════════════════
//  ANGLE 3 — ÉMIRATS + PORTUGAL + FRANCE → HONG KONG (la bonne structure)
// ═══════════════════════════════════════════════════════════════════════════
const STRUCTURE: AngleContent = {
  key: 'hk_structure',
  label: 'Hong Kong',
  docTitle: 'La bonne structure à Hong Kong — Daftime',
  cities: [OFFICES.fr, 'Lisbonne', OFFICES.uae, OFFICES.hk],
  mapCaption: 'Présents aux Émirats, au Portugal, en France et à Hong Kong.',
  hero: {
    variants: {
      // Pub v3345 — la bonne structure (valeur par défaut)
      1: {
        eyebrow: 'Société à Hong Kong',
        title: 'Créer une société à Hong Kong n’a rien de compliqué. Avoir la bonne structure, si.',
      },
      2: {
        eyebrow: 'Depuis les Émirats, la France ou le Portugal',
        title: 'Une société à Hong Kong, déclarée correctement là où tu vis.',
      },
    },
    subtitle:
      'Tu peux la créer seul en ligne pour quelques centaines d’euros. Ce que personne ne te dit : le ' +
      'régime offshore se demande, les comptes se déposent à date butoir, l’audit est annuel, un ' +
      'secrétaire est obligatoire. Daftime fait tout, et te déclare dans ton pays de résidence.',
  },
  proof: [
    { label: 'Émirats, Portugal, France et Hong Kong', detail: 'Les juridictions de départ, et celle d’arrivée' },
    { label: 'Régime offshore demandé, pas supposé', detail: 'Le dossier et les justificatifs, chaque année' },
    { label: 'Audit, comptes, secrétariat : inclus', detail: 'Les obligations annuelles qui bloquent les sociétés créées seules' },
    { label: 'Déclarée dans ton pays de résidence', detail: 'Émirats, France ou Portugal : compliant des deux côtés' },
  ],
  comparison: {
    title: 'Créée seul en ligne, ou avec Daftime',
    cols: ['Seul, en ligne', 'Avec Daftime'],
    rows: [
      { label: 'Création', a: 'Quelques centaines d’euros, en quelques jours', b: 'Incluse, avec la structure pensée d’avance' },
      { label: 'Régime offshore, 0 % à Hong Kong', a: 'Pas automatique, et personne ne te le dit', b: 'Demandé et justifié chaque année' },
      { label: 'Comptes annuels et audit', a: 'À déposer à date butoir, audit obligatoire : pénalités en cas d’oubli', b: 'Tenus et déposés par notre bureau à Hong Kong' },
      { label: 'Secrétaire de société', a: 'Obligatoire, à nommer soi-même', b: 'Assuré par Daftime' },
      { label: 'Pays de résidence', a: 'Rien n’est déclaré : zone grise', b: 'Déclaration aux Émirats, en France ou au Portugal' },
      { label: 'Résultat', a: 'Société bloquée, inutilisable, ou pénalités', b: 'Structure abordable, légale, multi-devises' },
    ],
    caveat: 'Résumé indicatif. Ta situation se regarde pendant l’appel.',
  },
  frictions: [
    {
      quote: '« J’ai créé ma société en ligne, et je ne sais pas si je suis en règle. »',
      answer: 'On fait l’état des lieux',
      detail:
        'Régime offshore demandé ou non, comptes et audit à jour, secrétaire en place, déclaration ' +
        'dans ton pays. On régularise ce qui doit l’être, avant les pénalités.',
    },
    {
      quote: '« Je croyais que le 0 % était automatique à Hong Kong. »',
      answer: 'Il se demande, et il se prouve',
      detail:
        'Le régime offshore suppose de montrer que l’activité n’est pas exercée à Hong Kong. On monte ' +
        'la demande et on tient les justificatifs d’année en année.',
    },
    {
      quote: '« J’ai raté la date de dépôt des comptes, j’ai reçu des pénalités. »',
      answer: 'Un calendrier tenu par notre bureau à Hong Kong',
      detail: 'Comptes annuels, audit, renouvellement du registre : on porte les échéances pour toi.',
    },
    {
      quote: '« Je vis aux Émirats, en France ou au Portugal. Où est-ce que je paie l’impôt ? »',
      answer: 'Là où la société est dirigée, et on le déclare',
      detail:
        'La société est déclarée comme dirigée depuis ton pays de résidence, et elle y est imposée. ' +
        'Aux Émirats, en France ou au Portugal, on fait la déclaration et la comptabilité correspondante.',
    },
    {
      quote: '« Je veux un seul prestataire, pas trois. »',
      answer: 'Un package global',
      detail:
        'Création, secrétariat, comptabilité, audit, comptes bancaires, déclaration dans ton pays : un ' +
        'interlocuteur, un forfait, une structure gérée au quotidien.',
    },
  ],
  offer: {
    title: 'Ce que Daftime prend en charge',
    intro:
      'Un package global, de la création au quotidien. Un seul interlocuteur pour Hong Kong et pour ' +
      'ton pays de résidence.',
    included: [
      'Création de la société à Hong Kong et demande du régime offshore',
      'Secrétariat de société et registre',
      'Comptabilité annuelle et audit à Hong Kong',
      'Ouverture des comptes multi-devises',
      'Déclaration de la société dans ton pays de résidence : Émirats, France ou Portugal',
      'Un interlocuteur en français, qui suit ta structure dans la durée',
    ],
  },
  team: {
    title: 'Une maison, des deux côtés',
    members: [
      {
        label: 'Là où tu vis',
        body:
          `Daftime est installé aux Émirats (${OFFICES.uae}), au Portugal (${OFFICES.pt}) et en France. ` +
          'C’est de là qu’on déclare ta société hongkongaise comme dirigée depuis ton pays, et qu’on ' +
          'tient la comptabilité correspondante. Tes interlocuteurs connaissent les deux référentiels.',
      },
      HK_OFFICE,
    ],
  },
  faq: [
    {
      q: 'Pourquoi ne pas créer ma société seul en ligne ?',
      a:
        'Tu peux, et ça marche pour la création. Le problème arrive après : régime offshore non ' +
        'demandé, comptes non déposés, audit oublié, secrétaire absent. Résultat : société bloquée ' +
        'parce que non compliant, inutilisable, ou pénalités. Le package évite ça dès le départ.',
    },
    FAQ_OFFSHORE,
    {
      q: 'Quelles obligations annuelles ?',
      a:
        'Des comptes annuels à déposer à date butoir, un audit obligatoire chaque année par un auditeur ' +
        'hongkongais, un secrétaire de société, le renouvellement du registre. Tout est inclus dans le ' +
        'package, et c’est notre bureau à Hong Kong qui tient le calendrier.',
    },
    {
      q: 'Je vis en France, c’est possible ?',
      a:
        'Oui. La société est alors déclarée en France comme dirigée depuis la France, et y est ' +
        'imposée. On fait la déclaration et la comptabilité. L’intérêt est surtout opérationnel : ' +
        'devises, fournisseurs, banking, proximité avec tes parties prenantes en Asie.',
    },
    FAQ_PRICE,
    FAQ_EXISTING,
  ],
  final: {
    title: 'Vingt minutes pour savoir si ta structure tient',
    body:
      'On regarde ta société, ou ton projet, ton pays de résidence et ce qu’il manque. En français. ' +
      'Tu repars avec une réponse claire et une proposition tarifaire, que tu travailles avec nous ou non.',
  },
};

export const CONTENT: Record<Angle, AngleContent> = {
  emirats: EMIRATS,
  portugal: PORTUGAL,
  structure: STRUCTURE,
};
