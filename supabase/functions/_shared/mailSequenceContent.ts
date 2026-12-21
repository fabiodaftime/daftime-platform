// TEXTES DES SÉQUENCES DE MAILS ADVISORY (phase 73, mise en page 73b). Séparés des règles pour être relus et
// modifiés sans toucher au code. Tout changement ici change l'empreinte de la séquence : elle doit être réapprouvée
// dans l'écran Commercial → Séquences avant de repartir.
//
// REGISTRE : « tu », langage du métier, pas de jargon comptable. Aucun tiret long. Un seul bouton par mail.
// OBJETS : personnels (prénom, nom de l'établissement quand il est propre), jamais racoleurs : l'objet dit ce que
// le mail contient. `named` pose le prénom en tête, `fit` garde la première proposition qui tient en 70 caractères.
// VISUELS : chaque mail porte au moins un schéma ou un encadré (mailSequenceLayout.ts), dessiné sans image.
// RIEN D'INVENTÉ : chiffres, repères et graphiques repris des e-books (restaurant exemple de 60 places : food cost
// à 33,1 %, 6 700 € par point et par an, 38 000 € en banque début décembre, point bas à 200 € le 22 février, 59 %
// du solde déjà dû) et de la landing /restauration (30 minutes en visio, diagnostic sous 48 heures, tarif annoncé
// après le premier diagnostic). Pas de nombre de clients, pas de témoignage, pas de prix.
// Le rappel « le dashboard vient avec un directeur financier » est ajouté à chaque mail par le rendu
// (OFFER_NOTE, mailSequences.ts) : ne pas le répéter dans les textes.
import { SITE, byCountry, companyOf, fit, money, named, type Block, type Ctx, type SequenceDef, type SequenceKey } from "./mailSequences.ts";

/** Landing de l’autre e-book, dans le marché du lecteur quand la page existe pour lui (ae, hk, pt). */
const ebookUrl = (ebook: "10-chiffres" | "tresorerie", c: Ctx) =>
  `${SITE}/ebook/${ebook}?${c.country && c.country !== "fr" ? `m=${c.country}&` : ""}utm_source=email&utm_medium=sequence`;

const CTA_RDV = "Prendre 30 minutes avec un directeur financier";
const CTA_REPRISE = "Reprendre rendez-vous";

/** Comment ça démarre (landing /restauration). */
const DEMARRAGE: Block = { etapes: { title: "Comment ça démarre", items: [
  { title: "30 minutes en visio, en français", text: "On regarde ta situation." },
  { title: "Tes documents", text: "On les récupère pendant l’appel, tels qu’ils sont." },
  { title: "48 heures plus tard", text: "Tu reçois ton premier diagnostic." },
] } };

/** Les deux façons d'avancer, en fin de séquence e-book. */
const DEUX_FACONS = (rdv: string): Block => ({ etapes: { title: "Deux façons d’avancer", items: [
  { title: "Tu prends rendez-vous", text: rdv },
  { title: "Tu réponds à ce mail", text: "Avec ta question. Je te réponds moi-même." },
] } });

