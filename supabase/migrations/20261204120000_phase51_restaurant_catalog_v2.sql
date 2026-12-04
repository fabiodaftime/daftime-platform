-- Phase 51 — Catalogue RESTAURATION v2 (secteur prioritaire, premiers dossiers à Hong Kong).
-- Doctrine : docs/Doctrine_Pilotage_Restauration_Daftime.md.
--
-- Remplace le catalogue restaurant de la phase 16 (30 lignes, marge brute / EBITDA) par la cascade du métier :
--   CA net → marge après matières → marge après personnel → résultat avant loyer → résultat d'exploitation,
-- avec le prime cost, le loyer rapporté au CA, la salle (couverts, ticket moyen, rotation des places), la livraison
-- après commissions et le point mort en couverts par jour.
--
-- ADDITIF et sans effet sur les autres secteurs : seule la ligne « restaurant » de activity_types est touchée, par
-- fusion des clés (les clés déjà présentes et non listées ici sont conservées). Les identifiants de la phase 16
-- sont tous conservés (ca, food_cost, marge_brute, payroll, rent, energy, other_opex, ebitda, covers, ticket_moyen…) :
-- un mois déjà standardisé reste lisible. Aucun dossier n'utilisait ce catalogue au 4 déc. 2026.
--
-- Ce JSON est la copie exacte de supabase/functions/_shared/restaurantCatalog.ts (vérifié par
-- supabase/functions/_shared/__tests__/restaurant.test.ts) : modifier l'un sans l'autre fait échouer le test.

