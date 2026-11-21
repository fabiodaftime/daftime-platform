# Audit du fonctionnement du moteur d'analyse — 21 novembre 2026

Périmètre : branche `sauvegarde-determined-jones` (commit `ece792db`, 22 octobre 2026), qui est le code déployé en production sur Vercel et dans les edge functions Supabase. Lecture seule : code, tests, migrations, catalogue et données de la base de prod (requêtes `SELECT` agrégées uniquement). Référence : `docs/Doctrine_Pilotage_Econamy_Daftime.md`.

Chaque constat est marqué **F** (fait vérifié dans le code ou la base), **H** (hypothèse) ou **R** (recommandation). Les chemins sont relatifs à `supabase/functions/`.

---

## 1. Comment le moteur fonctionne

La chaîne a cinq étages. Les trois premiers sont déterministes à plus de 90 %, l'IA n'intervient qu'en complément et en rédaction.

| Étage | Où | Ce qui s'y passe | Part IA |
|---|---|---|---|
| 1. Lecture des sources | `standardize-data`, `_shared/readFiles.ts`, `parsers.ts`, `detectSource.ts` | Fichiers déposés (CSV, Excel, PDF, images) et connecteurs (Shopify via Nango, Pennylane). Reconnaissance déterministe sur l'en-tête : Bigblue, Pennylane, Shopify, Stripe, Quaderno, Whop, Ebury, relevés génériques. | Un fichier non reconnu ou un PDF passe par une « IA de secours » qui ne remplit que les postes encore vides. Une seconde IA qualifie les débits bancaires inconnus. |
| 2. Standardisation | `_shared/standardizeCore.ts`, `reconcile.ts`, `registry.ts`, `counterparties.ts` | Fusion des extractions (additive, exclusive ou dédoublonnée), estimation des frais PSP, extrapolation logistique des mois partiels, cohortes 60 jours, contrôles croisés, indice de fiabilité /100. Sortie : une ligne `standardized_data` versionnée par client et par mois, avec source, trace et niveau de confiance par poste. | Qualification des contreparties bancaires (règles appliquées seules au-dessus de 90 % de confiance). |
| 3. Cascade et dérivés | **catalogue en base** (`activity_types.config`), évalué par `_shared/templates.ts` et `expr.ts` | CM1, CM2, CM3, point mort pub, MER, CAC, ratio 1re commande, marge 60 jours. Les formules ne sont pas dans le code : elles sont des données, posées par les migrations `phase38`, `phase42`, `phase43`. | Aucune. |
| 4. Préparation du livrable | `_shared/reportData.ts`, `marginBridge.ts`, `monthPoints.ts`, `cashForecast.ts`, `benchmarks.ts` | Variations vs M-1 strict, pont d'écarts exact au centime, projection de trésorerie à 13 semaines depuis les transactions brutes, sélection déterministe des « 3 points du mois », verdicts de repères. | Aucune. |
| 5. Génération et rendu | `generate-dashboard`, `_shared/reportPlan.ts`, `dashboardRender.ts`, `dashboard-chat`, `client-chat` | Mise en page doctrinale fixe (Le mois, Acquisition, Produits & retours, Trésorerie, Les chiffres), rendu HTML déterministe, version `draft_ia` dans `dashboards`. | Adaptation des KPI de tête (Opus), reformulation des 3 points (Sonnet, chiffres vérifiés), « Lectures » de page (Opus, chiffres non vérifiés), chat conseiller et chat client. |

**Ce que la prod contient réellement** (base de prod, 21 novembre 2026) :

| Indicateur | Valeur |
|---|---|
| Clients e-commerce avec données standardisées courantes | 5 clients, 14 mois (janvier à août 2026) |
| Dont mois avec CM2 / CM3 / projection 13 semaines / cohorte 60 j | 8 / 7 / 8 / 5 |
| Fiabilité moyenne des mois e-commerce | 80 / 100 |
| Client marketplace | 1 client, 24 mois (sept. 2024 à août 2026), sans cascade ni version moteur |
| Dashboards courants | 11, dont 3 publiés |
| Version moteur en prod | `2026-09-28.10`, identique au code de la branche |

