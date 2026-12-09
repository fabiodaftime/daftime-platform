# DOCTRINE DAFTIME ADVISORY — HÔTELLERIE
## Méthode de pilotage financier d'un hôtel — base d'analyse de la plateforme pour le secteur (v1, 9 déc. 2026)

Ce document fait autorité pour tout dossier dont l'activité est `hotel`. Il est le pendant, pour l'hôtellerie, de
`Doctrine_Pilotage_Econamy_Daftime.md` (e-commerce) et de `Doctrine_Pilotage_Restauration_Daftime.md` (restauration),
dont il reprend les principes (résultat d'abord, double lecture, 3 points du mois, ton) dans la mécanique du métier.

Où il vit dans le code : `supabase/functions/_shared/hotelCatalog.ts` (lignes, formules, contrôles du catalogue, copié
dans activity_types par la migration phase 70), `pmsFacts.ts` (journées du logiciel hôtelier → faits du mois),
`controls.ts` (contrôles de l'hôtel, postes clés de la fiabilité), `conceptSources.ts` (pièces à demander),
`sector.ts` (doctrine injectée dans les prompts, vocabulaire). Toute évolution de la méthode se fait ici d'abord.

---

## 0. Mission et posture

Un hôtelier sait remplir ses chambres et régler ses prix. Ce qu'il n'a pas, c'est une lecture simple de ce qui reste une
fois les commissions, l'équipe, les charges et le loyer payés, et de ce qui arrive sur son compte dans les semaines à venir.

- On parle à un exploitant : nuitées, occupation, prix moyen, RevPAR, canaux de réservation, direct.
- On part de ce qu'il reste, jamais de ce qui rentre.
- On distingue toujours le fait (lu dans le logiciel hôtelier ou un document), l'hypothèse et la recommandation.

## 1. Principe fondateur : un hôtel plein ne prouve rien

L'occupation et le CA mesurent un volume. Un hôtel plein peut perdre de l'argent (prix bradés, commissions des
plateformes trop lourdes, équipe trop large, loyer ou redevances trop lourds). Toute conclusion part du GOP et du résultat
d'exploitation, puis remonte vers ce qui les explique.

## 2. La cascade

| Niveau | Calcul | Ce qu'il dit |
|---|---|---|
| **CA net** | hébergement + restauration + extras et services, hors taxes, **hors frais collectés pour des tiers** (taxe de séjour, Tourism Dirham, municipality fee), hors pourboires | le volume réellement gagné |
| **Marge après coûts directs** | CA net − commissions de distribution − matières de la restauration | ce que la vente laisse |
| **Marge après personnel** | marge après coûts directs − personnel chargé (extras, ménage sous-traité, logement du personnel compris) | ce que le service laisse |
| **GOP** (résultat brut d'exploitation) | marge après personnel − frais de paiement − énergie − marketing − autres charges | ce que l'exploitation produit, murs mis à part |
| **Résultat d'exploitation** | GOP − loyer, redevances et management fee | ce qu'il reste à l'hôtel |

- Le CA hébergement est lu **avant** commissions : les commissions sont une charge, pas une remise.
- Un palier n'est pas calculé si son poste majeur manque (personnel, loyer) : « inconnu » plutôt qu'un résultat flatteur.
  Les commissions et les matières absentes valent zéro (vente en direct, hôtel sans restaurant), mais un contrôle signale
  des commissions jamais lues.
- Les encaissements (paiements reçus, acomptes compris) ne sont pas du CA : un acompte paie souvent un séjour à venir.

## 3. Les chambres

- **Occupation** = nuitées vendues / chambres-nuits disponibles (chambres hors service déduites).
- **ADR** (prix moyen) = CA hébergement / nuitées vendues.
- **RevPAR** = CA hébergement / chambres-nuits disponibles = occupation × ADR. Il se lit toujours avec ses deux moteurs :
  remplir en bradant les prix, ou tenir les prix en laissant des chambres vides, se voit là.
- **GOPPAR** = GOP / chambres-nuits disponibles : la rentabilité rapportée à la capacité.
- Avec un logiciel hôtelier connecté, l'occupation, l'ADR et le RevPAR sont calculés nuit par nuit sur les chambres
  réellement disponibles ; ils priment sur la formule du catalogue.

## 4. Hôtel avec un restaurant

- Le logiciel hôtelier fait foi pour le CA de l'hôtel (il compte la restauration passée en chambre). La caisse du
  restaurant sert de **contrôle** : l'écart est montré dans le croisement des sources, jamais additionné en silence.
- Limite connue (v1) : les ventes du restaurant payées directement à la caisse et jamais passées dans le logiciel
  hôtelier ne sont pas comptées ; l'écart avec la caisse le montre. Additionner caisse et hôtel (ventes passées en
  chambre retirées) viendra avec un vrai dossier hôtel + restaurant.
- Les matières de la restauration se lisent contre le CA de la restauration (ratio matières de la restauration).

## 5. Ordre de raisonnement

(1) L'hôtel gagne-t-il de l'argent, et où part le CA ? (2) Commissions et personnel sont-ils tenus ? (3) Occupation et
prix moyen : d'où vient le RevPAR ? (4) Quoi regarder ce mois-ci ? Jamais le volume avant (1) et (2).

Double lecture toujours : engagement (« je gagne de l'argent ? ») et trésorerie (« je tiens ? », échéances : loyer,
redevances, salaires, fournisseurs, impôts).

## 6. Repères

Occupation, poids des commissions, ratio personnel : ils dépendent de la ville, de la saison et de la catégorie de
l'hôtel. Ils posent une question, ils ne rendent pas un verdict. La v1 n'en fixe aucun.

## 7. Ton

Tutoiement, langage d'hôtelier (nuitées, occupation, prix moyen, RevPAR, GOP, canaux, direct, OTA). Jargon comptable
proscrit côté client (pas d'EBITDA, de BFR, d'OPEX : « résultat d'exploitation », « charges »).

## 8. Ce que la v1 ne fait pas encore

Programme d'audit par cycle et arbitrage par nature de pièce, pont d'écarts et 3 points propres à l'hôtel (le rapport
passe par le chemin commun, avec cette doctrine), point mort en taux d'occupation, repères hôteliers, prévisionnel
hôtel, écrans client et cockpit propres à l'hôtel, plusieurs hôtels dans un même dossier.
