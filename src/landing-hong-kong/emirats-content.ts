// Textes de la landing COURTE « Émirats → Hong Kong » (/hong-kong/emirats).
//
// Reprise le 6 déc. 2026 : la version longue (tableau LLC US / Hong Kong,
// cinq objections, équipe, offre, FAQ, puis seulement le calendrier) ne
// convertissait pas. Même recette que /consultation-ecommerce, qui convertit :
// hero avec l'accroche de la pub et le visage de Fabio, cinq lignes « ça te
// parle ? », trois bénéfices, trois étapes, LE CALENDRIER, puis le reste.
//
// Registre « tu », comme les vidéos hk3320 (LLC US) et v3342 (compte bancaire à
// Dubaï) dont les arguments sont repris mot pour mot. Rien d'inventé : pas de
// chiffre, pas de logo, pas de prix.

export const CTA_LABEL = 'Réserver mes 20 minutes';

export const HERO = {
  eyebrow: 'Société à Hong Kong · depuis les Émirats',
  subtitle:
    '0 % à Hong Kong, imposée aux Émirats où tu la diriges. Un compte multi-devises qui ne bloque pas, ' +
    'tes fournisseurs payés en yuan. En 20 minutes, on compare avec ta LLC US.',
  reassurance: ['20 min en visio', 'En français', 'Sans engagement'],
} as const;

/**
 * Titre du hero aligné sur la pub (message match) : `?a=1` LLC US (hk3320),
 * `?a=2` compte bancaire (v3342). Absent ou inconnu → variante 1.
 * La fin du titre (`highlight`) est surlignée en jaune.
 */
export const HERO_VARIANTS: Record<number, { title: string; highlight: string }> = {
  1: {
    title: 'Ta LLC US dirigée depuis les Émirats ? Une société à Hong Kong donne le même résultat,',
    highlight: 'plus près de tes fournisseurs.',
  },
  2: {
    title: 'À Dubaï, le problème d’un e-commerçant n’est pas l’impôt.',
    highlight: 'C’est le compte bancaire.',
  },
};

export const PAINS = {
  title: 'Ça te parle ?',
  items: [
    'Tu diriges une LLC US depuis les Émirats, et tu te demandes si c’est encore la bonne structure.',
    'Wio te demande un justificatif à chaque transaction, puis bloque le compte.',
    'Emirates NBD, Mashreq : un dépôt énorme et un solde minimum que ton BFR ne permet pas.',
    'Tes fournisseurs sont en Chine, tu les paies en dollars avec des frais à chaque virement.',
    'Tes PSP sautent, et tu passes ton temps à rouvrir des comptes.',
  ],
  outro: 'Si tu t’es reconnu dans une ligne, ces 20 minutes sont pour toi.',
} as const;

export const BENEFITS = {
  title: 'Ce que change une société à Hong Kong',
  items: [
    {
      title: 'Le même résultat que ta LLC US',
      text: 'Régime offshore : 0 % à Hong Kong, imposée aux Émirats où elle est dirigée. Déclarée des deux côtés, donc légale et durable.',
    },
    {
      title: 'Un compte qui ne bloque pas',
      text: 'Multi-devises non résident, Airwallex et équivalents : pas de solde minimum, compliance allégée, taux de change compétitifs.',
    },
    {
      title: 'Tes fournisseurs payés en yuan',
      text: 'Tu commerces dans leur devise, sans frais de change à chaque virement, et des PSP qui bloquent nettement moins.',
    },
  ],
} as const;

export const STEPS = {
  title: 'Comment ça se passe',
  items: [
    { title: 'Tu réserves', text: 'Tu choisis ton créneau. Nom et e-mail suffisent.' },
    { title: '20 min en visio', text: 'On compare ta LLC US et une société à Hong Kong : banking, PSP, fournisseurs, coût de fonctionnement.' },
    { title: 'Tu repars avec une réponse', text: 'Hong Kong fait mieux pour toi, ou pas : on te le dit. Si oui, on gère tout, de la création au compte bancaire.' },
  ],
} as const;

export const BOOKING = {
  title: 'Réserve tes 20 minutes',
  text: 'En visio, en français. Nom et e-mail suffisent.',
  confirmed: 'C’est réservé. Tu reçois l’invitation et le lien de visio par e-mail.',
} as const;

export const ABOUT = {
  title: 'Qui est derrière',
  firm: 'Daftime Advisory, cabinet basé à Dubaï, avec un bureau à Hong Kong. On connaît les deux administrations et la façon dont elles fonctionnent.',
  bio:
    'J’accompagne des e-commerçants installés aux Émirats sur leur structure, leur banking et leur ' +
    'comptabilité. Mon parti pris : te dire simplement si Hong Kong fait mieux que ta LLC pour toi, et ' +
    'par quoi commencer.',
  servicesLead: 'Si on travaille ensemble, un seul package et un seul interlocuteur :',
  services: [
    'Création de la société à Hong Kong et demande du régime offshore',
    'Secrétariat, comptabilité et audit annuel à Hong Kong',
    'Ouverture des comptes multi-devises',
    'Déclaration et comptabilité de la société aux Émirats',
  ],
} as const;

export const FAQ = [
  {
    q: 'Le 0 % à Hong Kong, c’est automatique ?',
    a: 'Non. Le régime offshore se demande auprès de l’administration de Hong Kong, et il faut montrer que l’activité n’est pas exercée sur place. On monte le dossier et on tient les justificatifs chaque année.',
  },
  {
    q: 'Je dois fermer ma LLC US ?',
    a: 'Pas forcément. Pendant l’appel, on compare les deux. Si la LLC reste le bon outil pour toi, on te le dit. Si Hong Kong fait mieux, on organise la bascule.',
  },
  {
    q: 'C’est légal ?',
    a: 'Oui, parce que la société est déclarée des deux côtés : offshore à Hong Kong, et détenue et dirigée depuis les Émirats, donc imposée aux Émirats. C’est le contraire des montages qui ne paient d’impôt nulle part.',
  },
  {
    q: 'Combien ça coûte ?',
    a: 'Un package global : création, secrétariat, comptabilité et audit à Hong Kong, plus la déclaration aux Émirats. Le tarif dépend de ta structure, il t’est annoncé dans la proposition qui suit l’appel.',
  },
] as const;

export const FINAL_CTA = {
  title: 'Vingt minutes pour comparer les deux',
  text: 'On regarde ta LLC, ton banking et tes fournisseurs. Tu repars avec une réponse claire, que tu travailles avec nous ou non.',
} as const;

export const DOC_TITLE = 'Société à Hong Kong depuis les Émirats — Daftime';