const DIX_CHIFFRES: SequenceDef = {
  key: "ebook-10-chiffres",
  name: "E-book « Les 10 chiffres »",
  kicker: "Les 10 chiffres",
  entry: "Tout lead qui a téléchargé l’e-book « Les 10 chiffres » et n’a pas encore échangé avec l’équipe.",
  why: "Tu reçois ce mail parce que tu as téléchargé l’e-book « Les 10 chiffres » de Daftime.",
  mails: [
    {
      delayDays: 2,
      subject: (c: Ctx) => named(c, "Si tu ne suis qu’un chiffre cette semaine"),
      preheader: () => "Matières et équipe, ensemble : c’est là que ta marge se joue.",
      title: () => ["Si tu ne suis qu’un chiffre,", "prends celui-ci."],
      body: (c: Ctx) => {
        const company = companyOf(c.company);
        return [
          "Tu as téléchargé « Les 10 chiffres qu’un restaurateur doit regarder chaque semaine ». Dix d’un coup, c’est beaucoup. Si tu ne dois en suivre qu’un pour commencer, prends celui-ci.",
          { encadre: { label: "Le premier chiffre à sortir", text: "**Ce que te coûtent tes matières et ton équipe, ensemble, par rapport à ton chiffre d’affaires.** Dans un restaurant, environ 60 % du chiffre d’affaires part là." } },
          { barres: { title: "Les repères de l’e-book · en % du chiffre d’affaires", rows: [
            { label: "Food cost", value: "28 à 32 %", pct: 32 },
            { label: "Coût du personnel", value: "25 à 35 %", pct: 35 },
            { label: "Matières et personnel, ensemble", value: "moins de 65 %", pct: 65, tone: "sable" },
          ], note: "Le repère à tenir : rester sous 65 %." } },
          { chiffre: { value: money(c, { EUR: "6 700 €", AED: "28 000 AED", HKD: "60 000 HKD" }), label: "par an : ce que coûte **un seul point** de food cost en trop dans le restaurant exemple de l’e-book (60 places)." } },
          `${company ? `Fais le calcul pour ${company}, sur ta dernière semaine complète` : "Fais le calcul sur ta dernière semaine complète"} : achats de matières plus salaires, divisés par le chiffre d’affaires hors taxes. Si tu n’arrives pas à sortir ce chiffre en moins de dix minutes, c’est déjà une information.`,
          { cta: CTA_RDV, lead: "On le sort ensemble, sur tes vrais chiffres." },
        ];
      },
    },
    {
      delayDays: 3,
      subject: (c: Ctx) => {
        const company = companyOf(c.company);
        return fit(...(company ? [`${company} : combien de couverts avant le premier euro ?`] : []), named(c, "Combien de couverts avant ton premier euro ?"));
      },
      preheader: () => "Ton seuil de rentabilité, dit en couverts par jour : tout le monde le comprend.",
      title: () => ["Combien de couverts par jour", "avant ton premier euro ?"],
      body: (c: Ctx) => [
        "Deuxième chiffre de l’e-book à sortir : **ton seuil de rentabilité, en couverts par jour**. C’est le nombre de couverts qu’il te faut chaque jour pour payer le loyer, l’équipe et les charges avant de gagner quoi que ce soit.",
        { etapes: { title: "Le calcul, en trois lignes", items: [
          { title: "Tes charges fixes du mois", text: "Loyer, équipe, abonnements, assurances : tout ce qui tombe même si la salle est vide." },
          { title: "Ce qu’un couvert te laisse", text: "Ton ticket moyen hors taxes, moins les matières qu’il consomme." },
          { title: "La division", text: "Tes charges fixes, divisées par ce que laisse un couvert, puis par tes jours d’ouverture." },
        ] } },
        byCountry(c, {
          hk: "Avec les loyers de Hong Kong, ce chiffre n’est pas une option : c’est lui qui dit si un mardi calme est un problème ou non.",
          ae: "À Dubaï, entre le loyer et l’été qui vide les salles, c’est le chiffre qui te dit quels mois tu dois financer et lesquels te financent.",
          autre: "C’est lui qui dit si un mardi calme est un problème, ou juste un mardi.",
        }),
        { encadre: { label: "Le piège", text: "**Il bouge.** Une hausse de loyer, une embauche, un fournisseur qui augmente, et ton seuil monte sans que personne ne te prévienne. Il se recalcule tous les mois, pas une fois à l’ouverture." } },
        "Dit en couverts, tout le monde le comprend : toi, ton chef, ta salle. C’est pour ça que l’e-book conseille de l’afficher en cuisine.",
        { cta: CTA_RDV, lead: "On calcule le tien avec toi." },
      ],
    },
    {
      delayDays: 4,
      subject: () => "Ta caisse et ta banque ne disent pas la même chose",
      preheader: () => "Et tes comptes annuels arrivent 2 à 4 mois trop tard pour corriger.",
      title: () => ["Trois sources,", "trois histoires différentes."],
      body: () => [
        "Les comptes annuels arrivent avec 2 à 4 mois de retard. Quand tu découvres qu’un trimestre a dérapé, il est fini depuis longtemps : trop tard pour corriger.",
        { barres: { title: "Quand tu apprends qu’un mois a dérapé", rows: [
          { label: "Avec tes comptes annuels", value: "2 à 4 mois après", pct: 100, tone: "sable" },
          { label: "Avec un dashboard mensuel", value: "le mois suivant", pct: 25 },
        ] } },
        "Et entre-temps, tu as trois sources qui ne racontent pas la même histoire : ta caisse, ta banque et ton comptable. Laquelle croire pour décider ?",
        { etapes: { title: "Ce qu’on fait chez Daftime", items: [
          { title: "Un audit de fiabilité", text: "Caisse, banque et comptabilité rapprochées." },
          { title: "Ton dashboard de pilotage", text: "Marge, food cost, coût du personnel, livraison, trésorerie à 13 semaines." },
          { title: "Une restitution par un directeur financier", text: "Il te présente le dashboard et ce qu’il en lit." },
          { title: "Des recommandations chiffrées", text: "À appliquer dans ton établissement." },
        ] } },
        { cta: CTA_RDV, lead: "Le premier échange dure 30 minutes et sert à voir si ça vaut le coup pour toi." },
      ],
    },
    {
      delayDays: 5,
      subject: (c: Ctx) => named(c, "Ton lundi matin en 30 minutes"),
      preheader: () => "À condition que tes chiffres soient déjà prêts quand tu t’assieds.",
      title: () => ["Le rituel du lundi,", "sans y passer ton dimanche."],
      body: () => [
        "L’e-book se termine sur le rituel du lundi : 30 minutes pour regarder tes chiffres de la semaine et décider quoi changer. Sur le papier, c’est simple.",
        { duel: {
          left: { label: "Ce qui compte", lines: ["Regarder tes chiffres.", "Décider quoi changer."] },
          right: { label: "Ce qui prend ton temps", lines: ["Exporter la caisse.", "Pointer la banque.", "Retrouver les factures."] },
        } },
        "Résultat : le rituel saute dès la deuxième semaine chargée. Notre travail, c’est de t’enlever la colonne de droite. Tes chiffres arrivent prêts, vérifiés, et un directeur financier te dit lesquels méritent ton attention ce mois-ci.",
        DEMARRAGE,
        { cta: CTA_RDV, lead: "Toi, tu gardes les 30 minutes de décision." },
      ],
    },
    {
      delayDays: 7,
      subject: () => "Mon dernier mail sur les 10 chiffres",
      preheader: () => "Deux façons d’avancer, et je ne t’écris plus à ce sujet.",
      title: () => ["Dernier mail.", "Après, je te laisse tranquille."],
      body: (c: Ctx) => [
        "C’est mon dernier mail sur les 10 chiffres. Si tu as commencé à suivre tes chiffres seul avec l’e-book : bravo, continue, c’est fait pour ça.",
        "Si tu n’as pas eu le temps, ou si tes chiffres ne sortent pas facilement, c’est le signe qu’il te manque quelqu’un pour les préparer et les lire avec toi.",
        DEUX_FACONS("30 minutes en visio, et tu repars avec une idée claire de ce qu’on peut faire pour ton établissement."),
        { cta: CTA_RDV },
        { encadre: { label: "Si c’est ta trésorerie qui t’inquiète", text: `Notre autre e-book traite la prévision à 13 semaines : [Trésorerie à 3 mois](${ebookUrl("tresorerie", c)}).` } },
      ],
    },
  ],
};

