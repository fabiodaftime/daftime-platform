# DOCTRINE DAFTIME ADVISORY — VALORISATION
## Méthode de valorisation d'une société cliente — base du module Valorisation de la plateforme (v1, 30 déc. 2026)

Ce document fait autorité pour toute valorisation produite par la plateforme, quel que soit le secteur du dossier. Il
complète les doctrines de pilotage (`Doctrine_Pilotage_Econamy_Daftime.md`, `Doctrine_Pilotage_Restauration_Daftime.md`,
`Doctrine_Pilotage_Hotellerie_Daftime.md`) : la valorisation part des chiffres que ces doctrines ont produits et validés.

Où il vit dans le code : `supabase/functions/_shared/valuation.ts` (base, retraitements, choix des méthodes, calcul,
synthèse), `valuationBenchmarks.ts` (repères sectoriels, avec source et date), `src/components/generic/ValuationPanel.tsx`
(onglet Valorisation du cockpit), table `client_valuations` (migration phase 90). Toute évolution de la méthode se fait
ici d'abord.

---

## 0. Mission et posture

Un dirigeant qui demande « combien vaut ma boîte » attend un chiffre. Un chiffre seul est faux : une valeur dépend de la
méthode, des hypothèses et de l'acheteur. Ce que nous lui devons, c'est une fourchette défendable, la raison de cette
fourchette, et ce qui la ferait bouger.

- Une valorisation est une **fourchette**, jamais un prix. Le prix, c'est ce qu'un acheteur signe.
- On distingue toujours le **fait** (lu dans les mois validés du dossier), l'**hypothèse** (saisie ou supposée, dite
  comme telle) et le **repère de marché** (publié, cité avec sa source et sa date).
- Une valorisation hérite de la qualité de ses chiffres : des mois non validés, un historique court ou un résultat qui
  oublie une charge se disent en tête, avant la valeur.

## 1. Règle fondatrice : toujours trois méthodes

Décision de Fabio (29 déc. 2026). Une seule méthode donne une illusion de précision ; trois méthodes qui se recoupent
donnent une conviction, trois méthodes qui divergent donnent une question à creuser. On croise **toujours trois
méthodes**, choisies **selon le secteur et la situation** du dossier, parmi :

| Méthode | Ce qu'elle mesure | Quand elle parle |
|---|---|---|
| Multiple du résultat | Ce que le marché paie pour un résultat comparable | Dès que le dossier dégage un résultat |
| Flux de trésorerie actualisés (DCF) | La trésorerie que l'activité dégagera | Toujours, avec un poids réduit si l'historique est court |
| Actif net (valeur du bilan) | Ce que valent les actifs moins les dettes | Valeur plancher ; pèse plus si le dossier perd de l'argent ou porte beaucoup de stock ou d'immobilisations |
| Multiple du chiffre d'affaires | Ce que le marché paie pour un volume d'activité | Résultat négatif, forte croissance, ou usage du secteur (fonds de commerce de restauration) |
| Valeur par chambre | Ce que le marché paie par chambre | Hôtellerie, surtout quand l'hôtel possède ses murs |

Le trio par défaut d'un dossier rentable dont on connaît le bilan : **multiple du résultat, flux actualisés, actif net**.

Le choix n'est pas figé : chaque méthode dit si elle est applicable (et sinon ce qui lui manque) et à quel point elle
est pertinente pour ce secteur et cette situation ; les trois plus pertinentes sont retenues, les autres sont listées
avec la raison. Le conseiller peut imposer une méthode ou un poids : c'est alors écrit.

Moins de trois méthodes possibles : la valorisation s'affiche quand même, avec l'alerte et ce qu'il faut saisir pour
compléter. On ne force jamais une méthode qui n'a pas de sens (un multiple sur un résultat négatif).

## 2. La base : douze mois, validés

- La base est constituée des **12 derniers mois** du dossier (ou du groupe consolidé) jusqu'au mois choisi : chiffre
  d'affaires net et résultat d'exploitation avant amortissements.
