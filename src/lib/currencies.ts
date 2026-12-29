// Devises de reporting proposées à la création d'un dossier. Une seule liste pour tous les formulaires :
// un code saisi à la main (« HK$ », « Euro ») ferait échouer le formatage des montants côté moteur.
// Ajouter une devise ici suffit pour l'affichage ; pour la conversion des documents en devise étrangère,
// vérifier qu'elle a un taux dans supabase/functions/_shared/fx.ts (la BCE couvre les principales).

export interface CurrencyOption { code: string; label: string }

export const CURRENCIES: CurrencyOption[] = [
  { code: 'EUR', label: 'Euro (€)' },
  { code: 'AED', label: 'Dirham des Émirats (AED)' },
  { code: 'HKD', label: 'Dollar de Hong Kong (HKD)' },
  { code: 'USD', label: 'Dollar américain (USD)' },
  { code: 'GBP', label: 'Livre sterling (GBP)' },
  { code: 'CHF', label: 'Franc suisse (CHF)' },
  { code: 'CAD', label: 'Dollar canadien (CAD)' },
  { code: 'MXN', label: 'Peso mexicain (MXN)' },
];

/** Options d'un sélecteur : la liste, plus la valeur déjà enregistrée si elle n'y figure pas (dossiers anciens). */
export function currencyOptions(current?: string | null): CurrencyOption[] {
  const cur = (current ?? '').trim().toUpperCase();
  if (!cur || CURRENCIES.some((c) => c.code === cur)) return CURRENCIES;
  return [...CURRENCIES, { code: cur, label: cur }];
}