/** Solde en fin de semaine du restaurant exemple (graphique de l'e-book, page 5), en milliers d'euros. */
const SOLDE_EXEMPLE = [50, 37, 50, 38, 42, 42, 28, 18.5, 17, 13, 5, 0.2, 1.3];
const SEUIL_EXEMPLE = 15;
const SEMAINES = ["7/12", "", "21/12", "", "4/1", "", "18/1", "", "1/2", "", "15/2", "", "1/3"];

const TRESORERIE: SequenceDef = {
  key: "ebook-tresorerie",
  name: "E-book « Trésorerie à 3 mois »",
  kicker: "Trésorerie à 3 mois",
  entry: "Tout lead qui a téléchargé l’e-book « Trésorerie à 3 mois » et n’a pas encore échangé avec l’équipe.",
  why: "Tu reçois ce mail parce que tu as téléchargé l’e-book « Trésorerie à 3 mois » de Daftime.",
  mails: [
    {
      delayDays: 2,
      // Sans prénom : « Karim, 38 000 € en banque » se lirait comme son propre solde.
      subject: (c: Ctx) => money(c, { EUR: "38 000 € en banque, 200 € en février", AED: "160 000 AED en banque, 800 AED en février", HKD: "340 000 HKD en banque, 1 800 HKD en février" }),
      preheader: () => "Le point bas n’arrive pas pendant le mois calme, mais plusieurs semaines après.",
      title: (c: Ctx) => [money(c, { EUR: "38 000 € en banque.", AED: "160 000 AED en banque.", HKD: "340 000 HKD en banque." }), money(c, { EUR: "200 € en février.", AED: "800 AED en février.", HKD: "1 800 HKD en février." })],
      body: (c: Ctx) => {
        const company = companyOf(c.company);
        return [
          "Tu as téléchargé « Trésorerie : ne plus jamais être surpris à 3 mois ». Je reviens sur son exemple, parce qu’il résume tout.",
          `Le restaurant de l’e-book a ${money(c, { EUR: "38 000 €", AED: "environ 160 000 AED", HKD: "environ 340 000 HKD" })} en banque début décembre. Les fêtes s’annoncent bien. Voici ce que montre sa prévision, semaine après semaine.`,
          { courbe: {
            title: "Le restaurant exemple · solde en fin de semaine",
            points: SOLDE_EXEMPLE.map((k, i) => ({ level: (k / 50) * 100, low: k < SEUIL_EXEMPLE, tick: SEMAINES[i] || undefined })),
            callout: `Point bas : ${money(c, { EUR: "200 €", AED: "800 AED", HKD: "1 800 HKD" })}, le 22 février`,
            legend: ["Au-dessus du seuil de sécurité", "Sous le seuil"],
            note: byCountry(c, {
              ae: "Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent la TVA du trimestre, le loyer et les factures différées.",
              hk: "Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent le double salaire, l’impôt provisionnel et les factures différées.",
              autre: "Le point bas n’arrive pas pendant le mois le plus calme, mais plusieurs semaines après, quand tombent la TVA des fêtes et les factures différées.",
            }),
          } },
          "Ce restaurant est rentable. Il n’a simplement pas regardé trois mois devant lui.",
          { encadre: { label: "La question de la semaine", text: `${company ? `Pour ${company} : quel` : "Quel"} est ton point bas des 13 prochaines semaines, et quel jour tombe-t-il ? Si tu ne sais pas répondre, c’est le premier chantier.` } },
          { cta: CTA_RDV, lead: "On le calcule ensemble, sur tes chiffres." },
        ];
      },
    },
    {
      delayDays: 3,
      subject: (c: Ctx) => named(c, "L’argent sur ton compte qui n’est pas à toi"),
      preheader: () => "Dans le restaurant exemple, 59 % du solde est déjà dû.",
      title: () => ["L’argent sur ton compte", "qui n’est pas à toi."],
      body: (c: Ctx) => [
        "Deuxième piège de l’e-book, le plus courant : regarder son solde bancaire et croire que c’est son argent.",
        { partage: { title: "Le solde du restaurant exemple", parts: [
          { label: "Taxes à reverser", pct: 24, tone: "ciel" },
          { label: "Charges du mois", pct: 17, tone: "creme" },
          { label: "Primes déjà acquises", pct: 18, tone: "coton" },
          { label: "Vraiment disponible", pct: 41, tone: "sable", strong: true },
        ], note: "59 % du solde est déjà dû. Il est sur le compte, mais il ne t’appartient pas." } },
        byCountry(c, {
          ae: "À Dubaï, le loyer part en quelques chèques et la TVA tombe chaque trimestre : deux grosses sorties qui ne préviennent pas si tu ne les as pas posées sur un calendrier.",
          hk: "À Hong Kong, le double salaire du Nouvel An chinois et l’impôt provisionnel tombent sur les mêmes semaines que le loyer : tout se voit trois mois à l’avance, à condition de regarder.",
          pt: "Au Portugal, c’est 14 salaires par an : le subsídio de férias et le subsídio de Natal se préparent des mois à l’avance, comme l’IVA.",
          autre: "La taxe collectée auprès de tes clients, les charges sociales, les primes : tout ça dort sur ton compte en attendant sa date.",
        }),
        { encadre: { label: "Le réflexe à prendre", text: "Chaque semaine, retire de ton solde ce qui est déjà dû. **Ce qui reste, c’est ta vraie marge de manœuvre.**" } },
        { cta: CTA_RDV, lead: "On fait ce calcul sur ton établissement." },
      ],
    },
    {
      delayDays: 4,
      subject: (c: Ctx) => {
        const company = companyOf(c.company);
        return fit(...(company ? [`${company} : qui tient la prévision de trésorerie à jour ?`] : []), "Qui tient ta prévision de trésorerie à jour ?");
      },
      preheader: () => "Une prévision faite une fois est fausse au bout d’un mois.",
      title: () => ["Ta prévision à 13 semaines.", "Qui la tient à jour ?"],
      body: (c: Ctx) => [
        "La méthode de l’e-book tient en 5 étapes et une feuille de calcul. Le plus dur n’est pas de la construire : c’est de la tenir à jour, semaine après semaine, quand le service t’attend.",
        { encadre: { label: "Le risque", text: "Une prévision faite une fois est fausse au bout d’un mois. Et une prévision fausse est pire que pas de prévision : **elle rassure à tort.**" } },
        { apercu: { title: "Dans ton dashboard · tes grosses échéances, à leur date", lines: (
          c.country === "ae" ? [["Loyer", "Chaque chèque, le jour où il est encaissé."], ["TVA", "Le montant du trimestre, le jour où il part."], ["Été", "Les mois creux, face à ton solde."]]
          : c.country === "hk" ? [["Loyer", "Chaque mois, à sa date."], ["Double salaire", "Le Nouvel An chinois, posé des semaines à l’avance."], ["Impôt provisionnel", "Le montant, le jour où il part."]]
          : c.country === "pt" ? [["IVA", "Le montant de la période, le jour où il part."], ["Subsídio de férias", "Posé des mois à l’avance."], ["Subsídio de Natal", "Posé des mois à l’avance."]]
          : [["Loyer", "Chaque échéance, à sa date."], ["Taxes", "Le montant collecté, le jour où il part."], ["Primes", "Posées dès qu’elles sont acquises."]]
        ).map(([tag, text]) => ({ tag, text })), note: "Ta trésorerie à 13 semaines, refaite pour toi, avec chaque grosse sortie face à ton solde." } },
        { etapes: { title: "Ce qu’on prend en charge", items: [
          { title: "Un audit de fiabilité", text: "Caisse, banque et comptabilité rapprochées." },
          { title: "Ton dashboard de pilotage", text: "Avec ta trésorerie à 13 semaines et tes grosses échéances posées à leur date." },
          { title: "Un directeur financier", text: "Il te le présente et te dit ce qu’il y lit." },
          { title: "Des recommandations chiffrées", text: "À appliquer dans ton établissement." },
        ] } },
        { cta: CTA_RDV, lead: "Le premier échange dure 30 minutes." },
      ],
    },
    {
      delayDays: 5,
      subject: () => "À 3 mois tu négocies, à 3 semaines tu subis",
      preheader: () => "Si ta prévision passe sous zéro, tout dépend du moment où tu le vois.",
      title: () => ["À 3 mois, tu négocies.", "À 3 semaines, tu subis."],
      body: () => [
        "L’e-book se termine sur le plan d’action quand la prévision passe sous zéro, du levier le plus rapide au plus lent. Ce plan marche à une condition : le voir venir.",
        { duel: {
          left: { label: "Vu à 3 mois", lines: ["Tu négocies un délai avec un fournisseur.", "Tu décales un achat.", "Tu prépares ta banque."] },
          right: { label: "Vu à 3 semaines", lines: ["Tu subis."] },
        } },
        "Avoir quelqu’un qui regarde tes 13 prochaines semaines chaque mois, c’est ce qui fait la différence entre les deux colonnes. C’est le rôle du directeur financier qui accompagne ton dashboard.",
        DEMARRAGE,
        { cta: CTA_RDV },
      ],
    },
    {
      delayDays: 7,
      subject: (c: Ctx) => named(c, "Mon dernier mail sur ta trésorerie"),
      preheader: () => "Deux façons d’avancer, et je ne t’écris plus à ce sujet.",
      title: () => ["Dernier mail.", "Après, je te laisse tranquille."],
      body: (c: Ctx) => [
        "C’est mon dernier mail sur la trésorerie. Si tu as construit ta prévision à 13 semaines avec l’e-book : bravo, garde le rythme d’une mise à jour par semaine.",
        "Si elle n’existe pas encore, ou si elle n’est déjà plus à jour, c’est qu’il te manque quelqu’un pour la tenir avec toi.",
        DEUX_FACONS("30 minutes en visio, et tu repars avec une idée claire de ton point bas et de ce qu’on peut faire pour ton établissement."),
        { cta: CTA_RDV },
        { encadre: { label: "Si c’est ta marge qui t’inquiète", text: `Notre autre e-book donne les repères à regarder chaque semaine : [Les 10 chiffres du restaurateur](${ebookUrl("10-chiffres", c)}).` } },
      ],
    },
  ],
};

