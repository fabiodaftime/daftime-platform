// Tri des absences (doctrine H7) : d'où DOIT venir chaque concept, pour ne plus confondre
// « bug » et « manque de paramétrage ».
//   export      = présent dans un export standard → si absent = BUG (données/parsing) → bloque.
//   onboarding  = jamais dans un export (coût de revient réel, grilles 3PL, fees…) → paramétrage shop.
//   client      = obtenable mais pas dans les fichiers fournis → demande client nommée.
//   history     = nécessite plusieurs périodes (cohortes/tendances).
//   derived     = calculé par formule → un manque n'est PAS un bug (dépend d'inputs manquants).

export type ConceptSource = "export" | "onboarding" | "client" | "history" | "derived";
export type GapStatus = "missing_bug" | "missing_param" | "missing_obtainable" | "needs_history" | "derived";

interface ConceptMeta { source: ConceptSource; ask?: string }

// Classification des concepts e-commerce actuels (extensible / futur `doctrine.config`).
const MAP: Record<string, ConceptMeta> = {
  // Structurellement hors-export → onboarding
  cogs: { source: "onboarding", ask: "export Shopify Analytics « Cost of goods sold by order » (si tes coûts par article sont renseignés dans Shopify), sinon coûts de revient par SKU dans Paramètres shop" },
  // Trésorerie : un relevé sans colonne de solde (ex. Pennylane) ne suffit pas → solde de référence.
  cash_end: { source: "client", ask: "un solde bancaire de référence par compte (Paramètres shop → Trésorerie), ou un relevé avec colonne de solde — les mois sont ensuite reconstitués automatiquement" },
  cash_start: { source: "client" },
  ads_total: { source: "export", ask: "relevé bancaire du mois (Pennylane…) ou export MENSUEL des plateformes pub (Meta/Google/TikTok/Snap) — une capture d'un cumul multi-mois ne permet pas d'isoler le mois" },
  ca: { source: "export", ask: "export Shopify Analytics « Total sales over time » (ou « Net sales by order ») couvrant le mois" },
  orders: { source: "export", ask: "export Shopify Analytics « Total sales over time » couvrant le mois" },
  // Dérivés (calculés par formule) — un manque = conséquence d'un input absent, pas un bug
  marge_brute: { source: "derived" }, taux_marge_brute: { source: "derived" },
  ebitda: { source: "derived" }, marge_ebitda: { source: "derived" },
  resultat_net: { source: "derived" }, marge_nette: { source: "derived" },
  total_opex: { source: "derived" }, financial_result: { source: "derived" },
  cash_variation: { source: "derived" }, refund_rate: { source: "derived" },
  aov: { source: "derived" }, units_per_order: { source: "derived" },
  new_customer_share: { source: "derived" }, repeat_rate: { source: "derived" },
  purchase_frequency: { source: "derived" }, cpa_order: { source: "derived" },
  payback_cac: { source: "derived" }, conversion_rate: { source: "derived" },
  add_to_cart_rate: { source: "derived" }, psp_fee_rate: { source: "derived" },
  roas: { source: "derived" }, cac: { source: "derived" },
};

// Restauration : seul le CA manquant bloque (pas de rapport sans rapport de caisse). Matières, couverts et
// trésorerie se DEMANDENT au client, avec la pièce nommée — ils ne signalent pas un défaut de lecture.
const RESTO: Record<string, ConceptMeta> = {
  ca: { source: "export", ask: "rapport de caisse du mois (Z de clôture mensuel ou export de la caisse : ventes hors taxes, remises, couverts)" },
  food_cost: { source: "client", ask: "factures fournisseurs matières du mois (nourriture et boissons), ou relevés bancaires du mois pour reconstituer les achats ; inventaire de fin de mois s'il existe" },
  covers: { source: "client", ask: "nombre de couverts du mois (rapport de caisse ou logiciel de réservation)" },
  payroll: { source: "client", ask: "journal de paie ou récapitulatif des salaires du mois (charges et MPF compris)" },
  rent: { source: "client", ask: "bail ou dernier avis de loyer (loyer, charges, part variable sur le CA)" },
  cash_end: { source: "client", ask: "relevés bancaires du mois avec le solde de fin de mois, pour chaque compte" },
  cash_start: { source: "client" },
};
// Hôtellerie : seul le CA manquant bloque (pas de rapport sans le rapport de gestion du logiciel hôtelier, ou la connexion).
// Hébergement, nuitées, commissions, personnel, loyer et trésorerie se DEMANDENT au client, pièce nommée : leur absence
// ne signale pas un défaut de lecture et ne bloque pas le mois.
const HOTEL: Record<string, ConceptMeta> = {
  ca: { source: "export", ask: "rapport de gestion du logiciel hôtelier du mois (CA hébergement et autres revenus hors taxes), ou connexion du logiciel hôtelier" },
  room_revenue: { source: "client", ask: "rapport de gestion du logiciel hôtelier du mois (room revenue, nuitées, occupation)" },
  room_nights: { source: "client", ask: "rapport de gestion du logiciel hôtelier du mois (nuitées vendues, chambres disponibles)" },
  available_room_nights: { source: "client", ask: "nombre de chambres ouvertes à la vente sur le mois (chambres hors service déduites)" },
  rooms: { source: "onboarding", ask: "nombre de chambres de l'établissement" },
  distribution_fees: { source: "client", ask: "factures ou relevés des plateformes de réservation du mois (Booking, Expedia, agences : commissions)" },
  food_cost: { source: "client", ask: "factures fournisseurs de la restauration du mois (nourriture et boissons), inventaire de fin de mois s'il existe" },
  payroll: { source: "client", ask: "journal de paie ou récapitulatif des salaires du mois (charges, extras et sous-traitance du ménage compris)" },
  rent: { source: "client", ask: "bail, contrat de gestion ou dernier avis de loyer ou de redevance (0 si l'hôtel est propriétaire et géré en direct)" },
  pms_payments: { source: "client", ask: "rapport des paiements du logiciel hôtelier du mois" },
  cash_end: { source: "client", ask: "relevés bancaires du mois avec le solde de fin de mois, pour chaque compte" },
  cash_start: { source: "client" },
};
const BY_SECTOR: Record<string, Record<string, ConceptMeta>> = { restaurant: RESTO, restauration: RESTO, hotel: HOTEL, hotellerie: HOTEL };

const STATUS: Record<ConceptSource, GapStatus> = {
  export: "missing_bug", onboarding: "missing_param", client: "missing_obtainable",
  history: "needs_history", derived: "derived",
};

// Défaut = "export" : un concept inconnu est censé être dans un export → bug s'il manque (prudent).
// `activity` (slug du secteur) : les pièces à demander ne sont pas les mêmes pour un restaurant et un shop.
export function classifyGap(id: string, activity?: string): { statut: GapStatus; source: ConceptSource; ask?: string } {
  const m = BY_SECTOR[activity ?? ""]?.[id] ?? MAP[id] ?? { source: "export" as ConceptSource };
  return { statut: STATUS[m.source], source: m.source, ask: m.ask };
}
