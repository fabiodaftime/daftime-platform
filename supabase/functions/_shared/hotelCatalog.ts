// CATALOGUE HÔTELLERIE (v1) — la même donnée que activity_types.config du slug « hotel » (migration phase70). Il vit aussi
// ici pour les tests ; un test vérifie que la migration et ce fichier disent la même chose (hotel.test.ts).
//
// Doctrine : docs/Doctrine_Pilotage_Hotellerie_Daftime.md. Cascade :
//   CA net → marge après coûts directs (commissions de distribution, matières de la restauration) → marge après personnel
//   → GOP (résultat brut d'exploitation) → résultat d'exploitation (après loyer, redevances et management fee).
// Une ligne sans `formula` est LUE (documents, logiciel hôtelier) ; avec `formula` elle est CALCULÉE (jamais par l'IA).
// Un fait lu prime sur la formule : l'occupation, l'ADR et le RevPAR du logiciel hôtelier (Cloudbeds) sont calculés nuit
// par nuit sur les chambres réellement disponibles (pmsFacts.ts) et passent tels quels.
// Un palier n'est pas calculé si son poste majeur est inconnu (personnel, loyer) : « inconnu » plutôt qu'un résultat
// flatteur. Les commissions et les matières absentes comptent pour zéro (un hôtel sans restaurant n'a pas de matières,
// un hôtel vendu en direct n'a pas de commissions) ; un contrôle signale des commissions jamais lues.

const L = (id: string, label: string, section: string, unit: string, extra: Record<string, unknown> = {}) => ({ id, label, section, unit, ...extra });