- Moins de 12 mois : les chiffres sont ramenés à 12 et **c'est dit** (la saisonnalité n'est pas prise en compte).
  **Le constaté passe d'abord** : partout où un montant ramené à 12 mois est affiché (écran, présentation, synthèse),
  le montant constaté sur la période est donné avec lui, et le mot « ramené à 12 mois » est écrit. Le client doit
  retrouver le chiffre de ses comptes avant de lire celui qui sert à la valeur.
- Les mois d'**avant la première vente** ne sont pas des mois d'activité : un shop ouvert en mars n'a pas onze mois de
  chiffres en novembre parce que l'export annuel de la boutique porte janvier et février à zéro. Ils sortent de la
  base. Un mois sans vente après l'ouverture, lui, reste compté.
- **La pente compte autant que le niveau** : dès 6 mois de résultat, la marge des 3 derniers mois est comparée à celle
  des mois d'avant. Si elle a perdu plus d'un quart, c'est dit en tête : ramener la période à 12 mois suppose que sa
  marge moyenne tient, et il faut regarder le mois suivant avant de donner un prix.
- La croissance se mesure contre les **mêmes mois un an plus tôt** (au moins 6 mois comparables), jamais d'un mois sur
  l'autre.
- Des mois non validés, ou un résultat qui ne compte jamais de personnel, de loyer ou de matières sur toute la
  période, déclenchent une alerte en tête : le résultat est peut-être trop beau.
- Pour une société à plusieurs shops ou établissements, on valorise le **groupe** (dossier consolidé), jamais la somme
  des valorisations de chaque shop.

## 3. Les retraitements : le résultat qu'un repreneur trouverait

Le résultat comptable n'est pas celui qu'on valorise. On le ramène à ce qu'un repreneur trouverait :

1. **Éléments exceptionnels ou non récurrents** : retirés (un litige, un déménagement, une aide ponctuelle). Chaque
   retraitement porte un libellé et un montant ; c'est une hypothèse du conseiller, à justifier. Le montant est
   celui constaté sur la période : sur moins de 12 mois, il est retiré **avant** de ramener le résultat à 12 mois
   (sinon l'exceptionnel resterait compté pour la part extrapolée). Une charge que le résultat ne compte pas (la part
   d'un associé, un poste à créer) se saisit de la même façon, en négatif.
2. **Rémunération du dirigeant** : on remet dans le résultat ce que le dirigeant se verse, puis on retire ce que
   coûterait un remplaçant salarié. Un dirigeant qui ne se paie pas gonfle le résultat ; un dirigeant qui se paie trop
   le réduit.

Deux résultats en sortent : le **résultat retraité** (avec un dirigeant payé au prix du marché), base des multiples
d'EBITDA et des flux ; le **résultat avant rémunération du dirigeant**, base des multiples quand la source mesure celui-là
(courtiers de petites sociétés).

## 4. Les repères sectoriels : publiés, sourcés, datés

- Chaque multiple, chaque taux vient d'une **publication lue** : rapport de courtier ou de place de marché pour les
  transactions de petites sociétés non cotées, tables de marché pour le coût du capital. Jamais de mémoire, jamais un
  « ordre de grandeur ».
- Chaque repère s'affiche avec sa **source, sa date et son périmètre exact** (taille des sociétés, zone, nombre de
  transactions). Un repère de sociétés cotées ne s'applique pas tel quel à une PME.
- On privilégie les **transactions de sociétés de taille comparable** ; les multiples de sociétés cotées ne servent que
  de garde-fou.
