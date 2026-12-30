// Profil pays et devise du DOSSIER — module PUR (audit de production du 7 déc. 2026, chantier P7, constat C21).
//
// Devise de reporting : colonne clients.currency. Depuis le 8 déc. 2026 elle n'a plus de valeur par défaut (l'euro
// était posé sans que personne le choisisse) : elle est choisie à la création du dossier, et un dossier d'essai dont
// la ville ne dit rien de sûr reste sans devise jusqu'à ce que l'équipe la renseigne (alerte dans le cockpit).
// Sans devise, rien n'est supposé : la lecture du mois et la génération du rapport s'arrêtent avec une phrase claire
// (sans elle, aucun montant ne peut être converti ni additionné, et une lecture faite quand même serait à refaire,
// donc à repayer), et les connecteurs n'enregistrent rien.
//
// Fuseau horaire : voir clientZone.ts (clients.timezone, sinon déduit, jamais bloquant).

/** Devise de reporting du dossier (code ISO en capitales), ou null si elle n'est pas renseignée. */
export function clientCurrency(c: { currency?: string | null } | null | undefined): string | null {
  const v = String(c?.currency ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(v) ? v : null;
}

/**
 * Devise de la BOUTIQUE (clients.shop_currency) quand elle n'est pas celle du dossier : un shop qui vend en dollars et
 * qu'on suit en euros. Les exports Shopify n'indiquent pas leur devise ; avec ce réglage, leurs montants sont convertis
 * vers la devise du dossier à la lecture. null si elle n'est pas renseignée, mal écrite, ou égale à celle du dossier.
 */
export function shopCurrency(c: { currency?: string | null; shop_currency?: string | null } | null | undefined): string | null {
  const v = String(c?.shop_currency ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(v) && v !== clientCurrency(c) ? v : null;
}

/** Phrase affichée quand la devise du dossier manque (lecture du mois, rapport, connecteurs). */
export const NO_CURRENCY = "Devise du dossier non renseignée : choisis-la dans « Réglages du dossier ». Sans elle, aucun montant n'est converti ni additionné (rien n'est supposé en euros).";

/**
 * Phrase affichée quand le dossier n'a pas de type d'activité (ou un type sans catalogue d'indicateurs) : la lecture du
 * mois s'arrête (audit de production C20). Sans catalogue, le mois n'aurait ni structure, ni calcul, ni contrôle : l'IA
 * écrirait seule tout le compte de résultat. Rien n'est lu, rien n'est enregistré, le mois en base ne bouge pas.
 */
export const NO_ACTIVITY = "Aucun type d'activité sur ce dossier : choisis-le dans « Réglages du dossier ». Sans lui, le mois n'a ni structure de compte de résultat, ni calcul, ni contrôle : rien n'est lu et le mois en base ne bouge pas.";

/** Même phrase, pour un connecteur : rien n'est enregistré tant que la devise manque. */
export const NO_CURRENCY_SYNC = "Devise du dossier non renseignée (Réglages du dossier) : chiffres non enregistrés.";

/** Montant arrondi suivi de la devise du dossier ; sans devise connue, le nombre seul (jamais un symbole supposé). */
export function moneyIn(currency: string | null | undefined, maxDecimals = 0): (x: number) => string {
  const cur = String(currency ?? "").trim().toUpperCase();
  return (x: number) => {
    if (/^[A-Z]{3}$/.test(cur)) {
      try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency: cur, maximumFractionDigits: maxDecimals }).format(x); } catch { /* code inconnu du moteur */ }
    }
    const n = (maxDecimals ? x : Math.round(x)).toLocaleString("fr-FR", { maximumFractionDigits: maxDecimals });
    return cur ? `${n} ${cur}` : n;
  };
}
