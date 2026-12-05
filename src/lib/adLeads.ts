// Publicités (phase 56) : quels leads de la plateforme viennent des campagnes Meta suivies, et jusqu'où ils sont
// allés. Sans React ni Supabase, pour être testable seul.
//
// Rattachement : la landing transmet les paramètres du lien de la publicité (utm_*) jusqu'au lead, et Meta y met les
// identifiants (utm_campaign = campagne, utm_term = ensemble, utm_content = publicité, selon les liens). Un lead est
// rattaché à une entité suivie quand l'un de ses utm_* vaut son identifiant ou son nom. Un lead marqué Meta
// (utm_source fb, ig…) dont aucun marqueur ne correspond reste « Meta, campagne non identifiée » : il vient peut-être
// d'une campagne d'un autre bureau, il n'entre pas dans les chiffres.
import type { Lead, LeadStage } from './leads';

export type AdLead = Pick<Lead, 'id' | 'created_at' | 'name' | 'email' | 'company' | 'stage' | 'booking_uid' | 'origin' | 'utm'>;
export type AdEntity = { id: string; name: string | null };
export type AdLevel = 'campaign' | 'adset' | 'ad';

const META_SOURCES = ['fb', 'facebook', 'ig', 'instagram', 'an', 'msg', 'meta', 'threads', 'audience_network', 'messenger'];
const UTM_KEYS = ['utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_adset', 'utm_ad'];

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();
const utmValues = (l: Pick<AdLead, 'utm'>): string[] => UTM_KEYS.map((k) => norm(l.utm?.[k])).filter(Boolean);

/** Le lien de la publicité dit Meta (Facebook, Instagram, Audience Network…). */
export const fromMeta = (l: Pick<AdLead, 'utm'>) => META_SOURCES.includes(norm(l.utm?.utm_source));

/** Le lead porte le marqueur (identifiant ou nom) de l'une des entités. */
export function matchesAny(l: Pick<AdLead, 'utm'>, entities: readonly AdEntity[]): boolean {
  const vals = utmValues(l);
  if (!vals.length) return false;
  return entities.some((e) => vals.includes(norm(e.id)) || (!!e.name && vals.includes(norm(e.name))));
}

/** L'entité (campagne, ensemble ou publicité) à laquelle le lead se rattache, parmi celles données. */
export function entityOf(l: Pick<AdLead, 'utm'>, entities: readonly AdEntity[]): string | null {
  const vals = utmValues(l);
  return entities.find((e) => vals.includes(norm(e.id)) || (!!e.name && vals.includes(norm(e.name))))?.id ?? null;
}

/** Jour civil de Dubaï d'un horodatage (AAAA-MM-JJ) : celui du compte publicitaire et du cabinet. */
export const dubaiDay = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

/** Leads créés dans la période (jours de Dubaï), séparés en rattachés aux campagnes suivies et Meta non identifiés. */
export function adLeads(leads: readonly AdLead[], campaigns: readonly AdEntity[], range: { since: string; until: string }) {
  const inRange = leads.filter((l) => { const d = dubaiDay(l.created_at); return d >= range.since && d <= range.until; });
  const matched = inRange.filter((l) => matchesAny(l, campaigns));
  const unmatched = inRange.filter((l) => !matchesAny(l, campaigns) && fromMeta(l));
  return { matched, unmatched };
}

// Entonnoir : l'étape actuelle dit jusqu'où le lead est allé. Un lead perdu ne garde que « rendez-vous pris » (si un
// rendez-vous a été réservé) : son étape d'avant n'est pas conservée sur la fiche.
const AFTER_MEETING: LeadStage[] = ['rdv_fait', 'diagnostic', 'proposition', 'gagne'];
export type Funnel = { leads: number; booked: number; met: number; proposed: number; won: number; lost: number };
export function funnelOf(leads: readonly Pick<AdLead, 'stage' | 'booking_uid'>[]): Funnel {
  const f: Funnel = { leads: leads.length, booked: 0, met: 0, proposed: 0, won: 0, lost: 0 };
  for (const l of leads) {
    if (l.booking_uid || l.stage === 'rdv_pris' || AFTER_MEETING.includes(l.stage)) f.booked += 1;
    if (AFTER_MEETING.includes(l.stage)) f.met += 1;
    if (l.stage === 'proposition' || l.stage === 'gagne') f.proposed += 1;
    if (l.stage === 'gagne') f.won += 1;
    if (l.stage === 'perdu') f.lost += 1;
  }
  return f;
}

/** Coût par étape : dépense / nombre, rien sans dépense ou sans personne à cette étape. */
export const costPer = (spend: number, n: number): number | null => (spend > 0 && n > 0 ? spend / n : null);
