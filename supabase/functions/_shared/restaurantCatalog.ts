// CATALOGUE RESTAURATION (v2) — la même donnée que activity_types.config du slug « restaurant »
// (migration phase51). Il vit aussi ici pour les tests et le banc de rendu local ; un test vérifie que la
// migration et ce fichier disent la même chose (restaurantCatalog.test.ts).
//
// Doctrine : docs/Doctrine_Pilotage_Restauration_Daftime.md. Cascade :
//   CA net → marge après matières → marge après personnel → résultat avant loyer → résultat d'exploitation.
// Une ligne sans `formula` est LUE dans les documents ; avec `formula` elle est CALCULÉE (jamais par l'IA).
// Un palier n'est pas calculé si son poste majeur est inconnu (personnel, loyer) : on préfère « inconnu »
// à un résultat flatteur. Les petits postes absents comptent pour zéro et sont signalés par un contrôle.

const L = (id: string, label: string, section: string, unit: string, extra: Record<string, unknown> = {}) => ({ id, label, section, unit, ...extra });

export const RESTAURANT_CATALOG = {
  slug: "restaurant",
  sections: [
    { key: "ventes", label: "Ventes" },
    { key: "cascade", label: "Cascade de marges" },
    { key: "couts", label: "Coûts" },
    { key: "ratios", label: "Ratios clés" },
    { key: "activite", label: "Salle & activité" },
    { key: "point_mort", label: "Point mort" },
    { key: "hotel", label: "Hôtellerie" },
    { key: "tresorerie", label: "Trésorerie" },
    { key: "pnl", label: "Après le résultat d'exploitation" },
  ],
  lines: [
    // ── Ventes ──
    L("gross_sales", "Ventes brutes (avant remises et offerts)", "ventes", "CUR", { hint: "Total des ventes au prix carte, hors taxes, avant remises, offerts et annulations (rapport de caisse)." }),
    L("discounts", "Remises accordées", "ventes", "CUR", { hint: "Remises et promotions du rapport de caisse (montant positif)." }),
    L("comps", "Offerts & annulations", "ventes", "CUR", { hint: "Offerts, repas du personnel passés en caisse, annulations après envoi en cuisine (montant positif)." }),
    L("ca", "CA net", "ventes", "CUR", { core: true, hint: "Chiffre d'affaires net hors taxes (TVA / VAT), après remises et offerts. Service charge inclus s'il reste à l'établissement. Jamais les encaissements bancaires." }),
    L("service_charge", "dont service charge facturé", "ventes", "CUR", { hint: "Service charge (10 % à Hong Kong et à Dubaï) facturé aux clients, s'il apparaît sur le rapport de caisse.", note: "Déjà compris dans le CA net s'il reste à l'établissement." }),
    L("food_sales", "Ventes nourriture", "ventes", "CUR", { hint: "Part nourriture du CA net (famille « food » du rapport de caisse)." }),
    L("beverage_sales", "Ventes boissons", "ventes", "CUR", { hint: "Part boissons du CA net (vins, alcools, softs, café)." }),
    L("delivery_sales", "Ventes en livraison (plateformes)", "ventes", "CUR", { hint: "CA net réalisé via les plateformes de livraison (Foodpanda, Keeta, Deliveroo, Talabat, Uber Eats…), AVANT commission." }),

    // ── Cascade ──
    L("marge_brute", "Marge après matières", "cascade", "CUR", { total: true, formula: "ca - food_cost" }),
    L("prime_cost", "Prime cost (matières + personnel)", "cascade", "CUR", { formula: "food_cost + payroll" }),
    L("marge_personnel", "Marge après personnel", "cascade", "CUR", { total: true, formula: "marge_brute - payroll" }),
    L("marge_avant_loyer", "Résultat avant loyer", "cascade", "CUR", { total: true, formula: "marge_personnel - coalesce(delivery_fees, 0) - coalesce(payment_fees, 0) - coalesce(energy, 0) - coalesce(marketing, 0) - coalesce(other_opex, 0)" }),
    L("ebitda", "Résultat d'exploitation", "cascade", "CUR", { total: true, formula: "present(rent) ? marge_avant_loyer - rent : null" }),

    // ── Coûts ──
    L("food_cost", "Matières consommées (nourriture + boissons)", "couts", "CUR", { core: true, hint: "Coût des matières du mois : achats nourriture et boissons, corrigés de la variation de stock si un inventaire existe. À défaut d'inventaire, les achats du mois." }),
    L("beverage_cost", "dont boissons", "couts", "CUR", { hint: "Part boissons du coût matières (achats vins, alcools, softs, café)." }),
    L("payroll", "Personnel (salaires, charges, extras)", "couts", "CUR", { hint: "Coût total du personnel du mois : salaires bruts, charges patronales (MPF à Hong Kong), extras, avantages, logement. Hors rémunération exceptionnelle du dirigeant." }),
    L("delivery_fees", "Commissions des plateformes de livraison", "couts", "CUR", { hint: "Commissions et frais retenus par les plateformes de livraison sur le mois (relevés de reversement)." }),
    L("payment_fees", "Frais de paiement", "couts", "CUR", { hint: "Commissions cartes et paiements mobiles (terminal, Octopus, AlipayHK, WeChat Pay, Apple Pay…)." }),
    L("energy", "Énergie & fluides", "couts", "CUR", { hint: "Électricité, gaz, eau." }),
    L("marketing", "Marketing & communication", "couts", "CUR", { hint: "Publicité, réseaux sociaux, relations presse, plateformes de réservation." }),
    L("other_opex", "Autres charges d'exploitation", "couts", "CUR", { hint: "Entretien et réparations, nettoyage, consommables, assurances, licences, honoraires, logiciels, linge, déchets." }),
    L("rent", "Loyer & charges d'occupation", "couts", "CUR", { hint: "Loyer, charges, management fee, taxes foncières (rates). Y compris la part variable sur le CA si le bail en prévoit une. 0 si l'établissement est propriétaire de ses murs." }),

    // ── Ratios ──
    L("food_cost_rate", "Ratio matières (food cost)", "ratios", "%", { formula: "food_cost / ca * 100" }),
    L("kitchen_cost_rate", "Ratio matières cuisine", "ratios", "%", { formula: "(food_cost - beverage_cost) / food_sales * 100" }),
    L("beverage_cost_rate", "Ratio matières boissons", "ratios", "%", { formula: "beverage_cost / beverage_sales * 100" }),
    L("payroll_rate", "Ratio personnel", "ratios", "%", { formula: "payroll / ca * 100" }),
    L("prime_cost_rate", "Prime cost / CA", "ratios", "%", { formula: "prime_cost / ca * 100" }),
    L("rent_rate", "Loyer / CA (taux d'effort)", "ratios", "%", { formula: "rent / ca * 100" }),
    L("taux_marge_brute", "Taux de marge après matières", "ratios", "%", { formula: "marge_brute / ca * 100" }),
    L("marge_ebitda", "Résultat d'exploitation / CA", "ratios", "%", { formula: "ebitda / ca * 100" }),
    L("beverage_share", "Part des boissons dans le CA", "ratios", "%", { formula: "beverage_sales / ca * 100" }),
    L("delivery_share", "Part de la livraison dans le CA", "ratios", "%", { formula: "delivery_sales / ca * 100" }),
    L("delivery_fee_rate", "Commission moyenne des plateformes", "ratios", "%", { formula: "delivery_fees / delivery_sales * 100" }),
    L("delivery_margin", "Marge de la livraison après matières et commissions", "ratios", "CUR", { formula: "delivery_sales * (1 - food_cost / ca) - delivery_fees" }),
    L("discount_rate", "Remises & offerts / ventes brutes", "ratios", "%", { formula: "sum(discounts, comps) / gross_sales * 100" }),

    // ── Salle & activité ──
    L("covers", "Couverts servis", "activite", "", { core: true, hint: "Nombre de couverts servis sur place dans le mois (rapport de caisse)." }),
    L("open_days", "Jours d'ouverture", "activite", "", { hint: "Nombre de jours d'ouverture au public dans le mois." }),
    L("seats", "Places assises", "activite", "", { hint: "Capacité de la salle (et de la terrasse si elle est exploitée)." }),
    L("service_hours", "Heures de service", "activite", "", { hint: "Heures d'ouverture au public cumulées sur le mois (ex. 2 services de 3 h × 26 jours = 156)." }),
    L("labor_hours", "Heures travaillées", "activite", "", { hint: "Heures travaillées par l'équipe sur le mois (planning ou paie)." }),
    L("headcount", "Effectif (équivalent temps plein)", "activite", "", { hint: "Nombre de salariés en équivalent temps plein." }),
    L("ticket_moyen", "Ticket moyen (sur place)", "activite", "CUR", { formula: "(ca - coalesce(delivery_sales, 0)) / covers" }),
    L("covers_per_day", "Couverts par jour", "activite", "", { formula: "covers / open_days" }),
    L("ca_par_jour", "CA moyen par jour", "activite", "CUR", { formula: "ca / open_days" }),
    L("seat_turnover", "Rotation des places (couverts par place et par jour)", "activite", "x", { formula: "covers / (seats * open_days)" }),
    L("revpash", "CA par place et par heure de service", "activite", "CUR", { formula: "(ca - coalesce(delivery_sales, 0)) / (seats * service_hours)" }),
    L("marge_par_couvert", "Marge après matières par couvert", "activite", "CUR", { formula: "marge_brute / covers" }),
    L("food_cost_per_cover", "Matières par couvert", "activite", "CUR", { formula: "food_cost / covers" }),
    L("payroll_per_cover", "Personnel par couvert", "activite", "CUR", { formula: "payroll / covers" }),
    L("ca_par_heure", "CA par heure travaillée", "activite", "CUR", { formula: "ca / labor_hours" }),
    L("ca_par_employe", "CA par salarié", "activite", "CUR", { formula: "ca / headcount" }),

    // ── Point mort ── (personnel traité comme fixe à l'échelle du mois : hypothèse prudente)
    L("variable_costs", "Coûts variables (matières, commissions, frais de paiement)", "point_mort", "CUR", { formula: "food_cost + coalesce(delivery_fees, 0) + coalesce(payment_fees, 0)" }),
    L("fixed_costs", "Charges fixes (personnel, loyer, énergie, autres)", "point_mort", "CUR", { formula: "payroll + rent + coalesce(energy, 0) + coalesce(marketing, 0) + coalesce(other_opex, 0)" }),
    L("breakeven_ca", "Point mort (CA à atteindre)", "point_mort", "CUR", { formula: "variable_costs < ca ? fixed_costs / (1 - variable_costs / ca) : null" }),
    L("breakeven_covers_day", "Point mort en couverts par jour", "point_mort", "", { formula: "breakeven_ca / ca * covers / open_days" }),
    L("safety_margin", "Marge de sécurité vs point mort", "point_mort", "%", { formula: "(ca - breakeven_ca) / ca * 100" }),

    // ── Hôtellerie (si l'établissement a des chambres) ──
    L("rooms", "Chambres", "hotel", ""),
    L("room_nights", "Nuitées vendues", "hotel", ""),
    L("room_revenue", "CA hébergement", "hotel", "CUR"),
    L("occupancy", "Taux d'occupation", "hotel", "%", { formula: "room_nights / (rooms * open_days) * 100" }),
    L("adr", "Prix moyen (ADR)", "hotel", "CUR", { formula: "room_revenue / room_nights" }),
    L("revpar", "RevPAR", "hotel", "CUR", { formula: "room_revenue / (rooms * open_days)" }),

    // ── Trésorerie ──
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
    { id: "food_le_ca", label: "Les matières dépassent le CA : à vérifier.", severity: "warn", expr: "!present(food_cost) || !present(ca) || food_cost <= ca" },
    { id: "opex_positive", label: "Une charge est négative : à vérifier.", severity: "warn", expr: "(!present(payroll) || payroll >= 0) && (!present(rent) || rent >= 0) && (!present(energy) || energy >= 0) && (!present(other_opex) || other_opex >= 0)" },
    { id: "prime_cost_plausible", label: "Matières + personnel dépassent le CA : à vérifier (mois incomplet, achats groupés, CA partiel ?).", severity: "warn", expr: "!present(prime_cost_rate) || prime_cost_rate <= 100" },
    { id: "food_cost_plausible", label: "Ratio matières sous 15 % : des achats manquent probablement.", severity: "warn", expr: "!present(food_cost_rate) || food_cost_rate >= 15" },
    { id: "exploitation_connue", label: "Aucun frais d'exploitation lu (énergie, autres charges) : le résultat avant loyer est surévalué.", severity: "warn", expr: "!present(marge_avant_loyer) || present(energy) || present(other_opex)" },
    { id: "mix_le_ca", label: "Nourriture + boissons dépassent le CA net : à vérifier.", severity: "warn", expr: "!present(food_sales) || !present(beverage_sales) || !present(ca) || food_sales + beverage_sales <= ca * 1.02" },
    { id: "delivery_le_ca", label: "Les ventes en livraison dépassent le CA net : à vérifier.", severity: "warn", expr: "!present(delivery_sales) || !present(ca) || delivery_sales <= ca" },
    { id: "occupancy_max", label: "Taux d'occupation > 100 % : incohérent.", severity: "warn", expr: "!present(occupancy) || occupancy <= 100" },
  ],
  documents: [
    "Rapports de caisse du mois (Z de clôture ou export de la caisse : ventes, couverts, familles, remises)",
    "Relevés bancaires du mois (tous les comptes)",
    "Factures fournisseurs matières (nourriture et boissons)",
    "Paie du mois (journal de paie ou récapitulatif, MPF compris)",
    "Relevés des plateformes de livraison (ventes, commissions, reversements)",
    "Relevés du terminal de paiement (cartes, paiements mobiles)",
    "Bail et dernier avis de loyer (loyer, charges, part variable)",
    "Factures d'énergie et autres charges récurrentes",
    "Inventaire de fin de mois (s'il existe)",
    "État des nuitées (si l'établissement a des chambres)",
  ],
  expected_breakdowns: [
    { key: "daily_sales", label: "Ventes par jour" },
    { key: "sales_by_service", label: "Ventes par service (midi, soir)" },
    { key: "sales_by_category", label: "Ventes par famille (entrées, plats, desserts, boissons)" },
    { key: "top_products", label: "Meilleures ventes de la carte" },
    { key: "sales_by_channel", label: "Ventes par canal (sur place, à emporter, livraison)" },
    { key: "payments_by_method", label: "Encaissements par moyen de paiement" },
    { key: "purchases_by_supplier", label: "Achats par fournisseur" },
  ],
  dashboard: {
    guidelines: "Rapport de pilotage d'un restaurant. Le résultat d'exploitation et le prime cost (matières + personnel) d'abord ; le CA et les couverts ne sont que des repères de volume. Juge le remplissage contre le point mort de l'établissement (couverts par jour), jamais contre une norme externe. Toujours une lecture trésorerie.",
    pages: [
      { title: "Le mois", must: ["ebitda", "prime_cost_rate", "covers_per_day", "ca", "cash_end"], ideas: "Cascade du CA au résultat d'exploitation, où part chaque 100 de CA, pourquoi le résultat a bougé." },
      { title: "Salle & ventes", must: ["covers", "ticket_moyen", "ca_par_jour"], ideas: "Ventes par jour et par service, familles de la carte, mix boissons, canaux (sur place, à emporter, livraison)." },
      { title: "Coûts & marges", must: ["food_cost_rate", "payroll_rate", "rent_rate", "breakeven_covers_day"], ideas: "Ratios dans le temps, coûts par couvert, livraison après commissions, point mort." },
      { title: "Trésorerie", must: ["cash_end"], ideas: "Projection à 13 semaines, échéances fixes à venir." },
    ],
  },
};

export type RestaurantCatalog = typeof RESTAURANT_CATALOG;
