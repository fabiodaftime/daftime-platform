// TEXTES DES SÉQUENCES DE MAILS ADVISORY (phase 73). Séparés des règles pour être relus et modifiés sans toucher
// au code. Tout changement ici change l'empreinte de la séquence : elle doit être réapprouvée dans l'écran
// Commercial → Séquences avant de repartir.
//
// REGISTRE : « tu », langage du métier, pas de jargon comptable. Aucun tiret long. Un seul bouton par mail.
// RIEN D'INVENTÉ : chiffres et exemples repris des e-books (restaurant exemple de 60 places, 38 000 € en banque
// début décembre) et de la landing /restauration (30 minutes en visio, diagnostic sous 48 heures, tarif annoncé
// après le premier diagnostic). Pas de nombre de clients, pas de témoignage, pas de prix.
// Le rappel « le dashboard vient avec un directeur financier » est ajouté à chaque mail par le rendu
// (OFFER_NOTE, mailSequences.ts) : ne pas le répéter dans les textes.
import { SITE, byCountry, bySector, money, type Ctx, type SequenceDef, type SequenceKey } from "./mailSequences.ts";

/** Landing de l’autre e-book, dans le marché du lecteur quand la page existe pour lui (ae, hk, pt). */
const ebookUrl = (ebook: "10-chiffres" | "tresorerie", c: Ctx) =>
  `${SITE}/ebook/${ebook}?${c.country && c.country !== "fr" ? `m=${c.country}&` : ""}utm_source=email&utm_medium=sequence`;

const CTA_RDV = "Prendre 30 minutes avec un directeur financier";
const RDV_LINE = "30 minutes en visio, en français. On regarde ta situation, on récupère tes documents pendant l’appel, et 48 heures plus tard tu reçois ton premier diagnostic.";

