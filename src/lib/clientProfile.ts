// Profil pays et devise d'un dossier, côté écran (audit de production du 7 déc. 2026, chantier P7, constat C21).
// La devise et le fuseau horaire se choisissent à la création du dossier ; le pays les propose, l'équipe confirme.
// Un dossier sans devise ne se lit pas (le moteur le refuse) ; un dossier sans fuseau se lit, mais ses mois sont
// comptés à l'heure déduite de la source ou du pays : le cockpit le dit.
import { LOCATIONS, locationLabel } from '@/lib/staff';

/** Devise et fuseau proposés pour chaque implantation (la même table que le moteur, _shared/clientZone.ts). */
export const COUNTRY_DEFAULTS: Record<string, { currency: string; timezone: string }> = {
  hong_kong: { currency: 'HKD', timezone: 'Asia/Hong_Kong' },
  dubai: { currency: 'AED', timezone: 'Asia/Dubai' },
  portugal: { currency: 'EUR', timezone: 'Europe/Lisbon' },
  france: { currency: 'EUR', timezone: 'Europe/Paris' },
};

/** Fuseaux proposés : ceux des pays du cabinet, puis quelques voisins fréquents. */
export const TIMEZONES: { code: string; label: string }[] = [
  { code: 'Asia/Hong_Kong', label: 'Hong Kong (UTC+8)' },
  { code: 'Asia/Dubai', label: 'Émirats — Dubaï, Abu Dhabi (UTC+4)' },
  { code: 'Europe/Lisbon', label: 'Portugal — Lisbonne (UTC+0 / +1)' },
  { code: 'Europe/Paris', label: 'France — Paris (UTC+1 / +2)' },
  { code: 'Asia/Riyadh', label: 'Arabie saoudite — Riyad (UTC+3)' },
  { code: 'Asia/Singapore', label: 'Singapour (UTC+8)' },
  { code: 'Europe/London', label: 'Royaume-Uni — Londres (UTC+0 / +1)' },
  { code: 'UTC', label: 'UTC' },
];

/** Options d'un sélecteur de fuseau : la liste, plus la valeur déjà enregistrée si elle n'y figure pas. */
export function timezoneOptions(current?: string | null): { code: string; label: string }[] {
  const cur = (current ?? '').trim();
  if (!cur || TIMEZONES.some((t) => t.code === cur)) return TIMEZONES;
  return [...TIMEZONES, { code: cur, label: cur }];
}

export const zoneLabel = (z: string) => TIMEZONES.find((t) => t.code === z)?.label ?? z;

export const validCurrency = (c?: string | null): string | null => {
  const v = (c ?? '').trim().toUpperCase();
  return /^[A-Z]{3}$/.test(v) ? v : null;
};

/** Fuseau retenu par le moteur quand le dossier n'en a pas (même ordre que _shared/clientZone.ts, sans la source). */
export function deducedZone(c: { location?: string | null; currency?: string | null }): { zone: string; from: string } {
  const byLoc = COUNTRY_DEFAULTS[String(c.location ?? '')]?.timezone;
  if (byLoc) return { zone: byLoc, from: `l'implantation (${locationLabel(c.location)})` };
  const byCur: Record<string, string> = { AED: 'Asia/Dubai', HKD: 'Asia/Hong_Kong', SAR: 'Asia/Riyadh' };
  const z = byCur[validCurrency(c.currency) ?? ''];
  return z ? { zone: z, from: `la devise (${validCurrency(c.currency)})` } : { zone: 'UTC', from: 'rien (heure UTC)' };
}

/** « à Hong Kong », « à Dubaï », « au Portugal », « en France ». */
export function placeIn(location?: string | null): string {
  const label = locationLabel(location);
  return location === 'portugal' ? `au ${label}` : location === 'france' ? `en ${label}` : `à ${label}`;
}

export type ProfileIssue = { key: 'currency' | 'timezone' | 'currency_country' | 'timezone_country'; tone: 'bad' | 'warn' | 'info'; title: string; text: string };

/** Ce qui manque ou paraît incohérent dans le profil du dossier, du plus grave au moins grave. */
export function profileIssues(c: { currency?: string | null; timezone?: string | null; location?: string | null } | null | undefined): ProfileIssue[] {
  if (!c) return [];
  const out: ProfileIssue[] = [];
  const cur = validCurrency(c.currency);
  const tz = (c.timezone ?? '').trim();
  const country = COUNTRY_DEFAULTS[String(c.location ?? '')];
  const place = placeIn(c.location);
  if (!cur) out.push({ key: 'currency', tone: 'bad', title: 'Devise du dossier à choisir',
    text: "Sans devise, la lecture du mois et le rapport attendent : aucun montant n'est converti ni additionné, rien n'est supposé en euros." });
  if (!tz) {
    const d = deducedZone(c);
    out.push({ key: 'timezone', tone: 'warn', title: 'Fuseau horaire à choisir',
      text: `En attendant, les mois des sources connectées (banques, caisse, boutique) sont comptés à l'heure « ${zoneLabel(d.zone)} », déduite de ${d.from}.` });
  }
  // Le dollar US est courant à Dubaï et à Hong Kong (monnaies arrimées au dollar) : pas signalé.
  if (cur && country && cur !== country.currency && !(cur === 'USD' && ['AED', 'HKD'].includes(country.currency)))
    out.push({ key: 'currency_country', tone: 'info', title: `Devise ${cur} pour un dossier implanté ${place}`,
      text: `La devise habituelle y est ${country.currency}. Si c'est voulu (comptes tenus dans une autre devise), rien à faire.` });
  if (tz && country && tz !== country.timezone)
    out.push({ key: 'timezone_country', tone: 'info', title: `Fuseau ${tz} pour un dossier implanté ${place}`,
      text: `Le fuseau habituel y est ${country.timezone}. Vérifie-le : il décide du mois de chaque mouvement.` });
  return out;
}

/** Conversions d'un mois lu (meta.fx), en une ligne : la source du taux, ce qui a été converti, les hypothèses. */
export type MonthFx = { reporting?: string; source?: string; day?: string; converted?: string[]; fallback?: string[]; missing?: string[]; detected?: string[] };
export function fxLine(fx: MonthFx | null | undefined): string {
  if (!fx) return '';
  const day = fx.day ? `${fx.day.slice(8, 10)}/${fx.day.slice(5, 7)}/${fx.day.slice(0, 4)}` : '';
  const src = String(fx.source ?? '');
  const rate = src.startsWith('BCE') ? `cours BCE${day ? ` du ${day}` : ''}` : src === 'repli' ? 'taux de secours' : src ? `taux ${src}` : '';
  const parts = [`Reporting ${fx.reporting ?? '—'}`];
  if (fx.converted) parts.push(fx.converted.length ? `converties (${rate}) : ${fx.converted.join(', ')}` : 'aucune conversion');
  else if (rate) parts.push(rate);
  if (fx.fallback?.length) parts.push(`taux de secours, hypothèse : ${fx.fallback.join(', ')}`);
  if (fx.missing?.length) parts.push(`sans taux, comptées telles quelles : ${fx.missing.join(', ')}`);
  if (fx.detected?.length) parts.push(`détectées : ${fx.detected.join(', ')}`);
  return parts.join(' · ');
}

export { LOCATIONS };