Autrement dit, le livrable doctrinal complet (cascade jusqu'à CM3 + projection) ne s'applique aujourd'hui qu'à **7 ou 8 mois sur 38** mois courants. Tout le reste retombe dans l'ancien moteur marge brute / EBITDA (voir 3.3).

---

## 2. Ce qui est solide

- **F** Le cœur analytique est déterministe et honnête. Le pont d'écarts additionne ses effets exactement à la variation (`marginBridge.ts`, test au centime). Le niveau du pont et du point 1 est abaissé explicitement quand la logistique ou la pub manque (« pont limité à la CM1 »). La CM2 n'est pas calculée sans logistique connue (formule `present(shipping_cost) ? … : null`).
- **F** Le point mort pub est bien `1 / CM2` par shop et par mois, comparé au MER et non au ROAS des plateformes (catalogue `breakeven_roas = ca / cm2`, `monthPoints.ts:57-73`). Aucun repère externe sur le ROAS (`benchmarks.ts:13-15`).
- **F** Les 3 points sont choisis par règles dans l'ordre imposé : gagne → acquisition → point à regarder, la croissance ne sort qu'en dernier recours (`monthPoints.ts`). L'IA ne fait que reformuler et un garde-fou refuse tout chiffre absent du fait (`numbersPreserved`, `generate-dashboard:560`).
- **F** Les valeurs déterministes priment toujours sur l'IA (`standardizeCore.ts:456-460`), chaque poste porte sa source et sa trace, et un indice de fiabilité est calculé.
- **F** Versionnage de `standardized_data` et `dashboards` avec contrainte unique `(client_id, period, version)` et garde-fou anti-régression à moteur égal.
- **F** La projection de trésorerie neutralise les virements internes, replanifie les échéances fixes au montant le plus prudent entre médiane et dernier mois, et ne reconduit pas les sorties ponctuelles (`cashForecast.ts`, testé).
- **F** Déploiement par liste blanche de 24 fonctions avec `verify_jwt` figé et refus explicite de `sync-gsheet-to-inputs`, la seule fonction partagée avec Lovable (`scripts/deploy-edge-functions.mjs`).
- **F** Liens d'invitation client : jeton 256 bits haché, 7 jours, usage unique atomique, origine en liste blanche.
- **F** 21 fichiers de tests du moteur tournent sous vitest (`vitest.config.ts` inclut `_shared/__tests__`).

---

## 3. Écarts avec la doctrine

### 3.1 La CM2 est incomplète et ne le dit pas

La doctrine définit CM2 = CM1 − livraison − pick & pack − frais de paiement − SAV/refunds/litiges, et classe en variable tout coût qui bouge avec les commandes.

- **F** `payment_fees` n'est jamais lu dans une source : c'est une estimation « encaissements × tarif standard » (`standardizeCore.ts:263-305`). Les 14 mois e-commerce de prod en ont un, tous estimés. Un vrai débit PSP vu en banque tombe en `bankfees`, donc en `other_opex`, c'est-à-dire en charge fixe (`parsers.ts:747`). **H** : double comptage quand l'estimation et le débit réel coexistent.
- **F** `marketplace_fees` est soustrait par la formule du catalogue marketplace, mais aucun module ne le produit. Il vaut toujours zéro.
- **F** Les frais Shopify (transaction, apps) sont rangés en `tools` donc en `platform_fees`, charge fixe (`parsers.ts:166,183`).
- **F** Packaging, transport amont et douane existent dans `SkuCost` mais seul `product_cost` entre dans le COGS (`standardizeCore.ts:176-193`). La CM1 est surestimée par rapport à la définition doctrinale.
- **F** Remises, chargebacks et litiges n'ont aucun concept. La remise moyenne par commande demandée en §2.4 n'est suivie que par un calcul implicite brut − retours − net, borné et présenté comme un fait (`reportData.ts:142`).
- **F** Quand `payment_fees` ou `marketplace_fees` manque, `coalesce(…, 0)` masque l'absence : aucun flag, car ces postes ne sont pas `core`. Seul le point 1 ajoute une réserve « frais de paiement inconnus ».

**R** Passer `payment_fees` en poste signalé quand il est estimé ou absent ; créer une catégorie bancaire « frais PSP » qui alimente la CM2 et non `other_opex` ; sortir les frais variables Shopify des outils ; intégrer packaging et transport amont au COGS ; ajouter `discounts` et `chargebacks` au catalogue.

### 3.2 La double lecture est conditionnelle

- **F** La projection est calculée à la standardisation, pas à la génération, et vaut `null` si le relevé ne couvre pas les 7 derniers jours de la période (`cashForecast.ts:66`). Dans ce cas, rien dans le livrable ne dit que la lecture trésorerie manque (`reportPlan.ts:112`, `generate-dashboard:592`). En prod, 6 mois e-commerce sur 14 n'ont pas de projection.
- **F** La TVA n'est modélisée que si elle apparaît 2 mois sur 3 comme contrepartie récurrente. Une TVA trimestrielle n'est ni replanifiée ni reconduite : elle est classée sortie ponctuelle. La doctrine en fait pourtant le « grand classique de la fausse trésorerie confortable » (§6.2).
- **F** La détection des sorties ponctuelles ne s'applique qu'aux débits. Un prêt ou un apport reçu dans la fenêtre de 8 semaines gonfle le rythme d'encaissement et rend la projection optimiste, dans le sens le plus dangereux pour une question de survie.
- **F** Deux seuils différents pour « à surveiller » : point bas < 50 % du solde de départ de la projection dans le rendu (`dashboardRender.ts:201`), < 50 % de `cash_end` dans l'espace client (`ClientSpace.tsx:373`).

**R** Afficher un bandeau « trésorerie non projetée : relevé incomplet » quand la projection manque ; replanifier la TVA depuis le régime déclaré du dossier ; détecter les entrées ponctuelles comme les sorties ; unifier le seuil.

### 3.3 La majorité des mois de prod tourne sur l'ancien moteur

- **F** Le livrable doctrinal ne s'applique que si `ca` et `cm1` existent (`reportPlan.ts:16`). Sans COGS, `generate-dashboard` retombe dans le mode « hors cascade » : marge brute / EBITDA, sankey « du chiffre d'affaires au résultat », famille de graphes tirée au hasard, callouts IA sans contrôle des nombres (`generate-dashboard:218-225, 447, 522-531`).
- **F** Le repli de l'espace client met alors le chiffre d'affaires en héros (`ClientSpace.tsx:376-379`), ce que la doctrine interdit.
- **F** Le client marketplace, 24 mois courants, n'a aucune ligne de cascade ni version moteur : il est entièrement dans ce mode.

**R** Décider explicitement du sort des dossiers sans COGS : soit exiger le COGS avant génération, soit produire un livrable « CM1 inconnue » assumé plutôt qu'un dashboard CA-first.

### 3.4 Comparaison N-1 impossible

- **F** `generate-dashboard:393` charge 5 mois d'historique et `reportData.ts:45` garde les 5 derniers. Le même mois de l'année précédente, demandé en §6.1 et §9, n'est jamais disponible.

### 3.5 Repères présentés en verdicts, et quelques formules hors doctrine

- **F** `benchmarks.ts` affiche « sain / à surveiller / sous le seuil », et le prompt demande « dis si c'est bon ou problématique » (`generate-dashboard:514`). La doctrine §2.5 et §10 veut des repères qui posent une question, jamais des verdicts.
- **F** Les seuils CM1/CM2 ne distinguent pas dropshipping et marque DTC ; `conversion_rate` à 2,5 % est une norme externe ; `repeat_rate` bascule à 12 % quand la doctrine bascule à 20 %. Les surcharges par client (`clients.benchmarks`) atténuent.
- **F** Dans le catalogue de prod : `ltv = aov × taux_marge_brute × fréquence × durée_de_vie` est une extrapolation par durée de vie, interdite en §4.3 (« par cohortes observées, jamais une extrapolation ») ; `payback_cac` divise par la marge brute et non la CM2 ; `cac = ads_total / new_customers` est un CAC « pub seule », sous-estimé de 20 à 40 % selon §4.1 ; `roas = ca / ads_total` est en réalité le MER sous un autre nom.
- **F** Le vocabulaire : `dejargon` ne couvre que 5 acronymes et n'est appliqué ni aux libellés du catalogue, ni aux points manuels, ni aux callouts du chat conseiller. « EBITDA » et « Marge brute » restent en tuile de tête et dans le sankey (`reportPlan.ts:22`, `dashboardRender.ts:278, 380`), alors que l'espace client dit « Résultat d'exploitation ».

### 3.6 Fait / hypothèse / recommandation

- **F** La séparation est structurée pour la trésorerie (« Projection (hypothèse) ») et les leviers de paiement, mais `MonthPoint` n'a qu'un `text` et un `tone`, et les « Lectures » sont un champ libre. La distinction repose sur la discipline du modèle.
- **F** Le prompt des 3 points interdit toute recommandation (`generate-dashboard:556`), alors que §8.3 demande « constat + lecture + décision possible ». C'est un choix défendable (le conseiller recommande), mais il contredit la doctrine telle qu'écrite.

---

## 4. Risques techniques et de sécurité

Classés par gravité.

1. **F — Modification visible par le client sans revalidation.** `dashboard-chat` et `chat-iterate` créent une nouvelle version qui hérite du statut du rapport (`dashboard-chat/index.ts:99,156`, `chat-iterate/index.ts:62`). Si le rapport est `publie`, l'édition par chat, y compris un callout IA de 2 000 caractères non contrôlé, est en ligne immédiatement. `chat-iterate` fait réécrire tout le HTML par le modèle et n'est appelé nulle part dans le front, mais reste déployable.
2. **F — Pas de cloisonnement staff ↔ dossier.** `requireStaff` vérifie seulement qu'un rôle staff existe (`_shared/guard.ts:14-31`). Un « collaborateur » peut lire, modifier ou inviter sur n'importe quel client.
3. **F — La branche de prod n'a ni CI ni déploiement automatique.** Les deux workflows ne se déclenchent que sur `main`, qui est la branche Lovable. Les tests du moteur ne tournent donc que sur un poste.
4. **F — Dix migrations appliquées hors historique.** `phase35` à `phase44` n'ont pas de préfixe horodaté et n'apparaissent pas dans l'historique Supabase, qui s'arrête à `phase34`. Elles sont pourtant en base (le catalogue porte bien les lignes `phase38/42/43`, mis à jour le 28 septembre). Un `db push` depuis une machine neuve ne les verrait pas, ou tenterait de les rejouer.
5. **F — Les textes IA hors 3 points n'ont aucun contrôle des nombres** (« Lectures » de page, callouts hors cascade, callouts du chat conseiller). `numbersPreserved` lui-même ne vérifie qu'une inclusion : il laisse supprimer des chiffres.
6. **F — Échec silencieux de la génération.** Elle tourne en tâche de fond (`generate-dashboard:622-625`) ; une erreur n'est que journalisée, aucun statut d'échec n'est écrit, le front reste sur « processing ».
7. **F — Chat client.** Contexte = 6 derniers rapports publiés aplatis (bien), mais historique non validé (rôles, longueur), erreurs Anthropic brutes renvoyées au client, pas d'interdiction du jargon, pas de refus explicite pour la fiscalité ou le hors périmètre. Le modèle ne peut pas donner de conseil, par conception.
8. **F — Règles IA appliquées seules.** Une qualification de contrepartie à plus de 90 % de confiance s'applique sans validation et alimente le dictionnaire commun à tous les clients (`counterparties.ts:93-101`).
9. **F — Erreurs avalées à l'extraction.** L'IA par fichier fait `catch { return null }` sans trace dans `skipped` (`standardize-data:447`) ; un fichier non reconnu n'est jamais envoyé à l'IA si aucun poste ne manque, et ses coûts additifs sont perdus sans signal ; relevés génériques : tout débit non reconnu part en `other_opex` au lieu de rester « à qualifier » comme pour Pennylane.
10. **F — Double comptage possible.** Deux exports bancaires qui se recouvrent sont additionnés (pas de `dedupGroup` sur `pennylane_bank` et `bank_signed`) ; `reconcile.ts` ne sert qu'entre extractions IA et n'est pas testé.
11. **F — Observabilité nulle.** Aucune fonction n'écrit dans `activity_log`, la consommation de tokens n'est jamais enregistrée, aucune reprise sur erreur Anthropic, aucun délai sur l'appel IA fichier par fichier.
12. **F — Versions.** Les dashboards ne stockent ni version moteur ni modèle ni version de prompt. `clients.cost_params` et `dashboard_guidance` sont écrasés sans version.

---

## 5. Couverture de tests

- **Couvert et de bonne qualité** : pont d'écarts (exactitude, niveaux), 3 points (ordre, point mort, CM2 négative, frais inconnus), projection 13 semaines (échéances, ponctuels, neutralisations, scénario plan), parsers Shopify/Bigblue/Pennylane, fusion, cohortes, règles au montant, carte des flux, estimation PSP.
- **Non couvert** : `reconcile.ts`, parsers Stripe/Quaderno/Whop/Ebury/relevés signés, `readFiles` (plafonds), l'orchestrateur de `standardize-data` (lots, cache, bascule API/fichier), `dejargon`, les lectures IA, le chemin d'échec de la génération, toutes les fonctions de chat, et aucun test de bout en bout « fichiers → rapport ».
- **Structurel** : ces tests ne s'exécutent dans aucune CI pour la branche de prod.

---

## 6. Recommandations, par ordre

**Sécurité et exploitation (semaine 1)**
1. `dashboard-chat` et `chat-iterate` : repasser la nouvelle version en `draft` et exiger la validation. Retirer `chat-iterate` de la liste blanche.
2. Ajouter le contrôle staff ↔ client dans `requireStaff` ou dans chaque fonction.
3. Brancher `ci.yml` et `edge-functions.yml` sur `sauvegarde-determined-jones` (ou renommer la branche de prod).
4. Renommer `phase35` à `phase44` avec horodatage et les enregistrer dans l'historique Supabase sans les rejouer.
5. Écrire un statut d'échec en base quand la génération de fond échoue ; journaliser `usage` et erreurs IA dans `activity_log`.

**Doctrine (semaines 2 à 4)**
6. Compléter la CM2 : frais PSP réels, frais variables Shopify, `marketplace_fees` alimenté, flag explicite quand un poste variable est estimé ou absent. Compléter la CM1 avec packaging et transport amont.
7. Trésorerie : bandeau « non projetée » quand la projection manque, TVA replanifiée depuis le régime du dossier, entrées ponctuelles détectées.
8. Historique à 13 mois pour permettre le même mois N-1.
9. Décider du sort des dossiers sans COGS plutôt que de retomber en CA-first.
10. Repères : par modèle de shop, formulés en question ; retirer `conversion_rate` ; corriger `ltv`, `payback_cac` et renommer `roas` dans le catalogue.
11. Étendre le contrôle des nombres aux « Lectures » et aux callouts ; durcir `numbersPreserved` (présence des chiffres du fait, pas seulement absence de chiffres nouveaux).
12. Donner à `MonthPoint` des champs constat / lecture / décision pour structurer fait, hypothèse et recommandation.

**Robustesse**
13. Validation humaine avant qu'une règle IA alimente le dictionnaire commun.
14. Dédoublonnage par transaction pour les relevés bancaires ; tests sur `reconcile.ts` ; un test de bout en bout avec fixtures.
15. Stocker version moteur, modèle et version de prompt avec chaque dashboard ; versionner `cost_params` et `dashboard_guidance`.

---

## 7. Ce que cet audit n'a pas couvert

- Le comportement réel des modèles sur des fichiers de clients (aucun appel IA n'a été fait).
- Les dashboards historiques sur mesure (`/dashboard-<client>`), hors moteur.
- Les connecteurs Nango côté plateforme tierce (seul le code appelant a été lu).
- La politique RLS table par table (seul le chemin d'autorisation des edge functions a été examiné).

---

## 8. Suite donnée le 21 novembre 2026

- **Édition d'un rapport publié** (risque 1) : corrigé dans le code. Toute version créée par `dashboard-chat` ou `chat-iterate` repasse en « revue » si le rapport était validé ou publié, avec trace dans `dashboard_status_history` et avertissement au conseiller (`_shared/versioning.ts`, test `versioning.test.ts`).
- **Cloisonnement par conseiller** (risque 2), modèle choisi : admin / manager / super_admin voient tout ; un collaborateur ne voit que les clients rattachés à un conseiller relié à son compte.
  - Migration `20261121120000_phase45_acces_staff_par_conseiller.sql` : `advisors.user_id`, fonctions `is_staff_unscoped` / `staff_can_access`, `has_client_access` réécrite, 16 politiques RLS passées au périmètre par dossier. **À appliquer** (refusée en mode auto depuis cette session).
  - Edge functions : `forbidClient(guard, client_id)` dans les 15 fonctions staff qui ciblent un dossier (`_shared/guard.ts`). **À déployer** (`scripts/deploy-edge-functions.mjs --changed ece792db`, nécessite `SUPABASE_ACCESS_TOKEN`).
  - Admin : la page Conseillers relie un conseiller à un compte de l'équipe.
  - En prod au moment de l'écriture : deux super_admin, aucun collaborateur, deux conseillers rapprochés par e-mail, 19 clients sur 22 sans conseiller. Le cloisonnement ne restreint personne tant qu'aucun compte collaborateur n'existe.
