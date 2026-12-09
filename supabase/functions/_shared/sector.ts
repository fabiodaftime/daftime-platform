// PROFIL SECTORIEL — module PUR. Le moteur a été écrit pour l'e-commerce ; ce module porte ce qui change
// d'un secteur à l'autre dans la RÉDACTION (doctrine injectée dans les prompts, vocabulaire, jargon à traduire).
// Les CALCULS restent dans le catalogue du secteur (activity_types.config) et dans les modules du livrable
// (reportPlan / monthPoints / marginBridge pour l'e-commerce ; restaurant.ts pour la restauration ; l'hôtellerie n'a
// pas encore de module à elle : pont d'écarts et 3 points passent par le chemin commun).
//
// Sources de vérité : docs/Doctrine_Pilotage_Econamy_Daftime.md (e-commerce),
// docs/Doctrine_Pilotage_Restauration_Daftime.md (restauration) et docs/Doctrine_Pilotage_Hotellerie_Daftime.md (hôtellerie).

import { effectiveBench } from "./benchmarks.ts";

export type Sector = "ecommerce" | "restaurant" | "hotel" | "generic";

export function sectorOf(slug?: string | null): Sector {
  const s = (slug ?? "").toLowerCase();
  if (s === "restaurant" || s === "restauration") return "restaurant";
  if (s === "hotel" || s === "hotellerie") return "hotel";
  if (s.startsWith("ecommerce")) return "ecommerce";
  return "generic";
}

const DOCTRINE_ECOM = `DOCTRINE DAFTIME (prime sur tes habitudes d'analyste) :
- Cascade CM1 → CM2 → CM3 au cœur (CM1 = CA − marchandises ; CM2 = CM1 − logistique − frais de paiement ; CM3 = CM2 − pub). Ne raisonne pas en « marge brute / EBITDA » quand la cascade est fournie.
- Marge d'abord : le CA n'est jamais l'axe de jugement ; toute conclusion part de la marge réelle.
- La pub se juge contre le POINT MORT DU SHOP (breakeven_roas = 1 / CM2, fourni), jamais contre une norme externe (« ROAS de 3 », « conversion de 2 % »…).
- Ordre de raisonnement : (1) le shop gagne-t-il et où ? (2) l'acquisition est-elle rentable ? (3) vitesse de croissance ? (4) quoi regarder ce mois-ci ? — jamais la croissance avant (1) et (2).
- Double lecture : engagement (« je gagne de l'argent ? ») ET trésorerie (« je tiens ? »).
- Ton : tutoiement, langage e-commerce ; jargon comptable proscrit (pas de BFR, DSO, DIO, DPO, CCC) ; distingue fait / hypothèse / recommandation.`;

// Repère prime cost : celui de benchmarks.ts (un seul endroit, audit C35).
const PC = effectiveBench("prime_cost_rate", "restaurant") ?? { good: 60, warn: 65 };
const DOCTRINE_RESTO = `DOCTRINE DAFTIME — RESTAURATION (prime sur tes habitudes d'analyste) :
- Cascade au cœur : CA net → marge après matières → marge après personnel → résultat avant loyer → résultat d'exploitation. Matières + personnel = PRIME COST : c'est LE chiffre que le restaurateur pilote (repère : ${PC.good} à ${PC.warn} % du CA au plus).
- Résultat d'abord : une salle pleine ne prouve rien. Le CA et les couverts sont des repères de volume, jamais l'axe de jugement ; toute conclusion part de ce qu'il reste après matières, personnel et loyer.
- Le remplissage se juge contre le POINT MORT DE L'ÉTABLISSEMENT (couverts par jour à servir pour couvrir les charges fixes, fourni), jamais contre une norme externe.
- Ordre de raisonnement : (1) le restaurant gagne-t-il de l'argent, et où part le CA ? (2) matières et personnel sont-ils tenus ? (3) le remplissage couvre-t-il les charges fixes ? (4) quoi regarder ce mois-ci ? — jamais le volume avant (1) et (2).
- Double lecture : engagement (« je gagne de l'argent ? ») ET trésorerie (« je tiens ? », échéances à venir : loyer, salaires, fournisseurs, impôts).
- Les repères (ratio matières, personnel, loyer) posent une question, ils ne rendent pas un verdict : ils dépendent du concept, de la ville et du bail.
- Ton : tutoiement, langage de restaurateur (couverts, ticket moyen, service, carte, matières, offerts, plateformes de livraison) ; jargon comptable proscrit (pas d'EBITDA, de BFR, de COGS, d'OPEX : dis « résultat d'exploitation », « matières », « charges ») ; distingue fait / hypothèse / recommandation.`;

const DOCTRINE_HOTEL = `DOCTRINE DAFTIME — HÔTELLERIE (prime sur tes habitudes d'analyste) :
- Cascade au cœur : CA net → marge après coûts directs (commissions de distribution, matières de la restauration) → marge après personnel → GOP (résultat brut d'exploitation) → résultat d'exploitation (après loyer, redevances et management fee).
- Résultat d'abord : un hôtel plein ne prouve rien. L'occupation et le CA sont des repères de volume, jamais l'axe de jugement ; toute conclusion part du GOP et de ce qu'il reste après le loyer.
- Le RevPAR se lit avec ses deux moteurs, l'occupation et le prix moyen (ADR) : remplir en bradant les prix, ou tenir les prix en laissant des chambres vides, se voit là. Les commissions des plateformes de réservation se lisent contre le CA hébergement.
- Ordre de raisonnement : (1) l'hôtel gagne-t-il de l'argent, et où part le CA ? (2) commissions et personnel sont-ils tenus ? (3) occupation et prix moyen : d'où vient le RevPAR ? (4) quoi regarder ce mois-ci ? — jamais le volume avant (1) et (2).
- Double lecture : engagement (« je gagne de l'argent ? ») ET trésorerie (« je tiens ? ») ; les encaissements et les acomptes reçus ne sont pas du CA (un acompte paie souvent un séjour à venir).
- Les repères (occupation, commissions, personnel) posent une question, ils ne rendent pas un verdict : ils dépendent de la ville, de la saison et de la catégorie de l'hôtel.
- Ton : tutoiement, langage d'hôtelier (nuitées, occupation, prix moyen, RevPAR, GOP, canaux de réservation, direct, OTA) ; jargon comptable proscrit (pas d'EBITDA, de BFR, d'OPEX : dis « résultat d'exploitation », « charges ») ; distingue fait / hypothèse / recommandation.`;

