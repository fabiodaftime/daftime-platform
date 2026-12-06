// Checklist « documents à demander » par activité : AIDE-MÉMOIRE CLOSER (interne), plus précise
// que la liste indicative montrée au client. Utilisée dans le cockpit + copiable pour envoi.
export type DocItem = { t: string; req?: boolean; note?: string };
export type DocGroup = { cat: string; items: DocItem[] };
export type ActivityChecklist = { label: string; docs: DocGroup[]; params?: string[] };

export const DOC_CHECKLIST: Record<string, ActivityChecklist> = {
  ecommerce: {
    label: 'E-commerce',
    docs: [
      { cat: 'Ventes Shopify (Analytics / Rapports)', items: [
        { t: 'Ventes nettes par commande', req: true, note: 'export « Net sales by order » : CA net, commandes, remboursements, produits' },
        { t: 'Nouveaux vs clients existants', req: true, note: 'export « New vs returning customers », clé pour le CAC nouveau client' },
        { t: 'Sessions par pays + taux de conversion', note: '« Sessions by location », « Conversion rate »' },
        { t: 'Export Produits avec « Cost per item »', note: 'récupère le coût produit par SKU si la colonne est remplie' },
      ] },
      { cat: 'Paiements PSP (Stripe / Shopify Payments / PayPal)', items: [
        { t: 'Relevé des frais', req: true, note: '« All fees » / « Balance summary » : frais réels (3 à 5 % du CA)' },
        { t: 'Paiements par méthode / passerelle', note: '« Net payments by gateway/method » (+ par pays)' },
        { t: 'Historique des versements (payouts)', note: 'délais réels, clé pour la trésorerie' },
      ] },
      { cat: 'Banque', items: [
        { t: 'Relevé(s) bancaire(s) du mois', req: true, note: 'tous les comptes, toutes les devises' },
      ] },
      { cat: 'Publicité (si le shop fait de la pub)', items: [
        { t: 'Export du gestionnaire de pubs', req: true, note: 'Meta / Google / TikTok : dépense par campagne (+ CA attribué)' },
        { t: 'Compta si dispo', note: 'compte de résultat / bilan, factures fournisseurs, TVA' },
      ] },
    ],
    params: [
      'Coût de revient par SKU (produit + packaging + transport amont + douane)',
      'Grille logistique : expédition + pick&pack (3PL) par commande',
      'Coûts d\'acquisition hors-pub : fees agence, créa, outils, influence',
      'Délais fournisseurs & échéances TVA',
      'Niveaux de stock + délais de réappro',
      'Profil du shop : modèle, réachat/one-shot, objectif n°1',
    ],
  },
  coach: { label: 'Coach / Formation', docs: [{ cat: 'Base', items: [
    { t: 'Export des paiements (Stripe / Whop / plateforme)', req: true },
    { t: 'Relevés de TOUS les comptes du mois (chaque devise)', req: true },
    { t: 'Dashboard publicitaire (Meta / Google / TikTok)', req: true },
    { t: 'Factures émises & factures des intervenants' },
    { t: 'Liste sessions & participants (si présentiel)' },
  ] }] },
  saas: { label: 'SaaS & Tech', docs: [{ cat: 'Base', items: [
    { t: 'Export MRR / abonnements (Stripe, billing)', req: true },
    { t: 'Relevé bancaire du mois', req: true },
    { t: 'Factures d\'infrastructure (hosting)' },
    { t: 'Factures Sales & Marketing' }, { t: 'Rapport clients / churn' },
  ] }] },
  agence_media: { label: 'Agence & Médias', docs: [{ cat: 'Base', items: [
    { t: 'Relevé bancaire du mois', req: true },
    { t: 'Factures émises (honoraires + média)', req: true },
    { t: 'Relevé des achats média' }, { t: 'Factures freelances / sous-traitance' }, { t: 'Suivi du temps / projets' },
  ] }] },
  services: { label: 'Services / Conseil', docs: [{ cat: 'Base', items: [
    { t: 'Relevé bancaire du mois', req: true },
    { t: 'Factures émises (honoraires)', req: true },
    { t: 'Suivi du temps / jours facturés' }, { t: 'Factures de sous-traitance' }, { t: 'Justificatifs de dépenses' },
  ] }] },
  // Restauration — secteur prioritaire. Doctrine : docs/Doctrine_Pilotage_Restauration_Daftime.md.
  restaurant: {
    label: 'Restauration',
    docs: [
      { cat: 'Ventes et caisse', items: [
        { t: 'Rapport de caisse du mois', req: true, note: 'Z de clôture mensuel ou export de la caisse : ventes hors taxes, remises, offerts, service charge, couverts' },
        { t: 'Ventes par famille et par article', note: 'entrées, plats, desserts, vins, cocktails, softs, pour le mix et les meilleures ventes' },
        { t: 'Ventes par jour et par service', note: 'midi / soir, pour lire les jours creux et le remplissage' },
        { t: 'Relevés des plateformes de livraison', req: true, note: 'si le restaurant livre : ventes, commissions et reversements (Foodpanda, Keeta, Deliveroo, Talabat, Uber Eats…)' },
      ] },
      { cat: 'Banque et encaissements', items: [
        { t: 'Relevés bancaires du mois', req: true, note: 'tous les comptes, toutes les devises, avec le solde ; idéalement les 3 derniers mois pour la trésorerie à 13 semaines' },
        { t: 'Relevés du terminal de paiement', note: 'cartes et paiements mobiles : montants versés et frais retenus' },
      ] },
      { cat: 'Matières', items: [
        { t: 'Factures fournisseurs matières', req: true, note: 'nourriture et boissons du mois, ou le grand livre fournisseurs' },
        { t: 'Inventaire de fin de mois', note: "s'il existe : sans inventaire, le ratio matières est calculé sur les achats du mois" },
      ] },
      { cat: 'Personnel', items: [
        { t: 'Journal de paie ou récapitulatif des salaires', req: true, note: 'salaires, charges patronales (MPF à Hong Kong), extras, logement' },
        { t: 'Planning ou heures travaillées', note: 'pour le CA par heure travaillée' },
      ] },
      { cat: 'Loyer et charges', items: [
        { t: 'Bail et dernier avis de loyer', req: true, note: 'loyer, charges, management fee, taxes foncières, part variable sur le CA, date de fin et de révision' },
        { t: "Factures d'énergie et charges récurrentes", note: 'électricité, gaz, eau, entretien, assurances, licences, logiciels' },
        { t: "Échéanciers d'emprunt et de crédit-bail", note: 'pour les échéances fixes à venir' },
      ] },
    ],
    params: [
      'Nombre de places assises (salle et terrasse)',
      "Jours d'ouverture par semaine et heures de service (midi, soir)",
      'Effectif en équivalent temps plein',
      'Le service charge reste-t-il au restaurant ou est-il reversé à l\'équipe ?',
      'Concept et positionnement (bistrot, gastronomique, bar, vente à emporter), pour lire les repères',
      'Fermetures prévues, saisonnalité, événements privés',
      'Échéances à venir connues : révision du loyer, travaux, gros achats, impôts',
    ],
  },
  immo_agence: { label: 'Immobilier (agence)', docs: [{ cat: 'Base', items: [
    { t: 'Relevé bancaire du mois', req: true },
    { t: 'Honoraires / commissions encaissés', req: true },
    { t: 'Liste des transactions & mandats signés' }, { t: 'Rétrocessions agents' }, { t: 'Factures de charges (marketing, loyer)' },
  ] }] },
  holding: { label: 'Holding / Groupe', docs: [{ cat: 'Base', items: [
    { t: 'Relevés bancaires (holding & filiales)', req: true },
    { t: 'Remontées des filiales (dividendes)', req: true },
    { t: 'Conventions / management fees' }, { t: 'Tableau de la dette (échéancier)' }, { t: 'États financiers des filiales' },
  ] }] },
  startup: { label: 'Startup', docs: [{ cat: 'Base', items: [
    { t: 'Relevé bancaire du mois', req: true },
    { t: 'Suivi de trésorerie / burn', req: true },
    { t: 'Export des revenus (si applicable)' }, { t: 'Effectifs & dépenses' }, { t: 'Métriques produit (utilisateurs, MRR)' },
  ] }] },
};

// Version texte (pour copier-coller à envoyer au client).
export function checklistToText(slug: string): string {
  const c = DOC_CHECKLIST[slug];
  if (!c) return '';
  const lines: string[] = [`Documents à nous transmettre (${c.label})`, ''];
  for (const g of c.docs) {
    lines.push(g.cat);
    for (const it of g.items) lines.push(`  ${it.req ? '•' : '◦'} ${it.t}${it.note ? ` : ${it.note}` : ''}`);
    lines.push('');
  }
  if (c.params?.length) {
    lines.push('À définir ensemble (une fois, pas des documents) :');
    for (const p of c.params) lines.push(`  - ${p}`);
  }
  return lines.join('\n').trim();
}