UPDATE public.activity_types SET config = coalesce(config, '{}'::jsonb) || $cat$
{
  "slug": "restaurant",
  "sections": [
    {
      "key": "ventes",
      "label": "Ventes"
    },
    {
      "key": "cascade",
      "label": "Cascade de marges"
    },
    {
      "key": "couts",
      "label": "Coûts"
    },
    {
      "key": "ratios",
      "label": "Ratios clés"
    },
    {
      "key": "activite",
      "label": "Salle & activité"
    },
    {
      "key": "point_mort",
      "label": "Point mort"
    },
    {
      "key": "hotel",
      "label": "Hôtellerie"
    },
    {
      "key": "tresorerie",
      "label": "Trésorerie"
    },
    {
      "key": "pnl",
      "label": "Après le résultat d'exploitation"
    }
  ],
  "lines": [
    {
      "id": "gross_sales",
      "label": "Ventes brutes (avant remises et offerts)",
      "section": "ventes",
      "unit": "CUR",
      "hint": "Total des ventes au prix carte, hors taxes, avant remises, offerts et annulations (rapport de caisse)."
    },
    {
      "id": "discounts",
      "label": "Remises accordées",
      "section": "ventes",
      "unit": "CUR",
      "hint": "Remises et promotions du rapport de caisse (montant positif)."
    },
    {
      "id": "comps",
      "label": "Offerts & annulations",
      "section": "ventes",
      "unit": "CUR",
      "hint": "Offerts, repas du personnel passés en caisse, annulations après envoi en cuisine (montant positif)."
    },
    {
      "id": "ca",
      "label": "CA net",
      "section": "ventes",
      "unit": "CUR",
      "core": true,
      "hint": "Chiffre d'affaires net hors taxes (TVA / VAT), après remises et offerts. Service charge inclus s'il reste à l'établissement. Jamais les encaissements bancaires."
    },
    {
      "id": "service_charge",
      "label": "dont service charge facturé",
      "section": "ventes",
      "unit": "CUR",
      "hint": "Service charge (10 % à Hong Kong et à Dubaï) facturé aux clients, s'il apparaît sur le rapport de caisse.",
      "note": "Déjà compris dans le CA net s'il reste à l'établissement."
    },
    {
      "id": "food_sales",
      "label": "Ventes nourriture",
      "section": "ventes",
      "unit": "CUR",
      "hint": "Part nourriture du CA net (famille « food » du rapport de caisse)."
    },
    {
      "id": "beverage_sales",
      "label": "Ventes boissons",
      "section": "ventes",
      "unit": "CUR",
      "hint": "Part boissons du CA net (vins, alcools, softs, café)."
    },
    {
      "id": "delivery_sales",
      "label": "Ventes en livraison (plateformes)",
      "section": "ventes",
      "unit": "CUR",
      "hint": "CA net réalisé via les plateformes de livraison (Foodpanda, Keeta, Deliveroo, Talabat, Uber Eats…), AVANT commission."
    },
    {
      "id": "marge_brute",
      "label": "Marge après matières",
      "section": "cascade",
      "unit": "CUR",
      "total": true,
      "formula": "ca - food_cost"
    },
    {
      "id": "prime_cost",
      "label": "Prime cost (matières + personnel)",
      "section": "cascade",
      "unit": "CUR",
      "formula": "food_cost + payroll"
    },
    {
      "id": "marge_personnel",
      "label": "Marge après personnel",
      "section": "cascade",
      "unit": "CUR",
      "total": true,
      "formula": "marge_brute - payroll"
    },
    {
      "id": "marge_avant_loyer",
      "label": "Résultat avant loyer",
      "section": "cascade",
      "unit": "CUR",
      "total": true,
      "formula": "marge_personnel - coalesce(delivery_fees, 0) - coalesce(payment_fees, 0) - coalesce(energy, 0) - coalesce(marketing, 0) - coalesce(other_opex, 0)"
    },
    {
      "id": "ebitda",
      "label": "Résultat d'exploitation",
      "section": "cascade",
      "unit": "CUR",
      "total": true,
      "formula": "present(rent) ? marge_avant_loyer - rent : null"
    },
    {
      "id": "food_cost",
      "label": "Matières consommées (nourriture + boissons)",
      "section": "couts",
      "unit": "CUR",
      "core": true,
      "hint": "Coût des matières du mois : achats nourriture et boissons, corrigés de la variation de stock si un inventaire existe. À défaut d'inventaire, les achats du mois."
    },
    {
      "id": "beverage_cost",
      "label": "dont boissons",
      "section": "couts",
      "unit": "CUR",
      "hint": "Part boissons du coût matières (achats vins, alcools, softs, café)."
    },
    {
      "id": "payroll",
      "label": "Personnel (salaires, charges, extras)",
      "section": "couts",
      "unit": "CUR",
      "hint": "Coût total du personnel du mois : salaires bruts, charges patronales (MPF à Hong Kong), extras, avantages, logement. Hors rémunération exceptionnelle du dirigeant."
    },
    {
      "id": "delivery_fees",
      "label": "Commissions des plateformes de livraison",
      "section": "couts",
      "unit": "CUR",
      "hint": "Commissions et frais retenus par les plateformes de livraison sur le mois (relevés de reversement)."
    },
    {
      "id": "payment_fees",
      "label": "Frais de paiement",
      "section": "couts",
      "unit": "CUR",
      "hint": "Commissions cartes et paiements mobiles (terminal, Octopus, AlipayHK, WeChat Pay, Apple Pay…)."
    },
    {
      "id": "energy",
      "label": "Énergie & fluides",
      "section": "couts",
      "unit": "CUR",
      "hint": "Électricité, gaz, eau."
    },
    {
      "id": "marketing",
      "label": "Marketing & communication",
      "section": "couts",
      "unit": "CUR",
      "hint": "Publicité, réseaux sociaux, relations presse, plateformes de réservation."
    },
    {
      "id": "other_opex",
      "label": "Autres charges d'exploitation",
      "section": "couts",
      "unit": "CUR",
      "hint": "Entretien et réparations, nettoyage, consommables, assurances, licences, honoraires, logiciels, linge, déchets."
    },
    {
      "id": "rent",
      "label": "Loyer & charges d'occupation",
      "section": "couts",
      "unit": "CUR",
      "hint": "Loyer, charges, management fee, taxes foncières (rates). Y compris la part variable sur le CA si le bail en prévoit une. 0 si l'établissement est propriétaire de ses murs."
    },
    {
      "id": "food_cost_rate",
      "label": "Ratio matières (food cost)",
      "section": "ratios",
      "unit": "%",
      "formula": "food_cost / ca * 100"
    },
    {
      "id": "kitchen_cost_rate",
      "label": "Ratio matières cuisine",
      "section": "ratios",
      "unit": "%",
      "formula": "(food_cost - beverage_cost) / food_sales * 100"
    },
    {
      "id": "beverage_cost_rate",
      "label": "Ratio matières boissons",
      "section": "ratios",
      "unit": "%",
      "formula": "beverage_cost / beverage_sales * 100"
    },
    {
      "id": "payroll_rate",
      "label": "Ratio personnel",
      "section": "ratios",
      "unit": "%",
      "formula": "payroll / ca * 100"
    },
    {
      "id": "prime_cost_rate",
      "label": "Prime cost / CA",
      "section": "ratios",
      "unit": "%",
      "formula": "prime_cost / ca * 100"
    },
    {
      "id": "rent_rate",
      "label": "Loyer / CA (taux d'effort)",
      "section": "ratios",
      "unit": "%",
      "formula": "rent / ca * 100"
    },
    {
      "id": "taux_marge_brute",
      "label": "Taux de marge après matières",
      "section": "ratios",
      "unit": "%",
      "formula": "marge_brute / ca * 100"
    },
    {
      "id": "marge_ebitda",
      "label": "Résultat d'exploitation / CA",
      "section": "ratios",
      "unit": "%",
      "formula": "ebitda / ca * 100"
    },
    {
      "id": "beverage_share",
      "label": "Part des boissons dans le CA",
      "section": "ratios",
      "unit": "%",
      "formula": "beverage_sales / ca * 100"
    },
    {
      "id": "delivery_share",
      "label": "Part de la livraison dans le CA",
      "section": "ratios",
      "unit": "%",
      "formula": "delivery_sales / ca * 100"
    },
    {
      "id": "delivery_fee_rate",
      "label": "Commission moyenne des plateformes",
      "section": "ratios",
      "unit": "%",
      "formula": "delivery_fees / delivery_sales * 100"
    },
    {
      "id": "delivery_margin",
      "label": "Marge de la livraison après matières et commissions",
      "section": "ratios",
      "unit": "CUR",
      "formula": "delivery_sales * (1 - food_cost / ca) - delivery_fees"
    },
    {
      "id": "discount_rate",
      "label": "Remises & offerts / ventes brutes",
      "section": "ratios",
      "unit": "%",
      "formula": "sum(discounts, comps) / gross_sales * 100"
    },
    {
      "id": "covers",
      "label": "Couverts servis",
      "section": "activite",
      "unit": "",
      "core": true,
      "hint": "Nombre de couverts servis sur place dans le mois (rapport de caisse)."
    },
    {
      "id": "open_days",
      "label": "Jours d'ouverture",
      "section": "activite",
      "unit": "",
      "hint": "Nombre de jours d'ouverture au public dans le mois."
    },
    {
      "id": "seats",
      "label": "Places assises",
      "section": "activite",
      "unit": "",
      "hint": "Capacité de la salle (et de la terrasse si elle est exploitée)."
    },
    {
      "id": "service_hours",
      "label": "Heures de service",
      "section": "activite",
      "unit": "",
      "hint": "Heures d'ouverture au public cumulées sur le mois (ex. 2 services de 3 h × 26 jours = 156)."
    },
    {
      "id": "labor_hours",
      "label": "Heures travaillées",
      "section": "activite",
      "unit": "",
      "hint": "Heures travaillées par l'équipe sur le mois (planning ou paie)."
    },
    {
      "id": "headcount",
      "label": "Effectif (équivalent temps plein)",
      "section": "activite",
      "unit": "",
      "hint": "Nombre de salariés en équivalent temps plein."
    },
    {
      "id": "ticket_moyen",
      "label": "Ticket moyen (sur place)",
      "section": "activite",
      "unit": "CUR",
      "formula": "(ca - coalesce(delivery_sales, 0)) / covers"
    },
    {
      "id": "covers_per_day",
      "label": "Couverts par jour",
      "section": "activite",
      "unit": "",
      "formula": "covers / open_days"
    },
    {
      "id": "ca_par_jour",
      "label": "CA moyen par jour",
      "section": "activite",
      "unit": "CUR",
      "formula": "ca / open_days"
    },
    {
      "id": "seat_turnover",
      "label": "Rotation des places (couverts par place et par jour)",
      "section": "activite",
      "unit": "x",
      "formula": "covers / (seats * open_days)"
    },
    {
      "id": "revpash",
      "label": "CA par place et par heure de service",
      "section": "activite",
      "unit": "CUR",
      "formula": "(ca - coalesce(delivery_sales, 0)) / (seats * service_hours)"
    },
    {
      "id": "marge_par_couvert",
      "label": "Marge après matières par couvert",
      "section": "activite",
      "unit": "CUR",
      "formula": "marge_brute / covers"
    },
    {
      "id": "food_cost_per_cover",
      "label": "Matières par couvert",
      "section": "activite",
      "unit": "CUR",
      "formula": "food_cost / covers"
    },
    {
      "id": "payroll_per_cover",
      "label": "Personnel par couvert",
      "section": "activite",
      "unit": "CUR",
      "formula": "payroll / covers"
    },
    {
      "id": "ca_par_heure",
      "label": "CA par heure travaillée",
      "section": "activite",
      "unit": "CUR",
      "formula": "ca / labor_hours"
    },
    {
      "id": "ca_par_employe",
      "label": "CA par salarié",
      "section": "activite",
      "unit": "CUR",
      "formula": "ca / headcount"
    },
    {
      "id": "variable_costs",
      "label": "Coûts variables (matières, commissions, frais de paiement)",
      "section": "point_mort",
      "unit": "CUR",
      "formula": "food_cost + coalesce(delivery_fees, 0) + coalesce(payment_fees, 0)"
    },
    {
      "id": "fixed_costs",
      "label": "Charges fixes (personnel, loyer, énergie, autres)",
      "section": "point_mort",
      "unit": "CUR",
      "formula": "payroll + rent + coalesce(energy, 0) + coalesce(marketing, 0) + coalesce(other_opex, 0)"
    },
    {
      "id": "breakeven_ca",
      "label": "Point mort (CA à atteindre)",
      "section": "point_mort",
      "unit": "CUR",
      "formula": "variable_costs < ca ? fixed_costs / (1 - variable_costs / ca) : null"
    },
    {
      "id": "breakeven_covers_day",
      "label": "Point mort en couverts par jour",
      "section": "point_mort",
      "unit": "",
      "formula": "breakeven_ca / ca * covers / open_days"
    },
    {
      "id": "safety_margin",
      "label": "Marge de sécurité vs point mort",
      "section": "point_mort",
      "unit": "%",
      "formula": "(ca - breakeven_ca) / ca * 100"
    },
    {
      "id": "rooms",
      "label": "Chambres",
      "section": "hotel",
      "unit": ""
    },
    {
      "id": "room_nights",
      "label": "Nuitées vendues",
      "section": "hotel",
      "unit": ""
    },
    {
      "id": "room_revenue",
      "label": "CA hébergement",
      "section": "hotel",
      "unit": "CUR"
    },
    {
      "id": "occupancy",
      "label": "Taux d'occupation",
      "section": "hotel",
      "unit": "%",
      "formula": "room_nights / (rooms * open_days) * 100"
    },
    {
      "id": "adr",
      "label": "Prix moyen (ADR)",
      "section": "hotel",
      "unit": "CUR",
      "formula": "room_revenue / room_nights"
    },
    {
      "id": "revpar",
      "label": "RevPAR",
      "section": "hotel",
      "unit": "CUR",
      "formula": "room_revenue / (rooms * open_days)"
    },
    {
      "id": "cash_start",
      "label": "Trésorerie début de mois",
      "section": "tresorerie",
      "unit": "CUR"
    },
    {
      "id": "cash_end",
      "label": "Trésorerie fin de mois",
      "section": "tresorerie",
      "unit": "CUR",
      "core": true
    },
    {
      "id": "cash_variation",
      "label": "Variation de trésorerie",
      "section": "tresorerie",
      "unit": "CUR",
      "total": true,
      "formula": "cash_end - cash_start"
    },
    {
      "id": "da",
      "label": "Amortissements",
      "section": "pnl",
      "unit": "CUR"
    },
    {
      "id": "resultat_exploitation",
      "label": "Résultat après amortissements",
      "section": "pnl",
      "unit": "CUR",
      "total": true,
      "formula": "ebitda - da"
    },
    {
      "id": "taxes",
      "label": "Impôts sur le résultat",
      "section": "pnl",
      "unit": "CUR"
    },
    {
      "id": "resultat_net",
      "label": "Résultat net",
      "section": "pnl",
      "unit": "CUR",
      "total": true,
      "formula": "(present(da) || present(taxes)) ? (coalesce(resultat_exploitation, ebitda) - coalesce(taxes, 0)) : null"
    }
  ],
  "checks": [
    {
      "id": "ca_present",
      "label": "Le chiffre d'affaires est manquant ou nul.",
      "severity": "error",
      "expr": "present(ca) && ca > 0"
    },
    {
      "id": "food_le_ca",
      "label": "Les matières dépassent le CA : à vérifier.",
      "severity": "warn",
      "expr": "!present(food_cost) || !present(ca) || food_cost <= ca"
    },
    {
      "id": "opex_positive",
      "label": "Une charge est négative : à vérifier.",
      "severity": "warn",
      "expr": "(!present(payroll) || payroll >= 0) && (!present(rent) || rent >= 0) && (!present(energy) || energy >= 0) && (!present(other_opex) || other_opex >= 0)"
    },
    {
      "id": "prime_cost_plausible",
      "label": "Matières + personnel dépassent le CA : à vérifier (mois incomplet, achats groupés, CA partiel ?).",
      "severity": "warn",
      "expr": "!present(prime_cost_rate) || prime_cost_rate <= 100"
    },
    {
      "id": "food_cost_plausible",
      "label": "Ratio matières sous 15 % : des achats manquent probablement.",
      "severity": "warn",
      "expr": "!present(food_cost_rate) || food_cost_rate >= 15"
    },
    {
      "id": "exploitation_connue",
      "label": "Aucun frais d'exploitation lu (énergie, autres charges) : le résultat avant loyer est surévalué.",
      "severity": "warn",
      "expr": "!present(marge_avant_loyer) || present(energy) || present(other_opex)"
    },
    {
      "id": "mix_le_ca",
      "label": "Nourriture + boissons dépassent le CA net : à vérifier.",
      "severity": "warn",
      "expr": "!present(food_sales) || !present(beverage_sales) || !present(ca) || food_sales + beverage_sales <= ca * 1.02"
    },
    {
      "id": "delivery_le_ca",
      "label": "Les ventes en livraison dépassent le CA net : à vérifier.",
      "severity": "warn",
      "expr": "!present(delivery_sales) || !present(ca) || delivery_sales <= ca"
    },
    {
      "id": "occupancy_max",
      "label": "Taux d'occupation > 100 % : incohérent.",
      "severity": "warn",
      "expr": "!present(occupancy) || occupancy <= 100"
    }
  ],
  "documents": [
    "Rapports de caisse du mois (Z de clôture ou export de la caisse : ventes, couverts, familles, remises)",
    "Relevés bancaires du mois (tous les comptes)",
    "Factures fournisseurs matières (nourriture et boissons)",
    "Paie du mois (journal de paie ou récapitulatif, MPF compris)",
    "Relevés des plateformes de livraison (ventes, commissions, reversements)",
    "Relevés du terminal de paiement (cartes, paiements mobiles)",
    "Bail et dernier avis de loyer (loyer, charges, part variable)",
    "Factures d'énergie et autres charges récurrentes",
    "Inventaire de fin de mois (s'il existe)",
    "État des nuitées (si l'établissement a des chambres)"
  ],
  "expected_breakdowns": [
    {
      "key": "daily_sales",
      "label": "Ventes par jour"
    },
    {
      "key": "sales_by_service",
      "label": "Ventes par service (midi, soir)"
    },
    {
      "key": "sales_by_category",
      "label": "Ventes par famille (entrées, plats, desserts, boissons)"
    },
    {
      "key": "top_products",
      "label": "Meilleures ventes de la carte"
    },
    {
      "key": "sales_by_channel",
      "label": "Ventes par canal (sur place, à emporter, livraison)"
    },
    {
      "key": "payments_by_method",
      "label": "Encaissements par moyen de paiement"
    },
    {
      "key": "purchases_by_supplier",
      "label": "Achats par fournisseur"
    }
  ],
  "dashboard": {
    "guidelines": "Rapport de pilotage d'un restaurant. Le résultat d'exploitation et le prime cost (matières + personnel) d'abord ; le CA et les couverts ne sont que des repères de volume. Juge le remplissage contre le point mort de l'établissement (couverts par jour), jamais contre une norme externe. Toujours une lecture trésorerie.",
    "pages": [
      {
        "title": "Le mois",
        "must": [
          "ebitda",
          "prime_cost_rate",
          "covers_per_day",
          "ca",
          "cash_end"
        ],
        "ideas": "Cascade du CA au résultat d'exploitation, où part chaque 100 de CA, pourquoi le résultat a bougé."
      },
      {
        "title": "Salle & ventes",
        "must": [
          "covers",
          "ticket_moyen",
          "ca_par_jour"
        ],
        "ideas": "Ventes par jour et par service, familles de la carte, mix boissons, canaux (sur place, à emporter, livraison)."
      },
      {
        "title": "Coûts & marges",
        "must": [
          "food_cost_rate",
          "payroll_rate",
          "rent_rate",
          "breakeven_covers_day"
        ],
        "ideas": "Ratios dans le temps, coûts par couvert, livraison après commissions, point mort."
      },
      {
        "title": "Trésorerie",
        "must": [
          "cash_end"
        ],
        "ideas": "Projection à 13 semaines, échéances fixes à venir."
      }
    ]
  }
}
$cat$::jsonb WHERE slug = 'restaurant';