const REPRISE = "Reprendre la discussion · 30 minutes en visio";

const APRES_RDV: SequenceDef = {
  key: "apres-rdv",
  name: "Après un rendez-vous resté sans suite",
  kicker: "Suite de notre échange",
  entry: "Tout lead dont le rendez-vous a eu lieu (RDV fait, diagnostic ou proposition), sans mouvement depuis 10 jours et sans prochaine action prévue par l’équipe.",
  why: "Tu reçois ce mail parce que tu as échangé avec l’équipe Daftime.",
  mails: [
    {
      delayDays: 0,
      subject: (c: Ctx) => named(c, "On reprend où on s’était arrêtés ?"),
      preheader: () => "La suite tient souvent à quelques documents, même pas propres.",
      title: () => ["On reprend", "où on s’était arrêtés ?"],
      body: (c: Ctx) => [
        "On a échangé il y a quelque temps sur tes chiffres, et je n’ai pas vu la suite passer. Je préfère te demander directement plutôt que de supposer.",
        "Le plus souvent, ce qui bloque, ce sont les documents : on se dit qu’on les enverra quand ils seront propres, et le quotidien reprend le dessus.",
        { encadre: { label: "Pas besoin qu’ils soient propres", text: "**Envoie ce que tu as sous la main.** On te demande le reste." } },
        { list: c.sector === "restaurant"
          ? ["Les exports de ta caisse", "Tes relevés bancaires", "Les rapports de tes plateformes de livraison", "Ta masse salariale"]
          : ["Tes ventes", "Tes relevés bancaires", "Ta masse salariale"] },
        "Si c’est autre chose qui t’a arrêté (le moment, le budget, un doute), dis-le-moi en réponse à ce mail, en une ligne. Ça m’aide plus qu’un silence.",
        { cta: CTA_REPRISE, label: REPRISE, lead: "Et si tu veux simplement reprendre la discussion :" },
      ],
    },
    {
      delayDays: 5,
      subject: () => "Les 3 lignes qui ouvrent ton dashboard",
      preheader: () => "Chaque mois, trois points à regarder. Une ligne chacun.",
      title: () => ["Les 3 lignes", "qui ouvrent ton dashboard."],
      body: (c: Ctx) => [
        "Un mot sur ce que tu reçois vraiment, parce que « dashboard » ne veut pas dire grand-chose tant qu’on ne l’a pas eu entre les mains.",
        "Chaque mois, il s’ouvre sur **trois points à regarder, une ligne chacun**. Pas quarante indicateurs : les trois qui comptent ce mois-ci pour ton activité.",
        c.sector === "restaurant" ? { apercu: { title: "Exemple · les 3 points du mois du restaurant de nos e-books", lines: [
          { tag: "Marge", text: `Le food cost est à 33,1 %, pour un repère de 28 à 32 %. Chaque point en trop coûte environ ${money(c, { EUR: "6 700 €", AED: "28 000 AED", HKD: "60 000 HKD" })} par an.` },
          { tag: "Trésorerie", text: `Point bas à ${money(c, { EUR: "200 €", AED: "800 AED", HKD: "1 800 HKD" })} le 22 février. La décision se prend en décembre.` },
          { tag: "Seuil", text: "Le nombre de couverts par jour à tenir ce mois-ci, recalculé avec tes charges du mois." },
        ], note: "Trois lignes. Le détail est derrière, pour qui veut creuser." } }
        : c.sector === "hotel" ? { apercu: { title: "Les 3 points du mois, pour ton hôtel", lines: [
          { tag: "Remplissage", text: "Ton taux d’occupation, ton prix moyen par chambre et ton revenu par chambre disponible." },
          { tag: "Marge", text: "Ce qui reste après les coûts directs, puis après le personnel." },
          { tag: "Trésorerie", text: "Ton point bas des 13 prochaines semaines, et sa date." },
        ], note: "Trois lignes. Le détail est derrière, pour qui veut creuser." } }
        : c.sector === "ecommerce" ? { apercu: { title: "Les 3 points du mois, pour ta boutique", lines: [
          { tag: "Marge", text: "Ce qu’il te reste vraiment par commande, une fois le produit, la livraison et la pub payés." },
          { tag: "Publicité", text: "Le niveau de rentabilité publicitaire en dessous duquel tu perds de l’argent." },
          { tag: "Trésorerie", text: "Ton point bas des 13 prochaines semaines, et sa date." },
        ], note: "Trois lignes. Le détail est derrière, pour qui veut creuser." } }
        : { apercu: { title: "Les 3 points du mois", lines: [
          { tag: "Marge", text: "Ta marge réelle, étape par étape." },
          { tag: "Trésorerie", text: "Ton point bas des 13 prochaines semaines, et sa date." },
          { tag: "Décision", text: "Ce qui mérite ton attention ce mois-ci, et pourquoi." },
        ], note: "Trois lignes. Le détail est derrière, pour qui veut creuser." } },
        "Les chiffres sont rapprochés entre tes sources avant de t’arriver : si deux d’entre elles ne disent pas la même chose, on te le dit au lieu de choisir à ta place.",
        { cta: CTA_REPRISE, label: REPRISE },
      ],
    },
    {
      delayDays: 7,
      subject: () => "Ce que ça te demande vraiment : trois choses",
      preheader: () => "Tes documents, puis un échange par mois. Le reste, c’est notre travail.",
      title: () => ["Ce que ça te demande,", "à toi."],
      body: () => [
        "Tu te dis peut-être : « je n’ai pas le temps de m’occuper de ça en plus ». Voilà ce que ça te demande réellement.",
        { etapes: { title: "Trois choses, pas une de plus", items: [
          { title: "Au départ", text: "Tes documents des derniers mois, tels qu’ils sont." },
          { title: "Chaque mois", text: "Les documents du mois, ou rien du tout si tes outils sont connectés." },
          { title: "Un échange", text: "Avec ton directeur financier, pour lire le rapport ensemble et décider." },
        ] } },
        { duel: {
          left: { label: "Ton travail", lines: ["Envoyer tes documents.", "Un échange par mois."] },
          right: { label: "Le nôtre", lines: ["Rapprocher.", "Vérifier.", "Calculer.", "Te dire quoi regarder."] },
        } },
        "Le tarif dépend de la taille de ton établissement et du nombre de sites. Il t’est annoncé après le premier diagnostic.",
        { cta: CTA_REPRISE, label: REPRISE },
      ],
    },
    {
      delayDays: 10,
      subject: (c: Ctx) => (c.prenom ? `Je clos ton dossier, ${c.prenom} ?` : "Je clos ton dossier ?"),
      preheader: () => "Dernier mail de ma part, promis.",
      title: () => ["Je clos", "ton dossier ?"],
      body: () => [
        "Je n’ai pas eu de nouvelles, donc je pars du principe que ce n’est pas le bon moment. Aucun souci : c’est mon dernier mail.",
        { etapes: { title: "Si je me trompe, deux options", items: [
          { title: "Tu réponds « on reprend » à ce mail", text: "Et je te recontacte." },
          { title: "Tu reprends directement un créneau", text: "Avec le bouton ci-dessous." },
        ] } },
        { cta: CTA_REPRISE, label: REPRISE },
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