export const HOTEL_CATALOG = {
  slug: "hotel",
  sections: [
    { key: "ventes", label: "Ventes" },
    { key: "chambres", label: "Chambres & occupation" },
    { key: "cascade", label: "Cascade de marges" },
    { key: "couts", label: "Coûts" },
    { key: "ratios", label: "Ratios clés" },
    { key: "tresorerie", label: "Trésorerie" },
    { key: "pnl", label: "Après le résultat d'exploitation" },
  ],
  lines: [
    // ── Ventes ──
    L("ca", "CA net de l'hôtel", "ventes", "CUR", { core: true, hint: "Chiffre d'affaires net hors taxes (TVA / VAT) de tout l'établissement : hébergement, restauration, extras et services, annulations facturées comprises. Hors frais collectés pour le compte de tiers (taxe de séjour, Tourism Dirham, municipality fee), hors pourboires. Jamais les encaissements." }),
    L("room_revenue", "CA hébergement", "ventes", "CUR", { core: true, hint: "Ventes de nuitées hors taxes (room revenue du logiciel hôtelier), après remises, avant commissions des plateformes de réservation." }),
    L("ancillary_revenue", "CA annexe (restauration, extras, services)", "ventes", "CUR", { formula: "ca - room_revenue" }),
    L("fnb_sales", "dont restauration (restaurant, bar, room service)", "ventes", "CUR", { hint: "CA net de la restauration de l'hôtel (rapport de caisse du restaurant et du bar, ou rubrique F&B du logiciel hôtelier).", note: "Déjà compris dans le CA net de l'hôtel." }),

    // ── Chambres & occupation ──
    L("rooms", "Chambres", "chambres", "", { hint: "Nombre de chambres de l'établissement." }),
    L("available_room_nights", "Chambres-nuits disponibles", "chambres", "", { hint: "Chambres ouvertes à la vente × nuits du mois, chambres hors service déduites." }),
    L("room_nights", "Nuitées vendues", "chambres", "", { core: true, hint: "Chambres occupées payantes sur le mois (room nights sold), hors chambres offertes et usage interne." }),
    L("occupancy", "Taux d'occupation", "chambres", "%", { formula: "room_nights / available_room_nights * 100" }),
    L("adr", "Prix moyen par chambre vendue (ADR)", "chambres", "CUR", { formula: "room_revenue / room_nights" }),
    L("revpar", "RevPAR (hébergement par chambre disponible)", "chambres", "CUR", { formula: "room_revenue / available_room_nights" }),
    L("trevpar", "CA total par chambre disponible (TRevPAR)", "chambres", "CUR", { formula: "ca / available_room_nights" }),

    // ── Cascade ──
    L("marge_directe", "Marge après coûts directs", "cascade", "CUR", { total: true, formula: "ca - coalesce(distribution_fees, 0) - coalesce(food_cost, 0)" }),
    L("marge_personnel", "Marge après personnel", "cascade", "CUR", { total: true, formula: "marge_directe - payroll" }),
    L("gop", "GOP (résultat brut d'exploitation)", "cascade", "CUR", { total: true, formula: "marge_personnel - coalesce(payment_fees, 0) - coalesce(energy, 0) - coalesce(marketing, 0) - coalesce(other_opex, 0)" }),
    L("ebitda", "Résultat d'exploitation", "cascade", "CUR", { total: true, formula: "present(rent) ? gop - rent : null" }),

    // ── Coûts ──
    L("distribution_fees", "Commissions de distribution (Booking, Expedia, agences)", "couts", "CUR", { hint: "Commissions des plateformes de réservation et des agences sur les séjours du mois (factures ou relevés de reversement), frais du moteur de réservation et du channel manager à la réservation compris." }),
    L("food_cost", "Matières de la restauration (nourriture + boissons)", "couts", "CUR", { hint: "Achats nourriture et boissons du restaurant, du bar et du room service, corrigés de la variation de stock si un inventaire existe. Hors produits d'accueil et minibar non alimentaire (autres charges)." }),
    L("payroll", "Personnel (salaires, charges, extras, logement)", "couts", "CUR", { hint: "Coût total du personnel du mois : salaires bruts, charges patronales, extras et sous-traitance du ménage, avantages, logement et visas du personnel. Hors rémunération exceptionnelle du dirigeant." }),
    L("payment_fees", "Frais de paiement", "couts", "CUR", { hint: "Commissions cartes, terminaux et paiements en ligne." }),
    L("energy", "Énergie & fluides", "couts", "CUR", { hint: "Électricité, climatisation (district cooling), gaz, eau." }),
    L("marketing", "Marketing & ventes", "couts", "CUR", { hint: "Publicité, référencement, réseaux sociaux, photos, salons. Les commissions des plateformes de réservation vont en commissions de distribution." }),
    L("other_opex", "Autres charges d'exploitation", "couts", "CUR", { hint: "Linge et blanchisserie, produits d'accueil, entretien et réparations, nettoyage, logiciels (logiciel hôtelier, channel manager), assurances, licences, honoraires, déchets." }),
    L("rent", "Loyer, redevances & management fee", "couts", "CUR", { hint: "Loyer et charges des murs, redevance de franchise ou d'enseigne, management fee de l'opérateur. 0 si l'hôtel est propriétaire de ses murs et géré en direct." }),

    // ── Ratios ──
    L("gop_margin", "Marge GOP / CA", "ratios", "%", { formula: "gop / ca * 100" }),
    L("marge_ebitda", "Résultat d'exploitation / CA", "ratios", "%", { formula: "ebitda / ca * 100" }),
    L("goppar", "GOP par chambre disponible (GOPPAR)", "ratios", "CUR", { formula: "gop / available_room_nights" }),
    L("payroll_rate", "Ratio personnel", "ratios", "%", { formula: "payroll / ca * 100" }),
    L("distribution_rate", "Commissions / CA hébergement", "ratios", "%", { formula: "distribution_fees / room_revenue * 100" }),
    L("fnb_cost_rate", "Ratio matières de la restauration", "ratios", "%", { formula: "food_cost / fnb_sales * 100" }),
    L("room_share", "Part de l'hébergement dans le CA", "ratios", "%", { formula: "room_revenue / ca * 100" }),
    L("rent_rate", "Loyer & redevances / CA", "ratios", "%", { formula: "rent / ca * 100" }),

    // ── Trésorerie ──
    L("pms_payments", "Encaissements du mois (logiciel hôtelier)", "tresorerie", "CUR", { hint: "Paiements reçus dans le mois, acomptes compris, tous moyens confondus (rapport des paiements du logiciel hôtelier).", note: "Ce n'est pas du CA : un acompte encaissé ce mois peut payer un séjour du mois suivant." }),
    L("cash_start", "Trésorerie début de mois", "tresorerie", "CUR"),
    L("cash_end", "Trésorerie fin de mois", "tresorerie", "CUR", { core: true }),
    L("cash_variation", "Variation de trésorerie", "tresorerie", "CUR", { total: true, formula: "cash_end - cash_start" }),

    // ── Après le résultat d'exploitation ──
    L("da", "Amortissements", "pnl", "CUR"),
    L("resultat_exploitation", "Résultat après amortissements", "pnl", "CUR", { total: true, formula: "ebitda - da" }),
    L("taxes", "Impôts sur le résultat", "pnl", "CUR"),
    L("resultat_net", "Résultat net", "pnl", "CUR", { total: true, formula: "(present(da) || present(taxes)) ? (coalesce(resultat_exploitation, ebitda) - coalesce(taxes, 0)) : null" }),
  ],
  checks: [
    { id: "ca_present", label: "Le chiffre d'affaires est manquant ou nul.", severity: "error", expr: "present(ca) && ca > 0" },
    { id: "room_le_ca", label: "Le CA hébergement dépasse le CA net de l'hôtel : à vérifier.", severity: "warn", expr: "!present(room_revenue) || !present(ca) || room_revenue <= ca * 1.001" },
    { id: "fnb_le_ca", label: "Le CA de la restauration dépasse le CA annexe : à vérifier (caisse qui compte aussi des ventes passées en chambre ?).", severity: "warn", expr: "!present(fnb_sales) || !present(ancillary_revenue) || fnb_sales <= ancillary_revenue * 1.02" },
    { id: "occupancy_max", label: "Taux d'occupation > 100 % : incohérent.", severity: "warn", expr: "!present(occupancy) || occupancy <= 100" },
    { id: "distribution_connue", label: "Aucune commission de distribution lue : si l'hôtel vend par Booking, Expedia ou une agence, la marge est surévaluée.", severity: "warn", expr: "!present(room_revenue) || present(distribution_fees)" },
    { id: "opex_positive", label: "Une charge est négative : à vérifier.", severity: "warn", expr: "(!present(payroll) || payroll >= 0) && (!present(rent) || rent >= 0) && (!present(energy) || energy >= 0) && (!present(other_opex) || other_opex >= 0) && (!present(distribution_fees) || distribution_fees >= 0)" },
    { id: "exploitation_connue", label: "Aucun frais d'exploitation lu (énergie, autres charges) : le GOP est surévalué.", severity: "warn", expr: "!present(gop) || present(energy) || present(other_opex)" },
  ],
  documents: [
    "Rapport de gestion du logiciel hôtelier du mois (CA hébergement et autres revenus, nuitées, occupation, ADR, RevPAR)",
    "Rapport des paiements du logiciel hôtelier (encaissements par moyen de paiement)",
    "Relevés bancaires du mois (tous les comptes)",
    "Relevés des plateformes de réservation (Booking, Expedia, agences : séjours, commissions, reversements)",
    "Paie du mois (journal de paie ou récapitulatif)",
    "Rapport de caisse du restaurant et du bar (si l'hôtel en a un)",
    "Factures fournisseurs (restauration, linge et blanchisserie, produits d'accueil, entretien)",
    "Bail, contrat de gestion et dernier avis de loyer ou de redevance",
    "Factures d'énergie et autres charges récurrentes",
  ],
  expected_breakdowns: [
    { key: "daily_sales", label: "CA et occupation par jour" },
    { key: "revenue_by_department", label: "CA par activité (hébergement, restauration, autres services)" },
    { key: "room_revenue_by_channel", label: "Hébergement par canal (direct, Booking, Expedia, agences)" },
    { key: "payments_by_method", label: "Encaissements par moyen de paiement" },
    { key: "purchases_by_supplier", label: "Achats par fournisseur" },
  ],
  dashboard: {
    guidelines: "Rapport de pilotage d'un hôtel. Le GOP et le résultat d'exploitation d'abord ; l'occupation et le CA ne sont que des repères de volume. Le RevPAR se lit avec l'ADR et l'occupation (remplir en bradant les prix ne prouve rien), les commissions de distribution se lisent contre le CA hébergement. Toujours une lecture trésorerie (encaissements et acomptes ne sont pas du CA).",
    pages: [
      { title: "Le mois", must: ["gop", "ebitda", "occupancy", "adr", "revpar", "ca", "cash_end"], ideas: "Cascade du CA au résultat d'exploitation, ce que laissent les commissions, le personnel et les charges, pourquoi le résultat a bougé." },
      { title: "Chambres", must: ["occupancy", "adr", "revpar", "room_nights"], ideas: "Occupation et prix moyen par jour, canaux de réservation, part de l'hébergement et des annexes." },
      { title: "Coûts & marges", must: ["gop_margin", "payroll_rate", "distribution_rate", "goppar"], ideas: "Ratios dans le temps, commissions par canal, restauration après matières." },
      { title: "Trésorerie", must: ["cash_end", "pms_payments"], ideas: "Encaissements du mois et acomptes reçus, projection à 13 semaines, échéances fixes à venir (loyer, redevances, salaires)." },
    ],
  },
};

export type HotelCatalog = typeof HOTEL_CATALOG;
