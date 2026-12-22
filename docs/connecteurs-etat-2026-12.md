# Connecteurs : où on en est (22 décembre 2026)

16 connexions sont en ligne dans la plateforme, plus la lecture du fichier SAF-T portugais. Une seule vraie boutique est reliée (Midoushop). Les autres connexions actives sont des dossiers de test.

## État par connexion

| Connexion | Pays | État | Ce qui manque |
|---|---|---|---|
| Shopify | Tous | **Marche**, vraie boutique | Rien |
| Zoho Books | Émirats | **Marche**, essayé sur une vraie société | Rien |
| Xero | Hong Kong | **Marche**, essayé sur la société de démonstration | Offre limitée à 5 sociétés |
| Cloudbeds (hôtels) | Tous | **Marche** sur l'hôtel de test | Accord de Cloudbeds pour les vrais hôtels |
| Finverse (banques) | Hong Kong | **Marche** sur la banque de test | Accès réel, à demander |
| Airwallex | Hong Kong, Émirats | Prêt avec la clé du client | Un premier vrai compte |
| Loyverse | Tous | Prêt avec la clé du client | Un premier vrai compte |
| Vendus | Portugal | Prêt avec la clé du client | Un premier vrai compte |
| InvoiceXpress | Portugal | Prêt avec la clé du client | Un premier vrai compte : Daftime Portugal en a un |
| Qonto | Portugal, France | Prêt avec la clé du client | Un premier vrai compte |
| Pennylane | France | Prêt avec la clé du client | Un premier vrai compte |
| Enable Banking (banques) | Portugal | Construit, bloqué | Compte, puis contrat |
| Foodics | Émirats | Construit, bloqué | Formulaire à remplir depuis le 6 décembre |
| Eats365 | Hong Kong | Construit, bloqué | Réponse d'Eats365 au mail du 22 décembre |
| Lean (banques) | Émirats | Construit, bloqué | Aucune réponse depuis le 6 décembre |
| QuickBooks | Tous | Mis de côté | À reprendre au premier client concerné |

**Pas construits :** Lightspeed (aucune suite depuis l'accusé de réception du 6 décembre), Zone Soft et myPOS (accès réservé aux partenaires).

**Lecture de nuit :** les sources reliées sont relues à 22 h 30 UTC, sauf QuickBooks. Trois lectures sur cinq ont échoué la nuit du 21 décembre. Les nouveaux essais automatiques sont en ligne depuis le 22 décembre.

**Limite à surveiller :** Xero, Zoho Books, QuickBooks, Pennylane et Shopify passent par Nango, dont l'offre gratuite s'arrête à 10 connexions au total.

## Formulaire Foodics

À remplir sur [foodics.com/marketplace](https://www.foodics.com/marketplace/), bouton « Become a Partner ». C'est la voie indiquée par leur support le 6 décembre.

| Champ | Réponse |
|---|---|
| Business name | Daftime Advisory |
| Your Website URL | https://www.daftime-advisory-platform.com |
| Country | United Arab Emirates |
| Number of active clients | *à compléter par Fabio* |
| Number of Foodics client | *à compléter par Fabio, 0 si aucun* |
| Years of operations | *à compléter par Fabio* |
| Is your application/platform ready? | Yes |
| Is your app/platform integrated with any other POS? | Yes |

**Describe your app/platform**

> Daftime Advisory is an outsourced finance team for restaurants in the UAE, Hong Kong and Portugal. Our platform gives each client a monthly report with sales, food and labour costs, and a cash forecast. We would like a read-only Foodics integration: each restaurant authorises access from its own account, and we only read daily sales, discounts, taxes and payments. We never write to Foodics. Our side of the connection is built and ready to test on a sandbox account. We have also built connections to Loyverse, Eats365 and Vendus, which are not yet used by live clients.

**Explain your business model and revenue streams**

> Clients pay Daftime a monthly fee for financial reporting and advice. The Foodics connection is included in that fee. We do not sell data and we do not process payments.

## Relance de Lean

Aucune adresse e-mail n'est publiée : la demande repasse par [leur formulaire](https://www.leantech.me/uae/en/contact).

> Hello, I am following up on my request of 6 December. Daftime Advisory provides monthly financial reporting to small businesses in the UAE. With each client's consent, we would like to read balances and transactions from their business bank accounts. Read only, no payments. Our integration with your Data API is built and we need sandbox access to test it. Could you tell me the next steps, which banks support business accounts, your pricing, and whether we need our own licence?

## Passer Finverse en réel

1. Dans [le tableau de bord Finverse](https://dashboard.finverse.com), créer une deuxième équipe nommée « Live ».
2. Y créer les identifiants de l'API et déclarer l'adresse de retour `https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/finverse-callback`.
3. Copier le « Customer App ID » dans le brouillon de mail à support@finverse.com, puis l'envoyer.
4. Après la signature, remplacer dans Supabase `FINVERSE_CLIENT_ID` et `FINVERSE_CLIENT_SECRET`.

## Enable Banking

Les étapes sont dans [l'audit du Portugal](benchmark-portugal-restauration-2026-12.md).

## Ce qu'on peut dire aux éditeurs

Les connexions Foodics, Eats365, Lean et Loyverse sont **construites**, pas encore **utilisées par des clients**. Les mails envoyés à Cloudbeds le 6 décembre et à Airwallex le 10 décembre les présentaient comme déjà en service : ne pas reprendre cette phrase.
