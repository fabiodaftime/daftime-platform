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

/** Phrase affichée quand la devise du dossier manque (lecture du mois, rapport, connecteurs). */
export const NO_CURRENCY = "Devise du dossier non renseignée : choisis-la dans « Réglages du dossier ». Sans elle, aucun montant n'est converti ni additionné (rien n'est supposé en euros).";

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
