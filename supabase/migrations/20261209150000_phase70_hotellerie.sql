-- Phase 70 — Type d'activité HÔTELLERIE (slug « hotel »), premier secteur alimenté par un logiciel hôtelier (Cloudbeds).
-- Doctrine : docs/Doctrine_Pilotage_Hotellerie_Daftime.md.
--
-- Sans type d'activité, la lecture du mois ne se lance pas (audit C20) : les journées Cloudbeds rangées dans src_pms_days
-- (phase 69) n'arrivaient donc dans aucun rapport. Ce type porte le catalogue de l'hôtel : CA net, CA hébergement et CA
-- annexe, chambres et occupation (ADR, RevPAR), cascade CA → après coûts directs → après personnel → GOP → résultat
-- d'exploitation, commissions de distribution, encaissements du mois.
--
-- ADDITIF et sans effet sur les autres secteurs : une ligne de plus dans activity_types, rien d'autre. Si la ligne
-- « hotel » existe déjà (rejouée, ou modifiée depuis l'écran Catalogue), elle n'est pas touchée.
--
-- Ce JSON est la copie exacte de supabase/functions/_shared/hotelCatalog.ts (vérifié par
-- supabase/functions/_shared/__tests__/hotel.test.ts) : modifier l'un sans l'autre fait échouer le test.

INSERT INTO public.activity_types (slug, name, description, config, is_active) VALUES (
  'hotel',
  'Hôtellerie',
  'Hôtels, resorts et résidences hôtelières : hébergement, restauration et services.',
  $cat$
{
  "slug": "hotel",
  "sections": [
    {
      "key": "ventes",
      "label": "Ventes"
    },
    {
      "key": "chambres",
      "label": "Chambres & occupation"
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
      "id": "ca",
      "label": "CA net de l'hôtel",
      "section": "ventes",
      "unit": "CUR",
      "core": true,
      "hint": "Chiffre d'affaires net hors taxes (TVA / VAT) de tout l'établissement : hébergement, restauration, extras et services, annulations facturées comprises. Hors frais collectés pour le compte de tiers (taxe de séjour, Tourism Dirham, municipality fee), hors pourboires. Jamais les encaissements."
    },
    {
      "id": "room_revenue",
      "label": "CA hébergement",
      "section": "ventes",
      "unit": "CUR",
      "core": true,
      "hint": "Ventes de nuitées hors taxes (room revenue du logiciel hôtelier), après remises, avant commissions des plateformes de réservation."
    },
    {
      "id": "ancillary_revenue",
      "label": "CA annexe (restauration, extras, services)",
      "section": "ventes",
      "unit": "CUR",
      "formula": "ca - room_revenue"
    },
    {
      "id": "fnb_sales",
      "label": "dont restauration (restaurant, bar, room service)",
      "section": "ventes",
      "unit": "CUR",
      "hint": "CA net de la restauration de l'hôtel (rapport de caisse du restaurant et du bar, ou rubrique F&B du logiciel hôtelier).",
      "note": "Déjà compris dans le CA net de l'hôtel."
    },
    {
      "id": "rooms",
      "label": "Chambres",
      "section": "chambres",
      "unit": "",
      "hint": "Nombre de chambres de l'établissement."
    },
    {
      "id": "available_room_nights",
      "label": "Chambres-nuits disponibles",
      "section": "chambres",
      "unit": "",
      "hint": "Chambres ouvertes à la vente × nuits du mois, chambres hors service déduites."
    },
    {
      "id": "room_nights",
      "label": "Nuitées vendues",
      "section": "chambres",
      "unit": "",
      "core": true,
      "hint": "Chambres occupées payantes sur le mois (room nights sold), hors chambres offertes et usage interne."
    },
    {
      "id": "occupancy",
      "label": "Taux d'occupation",
      "section": "chambres",
      "unit": "%",
      "formula": "room_nights / available_room_nights * 100"
    },
    {
      "id": "adr",
      "label": "Prix moyen par chambre vendue (ADR)",
      "section": "chambres",
      "unit": "CUR",
      "formula": "room_revenue / room_nights"
    },
    {
      "id": "revpar",
      "label": "RevPAR (hébergement par chambre disponible)",
      "section": "chambres",
      "unit": "CUR",
      "formula": "room_revenue / available_room_nights"
    },
    {
      "id": "trevpar",
      "label": "CA total par chambre disponible (TRevPAR)",
      "section": "chambres",
      "unit": "CUR",
      "formula": "ca / available_room_nights"
    },
    {
      "id": "marge_directe",
      "label": "Marge après coûts directs",
      "section": "cascade",
      "unit": "CUR",
      "total": true,
      "formula": "ca - coalesce(distribution_fees, 0) - coalesce(food_cost, 0)"
    },
    {
      "id": "marge_personnel",
      "label": "Marge après personnel",
      "section": "cascade",
      "unit": "CUR",
      "total": true,
      "formula": "marge_directe - payroll"
    },
    {
      "id": "gop",
      "label": "GOP (résultat brut d'exploitation)",
      "section": "cascade",
      "unit": "CUR",
      "total": true,
      "formula": "marge_personnel - coalesce(payment_fees, 0) - coalesce(energy, 0) - coalesce(marketing, 0) - coalesce(other_opex, 0)"
    },
    {
      "id": "ebitda",
      "label": "Résultat d'exploitation",
      "section": "cascade",
      "unit": "CUR",
      "total": true,
      "formula": "present(rent) ? gop - rent : null"
    },
    {
      "id": "distribution_fees",
      "label": "Commissions de distribution (Booking, Expedia, agences)",
      "section": "couts",
      "unit": "CUR",
      "hint": "Commissions des plateformes de réservation et des agences sur les séjours du mois (factures ou relevés de reversement), frais du moteur de réservation et du channel manager à la réservation compris."
    },
    {
      "id": "food_cost",
      "label": "Matières de la restauration (nourriture + boissons)",
      "section": "couts",
      "unit": "CUR",
      "hint": "Achats nourriture et boissons du restaurant, du bar et du room service, corrigés de la variation de stock si un inventaire existe. Hors produits d'accueil et minibar non alimentaire (autres charges)."
    },
    {
      "id": "payroll",
      "label": "Personnel (salaires, charges, extras, logement)",
      "section": "couts",
      "unit": "CUR",
      "hint": "Coût total du personnel du mois : salaires bruts, charges patronales, extras et sous-traitance du ménage, avantages, logement et visas du personnel. Hors rémunération exceptionnelle du dirigeant."
    },
    {
      "id": "payment_fees",
      "label": "Frais de paiement",
      "section": "couts",
      "unit": "CUR",
      "hint": "Commissions cartes, terminaux et paiements en ligne."
    },
    {
      "id": "energy",
      "label": "Énergie & fluides",
      "section": "couts",
      "unit": "CUR",
      "hint": "Électricité, climatisation (district cooling), gaz, eau."
    },
    {
      "id": "marketing",
      "label": "Marketing & ventes",
      "section": "couts",
      "unit": "CUR",
      "hint": "Publicité, référencement, réseaux sociaux, photos, salons. Les commissions des plateformes de réservation vont en commissions de distribution."
    },
    {
      "id": "other_opex",
      "label": "Autres charges d'exploitation",
      "section": "couts",
      "unit": "CUR",
      "hint": "Linge et blanchisserie, produits d'accueil, entretien et réparations, nettoyage, logiciels (logiciel hôtelier, channel manager), assurances, licences, honoraires, déchets."
    },
    {
      "id": "rent",
      "label": "Loyer, redevances & management fee",
      "section": "couts",
      "unit": "CUR",
      "hint": "Loyer et charges des murs, redevance de franchise ou d'enseigne, management fee de l'opérateur. 0 si l'hôtel est propriétaire de ses murs et géré en direct."
    },
    {
      "id": "gop_margin",
      "label": "Marge GOP / CA",
      "section": "ratios",
      "unit": "%",
      "formula": "gop / ca * 100"
    },
    {
      "id": "marge_ebitda",
      "label": "Résultat d'exploitation / CA",
      "section": "ratios",
      "unit": "%",
      "formula": "ebitda / ca * 100"
    },
    {
      "id": "goppar",
      "label": "GOP par chambre disponible (GOPPAR)",
      "section": "ratios",
      "unit": "CUR",
      "formula": "gop / available_room_nights"
    },
    {
      "id": "payroll_rate",
      "label": "Ratio personnel",
      "section": "ratios",
      "unit": "%",
      "formula": "payroll / ca * 100"
    },
    {
      "id": "distribution_rate",
      "label": "Commissions / CA hébergement",
      "section": "ratios",
      "unit": "%",
      "formula": "distribution_fees / room_revenue * 100"
    },
    {
      "id": "fnb_cost_rate",
      "label": "Ratio matières de la restauration",
      "section": "ratios",
      "unit": "%",
      "formula": "food_cost / fnb_sales * 100"
    },
    {
      "id": "room_share",
      "label": "Part de l'hébergement dans le CA",
      "section": "ratios",
      "unit": "%",
      "formula": "room_revenue / ca * 100"
    },
    {
      "id": "rent_rate",
      "label": "Loyer & redevances / CA",
      "section": "ratios",
      "unit": "%",
      "formula": "rent / ca * 100"
    },
    {
      "id": "pms_payments",
      "label": "Encaissements du mois (logiciel hôtelier)",
      "section": "tresorerie",
      "unit": "CUR",
      "hint": "Paiements reçus dans le mois, acomptes compris, tous moyens confondus (rapport des paiements du logiciel hôtelier).",
      "note": "Ce n'est pas du CA : un acompte encaissé ce mois peut payer un séjour du mois suivant."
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
      "id": "room_le_ca",
      "label": "Le CA hébergement dépasse le CA net de l'hôtel : à vérifier.",
      "severity": "warn",
      "expr": "!present(room_revenue) || !present(ca) || room_revenue <= ca * 1.001"
    },
    {
      "id": "fnb_le_ca",
      "label": "Le CA de la restauration dépasse le CA annexe : à vérifier (caisse qui compte aussi des ventes passées en chambre ?).",
      "severity": "warn",
      "expr": "!present(fnb_sales) || !present(ancillary_revenue) || fnb_sales <= ancillary_revenue * 1.02"
    },
    {
      "id": "occupancy_max",
      "label": "Taux d'occupation > 100 % : incohérent.",
      "severity": "warn",
      "expr": "!present(occupancy) || occupancy <= 100"
    },
    {
      "id": "distribution_connue",
      "label": "Aucune commission de distribution lue : si l'hôtel vend par Booking, Expedia ou une agence, la marge est surévaluée.",
      "severity": "warn",
      "expr": "!present(room_revenue) || present(distribution_fees)"
    },
    {
      "id": "opex_positive",
      "label": "Une charge est négative : à vérifier.",
      "severity": "warn",
      "expr": "(!present(payroll) || payroll >= 0) && (!present(rent) || rent >= 0) && (!present(energy) || energy >= 0) && (!present(other_opex) || other_opex >= 0) && (!present(distribution_fees) || distribution_fees >= 0)"
    },
    {
      "id": "exploitation_connue",
      "label": "Aucun frais d'exploitation lu (énergie, autres charges) : le GOP est surévalué.",
      "severity": "warn",
      "expr": "!present(gop) || present(energy) || present(other_opex)"
    }
  ],
  "documents": [
    "Rapport de gestion du logiciel hôtelier du mois (CA hébergement et autres revenus, nuitées, occupation, ADR, RevPAR)",
    "Rapport des paiements du logiciel hôtelier (encaissements par moyen de paiement)",
    "Relevés bancaires du mois (tous les comptes)",
    "Relevés des plateformes de réservation (Booking, Expedia, agences : séjours, commissions, reversements)",
    "Paie du mois (journal de paie ou récapitulatif)",
    "Rapport de caisse du restaurant et du bar (si l'hôtel en a un)",
    "Factures fournisseurs (restauration, linge et blanchisserie, produits d'accueil, entretien)",
    "Bail, contrat de gestion et dernier avis de loyer ou de redevance",
    "Factures d'énergie et autres charges récurrentes"
  ],
  "expected_breakdowns": [
    {
      "key": "daily_sales",
      "label": "CA et occupation par jour"
    },
    {
      "key": "revenue_by_department",
      "label": "CA par activité (hébergement, restauration, autres services)"
    },
    {
      "key": "room_revenue_by_channel",
      "label": "Hébergement par canal (direct, Booking, Expedia, agences)"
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
    "guidelines": "Rapport de pilotage d'un hôtel. Le GOP et le résultat d'exploitation d'abord ; l'occupation et le CA ne sont que des repères de volume. Le RevPAR se lit avec l'ADR et l'occupation (remplir en bradant les prix ne prouve rien), les commissions de distribution se lisent contre le CA hébergement. Toujours une lecture trésorerie (encaissements et acomptes ne sont pas du CA).",
    "pages": [
      {
        "title": "Le mois",
        "must": [
          "gop",
          "ebitda",
          "occupancy",
          "adr",
          "revpar",
          "ca",
          "cash_end"
        ],
        "ideas": "Cascade du CA au résultat d'exploitation, ce que laissent les commissions, le personnel et les charges, pourquoi le résultat a bougé."
      },
      {
        "title": "Chambres",
        "must": [
          "occupancy",
          "adr",
          "revpar",
          "room_nights"
        ],
        "ideas": "Occupation et prix moyen par jour, canaux de réservation, part de l'hébergement et des annexes."
      },
      {
        "title": "Coûts & marges",
        "must": [
          "gop_margin",
          "payroll_rate",
          "distribution_rate",
          "goppar"
        ],
        "ideas": "Ratios dans le temps, commissions par canal, restauration après matières."
      },
      {
        "title": "Trésorerie",
        "must": [
          "cash_end",
          "pms_payments"
        ],
        "ideas": "Encaissements du mois et acomptes reçus, projection à 13 semaines, échéances fixes à venir (loyer, redevances, salaires)."
      }
    ]
  }
}
$cat$::jsonb,
  true
) ON CONFLICT (slug) DO NOTHING;
