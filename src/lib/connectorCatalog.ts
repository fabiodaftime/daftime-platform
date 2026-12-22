// CATALOGUE DES CONNEXIONS : un seul endroit pour le nom de chaque connexion (côté cabinet et côté client), sa
// famille, ce qu'elle apporte et son GUIDE (comment la brancher). Deux guides par connexion : celui du cabinet
// (quand l'équipe branche ou accompagne) et celui du client (ce qu'il fait lui-même, dans ses mots).
// Règle de nom : « Famille · Zone ou logiciel », le prestataire technique entre parenthèses côté cabinet seulement.
// L'écran Connecteurs (ConnectorsPanel, LeanBankCard, FinverseBankCard, EnableBankingCard) lit tout ici : pas de nom écrit ailleurs.

export type ConnectorKind = 'bank' | 'accounting' | 'pos' | 'pms' | 'shop';
export type Audience = 'team' | 'client';
export type Guide = {
  /** Qui fait quoi, en une phrase. */
  who: string;
  /** À avoir sous la main avant de commencer. */
  need: string[];
  /** Les étapes, dans l'ordre. */
  steps: string[];
  /** Ce qui se passe une fois la connexion faite. */
  after: string;
  /** Comment couper l'accès. */
  stop: string;
  /** Points d'attention et pannes courantes. */
  watch?: string[];
};
export type ConnectorDoc = {
  key: string;
  kind: ConnectorKind;
  /** Titre de la carte côté cabinet. */
  label: string;
  /** Prestataire technique, montré au cabinet entre parenthèses. */
  via?: string;
  /** Titre de la carte côté client. */
  clientLabel: string;
  /** Nom court du logiciel, pour les phrases (« Délier Airwallex ? »). */
  short: string;
  /** Ce que la connexion apporte, côté cabinet. */
  hint: string;
  /** Ce que la connexion apporte, dit au client. Absent : connexion faite par le cabinet seulement. */
  clientHint?: string;
  guide: { team: Guide; client?: Guide };
};

export const KIND_ORDER: ConnectorKind[] = ['bank', 'accounting', 'pos', 'pms', 'shop'];
export const KIND_LABELS: Record<ConnectorKind, { team: string; client: string; hint: string }> = {
  bank: { team: 'Banques en direct', client: 'Ta banque', hint: 'le relevé de la banque elle-même, ligne par ligne, avec les soldes' },
  accounting: { team: 'Logiciels comptables', client: 'Ton logiciel comptable', hint: 'la banque telle qu\'elle est saisie dans le logiciel, plus les ventes et les charges du compte de résultat' },
  pos: { team: 'Caisses', client: 'Ta caisse', hint: 'les ventes du restaurant, jour par jour' },
  pms: { team: 'Logiciels hôteliers', client: 'Ton logiciel hôtelier', hint: 'les nuitées, l\'occupation et le chiffre d\'affaires de l\'hôtel, jour par jour' },
  shop: { team: 'Boutiques en ligne', client: 'Ta boutique en ligne', hint: 'les ventes, les produits et les versements' },
};

const NOT_CONFIGURED = (who: string) => `Message « pas encore configuré » : les accès de Daftime chez ${who} ne sont pas encore posés côté serveur. Rien à faire dans le dossier : préviens Fabio.`;
const AFTER_TEAM = 'La connexion passe à « connectée ». Clique sur « Synchroniser », puis relance la lecture du mois dans Données : la source remplace l\'export correspondant.';
const AFTER_CLIENT = 'Tes comptes sont lus tout de suite, puis à chaque rapport. Tu n\'as plus à envoyer ces documents chaque mois.';

// Logiciels comptables branchés par la fenêtre de connexion sécurisée (Nango) : même parcours pour les trois.
const accounting = (short: string, o: { right: string; stop: string; watch: string[] }): { team: Guide; client: Guide } => ({
  team: {
    who: `Le plus simple : le client se connecte lui-même depuis son espace (onglet « Mes connexions »). Sinon tu le fais ici avec un accès ${short} à son entreprise.`,
    need: [`Un compte ${short} qui a accès à l'entreprise du client (${o.right}).`, 'Le nom exact de l\'entreprise dans le logiciel, si le compte en voit plusieurs.'],
    steps: [
      'Clique sur « Connecter » : une fenêtre de connexion sécurisée s\'ouvre.',
      `Connecte-toi à ${short} et accepte l'accès en lecture.`,
      'Ferme la fenêtre : la connexion apparaît ici en quelques secondes.',
      'Clique sur « Synchroniser ». Si le compte voit plusieurs entreprises, choisis celle du dossier : le choix est gardé.',
    ],
    after: AFTER_TEAM,
    stop: o.stop,
    watch: [...o.watch, 'Mauvaise entreprise choisie : clique sur « Reconnecter », le choix est redemandé à la synchro suivante.'],
  },
  client: {
    who: 'Tu le fais toi-même, en deux minutes. Lecture seule : Daftime ne peut rien modifier dans ta comptabilité.',
    need: [`Ton identifiant ${short} (${o.right}).`],
    steps: [
      'Clique sur « Connecter ».',
      `Connecte-toi à ${short} dans la fenêtre qui s'ouvre et accepte l'accès en lecture.`,
      'Si on te le demande, choisis ton entreprise.',
    ],
    after: AFTER_CLIENT,
    stop: o.stop.replace(/^Le client coupe/, 'Tu coupes').replace(/^Le client/, 'Tu'),
  },
});

