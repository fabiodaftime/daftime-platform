// Format des chiffres affichés par la plateforme (charte d'interface, règle 12) : un seul module pour tous les écrans.
// - Montant suivi du code devise : « 1 452 000 HKD », « 12 300 AED ». L'euro garde son symbole (« 12 300 € »),
//   lu partout ; plus de « $US » ni de « HK$ » propres au navigateur.
// - Pourcentage à une décimale au plus : « 12,3 % ».
// - « — » quand la valeur manque.
// - Variation : ▲ ou ▼, verte ou rouge selon que c'est bon ou mauvais pour le client, « = » sous 0,5 %.

export const MISSING = '—';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Nombre au format français (espaces fines entre milliers, virgule décimale). */
export function formatNumber(v: number | null | undefined, maxDecimals = 0): string {
  if (!isNum(v)) return MISSING;
  return v.toLocaleString('fr-FR', { maximumFractionDigits: maxDecimals });
}

/** Unité monétaire affichée après un montant : « € » pour l'euro, sinon le code ISO (« HKD », « USD »).
 *  Sans devise connue (dossier dont la devise n'est pas encore choisie) : aucune unité, jamais l'euro supposé. */
export function currencyLabel(currency?: string | null): string {
  const c = (currency ?? '').trim().toUpperCase();
  return c === 'EUR' ? '€' : c;
}

/** Montant : « 1 452 000 HKD », « 12 300 € ». Sans décimale par défaut. Sans devise : le nombre seul. */
export function formatMoney(v: number | null | undefined, currency?: string | null, maxDecimals = 0): string {
  if (!isNum(v)) return MISSING;
  const unit = currencyLabel(currency);
  return unit ? `${formatNumber(v, maxDecimals)} ${unit}` : formatNumber(v, maxDecimals);
}

/** Fabrique de formateur de montants pour une devise donnée (pratique pour les listes et les compteurs animés). */
export const moneyFormatter = (currency?: string | null, maxDecimals = 0) => (v: number) => formatMoney(v, currency, maxDecimals);

/** Pourcentage (la valeur est déjà en %) : « 12,3 % ». */
export function formatPct(v: number | null | undefined, maxDecimals = 1): string {
  if (!isNum(v)) return MISSING;
  return `${formatNumber(v, maxDecimals)} %`;
}

/** Montant abrégé (sous des barres, sur un axe) : « 174 k », « 1,5 M ». */
export function formatCompact(v: number | null | undefined): string {
  if (!isNum(v)) return MISSING;
  try { return new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(v); }
  catch { return String(Math.round(v)); }
}

export type DeltaTone = 'good' | 'bad' | 'flat';

/** Variation en % : flèche et ton. `upIsGood` = une hausse est une bonne nouvelle pour le client (marge, CA…) ;
 *  à mettre à false pour un coût ou un taux de charges. Sous 0,5 % en valeur absolue : « = », ton neutre. */
export function deltaOf(pct: number, upIsGood = true): { arrow: '▲' | '▼' | '='; tone: DeltaTone; text: string } {
  if (Math.abs(pct) < 0.5) return { arrow: '=', tone: 'flat', text: '= 0 %' };
  const up = pct > 0;
  const arrow = up ? '▲' : '▼';
  return { arrow, tone: up === upIsGood ? 'good' : 'bad', text: `${arrow} ${formatNumber(Math.abs(pct), 1)} %` };
}

/** Classe de couleur d'une variation, aux couleurs d'état de la charte. */
export const deltaToneClass: Record<DeltaTone, string> = {
  good: 'text-[hsl(var(--good))]',
  bad: 'text-[hsl(var(--bad))]',
  flat: 'text-muted-foreground',
};
