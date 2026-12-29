# CLAUDE.md — Daftime Advisory (plateforme)

## Doctrine = source de vérité du moteur d'analyse
La méthode d'analyse financière de la plateforme est définie dans **`docs/Doctrine_Pilotage_Econamy_Daftime.md`**.
Elle **fait autorité** : toute extraction, tout calcul, tout seuil et toute rédaction produits par le moteur
(`standardize-data`, `generate-dashboard`, `dashboardRender`, `chat-*`) doivent être cohérents avec elle.
Elle **prime sur toute convention générale** de finance ou d'e-commerce.

**Restauration** : les dossiers d'activité `restaurant` suivent **`docs/Doctrine_Pilotage_Restauration_Daftime.md`**
(cascade CA net → après matières → après personnel → avant loyer → résultat d'exploitation, prime cost, point mort en
couverts par jour, échéances fixes). Les points ci-dessous décrivent la doctrine e-commerce ; pour un restaurant,
c'est la doctrine restauration qui prime (profil sectoriel : `supabase/functions/_shared/sector.ts`).

**Hôtellerie** : les dossiers d'activité `hotel` suivent **`docs/Doctrine_Pilotage_Hotellerie_Daftime.md`**
(cascade CA net → après coûts directs → après personnel → GOP → résultat d'exploitation, occupation, ADR, RevPAR ;
le logiciel hôtelier fait foi pour le CA, la caisse d'un restaurant sert de contrôle).

**Valorisation** : l'onglet Valorisation suit **`docs/Doctrine_Valorisation_Daftime.md`** : toujours trois méthodes
croisées, choisies selon le secteur et la situation (multiple du résultat, flux actualisés, actif net, multiple du CA,
valeur par chambre), sur des repères sectoriels publiés, cités avec leur source et leur date
(`supabase/functions/_shared/valuationBenchmarks.ts`), jamais de mémoire.

**Groupes** : une société à plusieurs shops ou établissements a un dossier par shop et un dossier « groupe » qui les
additionne (`supabase/functions/_shared/consolidation.ts`). Le point mort publicitaire reste calculé par shop.

Points structurants à respecter :
- **Cascade CM1 → CM2 → CM3** au cœur (pas la marge brute ni l'EBITDA). Un coût mal classé dans la cascade rend l'analyse fausse.
- **Marge-first** : le CA n'est jamais l'axe de jugement ; toute conclusion part de la marge réelle.
- **Breakeven publicitaire = 1 / CM2**, calculé par shop et recalculé chaque période (jamais une norme externe).
- **Double lecture toujours** : engagement (« je gagne de l'argent ? ») + trésorerie (« je survis ? », point bas 13 semaines).
- **Livrable central = « 3 points du mois »**, une ligne chacun (filtre > exhaustivité).
- **Ordre de raisonnement contraint** : (1) le shop gagne-t-il et où ? (2) acquisition rentable ? (3) vitesse de croissance ? (4) à regarder ce mois-ci ? — jamais (3) avant (1) et (2).
- **Ton normé** (section 11) : tutoiement, langage e-commerce, jargon comptable (BFR/DIO/DSO/DPO/CCC) proscrit côté client.
- Retraitement **en engagement** obligatoire ; distinction explicite **fait / hypothèse / recommandation**.

## Base de la plateforme et ancienne appli Lovable
Supabase `emsixhbnlvnhpfleecln` = base de la **plateforme**, avec les vraies données des clients. L'appli Lovable
(`origin/main` du dépôt daftimeadvisorydashboard) a **son propre** projet Supabase (`ylfatlhfpwmbcdzobpkx`), confirmé
par Fabio le 7 déc. 2026. Les tables Lovable présentes ici (`companies`, `pcgroup_*`, `entity_monthly_inputs`,
`dataroom_documents`…) sont une copie figée au 14 juin 2026, que Lovable ne lit pas.
Règles inchangées :
- migrations **additives**, appliquées avant le code qui en dépend ;
- ne déployer que les edge functions de la liste blanche de `scripts/deploy-edge-functions.mjs` ;
- ne jamais pousser sur `origin` (= Lovable) : la prod se déploie depuis `main` de `fabiodaftime/daftime-platform`.
