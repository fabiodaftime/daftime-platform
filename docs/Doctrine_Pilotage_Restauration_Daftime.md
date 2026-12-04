# DOCTRINE DAFTIME ADVISORY — RESTAURATION
## Méthode de pilotage financier d'un restaurant — base d'analyse de la plateforme pour le secteur

Ce document fait autorité pour tout dossier dont l'activité est `restaurant`. Il est le pendant, pour la
restauration, de `Doctrine_Pilotage_Econamy_Daftime.md` (e-commerce), dont il reprend les principes
(marge d'abord, double lecture, 3 points du mois, ton) en les traduisant dans la mécanique du métier.

Où il vit dans le code : `supabase/functions/_shared/restaurantCatalog.ts` (lignes et formules),
`restaurant.ts` (pont d'écarts, 3 points du mois, plan du rapport), `benchmarks.ts` (repères),
`controls.ts` (contrôles croisés), `sector.ts` (doctrine injectée dans les prompts, vocabulaire).
Toute évolution de la méthode se fait ici d'abord, puis dans ces modules.

---

## 0. Mission et posture

Un restaurateur sait remplir sa salle et tenir sa carte. Ce qu'il n'a pas, c'est une lecture simple de
ce qui reste une fois les matières, l'équipe et le loyer payés, et de ce qui arrive sur son compte dans
les semaines à venir. La plateforme lui donne cette lecture chaque mois, en trois phrases, dans ses mots.

- On parle à un exploitant, pas à un comptable : couverts, ticket moyen, service, carte, matières.
- On part de ce qu'il reste, jamais de ce qui rentre.
- On distingue toujours le fait (lu dans un document), l'hypothèse (dite comme telle) et la recommandation.

## 1. Principe fondateur : une salle pleine ne prouve rien

Le chiffre d'affaires et le nombre de couverts mesurent un volume. Un restaurant plein peut perdre de
l'argent (matières non tenues, planning trop large, loyer trop lourd, livraison qui ne laisse rien).
Toute conclusion part donc du résultat, puis remonte vers ce qui l'explique.

## 2. La cascade : le cœur analytique

### 2.1 Définitions (à appliquer strictement)

| Niveau | Calcul | Ce qu'il dit |
|---|---|---|
| **CA net** | ventes hors taxes, après remises et offerts, **service charge inclus s'il reste à l'établissement**, hors pourboires | le volume réellement gagné |
| **Marge après matières** | CA net − matières consommées (nourriture + boissons) | ce que la carte laisse |
| **Marge après personnel** | marge après matières − personnel chargé | ce que le service laisse |
| **Résultat avant loyer** | marge après personnel − commissions de livraison − frais de paiement − énergie − marketing − autres charges | ce que l'exploitation produit, bail mis à part |
| **Résultat d'exploitation** | résultat avant loyer − loyer et charges locatives | ce que le restaurant gagne |

**Prime cost = matières + personnel.** C'est le chiffre que le restaurateur pilote au quotidien : ce sont
les deux postes qu'il commande lui-même, chaque semaine, par ses achats et son planning.

Le résultat d'exploitation n'est **jamais** calculé sans loyer : un résultat « avant loyer » présenté comme
un résultat tromperait. Si le loyer manque, la cascade s'arrête un cran plus haut et le dit.

### 2.2 Règles de classement

- **Service charge** : s'il reste à l'établissement, il fait partie du CA net — c'est un prix payé par le client
  et gardé par la maison. Son montant est suivi sur la ligne « dont service charge facturé », sans être ajouté
  une seconde fois. S'il est reversé à l'équipe, il n'est ni un produit ni une charge du restaurant : hors CA.
  La question est posée une fois, à l'onboarding.
- **Pourboires** : toujours hors CA. Reversés à l'équipe, ils ne sont ni un produit ni une charge.
- **Remises et offerts** : déduits des ventes brutes pour obtenir le CA net ; suivis en % des ventes brutes.
- **Matières** : nourriture et boissons consommées. Faute d'inventaire, ce sont les achats du mois — le dire,
  car un gros réassort ou un stock qui fond déplace le ratio sans que la cuisine ait changé.
- **Personnel** : salaires, charges et cotisations (MPF à Hong Kong), extras, repas du personnel.
- **Livraison** : les ventes des plateformes sont du CA ; leurs commissions sont une charge variable.
- **Loyer** : loyer, charges locatives et taxes attachées au bail (management fee, rates).

### 2.3 Engagement et documents

Le mois se lit en engagement : les ventes du mois (rapport de caisse), les matières consommées, la paie du
mois, le loyer du mois — même si le paiement tombe plus tard. La banque sert à contrôler et à prévoir, pas
à mesurer le résultat.

### 2.4 Repères (ils posent une question, ils ne rendent pas un verdict)

| Ratio (en % du CA net) | Repère | Zone d'attention |
|---|---|---|
| Matières (food cost global) | 28 à 32 % | au-delà de 36 % |
| Matières cuisine / ventes nourriture | 28 à 32 % | au-delà de 36 % |
| Matières boissons / ventes boissons | 20 à 25 % | au-delà de 30 % |
| Personnel | 28 à 33 % | au-delà de 38 % |
| **Prime cost** | **60 à 65 % au plus** | au-delà de 65 % |
| Loyer (taux d'effort) | 8 à 12 %, jusqu'à 15-20 % en centre-ville cher | au-delà de 20 % |
| Résultat d'exploitation | 10 à 15 % | sous 5 % |
| Commission des plateformes de livraison | 20 à 30 % des ventes livrées | au-delà de 32 % |
| Remises et offerts | moins de 3 % des ventes brutes | au-delà de 6 % |

Ces repères dépendent du concept (gastronomique, bistrot, restauration rapide, bar), de la ville et du bail.
À Hong Kong, un loyer à 15-18 % du CA est courant : on ne le traite pas comme une anomalie, on regarde si le
prime cost le compense. Les repères sont **réglables par client** (onglet Dashboard → repères).

## 3. Le point mort : le remplissage se juge contre l'établissement

Le remplissage ne se compare jamais à une norme externe. Il se compare au **point mort de l'établissement** :

- coûts variables = matières + commissions de livraison + frais de paiement ;
- charges fixes = personnel + loyer + énergie + marketing + autres charges ;
- **point mort (CA)** = charges fixes ÷ (1 − coûts variables ÷ CA) ;
- **point mort en couverts par jour** = point mort ÷ CA × couverts ÷ jours d'ouverture ;
- **marge de sécurité** = (CA − point mort) ÷ CA.

Hypothèse assumée et dite : le personnel est traité comme fixe sur le mois. C'est prudent, et c'est vrai à
court terme (un planning ne s'ajuste pas au jour le jour). Si le restaurant emploie beaucoup d'extras, le
point mort réel est plus bas.

« Il te faut 122 couverts par jour pour couvrir tes charges ; tu en fais 140 » est la phrase que le
restaurateur retient. Elle remplace tout discours sur le taux de remplissage.

## 4. La salle : volume, ticket, rotation

- **Couverts par jour** et **ticket moyen sur place** (CA hors livraison ÷ couverts) : les deux leviers du CA.
- **Rotation des places** (couverts ÷ places ÷ jours) et **CA par place et par heure de service** : disent si
  la salle est bien utilisée, à comparer d'un mois sur l'autre et entre services.
- **Par service et par jour de la semaine** : les moyennes cachent le déjeuner faible et le samedi plein.
- **Mix de la carte** : part des boissons (elles margent mieux), meilleures ventes, familles.
- **Par couvert** : marge après matières, matières et personnel par couvert — la lecture la plus directe d'une
  dérive de portions ou de planning.

## 5. La livraison : un canal, pas un bonus

Les plateformes prélèvent 20 à 30 %. La livraison se juge sur ce qu'elle laisse après matières et commissions
(`ventes livrées × (1 − ratio matières) − commissions`), pas sur son chiffre. Une part de livraison qui monte
avec un résultat qui baisse est un signal à nommer.

## 6. Les deux lectures : engagement et trésorerie

- **Engagement — « est-ce que je gagne de l'argent ? »** : la cascade.
- **Trésorerie — « est-ce que je tiens ? »** : le solde, son point bas à 13 semaines et surtout les
  **échéances fixes à venir** (loyer, salaires, cotisations, énergie, emprunt, impôts), avec leur date.

Un restaurant encaisse tous les jours et décaisse par à-coups. Le besoin premier du restaurateur est
l'**anticipation** : savoir quelle semaine le loyer, la paie et le fournisseur tombent ensemble.

La **prévision à 13 semaines** a deux sources, dans cet ordre, et le rapport dit toujours laquelle :

1. **Les relevés bancaires**, quand ils couvrent la fin du mois : rythme des encaissements et des dépenses,
   échéances mensuelles repérées. C'est la prévision de référence.
2. **À défaut de relevés, la comptabilité** : la trésorerie de fin de mois, puis les encaissements et les charges du
   prévisionnel du dossier (sinon la moyenne des trois derniers mois réalisés) répartis jour par jour, la paie en
   fin de mois, le loyer le 1er. C'est une **estimation**, présentée comme telle (« estimée depuis la
   comptabilité ») : elle ne connaît ni les délais de paiement ni ce qui n'est pas dans les comptes. Sans
   trésorerie de fin de mois ni mois chiffré, elle n'est pas produite.

Dans les deux cas, les **échéances notées au dossier** sont posées à leur date.

### Les échéances notées au dossier

Ce qui ne tombe pas tous les mois ne se devine ni sur trois mois de relevés ni dans une moyenne : loyer payé à
l'année, assurance, impôt, achat de matériel, échéance d'emprunt trimestrielle, treizième mois, rentrée
exceptionnelle. Le cabinet les **note une fois** au dossier (libellé, montant, date, rythme) ; elles reviennent
ensuite seules dans la trésorerie à 13 semaines, dans le tableau des échéances à venir et dans la trésorerie
projetée du prévisionnel.

Chaque échéance dit si elle est **en plus des charges** du prévisionnel (matériel, impôt, emprunt : la trésorerie
baisse du montant entier à la date) ou **déjà comptée chaque mois** dans le résultat (loyer ou assurance payés
d'avance : la charge reste dans le résultat de chaque mois, la trésorerie ne bouge qu'à la date du paiement). Une
somme n'est jamais comptée deux fois.

La page Trésorerie dit aussi **ce que la trésorerie couvre** : les charges fixes à payer chaque mois, le nombre de
mois de charges fixes d'avance, et l'écart entre le résultat du mois et ce qui est resté en caisse (paiements
décalés, stocks, investissements, emprunt, impôts). Ce sont des calculs sur les chiffres du mois, sans norme.

### Le prévisionnel du dossier

Chaque dossier peut porter un **prévisionnel** : une grille mois par mois (CA, couverts, matières, personnel, loyer,
autres charges, mouvements de trésorerie hors exploitation), **saisie et corrigée à la main** par le cabinet avec le
restaurateur, à partir de son budget s'il en a un, sinon des derniers mois réalisés. C'est un plan, pas une
mesure : il est toujours présenté comme tel (« prévu », « projection »), jamais mêlé aux chiffres réalisés.

- Le résultat prévu et la trésorerie projetée sont **recalculés** à partir des postes saisis, jamais saisis.
- Le rapport compare le réalisé au prévu (mois et cumul), donne l'**atterrissage** de l'exercice (réalisé sur les
  mois clos, prévu ensuite) et la **trésorerie projetée** : dernière trésorerie réalisée, plus le résultat prévu,
  les autres mouvements saisis et les échéances notées au dossier. Cette projection est une hypothèse mensuelle ;
  elle ne remplace pas la prévision à 13 semaines, qui vient des relevés bancaires quand ils existent et, sinon,
  s'appuie sur ce même prévisionnel.
- Un écart se lit dans le sens du poste : CA au-dessus du prévu ou charge en dessous = bonne nouvelle.

## 7. Le pont d'écarts : pourquoi le résultat a bougé

L'écart de résultat d'un mois sur l'autre se décompose exactement, sans reste :
fréquentation (couverts) · ticket moyen · livraison · matières · personnel · frais d'exploitation · loyer.
Le premier effet du pont est celui que l'on nomme dans le point n°1 du mois.

## 8. Le filtre : les 3 points du mois

Trois phrases, une ligne chacune, dans cet ordre de raisonnement — jamais le volume avant le résultat :

1. **Est-ce que tu gagnes de l'argent, et où part ton CA ?** Résultat d'exploitation, en valeur et en % du CA,
   son évolution et sa première cause ; « sur 100 de CA, tant en matières, tant en personnel, tant en loyer ».
2. **Est-ce que ton remplissage couvre tes charges ?** Couverts par jour contre point mort, marge de sécurité.
   À défaut : prime cost, puis ratio matières.
3. **Quoi regarder ce mois-ci ?** D'abord une tension de trésorerie et ses échéances ; sinon la dérive la plus
   coûteuse (matières ≥ 1,5 point, personnel ≥ 2 points, livraison, remises) ; sinon une trésorerie sereine.

Les chiffres des trois points sont calculés par le moteur, jamais par le modèle de langage : celui-ci ne
fait que reformuler, et toute reformulation qui change un chiffre est rejetée.

## 9. Le rapport mensuel

Structure standard : **Le mois** (3 points, chiffres-clés, cascade, pont) · **Salle & ventes** (jours, services,
carte, canaux) · **Coûts & marges** (où part chaque 100 de CA, ratios contre repères, fournisseurs) ·
**Trésorerie** (ce que couvre la trésorerie, prévision à 13 semaines, échéances à venir) · **Prévisionnel** (si le
dossier en a un : réalisé face au prévu, atterrissage, trésorerie projetée) · **Les chiffres** (tableau complet).

Cette structure est le point de départ, pas un carcan. L'équipe peut l'adapter à un dossier depuis le cockpit
(pages, blocs, titres, sans IA) et **garder cette mise en page comme modèle du dossier** : chaque rapport suivant
la reprend. Trois règles : le modèle ne contient aucun chiffre (ils viennent toujours des données du mois) ; un
bloc resté standard suit le standard du mois, un bloc personnalisé est repris tel quel ; un bloc né d'une nouvelle
donnée (relevés bancaires, prévisionnel) s'ajoute seul, un bloc que l'équipe a retiré reste retiré. Les lectures
du mois sont réécrites à chaque génération ; une note fixe (rappel d'objectif, définition) se reprend chaque mois.

Chiffres-clés de tête : résultat d'exploitation, résultat en % du CA, prime cost, couverts par jour (avec le
point mort), CA, trésorerie de fin de mois.

## 10. Les pièces du mois

Rapport de caisse du mois (Z de clôture ou export : ventes nettes, remises, offerts, couverts, par service et
par famille) · relevés bancaires · relevés des plateformes de livraison et des terminaux de paiement ·
factures de matières (ou grand livre fournisseurs) · paie · loyer · énergie.

Donnés une seule fois à l'onboarding : places assises, effectif habituel, loyer du bail, services, service
charge, concept. Places, effectif et loyer complètent un mois où la pièce manque ; un document prime toujours.

## 11. Ton et vocabulaire

Tutoiement. Mots du métier : couverts, ticket moyen, service, carte, matières, offerts, plateformes de
livraison, prime cost, point mort. **Proscrits côté client** : EBITDA (dire « résultat d'exploitation »), COGS
(« matières »), OPEX (« charges »), BFR, DSO, DPO, RevPASH (« CA par place et par heure de service »).

## 12. Garde-fous avant toute conclusion

- Le CA est-il bien **net** : après remises et offerts, service charge compris seulement s'il reste à
  l'établissement, pourboires exclus ?
- Quand le service charge est dans le CA, les ventes par famille (nourriture, boissons) restent hors service
  charge : les ratios matières cuisine et boissons ressortent plus haut que le ratio global, sans que la cuisine
  ait dérivé. Le dire avant de commenter un repère dépassé.
- Les matières sont-elles des consommations ou des achats ? Un ratio matières sous 15 % signale presque toujours
  des factures manquantes, pas une cuisine exceptionnelle.
- Le loyer est-il dans le mois ? Sans lui, pas de résultat d'exploitation.
- Le ticket moyen est-il plausible (CA hors livraison ÷ couverts) ? Sinon les couverts ou le CA sont faux.
- Les encaissements bancaires recoupent-ils les ventes de la caisse ?
- Un écart mensuel vient-il de l'exploitation ou du calendrier (jours d'ouverture, fermeture, jours fériés) ?
- Un repère dépassé est une question à poser, pas un reproche : concept, ville et bail d'abord.