const DIX_CHIFFRES: SequenceDef = {
  key: "ebook-10-chiffres",
  name: "E-book « Les 10 chiffres »",
  entry: "Tout lead qui a téléchargé l’e-book « Les 10 chiffres » et n’a pas encore échangé avec l’équipe.",
  why: "Tu reçois ce mail parce que tu as téléchargé l’e-book « Les 10 chiffres » de Daftime.",
  mails: [
    {
      delayDays: 2,
      subject: () => "Par lequel des 10 chiffres commencer",
      preheader: () => "Un seul chiffre pour démarrer : ce que te coûtent tes matières et ton équipe.",
      body: (c: Ctx) => [
        "Tu as téléchargé « Les 10 chiffres qu’un restaurateur doit regarder chaque semaine ». Dix chiffres d’un coup, c’est beaucoup. Si tu ne dois en suivre qu’un pour commencer, prends celui-ci.",
        "**Ce que te coûtent tes matières et ton équipe, ensemble, par rapport à ton chiffre d’affaires.** Dans un restaurant, environ 60 % du chiffre d’affaires part là. Le repère de l’e-book : rester sous 65 %.",
        `Pourquoi lui d’abord : c’est là que la marge se joue. Dans le restaurant exemple de l’e-book (60 places), un seul point de food cost en trop coûte environ ${money(c, { EUR: "6 700 €", AED: "28 000 AED", HKD: "60 000 HKD" })} par an.`,
        "Fais le calcul sur ta dernière semaine complète : achats de matières plus salaires, divisés par le chiffre d’affaires hors taxes. Si tu n’arrives pas à sortir ce chiffre en moins de dix minutes, c’est déjà une information.",
        "Et si tu veux qu’on le sorte ensemble sur tes vrais chiffres :",
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 3,
      subject: () => "Le chiffre à afficher en cuisine",
      preheader: () => "Combien de couverts par jour avant de gagner le premier euro.",
      body: (c: Ctx) => [
        "Deuxième chiffre de l’e-book que je te conseille de sortir : **ton seuil de rentabilité, en couverts par jour**.",
        "C’est le nombre de couverts qu’il te faut chaque jour pour payer le loyer, l’équipe et les charges avant de gagner quoi que ce soit. Dit en couverts, tout le monde le comprend : toi, ton chef, ta salle.",
        byCountry(c, {
          hk: "Avec les loyers de Hong Kong, ce chiffre n’est pas une option : c’est lui qui dit si un mardi calme est un problème ou non.",
          ae: "À Dubaï, entre le loyer et l’été qui vide les salles, c’est le chiffre qui te dit quels mois tu dois financer et lesquels te financent.",
          autre: "C’est lui qui dit si un mardi calme est un problème, ou juste un mardi.",
        }),
        "Le piège : il bouge. Une hausse de loyer, une embauche, un fournisseur qui augmente, et ton seuil monte sans que personne ne te prévienne. Il se recalcule tous les mois, pas une fois à l’ouverture.",
        "Si tu veux connaître le tien, on le calcule avec toi :",
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 4,
      subject: () => "Pourquoi tes comptes arrivent trop tard",
      preheader: () => "Ta caisse, ta banque et ton comptable ne racontent pas la même histoire.",
      body: () => [
        "Les comptes annuels arrivent avec 2 à 4 mois de retard. Quand tu découvres qu’un trimestre a dérapé, il est fini depuis longtemps : trop tard pour corriger.",
        "Et entre-temps, tu as trois sources qui ne racontent pas la même histoire : ta caisse, ta banque et ton comptable. Laquelle croire pour décider ?",
        "C’est exactement ce qu’on fait chez Daftime :",
        { list: [
          "**Un audit de fiabilité** de tes chiffres : caisse, banque et comptabilité rapprochées.",
          "**Ton dashboard de pilotage** : marge, food cost, coût du personnel, livraison, trésorerie à 13 semaines.",
          "**Une restitution par un directeur financier**, qui te présente le dashboard et ce qu’il en lit.",
          "**Des recommandations chiffrées**, à appliquer dans ton établissement.",
        ] },
        "Le premier échange dure 30 minutes et sert à voir si ça vaut le coup pour toi.",
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 5,
      subject: () => "Le rituel du lundi, sans y passer ton dimanche",
      preheader: () => "30 minutes par semaine, à condition que les chiffres soient déjà prêts.",
      body: () => [
        "L’e-book se termine sur le rituel du lundi : 30 minutes pour regarder tes chiffres de la semaine et décider quoi changer.",
        "Sur le papier, c’est simple. En pratique, ce qui prend du temps n’est pas de regarder les chiffres : c’est de les sortir. Exporter la caisse, pointer la banque, retrouver les factures. Résultat, le rituel saute dès la deuxième semaine chargée.",
        "Notre travail, c’est de t’enlever cette partie. Tes chiffres arrivent prêts, vérifiés, et un directeur financier te dit lesquels méritent ton attention ce mois-ci. Toi, tu gardes les 30 minutes de décision.",
        "Comment ça démarre :",
        RDV_LINE,
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 7,
      subject: () => "Dernier mail sur les 10 chiffres",
      preheader: () => "Ce que je te propose, et je ne t’écris plus à ce sujet.",
      body: (c: Ctx) => [
        "C’est mon dernier mail sur les 10 chiffres. Après, je te laisse tranquille.",
        "Si tu as commencé à suivre tes chiffres seul avec l’e-book : bravo, continue, c’est fait pour ça.",
        "Si tu n’as pas eu le temps, ou si tes chiffres ne sortent pas facilement, c’est le signe qu’il te manque quelqu’un pour les préparer et les lire avec toi. Deux façons d’avancer :",
        { list: [
          "Tu prends rendez-vous : 30 minutes en visio, et tu repars avec une idée claire de ce qu’on peut faire pour ton établissement.",
          "Tu réponds à ce mail avec ta question, je te réponds moi-même.",
        ] },
        { cta: CTA_RDV },
        `Et si c’est ta trésorerie qui t’inquiète plus que ta marge, notre autre e-book traite la prévision à 13 semaines : [Trésorerie à 3 mois](${ebookUrl("tresorerie", c)}).`,
      ],
    },
  ],
};

const TRESORERIE: SequenceDef = {
  key: "ebook-tresorerie",
  name: "E-book « Trésorerie à 3 mois »",
  entry: "Tout lead qui a téléchargé l’e-book « Trésorerie à 3 mois » et n’a pas encore échangé avec l’équipe.",
  why: "Tu reçois ce mail parce que tu as téléchargé l’e-book « Trésorerie à 3 mois » de Daftime.",
  mails: [
    {
      delayDays: 2,
      subject: (c: Ctx) => `${money(c, { EUR: "38 000 € en banque, 200 € en février", AED: "160 000 AED en banque, 800 AED en février", HKD: "340 000 HKD en banque, 1 800 HKD en février" })}`,
      preheader: () => "Le point bas n’arrive pas pendant le mois calme, mais plusieurs semaines après.",
      body: (c: Ctx) => [
        "Tu as téléchargé « Trésorerie : ne plus jamais être surpris à 3 mois ». Je reviens sur son exemple, parce qu’il résume tout.",
        `Le restaurant de l’e-book a ${money(c, { EUR: "38 000 €", AED: "environ 160 000 AED", HKD: "environ 340 000 HKD" })} en banque début décembre. Les fêtes s’annoncent bien. Sa prévision montre pourtant un point bas à ${money(c, { EUR: "200 €", AED: "800 AED", HKD: "1 800 HKD" })} en février.`,
        byCountry(c, {
          ae: "Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent la TVA du trimestre, le loyer et les factures différées.",
          hk: "Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent le double salaire, l’impôt provisionnel et les factures différées.",
          autre: "Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent la TVA des fêtes et les factures différées.",
        }),
        "Ce restaurant est rentable. Il n’a simplement pas regardé trois mois devant lui.",
        "**La question pour toi cette semaine :** quel est ton point bas des 13 prochaines semaines, et quel jour tombe-t-il ? Si tu ne sais pas répondre, c’est le premier chantier.",
        "On peut le calculer ensemble sur tes chiffres :",
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 3,
      subject: () => "L’argent sur ton compte qui n’est pas à toi",
      preheader: () => "Une bonne partie de ton solde est déjà due.",
      body: (c: Ctx) => [
        "Deuxième piège de l’e-book, le plus courant : regarder son solde bancaire et croire que c’est son argent.",
        "Dans le restaurant exemple, 59 % du solde est déjà dû : taxes, charges, primes. Il est sur le compte, mais il ne t’appartient pas.",
        byCountry(c, {
          ae: "À Dubaï, le loyer part en quelques chèques et la TVA tombe chaque trimestre : deux grosses sorties qui ne préviennent pas si tu ne les as pas posées sur un calendrier.",
          hk: "À Hong Kong, le double salaire du Nouvel An chinois et l’impôt provisionnel tombent sur les mêmes semaines que le loyer : tout se voit trois mois à l’avance, à condition de regarder.",
          pt: "Au Portugal, c’est 14 salaires par an : le subsídio de férias et le subsídio de Natal se préparent des mois à l’avance, comme l’IVA.",
          autre: "La taxe collectée auprès de tes clients, les charges sociales, les primes : tout ça dort sur ton compte en attendant sa date.",
        }),
        "Le réflexe à prendre : chaque semaine, retire de ton solde ce qui est déjà dû. Ce qui reste, c’est ta vraie marge de manœuvre.",
        "Si tu veux voir ce calcul fait sur ton établissement :",
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 4,
      subject: () => "Ta prévision à 13 semaines : qui la tient à jour ?",
      preheader: () => "Une prévision ne vaut que si elle est refaite chaque semaine.",
      body: () => [
        "La méthode de l’e-book tient en 5 étapes et une feuille de calcul. Le plus dur n’est pas de la construire : c’est de la tenir à jour, semaine après semaine, quand le service t’attend.",
        "Une prévision faite une fois est fausse au bout d’un mois. Et une prévision fausse est pire que pas de prévision : elle rassure à tort.",
        "C’est ce qu’on prend en charge chez Daftime :",
        { list: [
          "**Un audit de fiabilité** de tes chiffres : caisse, banque et comptabilité rapprochées.",
          "**Ton dashboard de pilotage**, avec ta trésorerie à 13 semaines et tes grosses échéances (loyer, taxes, primes) posées à leur date.",
          "**Un directeur financier** qui te le présente et te dit ce qu’il y lit.",
          "**Des recommandations chiffrées**, à appliquer dans ton établissement.",
        ] },
        "Le premier échange dure 30 minutes.",
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 5,
      subject: () => "Si ta prévision passe sous zéro",
      preheader: () => "Trois mois d’avance, c’est le temps qu’il faut pour agir sans subir.",
      body: () => [
        "L’e-book se termine sur le plan d’action quand la prévision passe sous zéro, du levier le plus rapide au plus lent.",
        "Ce plan marche à une condition : le voir venir. À trois mois, tu négocies un délai avec un fournisseur, tu décales un achat, tu prépares ta banque. À trois semaines, tu subis.",
        "Avoir quelqu’un qui regarde tes 13 prochaines semaines chaque mois, c’est ce qui fait la différence entre les deux. C’est le rôle du directeur financier qui accompagne ton dashboard.",
        "Comment ça démarre :",
        RDV_LINE,
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 7,
      subject: () => "Dernier mail sur ta trésorerie",
      preheader: () => "Ce que je te propose, et je ne t’écris plus à ce sujet.",
      body: (c: Ctx) => [
        "C’est mon dernier mail sur la trésorerie. Après, je te laisse tranquille.",
        "Si tu as construit ta prévision à 13 semaines avec l’e-book : bravo, garde le rythme d’une mise à jour par semaine.",
        "Si elle n’existe pas encore, ou si elle n’est déjà plus à jour, deux façons d’avancer :",
        { list: [
          "Tu prends rendez-vous : 30 minutes en visio, et tu repars avec une idée claire de ton point bas et de ce qu’on peut faire pour ton établissement.",
          "Tu réponds à ce mail avec ta question, je te réponds moi-même.",
        ] },
        { cta: CTA_RDV },
        `Et si c’est ta marge qui t’inquiète plus que ta trésorerie, notre autre e-book donne les repères à regarder chaque semaine : [Les 10 chiffres du restaurateur](${ebookUrl("10-chiffres", c)}).`,
      ],
    },
  ],
};

const CTA_REPRISE = "Reprendre rendez-vous";

const APRES_RDV: SequenceDef = {
  key: "apres-rdv",
  name: "Après un rendez-vous resté sans suite",
  entry: "Tout lead dont le rendez-vous a eu lieu (RDV fait, diagnostic ou proposition), sans mouvement depuis 10 jours et sans prochaine action prévue par l’équipe.",
  why: "Tu reçois ce mail parce que tu as échangé avec l’équipe Daftime.",
  mails: [
    {
      delayDays: 0,
      subject: () => "On reprend où on s’était arrêtés ?",
      preheader: () => "La suite tient souvent à quelques documents.",
      body: (c: Ctx) => [
        "On a échangé il y a quelque temps sur tes chiffres, et je n’ai pas vu la suite passer. Je préfère te demander directement plutôt que de supposer.",
        "Le plus souvent, ce qui bloque, ce sont les documents : on se dit qu’on les enverra quand ils seront propres, et le quotidien reprend le dessus.",
        bySector(c, {
          restaurant: "Pas besoin qu’ils soient propres. Envoie ce que tu as sous la main : exports de ta caisse, relevés bancaires, rapports de tes plateformes de livraison, masse salariale. On te demande le reste.",
          autre: "Pas besoin qu’ils soient propres. Envoie ce que tu as sous la main : tes ventes, tes relevés bancaires, ta masse salariale. On te demande le reste.",
        }),
        "Si c’est autre chose qui t’a arrêté (le moment, le budget, un doute), dis-le-moi en réponse à ce mail, en une ligne. Ça m’aide plus qu’un silence.",
        "Et si tu veux simplement reprendre la discussion :",
        { cta: CTA_REPRISE },
      ],
    },
    {
      delayDays: 5,
      subject: () => "Ce que tu vois dans ton dashboard, concrètement",
      preheader: () => "Chaque mois, trois points à regarder. Une ligne chacun.",
      body: (c: Ctx) => [
        "Un mot sur ce que tu reçois vraiment, parce que « dashboard » ne veut pas dire grand-chose tant qu’on ne l’a pas eu entre les mains.",
        "Chaque mois, il s’ouvre sur **trois points à regarder, une ligne chacun**. Pas quarante indicateurs : les trois qui comptent ce mois-ci pour ton activité.",
        bySector(c, {
          restaurant: "Derrière, pour ton restaurant : ta marge après matières puis après personnel, ton food cost, ton point mort en couverts par jour, ce que te laisse vraiment la livraison, et ta trésorerie sur les 13 prochaines semaines.",
          hotel: "Derrière, pour ton hôtel : ton taux d’occupation, ton prix moyen par chambre, ton revenu par chambre disponible, ce qui reste après les coûts directs et le personnel, et ta trésorerie sur les 13 prochaines semaines.",
          ecommerce: "Derrière, pour ta boutique : ce qu’il te reste vraiment par commande une fois le produit, la livraison et la pub payés, le niveau de rentabilité publicitaire en dessous duquel tu perds de l’argent, et ta trésorerie sur les 13 prochaines semaines.",
          autre: "Derrière : ta marge réelle, étape par étape, et ta trésorerie sur les 13 prochaines semaines.",
        }),
        "Les chiffres sont rapprochés entre tes sources avant de t’arriver : si deux d’entre elles ne disent pas la même chose, on te le dit au lieu de choisir à ta place.",
        { cta: CTA_REPRISE },
      ],
    },
    {
      delayDays: 7,
      subject: () => "Ce que ça te demande, à toi",
      preheader: () => "Peu de choses : tes documents, et un échange par mois.",
      body: () => [
        "Tu te dis peut-être : « je n’ai pas le temps de m’occuper de ça en plus ».",
        "Voilà ce que ça te demande réellement :",
        { list: [
          "**Au départ** : tes documents des derniers mois, tels qu’ils sont.",
          "**Chaque mois** : les documents du mois, ou rien du tout si tes outils sont connectés.",
          "**Un échange** avec ton directeur financier, pour lire le rapport ensemble et décider.",
        ] },
        "Le reste, c’est notre travail : rapprocher, vérifier, calculer, et te dire quoi regarder.",
        "Le tarif dépend de la taille de ton établissement et du nombre de sites. Il t’est annoncé après le premier diagnostic.",
        { cta: CTA_REPRISE },
      ],
    },
    {
      delayDays: 10,
      subject: () => "Je clos ton dossier ?",
      preheader: () => "Dernier mail de ma part, promis.",
      body: () => [
        "Je n’ai pas eu de nouvelles, donc je pars du principe que ce n’est pas le bon moment. Aucun souci : c’est mon dernier mail.",
        "Si je me trompe, deux options :",
        { list: [
          "Tu réponds « on reprend » à ce mail, et je te recontacte.",
          "Tu reprends directement un créneau avec le bouton ci-dessous.",
        ] },
        { cta: CTA_REPRISE },
        "Et si ce n’est vraiment pas pour maintenant, garde ce mail : le jour où tes chiffres te posent une question, tu sais où me trouver.",
      ],
    },
  ],
};

export const SEQUENCES: Record<SequenceKey, SequenceDef> = {
  "ebook-10-chiffres": DIX_CHIFFRES,
  "ebook-tresorerie": TRESORERIE,
  "apres-rdv": APRES_RDV,
};