- Les repères se relèvent **au moins une fois par an** (date du relevé affichée sur l'écran). Un secteur sans repère
  publié n'a pas de multiple par défaut : la méthode est écartée, ou le conseiller saisit un multiple et sa source.

### Relevé du 30 décembre 2026 (ce que le code applique)

| Repère | E-commerce | Restauration | Hôtellerie | Toutes activités | Source |
|---|---|---|---|---|---|
| Multiple du résultat avant rémunération du dirigeant | 1,8 · 2,6 · 3,2 | 1,34 · 1,85 · 2,53 | 2,66 · 5,17 · 6,54 | 2,0 · 2,8 · 3,1 | E-commerce : Quiet Light, ventes conclues sur 12 mois (mise à jour du 10/07/2026), recoupé par FE International et Ecomswap ; BizBuySell, ventes conclues 2021 à 2025 (8 692 restaurants) ; IBBA Market Pulse T2 2026 pour le repli |
| Multiple du chiffre d'affaires | 0,3 · 0,4 · 0,5 | 0,23 · 0,33 · 0,46 | 0,90 · 1,79 · 2,95 | 0,53 · 0,57 · 0,62 | E-commerce : Ecomswap (10/03/2025) ; BizBuySell ; DealStats (via Kreischer Miller) pour le repli |
| Prix par chambre | | | 134 000 € · 268 000 € · 514 000 € | | HVS, transactions hôtelières en Europe, 1er semestre 2026 (murs compris, plus de 7,5 M€) |
| Coût du capital du secteur | 8,01 · 8,58 · 9,07 % | 6,69 · 7,16 · 7,40 % | 7,26 · 7,36 · 7,49 % | 7,64 · 7,72 · 8,84 % | Damodaran, janvier 2026 |
| Prime de petite taille | 6,45 points | 6,45 points | 6,45 points | 6,45 points | Duff & Phelps, Europe, 2014 |
| Croissance à long terme | 1,3 % | 1,2 % | 1,3 % | 1,2 % | KPMG, Cost of Capital Study 2026 |
| Marge d'exploitation du secteur | 4,31 · 7,58 · 7,94 % | 5,56 · 8,74 · 13,79 % | 13,96 · 15,18 · 16,44 % | 10,73 · 12,08 · 13,06 % | Damodaran, janvier 2026 |

Les trois chiffres sont le bas, le centre et le haut de la fourchette. Adresses et périmètres exacts : dans le code.

**E-commerce : les repères des courtiers de boutiques en ligne** (décision de Fabio, 30 décembre 2026). Les dossiers
e-commerce du cabinet sont des boutiques Shopify et des marques vendues en direct : leurs multiples se relèvent chez
les courtiers qui vendent ce type de boutique, pas dans les ventes de petites sociétés américaines tous sites
confondus (BizBuySell, retenu jusque-là : 2,63 · 3,28 · 3,99). Sites désignés : Quiet Light, FE International,
Ecomswap, ExitFlow, 44 Advisory.
- **Fourchette appliquée : Quiet Light**, le seul à publier une statistique de ses ventes conclues. Sur 12 mois, la
  moitié centrale des ventes va de 1,8x à 3,2x le résultat avant rémunération du dirigeant, stock en sus ; le centre
  retenu est la moyenne des boutiques hors Amazon, 2,6x (3,0x toutes boutiques ; près de 4x au-delà de 1 M$ de
  résultat, 2x à 3x pour un résultat à six chiffres). Le nombre de ventes n'est pas publié.
- **Recoupée par FE International** (2,0x à 4,0x pour une marque tenue par son dirigeant, près de 3,0x pour une
  boutique type ; fourchettes données pour au moins deux ans d'activité, une boutique de moins de douze mois trouve
  rarement un financement) **et par Ecomswap** (3x à 5,5x pour des marques Shopify de 1 à 5 M$ de résultat ; boutique
  dont le CA baisse de plus de 20 % : 1,5x à 2,2x ; forte dépendance à la publicité payante : décote). Ces deux
  publications s'affichent avec la fourchette, sans entrer dans le calcul.
- **Multiple du CA : 0,3x à 0,5x** (Ecomswap, pour des e-commerces en forte croissance à résultat faible ou négatif ;
  le centre de 0,4x est calculé). Les courtiers ne s'en servent que faute de résultat : pour une boutique qui gagne de
  l'argent, c'est un recoupement, à peser en conséquence.
- **Rien d'exploitable** chez ExitFlow (une seule phrase, « sous 1x le résultat », sans dire si le résultat est mensuel
  ou annuel) ni chez 44 Advisory (site pas encore en ligne) au 30 décembre 2026.