const DOCTRINE_GENERIC = `DOCTRINE DAFTIME (prime sur tes habitudes d'analyste) :
- Marge d'abord : le CA n'est jamais l'axe de jugement ; toute conclusion part de la marge réelle.
- Double lecture : engagement (« je gagne de l'argent ? ») ET trésorerie (« je tiens ? »).
- Les repères posent une question, ils ne rendent pas un verdict : aucun chiffre n'est bon ou mauvais dans l'absolu.
- Ton : tutoiement ; jargon comptable proscrit (pas de BFR, DSO, DIO, DPO, CCC) ; distingue fait / hypothèse / recommandation.`;

/** Doctrine injectée dans les prompts de rédaction, selon le secteur du dossier. */
export function doctrineFor(sector: Sector): string {
  return sector === "restaurant" ? DOCTRINE_RESTO : sector === "hotel" ? DOCTRINE_HOTEL : sector === "ecommerce" ? DOCTRINE_ECOM : DOCTRINE_GENERIC;
}

export interface Voice {
  advisor: string;     // « conseiller e-commerce » — rôle donné au modèle qui reformule
  report: string;      // « rapport mensuel e-commerce »
  business: string;    // « shop » / « restaurant » / « entreprise »
  keep: string;        // vocabulaire à conserver tel quel dans les reformulations
  defaults: string;    // ce que le rapport contient déjà par défaut (prompt d'adaptation au dossier)
}
const VOICES: Record<Sector, Voice> = {
  ecommerce: {
    advisor: "conseiller e-commerce", report: "rapport mensuel e-commerce", business: "shop",
    keep: "MER reste MER, jamais « ROAS » ; CM1/CM2/CM3 restent tels quels",
    defaults: "3 points du mois, cascade CA → CM1 → CM2 → CM3, pont d'écarts, pub vs point mort, nouveaux vs récurrents, produits, retours, pays, trésorerie à 13 semaines",
  },
  restaurant: {
    advisor: "directeur financier spécialisé en restauration", report: "rapport mensuel de restaurant", business: "restaurant",
    keep: "« prime cost » reste « prime cost » ; « couverts », « ticket moyen », « point mort », « matières » restent tels quels ; jamais « EBITDA » (dis « résultat d'exploitation »)",
    defaults: "3 points du mois, cascade CA → après matières → après personnel → avant loyer → résultat d'exploitation, pont d'écarts, prime cost, point mort en couverts par jour, salle et ticket moyen, livraison, trésorerie à 13 semaines et échéances fixes",
  },
  hotel: {
    advisor: "directeur financier spécialisé en hôtellerie", report: "rapport mensuel d'hôtel", business: "hôtel",
    keep: "« RevPAR », « ADR », « GOP », « nuitées », « taux d'occupation » restent tels quels ; jamais « EBITDA » (dis « résultat d'exploitation »)",
    defaults: "3 points du mois, cascade CA → après coûts directs → après personnel → GOP → résultat d'exploitation, occupation, prix moyen et RevPAR, commissions de distribution, encaissements, trésorerie à 13 semaines et échéances fixes",
  },
  generic: {
    advisor: "conseiller financier", report: "rapport mensuel", business: "entreprise",
    keep: "garde les termes du fait d'origine", defaults: "3 points du mois, cascade du résultat, trésorerie",
  },
};
export const voiceFor = (sector: Sector): Voice => VOICES[sector];

// Filet anti-jargon appliqué à tout texte du livrable (titres, callouts, points) — l'IA l'oublie parfois.
const JARGON_ALL: [RegExp, string][] = [
  [/\bBFR\b/g, "argent immobilisé"], [/\bDSO\b/g, "délai d'encaissement"], [/\bDPO\b/g, "délai de paiement fournisseurs"],
  [/\bDIO\b/g, "jours de stock"], [/\bCCC\b/g, "cycle de cash"],
];
const JARGON_RESTO: [RegExp, string][] = [
  [/\bEBITDA\b/g, "résultat d'exploitation"], [/\bCOGS\b/g, "matières"], [/\bOPEX\b/gi, "charges"],
];
const JARGON_HOTEL: [RegExp, string][] = [
  [/\bEBITDA\b/g, "résultat d'exploitation"], [/\bOPEX\b/gi, "charges"],
];
export function dejargonFor(sector: Sector): (s?: string) => string | undefined {
  const rules = sector === "restaurant" ? [...JARGON_ALL, ...JARGON_RESTO] : sector === "hotel" ? [...JARGON_ALL, ...JARGON_HOTEL] : JARGON_ALL;
  return (s) => (s ? rules.reduce((t, [re, rep]) => t.replace(re, rep), s) : s);
}
