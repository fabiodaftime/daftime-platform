# Filet de non-régression

Ce que la plateforme vérifie toute seule avant qu'un changement parte en prod, et comment s'en servir.
Mis en place par le chantier « filet » (priorité P4 de l'audit de production du 7 déc. 2026, constats C22, C50 à C53).

## 1. La CI « Validate, test, build » (`.github/workflows/ci.yml`)

Elle tourne sur chaque PR vers `main` et à chaque fusion.

| Étape | Bloquante ? | Ce qu'elle vérifie |
|---|---|---|
| `npm test` | oui | Tests du moteur (`supabase/functions/_shared`) et de l’interface (`src/`) |
| `npm run build` | oui | L'application et les landings se construisent |
| Lint | non | Avertissement avec le nombre d'erreurs (≈ 800 anciennes) |
| Anciens tableaux | non | `validate:ytd`, `audit:coherence` et les tests de `src/components/dashboard/**` (Digit, PC Group…) ; un échec devient un avertissement |

Règle : **la CI ne passe au rouge que pour une vraie régression.** Un test qui échoue au hasard est un défaut à corriger, pas à ignorer.

- Les tests des anciens tableaux sont exclus de `npm test` par `vitest.config.ts`. Pour les rejouer seuls : `ANCIENS_TABLEAUX=1 npx vitest run`.
- Le lint redeviendra bloquant quand son compte d'erreurs sera tombé à zéro.

## 2. Le déploiement des edge functions (`.github/workflows/edge-functions.yml`)

À chaque fusion qui touche `supabase/functions/**` :

1. **Tests du moteur** : `npx vitest run supabase/functions/_shared`.
2. **Compilation de toutes les fonctions** : `node scripts/deploy-edge-functions.mjs --check`. Chaque fonction est assemblée avec esbuild (`index.ts` + `_shared`). Le code assemblé passe ensuite au contrôle des noms non déclarés de TypeScript (seuls `Deno` et `EdgeRuntime` sont permis). Le contrôle vérifie aussi que `supabase/config.toml` et la liste blanche sont d'accord.
3. **Déploiement** des fonctions touchées **depuis le dernier déploiement réussi** (par push), et non depuis le commit précédent. Une exécution en échec, ou annulée par GitHub, est donc reprise par la suivante. GitHub ne garde qu'une exécution en attente par branche : deux fusions rapprochées, ou un lancement manuel arrivé derrière une fusion, annulent l'exécution en attente. Chaque fonction est recompilée juste avant son envoi : une seule en échec, et rien ne part. Puis chaque fonction déployée est appelée : un 5xx ou `BOOT_ERROR` fait échouer le job.

Commandes utiles :
- `node scripts/deploy-edge-functions.mjs --check` : contrôles seuls, sans rien déployer.
- `node scripts/deploy-edge-functions.mjs --changed <sha> --dry` : ce qui partirait depuis `<sha>`, compilé, sans rien déployer.
- `gh workflow run edge-functions.yml --repo fabiodaftime/daftime-platform --ref main -f functions="<slugs>"` : déployer des fonctions nommées. Sur `main`, les fonctions modifiées depuis le dernier déploiement réussi partent aussi : un push annulé par ce lancement n'est jamais perdu (le 7 déc., un lancement manuel avait remplacé le push de #146 et laissé `generate-dashboard`, `restyle-dashboard`, `dashboard-chat` et `stripe-advisory-webhook` en retard). Sur une autre branche, seules les fonctions nommées partent.

`verify_jwt` (« la fonction exige-t-elle une session connectée ? ») :
- La source est la liste blanche de `scripts/deploy-edge-functions.mjs`, avec la raison de chaque réglage.
- `supabase/config.toml` en porte la copie exacte, vérifiée par `--check`. Un déploiement à la main avec la CLI Supabase (`supabase functions deploy <nom>`) garde donc les 13 adresses publiques ouvertes.
- **Toujours nommer la fonction.** Le backend est partagé avec la prod Lovable, et `sync-gsheet-to-inputs` lui appartient.
- Une nouvelle fonction doit être ajoutée à la liste blanche **et** à `config.toml`, sinon `--check` échoue.

## 3. Les migrations (`supabase/migrations`)

Chaque fichier porte un horodatage `AAAAMMJJHHMMSS_nom.sql`, et elles se rejouent dans cet ordre. Le test `migrationNames.test.ts` refuse un fichier sans horodatage ou en double.

**Phase 35 à phase 44** (constat C50) : elles n'avaient pas d'horodatage, donc l'outil Supabase les ignorait. Or la phase 45 utilise des tables qu'elles créent (`std_facts`, `std_file_extracts`, `client_flow_maps`). Elles ont été horodatées le 7 déc. 2026 avec leur date d'ajout au dépôt, toutes avant la phase 45 et dans l'ordre de leur numéro :

| Phase | Nouveau nom |
|---|---|
| 35 | `20260926162105_phase35_std_file_extracts.sql` |
| 36 | `20260927180432_phase36_std_counterparties.sql` |
| 37 | `20260927181523_phase37_files_detected.sql` |
| 38 | `20260927183603_phase38_cascade_cm.sql` |
| 39 | `20260927192437_phase39_registry.sql` |
| 40 | `20260927214945_phase40_shopify_public_app.sql` |
| 41 | `20260928165349_phase41_client_flow_maps.sql` |
| 42 | `20260928230814_phase42_first_order_ratio.sql` |
| 43 | `20260928232916_phase43_cohorts_60d.sql` |
| 44 | `20260930142212_phase44_client_invitations.sql` |

**Doublons du 7 déc.** : quatre migrations arrivées le même jour se partageaient deux horodatages (`20261207180000` et `20261207183000`), ce que l'outil Supabase refuse. Deux ont été décalées pour suivre l'ordre dans lequel la prod les a appliquées (13:53 → 13:57) :

| Avant | Après |
|---|---|
| `20261207183000_connecteurs_ecritures_atomiques.sql` | `20261207183100_connecteurs_ecritures_atomiques.sql` |
| `20261207180000_phase66_pieces_client_a_refaire.sql` | `20261207183200_phase66_pieces_client_a_refaire.sql` |

Pour une nouvelle migration : prendre l'heure réelle (`date -u +%Y%m%d%H%M%S`), pas une heure ronde, et relancer `npx vitest run supabase/functions/_shared/__tests__/migrationNames.test.ts`.

**Aucune n'est rejouée en prod :**
- Rien n'applique les migrations automatiquement : ni la CI, ni Vercel, ni le workflow des fonctions. On les applique à la main (outil MCP `apply_migration`), une par une.
- L'historique de la prod (`supabase_migrations.schema_migrations`, relevé le 7 déc. 2026, 92 lignes) ne contient pas les phases 35 à 45 : elles ont été passées à la main, hors de l'outil. Il ne suit pas non plus les horodatages des fichiers. Par exemple, la phase 30 est enregistrée en `20260812210121` alors que le fichier porte `20260812120000`, et la phase 46 en `20261202230433` contre `20261203120000`.
- Résultat : `supabase db push` vers la prod refuse de tourner (« versions distantes absentes du dossier local »). Ne pas forcer avec `migration repair` ou `--include-all`.

**Reconstruire une base depuis zéro** (copie de test, reprise après incident) : l'ordre des fichiers est maintenant le bon. La reconstruction complète n'a pas été essayée : ni Docker ni Postgres sur le poste du 7 déc. Deux points connus restent à surveiller :
- `20260621124000_drop_inapp_messaging.sql` supprime une table ;
- chaque évolution du catalogue réécrit `activity_types.config`.

## 4. Les cas de test restauration (`supabase/functions/_shared/__tests__/restaurantCases.test.ts`)

Le cœur du moteur rejoué sur deux dossiers de test, **sans IA ni base**, à chaque PR qui touche le moteur (CI et workflow des fonctions) :

| Dossier | Mois | Ce qui est vérifié |
|---|---|---|
| Le Pavillon Démo (Hong Kong, HKD) | août → novembre 2026 | Les 25 postes de chaque mois retombent sur les résultats attendus de la simulation (`_attendus/verite.json`), puis la sortie complète est figée. |
| Dar Zefira (Dubaï, AED) | octobre 2026 | Dossier volontairement imparfait : seule la sortie **actuelle** du moteur est figée (référence de non-régression, pas un corrigé — le corrigé des défauts n'a pas été lu). Au 7 déc. 2026, elle reproduit la version 5 enregistrée en prod : 24 contrôles et leurs statuts, fiabilité 76, conclusion « écarts significatifs », mêmes chiffres. |

**Ce qui est rejoué** (mêmes fonctions que la prod, dans le même ordre) : lecteurs sans IA (relevés bancaires), faits par pièce, coût théorique des articles vendus, fusion, compléments (`completeMerged`), arbitrage par nature de document et contrôles croisés (`finalizeMonth`), cycles d'audit ventes / achats / personnel / charges / trésorerie / ensemble, fiabilité, couverture et conclusion (`auditMonth`), puis côté rapport : trésorerie estimée depuis la comptabilité et le prévisionnel, échéances notées, données du livrable, plan restauration et 3 points. Chaque mois prend le précédent rejoué comme mois précédent.

Les trois étapes du mois vivent dans `_shared/monthCore.ts`, appelé par `standardize-data` : modifier le moteur à cet endroit, jamais en recopiant le code ailleurs.

**Ce qui n'est pas rejoué** (IA ou base) : la lecture des PDF et des pièces non reconnues par l'IA (remplacée par la lecture en cache, figée) ; la qualification IA des débits inconnus ; le registre bancaire et les connecteurs (ces dossiers n'en ont pas) ; la reformulation IA des 3 points et l'adaptation IA du plan (celle du mois, figée, est reprise). Ni le réseau (taux de change : table de repli), ni l'horloge, ni le fuseau ne changent le résultat.

**Les fichiers** (`__tests__/restaurantCases/`) :
- `<cas>.base.json` : instantané de la base, pris par SELECT le 7 déc. 2026. Il contient les pièces du mois (doublons écartés comme le fait l'edge), leur nature et leur rôle, les lectures IA en cache, les paramètres de l'établissement, les corrections du conseiller, la carte des flux, le prévisionnel et les échéances. Pour le Démo, il contient aussi les valeurs attendues.
- `<cas>.texts.json` : texte des pièces en tableau, généré depuis la simulation par `capture-texts.mjs` (CSV tels quels, Excel par `workbookToText`, comme le navigateur et l'edge). Les dossiers réservés (corrigé, générateur, résultats attendus) ne sont jamais parcourus.
- `replay.ts` : le rejeu, étape par étape, calqué sur `standardize-data` et `generate-dashboard`.
- `__tests__/__snapshots__/restaurantCases.<cas>.json` : la sortie figée. Elle contient les chiffres, l'origine retenue, l'arbitrage entre pièces, les absences, les alertes, les contrôles avec leur cycle et leur écart, les tests non couverts, la fiabilité, la couverture, les 3 points, le point bas de trésorerie et le plan.

**Quand le test casse :**
- **Un chiffre attendu du Démo ne tombe plus juste** : c'est une régression, sauf si la simulation elle-même a changé.
- **L'instantané diffère** : relis l'écart. Si le changement du moteur est voulu (nouveau contrôle, 3 points reformulés…), mets l'instantané à jour avec la commande ci-dessous, relis le diff des fichiers `__snapshots__/*.json` et commite-le avec le changement du moteur.

  ```
  npx vitest run supabase/functions/_shared/__tests__/restaurantCases.test.ts -u
  ```

**Rafraîchir les lectures figées** (nouvelle lecture IA, nouveau mois) : refaire l'instantané par SELECT sur le dossier de test (pièces `files` et lectures en cache `std_file_extracts`, `contexts`, `clients`, `client_flow_maps`, `client_forecasts`, `client_cash_events`) en gardant la forme de `<cas>.base.json`, puis relancer `node supabase/functions/_shared/__tests__/restaurantCases/capture-texts.mjs <cas> <dossier de la simulation>`.