- Les annonces en cours de ces courtiers sont des **prix demandés**, pas des ventes : elles éclairent un dossier (des
  boutiques de un à trois ans portées par la publicité y sont proposées entre 1,3x et 1,7x leur résultat), elles
  n'entrent pas dans les repères.

**Limites connues de ce relevé, à dire au client quand elles pèsent :**
- Les multiples de transactions de petites sociétés sont **américains**. Aucune source publique ne donne de multiple par
  secteur pour la France, le Portugal, les Émirats ou Hong Kong ; la France ne publie que des prix de fonds de commerce
  (restaurant : 120 000 € en médiane, hôtel : 323 000 €) et un multiple tous métiers (52 % du CA, 6,51 fois l'EBE).
- Ces sources mesurent le **résultat avant rémunération du dirigeant** : le multiple s'applique donc à ce résultat-là,
  pas au résultat retraité.
- Le secteur « vente en ligne » n'est plus publié par Damodaran : le coût du capital de l'e-commerce est celui du
  commerce spécialisé.
- La prime de petite taille vient de la seule étude en accès libre, **ancienne (2014)** ; les tables à jour sont
  payantes. Le taux qui en sort (13 à 15 %) reste cohérent avec la pratique, mais c'est le repère le plus fragile.
- Le prix par chambre porte sur de grands hôtels vendus avec leurs murs, en euros : il ne s'applique qu'à un hôtel qui
  possède ses murs et dont le dossier est en euros ; sinon le conseiller saisit un prix et sa source.
- Les marges et taux sont ceux de sociétés cotées : ils servent à situer le dossier, pas à le juger.

## 5. Placer le dossier dans la fourchette du secteur

Le secteur donne une fourchette, pas un chiffre. Le dossier y est placé d'après ce qu'on sait de lui :

| Critère | Bas de fourchette | Haut de fourchette |
|---|---|---|
| Ancienneté | moins de 2 ans d'activité | 5 ans et plus |
| Croissance sur un an | en recul | + 20 % et plus |
| Rentabilité | marge sous la fourchette du secteur | marge au-dessus |
| Historique | moins de 12 mois de chiffres | |

Un critère inconnu compte comme neutre : un seul bon critère ne suffit pas à monter en haut de fourchette. Chaque
critère et sa lecture sont affichés. Le conseiller peut imposer un multiple ; c'est alors écrit comme son hypothèse.

## 6. Les flux actualisés

- Cinq années projetées à partir du chiffre d'affaires des 12 mois, puis une valeur au-delà à croissance constante.
- Croissance de la première année : celle saisie, sinon celle observée, **bornée entre −10 % et +30 %**, ramenée en
  cinq ans vers la croissance à long terme. Une croissance observée sur un an ne se prolonge pas telle quelle.
- Marge : celle du résultat retraité, sauf marge visée saisie.
- Flux = résultat − impôt − investissements − besoin de financement de l'activité qui grandit.
- Taux d'actualisation = **coût du capital du secteur + prime pour une société non cotée de petite taille**, tous deux
  publiés et cités.
- La fourchette vient du taux (± 1 point) et de la croissance à long terme (± 0,5 point). Quand plus des trois quarts
  de la valeur viennent de l'après cinq ans, c'est dit : la valeur repose surtout sur le long terme.

## 7. De la valeur de l'activité à la valeur des titres

Les multiples et les flux donnent la valeur de l'activité (valeur d'entreprise). La valeur des titres, ce que
vaut la part des associés, s'obtient en retirant les **dettes financières** et en ajoutant la **trésorerie**. L'actif net
donne directement la valeur des titres. Dettes non renseignées : comptées pour zéro, et dit.

## 8. La synthèse