export const CONNECTORS: ConnectorDoc[] = [
  {
    key: 'lean', kind: 'bank', label: 'Banque en direct · Émirats', via: 'Lean', clientLabel: 'Ma banque · Émirats', short: 'la banque',
    hint: 'banques des Émirats en open finance (Al Tareq) : relevé ligne par ligne et soldes, plusieurs banques par dossier',
    clientHint: 'ta banque aux Émirats, en direct : mouvements et soldes de tes comptes, sans passer par ton logiciel comptable',
    guide: {
      team: {
        who: 'C\'est le titulaire du compte qui valide, dans l\'appli de sa banque. Le client le fait depuis son espace (onglet « Mes connexions »), ou tu lances la connexion ici pendant qu\'il est avec toi.',
        need: ['Le client disponible, avec l\'appli de sa banque sur son téléphone.', 'La liste de ses banques aux Émirats : une connexion par banque.'],
        steps: [
          'Clique sur « Connecter » : la fenêtre Lean s\'ouvre.',
          'Le client choisit sa banque, puis valide l\'accord dans l\'appli de sa banque (comptes à partager, durée).',
          'Au retour, la banque apparaît dans la carte avec ses comptes ; les mouvements sont lus dans la foulée.',
          'Une autre banque ? « Ajouter une banque », même parcours.',
        ],
        after: 'Lean prévient la plateforme quand de nouvelles données sont prêtes : elles sont lues toutes seules. « Synchroniser » force une lecture (2 par jour et par banque au maximum chez Lean). Relance ensuite la lecture du mois dans Données.',
        stop: '« Délier » sur la banque : ses mouvements et soldes sont retirés du dossier. Le client peut aussi retirer l\'accord dans l\'appli de sa banque.',
        watch: [
          '« accord expiré » ou « à reconnecter » : l\'accord a une date de fin (affichée sur la banque). Le client refait le parcours avec « Reconnecter ».',
          'Le relevé lu en direct passe avant la même banque lue dans le logiciel comptable : pas de doublon.',
          NOT_CONFIGURED('Lean'),
        ],
      },
      client: {
        who: 'Tu le fais toi-même : tu valides dans l\'appli de ta banque. Lecture seule : Daftime voit tes mouvements et tes soldes, et ne peut faire aucun paiement.',
        need: ['L\'appli de ta banque sur ton téléphone.'],
        steps: [
          'Clique sur « Connecter ma banque ».',
          'Choisis ta banque dans la liste.',
          'Valide l\'accord dans l\'appli de ta banque : choisis les comptes de l\'entreprise.',
          'Tu as une autre banque ? « Ajouter une banque », et tu recommences.',
        ],
        after: 'Tes mouvements et tes soldes sont lus tout de suite, puis tout seuls. Tu n\'as plus à envoyer tes relevés.',
        stop: '« Délier » sur la banque, ou retire l\'accord dans l\'appli de ta banque.',
        watch: ['L\'accord a une date de fin : quand il arrive à terme, clique sur « Reconnecter ma banque ».'],
      },
    },
  },
  {
    key: 'finverse', kind: 'bank', label: 'Banque en direct · Hong Kong', via: 'Finverse', clientLabel: 'Ma banque · Hong Kong', short: 'la banque',
    hint: 'banques de Hong Kong en open banking (HSBC, Hang Seng, Bank of China HK, Standard Chartered, DBS…) : relevé ligne par ligne et soldes, plusieurs banques par dossier',
    clientHint: 'ta banque à Hong Kong (HSBC, Hang Seng, Bank of China…), en direct : mouvements et soldes de tes comptes, sans passer par ton logiciel comptable',
    guide: {
      team: {
        who: 'C\'est le titulaire du compte qui se connecte à sa banque en ligne. Le client le fait depuis son espace (onglet « Mes connexions »), ou tu lances la connexion ici pendant qu\'il est avec toi.',
        need: ['Le client disponible, avec ses identifiants de banque en ligne et son moyen de validation (appli, boîtier, SMS).', 'La liste de ses banques à Hong Kong : une connexion par banque.'],
        steps: [
          'Clique sur « Connecter » : la page Finverse s\'ouvre.',
          'Le client choisit sa banque et s\'y connecte, sur la page de Finverse : ses identifiants ne passent pas par Daftime.',
          'Au retour sur la plateforme, la banque apparaît dans la carte et ses mouvements sont lus.',
          'Une autre banque ? « Ajouter une banque », même parcours.',
        ],
        after: '« Synchroniser » relit les banques et demande à chacune une nouvelle lecture quand elle le permet sans le client. Relance ensuite la lecture du mois dans Données.',
        stop: '« Délier » sur la banque : ses mouvements et soldes sont retirés du dossier.',
        watch: [
          '« à reconnecter » : la banque a fermé l\'accès. Le client refait le parcours avec « Reconnecter ».',
          '« Finverse rassemble encore les données » : relance « Synchroniser » quelques minutes plus tard.',
          NOT_CONFIGURED('Finverse'),
        ],
      },
      client: {
        who: 'Tu le fais toi-même : tu te connectes à ta banque en ligne sur une page sécurisée. Lecture seule : Daftime voit tes mouvements et tes soldes, et ne peut faire aucun paiement.',
        need: ['Tes identifiants de banque en ligne et ton moyen de validation (appli, boîtier, SMS).'],
        steps: [
          'Clique sur « Connecter ma banque ».',
          'Choisis ta banque et connecte-toi comme d\'habitude : tes identifiants ne passent pas par Daftime.',
          'Tu reviens ici tout seul : ta banque apparaît avec ses comptes.',
          'Tu as une autre banque ? « Ajouter une banque », et tu recommences.',
        ],
        after: 'Tes mouvements et tes soldes sont lus tout de suite. Tu n\'as plus à envoyer tes relevés.',
        stop: '« Délier » sur la banque.',
        watch: ['Si ta banque ferme l\'accès, la carte affiche « à reconnecter » : clique sur « Reconnecter ma banque ».'],
      },
    },
  },
  {
    key: 'enablebanking', kind: 'bank', label: 'Banque en direct · Portugal', via: 'Enable Banking', clientLabel: 'Ma banque · Portugal', short: 'la banque',
    hint: 'banques du Portugal en open banking (Millennium BCP, Caixa Geral, Santander, novobanco, BPI, Crédito Agrícola, Revolut…) et comptes avec terminal Viva.com et SumUp : relevé ligne par ligne et soldes, plusieurs banques par dossier',
    clientHint: 'ta banque au Portugal (Millennium BCP, Caixa Geral, Santander, novobanco, BPI…) ou ton compte Viva.com ou SumUp, en direct : mouvements et soldes de tes comptes',
    guide: {
      team: {
        who: 'C\'est le titulaire du compte qui donne son accord à sa banque. Le client le fait depuis son espace (onglet « Mes connexions »), ou tu lances la connexion ici pendant qu\'il est avec toi.',
        need: ['Le client disponible, avec ses identifiants de banque en ligne et son moyen de validation (appli, SMS).', 'La liste de ses banques au Portugal : une connexion par banque.'],
        steps: [
          'Clique sur « Connecter » et choisis la banque du client dans la liste.',
          'La page de la banque s\'ouvre : le client s\'y connecte et coche les comptes à partager. Ses identifiants ne passent pas par Daftime.',
          'Au retour sur la plateforme, la banque apparaît dans la carte et ses mouvements sont lus.',
          'Une autre banque ? « Ajouter une banque », même parcours.',
        ],
        after: 'Les banques sont relues chaque nuit. « Synchroniser » les relit tout de suite ; relance ensuite la lecture du mois dans Données.',
        stop: '« Délier » sur la banque : l\'accord est supprimé, ses mouvements et soldes sont retirés du dossier.',
        watch: [
          'L\'accord dure 180 jours au plus (règle européenne). La carte prévient 14 jours avant la fin : le client clique sur « Renouveler l\'accord ».',
          'Certaines banques ne donnent l\'historique complet que dans l\'heure qui suit l\'accord, puis 90 jours : la première lecture se fait au retour de la banque. Ce qui a été lu est gardé.',
          'Le client encaisse avec Viva.com ou SumUp ? Relie ce compte ET sa banque principale : l\'argent viré de l\'un à l\'autre est reconnu et compté une seule fois. Ces deux connexions sont encore en bêta chez Enable Banking.',
          'Ne demande jamais au client ses clés d\'accès Viva.com ou SumUp : elles peuvent aussi servir à déplacer de l\'argent.',
          'myPOS n\'est pas dans la liste : son relevé se dépose dans Données.',
          'Montepio et EuroBic ne sont pas couverts (liste du 22 décembre 2026) : leurs relevés se déposent dans Données, comme avant.',
          'Une banque refuse après plusieurs synchros le même jour : elle limite les lectures sans le client, réessaie le lendemain.',
          NOT_CONFIGURED('Enable Banking'),
        ],
      },
      client: {
        who: 'Tu le fais toi-même : tu choisis ta banque et tu donnes ton accord sur sa page. Lecture seule : Daftime voit tes mouvements et tes soldes, et ne peut faire aucun paiement.',
        need: ['Tes identifiants de banque en ligne et ton moyen de validation (appli, SMS).'],
        steps: [
          'Clique sur « Connecter ma banque » et choisis ta banque dans la liste.',
          'Connecte-toi sur la page de ta banque et coche les comptes à partager : tes identifiants ne passent pas par Daftime.',
          'Tu reviens ici tout seul : ta banque apparaît avec ses comptes.',
          'Tu as une autre banque ? « Ajouter une banque », et tu recommences.',
        ],
        after: 'Tes mouvements et tes soldes sont lus tout de suite, puis chaque nuit. Tu n\'as plus à envoyer tes relevés.',
        stop: '« Délier » sur la banque.',
        watch: ['Ton accord dure 180 jours au plus, c\'est la règle en Europe. La carte te prévient avant la fin : clique sur « Renouveler l\'accord ».', 'Tu encaisses avec Viva.com ou SumUp ? Relie ce compte en plus de ta banque.', 'Ta banque n\'est pas dans la liste ? Dépose ton relevé comme avant.'],
      },
    },
  },
  {
    key: 'qonto', kind: 'bank', label: 'Banque en direct · Qonto', clientLabel: 'Mon compte Qonto', short: 'Qonto',
    hint: 'compte professionnel Qonto en direct (Portugal, France, Espagne…) : mouvements et soldes, sans passer par le logiciel comptable',
    clientHint: 'ton compte Qonto, en direct : mouvements et soldes',
    guide: {
      team: {
        who: 'Le client copie l\'identifiant et la clé secrète de son compte Qonto et les colle dans son espace. Si tu as un accès à son compte Qonto, tu peux le faire ici.',
        need: ['Un accès au compte Qonto du client, sur ordinateur, avec le droit de voir la clé API (titulaire ou administrateur).'],
        steps: [
          'Dans Qonto : Intégrations et partenariats → Clé API.',
          'Si aucune clé secrète n\'existe, clique sur « Générer ».',
          'Ici, clique sur « Connecter », colle l\'identifiant et la clé secrète, puis « Relier ».',
          'La clé est vérifiée auprès de Qonto, puis les 13 derniers mois sont lus.',
        ],
        after: 'Le compte est relu chaque nuit. « Synchroniser » le relit tout de suite ; relance ensuite la lecture du mois dans Données.',
        stop: '« Délier » : mouvements et soldes retirés du dossier. Le client peut aussi générer une nouvelle clé dans Qonto, l\'ancienne ne marche plus.',
        watch: [
          'La clé Qonto sert surtout à lire, mais Qonto ne permet pas de la limiter à la lecture : la plateforme ne l\'utilise que pour lire.',
          'Une clé ne s\'envoie ni par mail ni par message : elle se colle seulement dans la carte, où elle est gardée chiffrée.',
          'Une clé générée à nouveau coupe aussi les autres outils du client qui l\'utilisaient : vérifie avant de cliquer sur « Générer ».',
          'Les comptes d\'autres banques affichés dans Qonto ne sont pas lus : relie-les à part.',
        ],
      },
      client: {
        who: 'Tu copies l\'identifiant et la clé secrète de ton compte Qonto et tu les colles ici. Daftime ne s\'en sert que pour lire tes mouvements et tes soldes.',
        need: ['Ton accès Qonto sur ordinateur (titulaire ou administrateur).'],
        steps: [
          'Dans Qonto : Intégrations et partenariats → Clé API.',
          'Si tu n\'as pas encore de clé secrète, clique sur « Générer ».',
          'Reviens ici, clique sur « Connecter », colle l\'identifiant et la clé secrète, puis « Relier ».',
        ],
        after: 'Tes mouvements et tes soldes sont lus tout de suite, puis chaque nuit. Tu n\'as plus à envoyer tes relevés.',
        stop: '« Délier », ou génère une nouvelle clé dans Qonto.',
        watch: ['N\'envoie pas la clé par mail : colle-la seulement ici.', 'Si un autre outil utilise déjà ta clé Qonto, réutilise la même : en générer une nouvelle le couperait.'],
      },
    },
  },
  {
    key: 'airwallex', kind: 'bank', label: 'Banque en direct · Airwallex', clientLabel: 'Mon compte Airwallex', short: 'Airwallex',
    hint: 'compte Airwallex en direct (Hong Kong, Émirats…) : mouvements et soldes de toutes les devises, sans passer par le logiciel comptable',
    clientHint: 'ton compte Airwallex, en direct : mouvements et soldes de toutes tes devises',
    guide: {
      team: {
        who: 'Le client crée une clé de lecture dans son compte Airwallex et la colle dans son espace. Si tu as un accès à son compte Airwallex, tu peux la créer et la coller ici.',
        need: ['Un accès au compte Airwallex avec le droit de créer une clé API (propriétaire ou administrateur).'],
        steps: [
          'Dans Airwallex : Settings → Developer → API keys, crée une clé restreinte (scoped) nommée « Daftime ».',
          'Coche seulement Read sur Balances. Rien en Write.',
          'Ici, clique sur « Connecter », colle l\'identifiant (Client ID) et la clé, puis « Relier ».',
          'La clé est vérifiée auprès d\'Airwallex, puis le compte est lu : une ligne par devise.',
        ],
        after: 'Le compte est relu chaque nuit. « Synchroniser » le relit tout de suite ; relance ensuite la lecture du mois dans Données.',
        stop: '« Délier » : mouvements et soldes retirés du dossier. Le client peut aussi supprimer la clé dans Airwallex.',
        watch: [
          'Jamais une clé « admin » : elle permettrait de payer et de virer. Si le client en envoie une, refuse-la et fais-lui créer une clé restreinte.',
          'Une clé ne s\'envoie ni par mail ni par message : elle se colle seulement dans la carte, où elle est gardée chiffrée.',
          '« Autoriser chez Airwallex (partenaire) » : parcours sans clé, disponible quand l\'accord partenaire sera en place.',
        ],
      },
      client: {
        who: 'Tu crées une clé de lecture dans ton compte Airwallex et tu la colles ici. Elle ne permet que de lire : aucun paiement, aucun virement.',
        need: ['Ton accès Airwallex, avec le droit de créer une clé API (propriétaire ou administrateur).'],
        steps: [
          'Dans Airwallex : Settings → Developer → API keys, crée une clé restreinte (scoped) nommée « Daftime ».',
          'Coche seulement Read sur Balances. Rien en Write.',
          'Reviens ici, clique sur « Connecter », colle l\'identifiant (Client ID) et la clé, puis « Relier ».',
        ],
        after: 'Tes mouvements et tes soldes sont lus tout de suite, dans toutes tes devises.',
        stop: '« Délier », ou supprime la clé dans Airwallex.',
        watch: ['Ne crée jamais une clé « admin » pour nous, et n\'envoie pas la clé par mail : colle-la seulement ici.'],
      },
    },
  },
  {
    key: 'xero', kind: 'accounting', label: 'Comptabilité · Xero', clientLabel: 'Ma comptabilité · Xero', short: 'Xero',
    hint: 'relevés et soldes de tous les comptes bancaires (Hong Kong : HSBC, Hang Seng, DBS, Airwallex…), ventes et charges du compte de résultat pour recouper le mois',
    clientHint: 'ta banque telle qu\'elle est saisie dans Xero (comptes, mouvements, soldes) et ton compte de résultat du mois : ventes et charges',
    guide: accounting('Xero', {
      right: 'rôle Standard ou Adviser, avec le droit de connecter des applications',
      stop: 'Le client coupe l\'accès dans Xero : Settings → Connected apps → Daftime Advisory → Disconnect.',
      watch: [
        'Connexion refusée par Xero : le compte utilisé n\'a pas le droit de connecter des applications (« Connected apps »). Le client se connecte lui-même, ou te donne le rôle Adviser.',
        'Xero donne les écritures bancaires saisies, pas les lignes brutes du relevé : une banque non rapprochée dans Xero sera incomplète.',
        'L\'appli Xero de Daftime est limitée en nombre d\'entreprises reliées : si Xero refuse une nouvelle entreprise, préviens Fabio.',
      ],
    }),
  },
  {
    key: 'quickbooks', kind: 'accounting', label: 'Comptabilité · QuickBooks', clientLabel: 'Ma comptabilité · QuickBooks', short: 'QuickBooks',
    hint: 'mouvements et soldes bancaires (Émirats : Emirates NBD, FAB, ADCB, DIB, RAKBANK…), ventes et charges du compte de résultat pour recouper le mois',
    clientHint: 'ta banque telle qu\'elle est saisie dans QuickBooks (comptes, mouvements, soldes) et ton compte de résultat du mois : ventes et charges',
    guide: accounting('QuickBooks', {
      right: 'administrateur de l\'entreprise',
      stop: 'Le client coupe l\'accès dans QuickBooks : menu des applications (Apps → My apps) → Daftime Advisory → Disconnect.',
      watch: [
        'QuickBooks donne les écritures bancaires saisies, pas les lignes brutes du relevé.',
        'Aucun dossier réel n\'est encore passé par QuickBooks : relis de près le premier mois synchronisé.',
      ],
    }),
  },
  {
    key: 'zoho-books', kind: 'accounting', label: 'Comptabilité · Zoho Books', clientLabel: 'Ma comptabilité · Zoho Books', short: 'Zoho Books',
    hint: 'relevés et soldes bancaires (Émirats : Mashreq, Wio…), ventes et charges du compte de résultat pour recouper le mois, centre de données .ae compris',
    clientHint: 'tes comptes bancaires Zoho Books (mouvements et soldes) et ton compte de résultat du mois : ventes et charges',
    guide: accounting('Zoho Books', {
      right: 'administrateur de l\'organisation',
      stop: 'Le client coupe l\'accès dans son compte Zoho (accounts.zoho.com) : applications connectées → Daftime Advisory → retirer.',
      watch: [
        'Un compte Zoho de cabinet voit plusieurs organisations : vérifie le nom choisi à la première synchro.',
        'Sans flux bancaire dans Zoho Books, c\'est le solde comptable du compte qui est lu.',
      ],
    }),
  },
  {
    key: 'pennylane', kind: 'accounting', label: 'Comptabilité · Pennylane', clientLabel: 'Ma comptabilité · Pennylane', short: 'Pennylane',
    hint: 'transactions et soldes bancaires (le client crée un jeton API en lecture)',
    guide: {
      team: {
        who: 'Connexion faite par le cabinet : le client crée un jeton de lecture dans Pennylane et le saisit dans la fenêtre de connexion, avec toi.',
        need: ['Le client (ou un accès administrateur à son Pennylane) pour créer le jeton API en lecture seule, dans les paramètres de Pennylane.'],
        steps: [
          'Clique sur « Connecter » : la fenêtre de connexion sécurisée s\'ouvre.',
          'Le client y colle son jeton API Pennylane (lecture seule).',
          'Ferme la fenêtre : la connexion apparaît ici en quelques secondes.',
          'Clique sur « Synchroniser ».',
        ],
        after: AFTER_TEAM,
        stop: 'Le client supprime le jeton dans Pennylane.',
        watch: ['Le jeton se colle dans la fenêtre de connexion, jamais dans un mail ni un message.'],
      },
    },
  },
  {
    key: 'foodics', kind: 'pos', label: 'Caisse · Foodics', clientLabel: 'Ma caisse · Foodics', short: 'Foodics',
    hint: 'caisse (Émirats, Arabie saoudite) : CA net, remises, livraison, couverts et jours d\'ouverture, mois par mois',
    clientHint: 'ta caisse Foodics : ventes, couverts et livraison, mois par mois',
    guide: {
      team: {
        who: 'Le restaurant autorise Daftime depuis son compte Foodics. Il le fait depuis son espace, ou tu lances la connexion ici avec le propriétaire du compte.',
        need: ['Le compte Foodics du propriétaire (ou d\'un administrateur) du restaurant.'],
        steps: [
          'Clique sur « Connecter » : tu pars sur la page de Foodics.',
          'Le restaurant se connecte à Foodics et accepte l\'accès en lecture.',
          'Retour automatique sur le dossier : la caisse passe à « connectée ».',
          'Clique sur « Synchroniser » : les ventes sont lues mois par mois.',
        ],
        after: AFTER_TEAM,
        stop: 'Le restaurant retire l\'application Daftime dans Foodics (menu des applications).',
        watch: ['Une lecture longue se fait en plusieurs passes : laisse l\'écran ouvert.', NOT_CONFIGURED('Foodics')],
      },
      client: {
        who: 'Tu le fais toi-même depuis ton compte Foodics. Lecture seule : Daftime lit tes ventes et ne change rien dans ta caisse.',
        need: ['Ton identifiant Foodics (propriétaire ou administrateur).'],
        steps: ['Clique sur « Connecter ».', 'Connecte-toi à Foodics et accepte l\'accès en lecture.', 'Tu reviens ici tout seul : ta caisse est reliée.'],
        after: 'Tes ventes sont lues tout de suite. Tu n\'as plus à envoyer tes rapports de caisse.',
        stop: 'Retire l\'application Daftime dans Foodics (menu des applications).',
      },
    },
  },
  {
    key: 'eats365', kind: 'pos', label: 'Caisse · Eats365', clientLabel: 'Ma caisse · Eats365', short: 'Eats365',
    hint: 'caisse (Hong Kong) : CA net, service charge, livraison, couverts et jours d\'ouverture, recalculés ticket par ticket',
    clientHint: 'ta caisse Eats365 : ventes, couverts et livraison, mois par mois',
    guide: {
      team: {
        who: 'En deux temps : le restaurant donne l\'accès depuis son portail Eats365 avec le code de Daftime, puis tu rattaches son restaurant au dossier.',
        need: ['Le code de Daftime (« Production Token ») : le client le voit dans son espace, bouton « Comment donner l\'accès ».', 'Un accès du restaurant à son portail Eats365 (Merchant Portal).'],
        steps: [
          'Le restaurant ouvre son portail Eats365 : Integration → Developer Portal Application → Connect New App.',
          'Il saisit le code de Daftime, vérifie que seule la lecture des ventes est demandée, puis Confirm.',
          'Ici, clique sur « Connecter » : la liste des restaurants qui ont donné accès s\'affiche.',
          'Choisis celui du dossier : il est rattaché et ses ventes sont lues, ticket par ticket.',
        ],
        after: 'Les ventes sont relues chaque nuit. « Synchroniser » les relit tout de suite ; relance ensuite la lecture du mois dans Données.',
        stop: 'Le restaurant retire l\'application Daftime dans son portail Eats365.',
        watch: [
          '« Aucun restaurant n\'a encore donné accès » : le restaurant n\'a pas saisi le code, ou pas confirmé.',
          'Un restaurant marqué « déjà sur un autre dossier » ne peut pas être rattaché deux fois.',
          'Première lecture longue (tout l\'historique) : elle avance par lots, laisse l\'écran ouvert.',
          NOT_CONFIGURED('Eats365'),
        ],
      },
      client: {
        who: 'Tu donnes l\'accès depuis ton portail Eats365, puis ton conseiller relie ton restaurant. Lecture seule : Daftime lit tes ventes et ne change rien dans ta caisse.',
        need: ['Ton accès au portail Eats365 (Merchant Portal).'],
        steps: [
          'Clique sur « Comment donner l\'accès » : le code à saisir s\'affiche.',
          'Dans ton portail Eats365 : Integration → Developer Portal Application → Connect New App.',
          'Saisis le code, vérifie que seule la lecture des ventes est demandée, puis Confirm.',
          'Préviens ton conseiller : il relie ton restaurant à ton espace.',
        ],
        after: 'Tes ventes sont lues par ton conseiller avant chaque rapport. Tu n\'as plus à envoyer tes rapports de caisse.',
        stop: 'Retire l\'application Daftime dans ton portail Eats365.',
      },
    },
  },
  {
    key: 'loyverse', kind: 'pos', label: 'Caisse · Loyverse', clientLabel: 'Ma caisse · Loyverse', short: 'Loyverse',
    hint: 'caisse (cafés, petits restaurants, partout dans le monde) : CA net, remises, livraison et jours d\'ouverture, recalculés reçu par reçu',
    clientHint: 'ta caisse Loyverse : ventes, remises et livraison, mois par mois',
    guide: {
      team: {
        who: 'Le restaurant crée un jeton d\'accès dans son back-office Loyverse et le colle dans son espace. Si tu as un accès à son back-office, tu peux le créer et le coller ici.',
        need: ['Un accès au back-office Loyverse du restaurant (propriétaire ou administrateur).'],
        steps: [
          'Dans le back-office Loyverse : Paramètres → Intégrations → Jetons d\'accès → « + Ajouter un jeton ».',
          'Nom « Daftime », sans date d\'expiration. Copie le jeton.',
          'Ici, clique sur « Connecter », colle le jeton, puis « Relier ».',
          'Le jeton est vérifié auprès de Loyverse, puis les reçus sont lus.',
        ],
        after: 'Les ventes sont relues chaque nuit. « Synchroniser » les relit tout de suite ; relance ensuite la lecture du mois dans Données.',
        stop: '« Délier » : ventes lues retirées du dossier. Le restaurant peut aussi supprimer le jeton dans Loyverse.',
        watch: ['« Loyverse refuse le jeton » : jeton supprimé ou mal copié. En créer un nouveau, puis « Changer de jeton ».', 'Un jeton ne s\'envoie ni par mail ni par message : il se colle seulement dans la carte, où il est gardé chiffré.'],
      },
      client: {
        who: 'Tu crées un jeton d\'accès dans ton back-office Loyverse et tu le colles ici. Il ne sert qu\'à lire tes reçus.',
        need: ['Ton accès au back-office Loyverse (propriétaire ou administrateur).'],
        steps: [
          'Dans ton back-office Loyverse : Paramètres → Intégrations → Jetons d\'accès → « + Ajouter un jeton ».',
          'Nom « Daftime », sans date d\'expiration. Copie le jeton.',
          'Reviens ici, clique sur « Connecter », colle le jeton, puis « Relier ».',
        ],
        after: 'Tes ventes sont lues tout de suite. Tu n\'as plus à envoyer tes rapports de caisse.',
        stop: '« Délier », ou supprime le jeton dans Loyverse.',
      },
    },
  },
  {
    key: 'vendus', kind: 'pos', label: 'Caisse · Vendus', clientLabel: 'Ma caisse · Vendus', short: 'Vendus',
    hint: 'caisse et facturation certifiées (Portugal, mode restaurant) : CA net, remises, avoirs et jours d\'ouverture, recalculés facture par facture depuis le fichier SAF-T de chaque mois',
    clientHint: 'ta caisse Vendus : ventes, remises et avoirs, mois par mois',
    guide: {
      team: {
        who: 'Le client copie la clé API de son compte Vendus et la colle dans son espace. Si tu as un accès à son compte, tu peux le faire ici.',
        need: ['Un accès administrateur au back-office Vendus du client.'],
        steps: [
          'Dans le back-office Vendus, avec un utilisateur administrateur : menu Apps → API.',
          'Copie la clé API.',
          'Ici, clique sur « Connecter », colle la clé, puis « Relier ».',
          'La clé est vérifiée auprès de Vendus, puis les ventes sont lues : 14 mois la première fois.',
        ],
        after: 'Les ventes sont relues chaque nuit (mois en cours et mois précédent). « Synchroniser » les relit tout de suite ; relance ensuite la lecture du mois dans Données.',
        stop: '« Délier » : ventes lues retirées du dossier. Le client peut aussi changer sa clé dans Vendus.',
        watch: [
          '« n\'a pas accès au fichier SAF-T » : la clé vient d\'un utilisateur aux droits limités. Reprends celle d\'un administrateur.',
          'Le fichier SAF-T couvre toute la société : plusieurs restaurants sous le même numéro fiscal (NIF) sont additionnés.',
          'Les couverts et la part livraison ne sont pas dans ce fichier : ils se saisissent ou se déposent à part.',
          'Une clé ne s\'envoie ni par mail ni par message : elle se colle seulement dans la carte, où elle est gardée chiffrée.',
        ],
      },
      client: {
        who: 'Tu copies la clé API de ton compte Vendus et tu la colles ici. Daftime ne s\'en sert que pour lire tes ventes.',
        need: ['Ton accès administrateur au back-office Vendus.'],
        steps: [
          'Dans ton back-office Vendus, avec un utilisateur administrateur : menu Apps → API.',
          'Copie la clé API.',
          'Reviens ici, clique sur « Connecter », colle la clé, puis « Relier ».',
        ],
        after: 'Tes ventes sont lues tout de suite, puis chaque nuit. Tu n\'as plus à envoyer ton fichier SAF-T.',
        stop: '« Délier », ou change ta clé dans Vendus.',
        watch: ['N\'envoie pas la clé par mail : colle-la seulement ici.'],
      },
    },
  },
  {
    key: 'invoicexpress', kind: 'pos', label: 'Caisse · InvoiceXpress', clientLabel: 'Ma facturation · InvoiceXpress', short: 'InvoiceXpress',
    hint: 'logiciel de facturation certifié (Portugal), plus courant chez les prestataires et les boutiques que comme caisse de restaurant : ventes, remises et avoirs, facture par facture',
    clientHint: 'tes factures InvoiceXpress : ventes, remises et avoirs, mois par mois',
    guide: {
      team: {
        who: 'Le client copie la clé API de son compte InvoiceXpress et la colle dans son espace. Si tu as un accès à son compte, tu peux le faire ici.',
        need: ['Un accès administrateur au compte InvoiceXpress du client.'],
        steps: [
          'Dans le compte InvoiceXpress, avec un utilisateur administrateur : menu Configurações → API.',
          'Copie la clé API.',
          'Ici, clique sur « Connecter », colle la clé, puis « Relier ».',
          'La clé est vérifiée auprès de InvoiceXpress, puis les ventes sont lues : 14 mois la première fois.',
        ],
        after: 'Les ventes sont relues chaque nuit (mois en cours et mois précédent). « Synchroniser » les relit tout de suite ; relance ensuite la lecture du mois dans Données.',
        stop: '« Délier » : ventes lues retirées du dossier. Le client peut aussi changer sa clé dans InvoiceXpress.',
        watch: [
          '« prépare encore le fichier » : InvoiceXpress met parfois quelques minutes. Relance « Synchroniser » un peu plus tard.',
          '« il manque des informations dans la fiche de l\'entreprise » : le client complète sa fiche dans InvoiceXpress, puis tu relances.',
          'Si le restaurant a aussi une caisse, relie la caisse : les factures InvoiceXpress ne sont alors qu\'une partie des ventes.',
          'Une clé ne s\'envoie ni par mail ni par message : elle se colle seulement dans la carte, où elle est gardée chiffrée.',
        ],
      },
      client: {
        who: 'Tu copies la clé API de ton compte InvoiceXpress et tu la colles ici. Daftime ne s\'en sert que pour lire tes ventes.',
        need: ['Ton accès administrateur au compte InvoiceXpress.'],
        steps: [
          'Dans ton compte InvoiceXpress, avec un utilisateur administrateur : menu Configurações → API.',
          'Copie la clé API.',
          'Reviens ici, clique sur « Connecter », colle la clé, puis « Relier ».',
        ],
        after: 'Tes ventes sont lues tout de suite, puis chaque nuit. Tu n\'as plus à envoyer ton fichier SAF-T.',
        stop: '« Délier », ou change ta clé dans InvoiceXpress.',
        watch: ['N\'envoie pas la clé par mail : colle-la seulement ici.'],
      },
    },
  },
  {
    key: 'cloudbeds', kind: 'pms', label: 'Hôtel · Cloudbeds', clientLabel: 'Mon logiciel hôtelier · Cloudbeds', short: 'Cloudbeds',
    hint: 'logiciel de gestion hôtelière : CA hébergement, articles et suppléments, taxes, encaissements, nuitées, occupation, ADR et RevPAR, recalculés jour par jour',
    clientHint: 'ton logiciel hôtelier Cloudbeds : chiffre d\'affaires, nuitées et taux d\'occupation, jour par jour',
    guide: {
      team: {
        who: 'C\'est l\'hôtel qui donne l\'accès, avec un compte Cloudbeds administrateur. Le client le fait depuis son espace (onglet « Mes connexions »), ou tu lances la connexion ici pendant qu\'il est avec toi.',
        need: ['Une personne de l\'hôtel avec un compte Cloudbeds administrateur de l\'établissement.', 'Un hôtel Cloudbeds par dossier : un groupe de plusieurs hôtels = un dossier par hôtel.'],
        steps: [
          'Clique sur « Connecter » : la page Cloudbeds s\'ouvre.',
          'La personne de l\'hôtel se connecte à Cloudbeds et accepte l\'accès en lecture demandé par Daftime : ses identifiants ne passent pas par Daftime.',
          'Au retour sur la plateforme, l\'hôtel apparaît dans la carte et ses 13 derniers mois sont lus (la première lecture avance mois par mois : laisse l\'écran ouvert).',
          'L\'hôtel a relié Daftime depuis la Marketplace Cloudbeds (bouton « Connect App ») ? Une fois connecté à la plateforme, tu choisis son dossier sur la page de retour.',
        ],
        after: 'Lecture automatique chaque nuit ; « Synchroniser » relit le mois précédent et le mois en cours. Relance ensuite la lecture du mois dans Données : CA, hébergement, nuitées, occupation, ADR et RevPAR viennent de Cloudbeds.',
        stop: '« Délier » : l\'application est coupée côté Cloudbeds, les journées et les chiffres Cloudbeds sont retirés du dossier. L\'hôtel peut aussi retirer l\'application dans Cloudbeds (Apps & Marketplace).',
        watch: [
          '« révoquée » : l\'hôtel a retiré l\'application, ou la clé n\'a pas servi pendant 30 jours. Refais le parcours avec « Reconnecter ».',
          'Hôtel qui a aussi une caisse de restaurant connectée : le CA retenu est celui de Cloudbeds (tout l\'hôtel), la caisse sert de contrôle et l\'écart est signalé.',
          'Les frais (taxe de séjour, Tourism Dirham, ménage facturé…) ne sont pas dans le CA : ils sont souvent reversés. Ils restent visibles à part.',
          'Occupation : chambres physiques de l\'hôtel aujourd\'hui, appliquées à chaque nuit lue ; une chambre offerte à 0 ne compte pas comme vendue.',
          NOT_CONFIGURED('Cloudbeds'),
        ],
      },
      client: {
        who: 'Tu le fais toi-même : tu te connectes à Cloudbeds et tu acceptes l\'accès en lecture. Daftime lit ton chiffre d\'affaires, tes nuitées et ton occupation, et ne peut rien modifier dans Cloudbeds.',
        need: ['Ton compte Cloudbeds administrateur de l\'hôtel.'],
        steps: [
          'Clique sur « Connecter ».',
          'Connecte-toi à Cloudbeds comme d\'habitude et accepte l\'accès demandé par Daftime : tes identifiants ne passent pas par Daftime.',
          'Tu reviens ici tout seul : ton hôtel apparaît et ses chiffres sont lus.',
        ],
        after: 'Ton chiffre d\'affaires, tes nuitées et ton taux d\'occupation sont lus tout de suite, puis chaque nuit. Tu n\'as plus à envoyer tes rapports Cloudbeds.',
        stop: '« Délier » ici, ou retire l\'application Daftime dans Cloudbeds (Apps & Marketplace).',
        watch: ['Si la carte affiche « révoquée », clique sur « Reconnecter » et refais le parcours.'],
      },
    },
  },
  {
    key: 'shopify', kind: 'shop', label: 'Boutique · Shopify', clientLabel: 'Ma boutique · Shopify', short: 'Shopify',
    hint: 'ventes, produits, stock, versements Shopify Payments',
    guide: {
      team: {
        who: 'Connexion faite par le cabinet, avec le propriétaire de la boutique (ou un compte collaborateur qui peut installer des applications).',
        need: ['L\'adresse de la boutique (xxx.myshopify.com).', 'Un compte Shopify qui peut installer une application sur cette boutique.'],
        steps: [
          'Clique sur « Connecter » : la fenêtre de connexion sécurisée s\'ouvre.',
          'Saisis l\'adresse de la boutique, connecte-toi à Shopify et accepte l\'accès en lecture.',
          'Ferme la fenêtre : la connexion apparaît ici en quelques secondes.',
          'Clique sur « Synchroniser » : les ventes sont lues mois par mois.',
        ],
        after: AFTER_TEAM,
        stop: 'Le propriétaire désinstalle l\'application dans Shopify : Paramètres → Applications et canaux de vente.',
        watch: ['Boutique installée depuis Shopify, sans passer par un dossier : elle apparaît en bas de l\'écran, bouton « Rattacher à ce dossier ».'],
      },
    },
  },
];