- Valeur centrale = moyenne des trois méthodes, pondérée par leur pertinence (ou par les poids du conseiller).
- Fourchette = moyenne pondérée des valeurs basses et hautes.
- **L'actif net d'une activité rentable et légère en actifs est une valeur plancher** : il est retenu pour borner, avec
  un poids réduit, et n'entre pas dans la mesure de l'écart (il est sous les autres par nature). Il reprend tout son
  poids quand le dossier perd de l'argent, porte beaucoup de stock ou d'immobilisations, ou possède ses murs. S'il
  dépasse la valeur tirée du résultat, c'est dit en premier : l'activité rapporte moins que ce que valent ses actifs.
- Quand les méthodes divergent de plus de 50 %, l'écart est dit avant le chiffre : il faut l'expliquer (résultat
  exceptionnel, bilan lourd, croissance non durable) avant de donner une valeur.
- La synthèse écrite suit toujours le même ordre : la valeur et sa fourchette, les faits, les trois méthodes avec leurs
  hypothèses, ce qu'il faut garder en tête, les sources.

## 9. Ordre de raisonnement

1. Les chiffres sont-ils fiables (mois validés, charges complètes, 12 mois) ?
2. Quel est le résultat qu'un repreneur trouverait ?
3. Que disent les trois méthodes, et se recoupent-elles ?
4. Qu'est-ce qui ferait monter ou baisser la valeur ?

Jamais (3) avant (1) et (2).

## 10. Ton

Tutoiement. On dit « ce que vaut ta boîte », « la valeur de l'activité », « la valeur de tes parts », « le résultat
qu'un repreneur trouverait ». Les sigles (EBITDA, DCF, WACC, EV) restent côté cabinet ; face au client, on écrit
« résultat d'exploitation », « flux de trésorerie à venir », « taux d'actualisation », « valeur avant dette ».

## 11. La présentation

L'onglet sort la valorisation en **présentation** (diapositives 16:9, à projeter, à télécharger ou à imprimer en PDF),
à partir de ce qui est à l'écran : rien n'est ressaisi, rien n'est rédigé par une IA.

**Elle est propre à la société et à son secteur.** Deux dossiers ne sortent pas la même présentation aux chiffres
près : chacun y retrouve son activité, mois par mois, et ce qu'un repreneur regarde dans son métier.

- **Aux couleurs du client** : couleurs, polices et logo de la charte du dossier (onglet Personnalisation). Sans
  charte, l'habillage Daftime. Pour un groupe, c'est la charte du dossier groupe.
- **Ordre fixe**, du plus important au détail :
  1. la couverture (secteur, implantation, « groupe de N shops ») ;
  2. **ce que vaut la société** : la valeur et sa fourchette, les trois méthodes sur une même échelle, et ce que la
     valeur représente en fois le résultat retraité et en fois le chiffre d'affaires ;
  3. **la société en chiffres** : chiffre d'affaires et résultat **constatés sur la période** (sur moins de 12 mois,
     le montant ramené à 12 mois vient en dessous, jamais à la place), les deux chiffres du métier, et le chiffre
     d'affaires mois par mois avec ce qu'il en reste ;
  4. pour un groupe, **ce que pèse chacun de ses dossiers** (part, chiffre d'affaires, résultat, marge), et quand
     chacun a pesé ;
  5. **où part le chiffre d'affaires** (la cascade du secteur, sur 100 de chiffre d'affaires) et le chemin du résultat
     constaté au résultat retraité : résultat constaté sur la période, puis « ramené à 12 mois », puis chaque
     retraitement, puis le résultat retraité ;
  6. **comment se vend une société de ce secteur** : les prix publiés, source par source, avec le multiple retenu
     pour le dossier placé en face, et ce qu'un repreneur regarde, chaque point suivi de « chez toi » ;
  7. une diapositive par méthode (pourquoi elle, comment le chiffre est obtenu, ce qui est supposé, d'où viennent les
     repères ; les flux des cinq ans sont montrés) ;
  8. **ce qui ferait bouger la valeur**, et ce qu'il faut garder en tête ;
  9. les sources et la méthode. Les sources sont toutes citées : nombreuses, elles passent sur une diapositive de suite.