export const connectorDoc = (key: string): ConnectorDoc | undefined => CONNECTORS.find((c) => c.key === key);
/** Titre de la carte : côté cabinet « Banque en direct · Émirats (Lean) », côté client « Ma banque · Émirats ». */
export const connectorTitle = (c: ConnectorDoc, audience: Audience): string => (audience === 'client' ? c.clientLabel : `${c.label}${c.via ? ` (${c.via})` : ''}`);

/** Le guide en texte simple, prêt à coller dans un mail ou un message au client. */
export function guideText(c: ConnectorDoc, audience: Audience): string {
  const g = audience === 'client' ? c.guide.client : c.guide.team;
  if (!g) return '';
  // Dans une phrase : « ta caisse Loyverse », « ta banque (Émirats) », pas le point médian du titre de carte.
  const mine = c.clientLabel.replace(/^Ma |^Mon /, (m) => (m === 'Ma ' ? 'ta ' : 'ton ')).replace(/ · (.+)$/, (_, x) => (c.kind === 'bank' ? ` (${x})` : ` ${x}`));
  const title = audience === 'client' ? `Relier ${mine} à ton espace Daftime` : `${connectorTitle(c, 'team')} : comment connecter`;
  const lines = [title, '', g.who, ''];
  if (g.need.length) lines.push('À avoir sous la main :', ...g.need.map((x) => `- ${x}`), '');
  lines.push('Les étapes :', ...g.steps.map((x, i) => `${i + 1}. ${x}`), '', `Ensuite : ${g.after}`, `Pour couper l'accès : ${g.stop}`);
  if (g.watch?.length) lines.push('', 'À savoir :', ...g.watch.map((x) => `- ${x}`));
  return lines.join('\n');
}