- **Par secteur** (`_shared/valuationProfile.ts`), les chiffres du métier et la lecture du repreneur changent :

  | Secteur | Chiffres du métier | Où part le chiffre d'affaires | Ce qu'un repreneur regarde |
  |---|---|---|---|
  | E-commerce | commandes et panier moyen ; poids de la publicité | produits, livraison, frais de paiement et de plateforme, publicité, personnel | ancienneté, tendance, dépendance à la publicité, rentabilité |
  | Restauration | couverts et ticket moyen ; matières et personnel réunis | matières, personnel, loyer | matières et personnel, loyer (repères de la doctrine restauration), tendance, rentabilité |
  | Hôtellerie | occupation ; prix moyen par nuit et revenu par chambre disponible | commissions de réservation, matières, personnel, loyer | occupation et prix moyen, les murs, rentabilité, tendance |
  | Autre activité | aucun (rien n'est inventé) | personnel, autres charges | ancienneté, tendance ou croissance, rentabilité |

- **Rien n'est estimé pour la présentation.** Chaque chiffre est une somme ou un rapport des mois du dossier, sur la
  période de la valorisation. Un chiffre absent du dossier ne s'affiche pas. Les « autres charges » sont le reste
  (chiffre d'affaires, moins les charges connues, moins le résultat) ; si les charges connues dépassent ce que laisse
  le résultat, la cascade n'est pas montrée plutôt que d'être fausse. Sans les mois du dossier, la présentation s'en
  tient à la valeur, au secteur et aux méthodes.
- **Un groupe** montre ses dossiers seulement s'ils sont tous dans la devise du groupe, et s'ils sont au moins deux à
  avoir du chiffre d'affaires sur la période. La valeur porte toujours sur l'ensemble.
- **« Et si »** : ce qui ferait bouger la valeur est le même calcul, refait avec **une seule** hypothèse changée
  (`valuationScenarios`) : un point de marge en plus à chiffre d'affaires égal ; le dossier vendu au milieu de la
  fourchette du secteur, quand le multiple retenu en est éloigné de plus de 5 %. Ce sont des hypothèses, dites comme
  telles, jamais une promesse.
- **Mêmes montants qu'à l'écran**, à l'unité près : la présentation ne recalcule ni n'arrondit rien. Seuls les
  graphiques abrègent (« 2,49 M », « 147 k »), la devise étant dite dans leur légende. Un poids s'écrit comme il a été
  saisi (17,5 %, pas 18 %).
- **Ton du client** (section 10) : tutoiement, pas de sigle. Les alertes de l'écran sont écrites pour le conseiller
  (« vérifie », « explique l'écart ») ; la présentation redit les mêmes limites au client, à partir des chiffres, sans
  jamais lui adresser une consigne de travail.
- Chaque diapositive rappelle qu'une valorisation est une fourchette, pas un prix. La page ne contient aucun script.

## 12. Ce que la v1 ne fait pas encore

- Pas de page de valorisation dans le rapport mensuel du client : la valorisation se sort en présentation depuis
  l'onglet (section 11), ou sa synthèse se copie.
- Pas de barème automatique pour une boutique de moins d'un an ou dont l'activité baisse : elle est placée en bas de
  la fourchette des courtiers (section 4), dont les repères supposent au moins deux ans d'activité. En dessous, le
  conseiller impose son multiple et le dit (les barèmes de baisse d'Ecomswap sont cités avec la fourchette).
- La rentabilité d'un e-commerce se situe encore face aux marges des sociétés de commerce cotées (4 à 8 %), pas face
  à celles des boutiques vendues par les courtiers.
- Pas d'historique des valorisations : une valorisation courante par dossier (avec la photo du dernier calcul).
- Pas de décote ou de prime selon la part cédée (minoritaire, majoritaire), ni de clauses de prix (complément de prix).
- Pas de critère de taille automatique : les repères sont choisis pour des sociétés de la taille de nos clients.
- Pas de lecture automatique du bilan : stock, créances et dettes fournisseurs sont repris du dossier quand ils y
  sont, le reste se saisit.
