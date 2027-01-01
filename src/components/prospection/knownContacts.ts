// Onglet Prospection : « déjà connu de Daftime ? » (phase 94). La base rapproche chaque fiche des contacts qu'on a
// déjà (fonction prospect_known_matches) ; ici, on range ces rapprochements par fiche et on les dit en clair.
// Sans React ni Supabase, pour être testé seul. Le contrôle avertit, il ne bloque jamais une validation.
import { CLIENT_CATEGORIES } from '@/lib/staff';
import { HK_STAGES } from '@/lib/hkLeads';
import { stageLabel } from '@/lib/leads';
import type { Tone } from '@/components/common/StatusBadge';
import { EBOOKS } from '../../../supabase/functions/_shared/ebookScore';
import { PROSPECT_STATUS_LABEL, type ProspectStatus } from '../../../supabase/functions/_shared/prospects';

export type KnownSource = 'lead' | 'ebook' | 'hk_lead' | 'formulaire' | 'client' | 'contact_client' | 'desinscription' | 'fiche';
export type KnownCertainty = 'sur' | 'a_verifier';
export type KnownMatchedOn = 'email' | 'domaine' | 'telephone' | 'restaurant' | 'patron' | 'email_proche';

/** Une ligne rendue par prospect_known_matches() : un contact déjà connu rapproché d'une fiche. */
export interface KnownMatch {
  prospect_id: string;
  source: KnownSource;
  certainty: KnownCertainty;
  matched_on: KnownMatchedOn;
  contact_name: string | null;
  contact_company: string | null;
  /** Étape du lead, e-book téléchargé, catégorie du dossier, statut de l'autre fiche… selon la source. */
  contact_state: string | null;
  contact_at: string | null;
  contact_ref: string | null;
  /** Lead du suivi commercial à ouvrir, quand il y en a un. */
  lead_id: string | null;
}

/** Ce que le contrôle a comparé, et ce qu'il ne lit pas : à afficher avec chaque résultat. */
export const KNOWN_SCOPE = 'Comparé aux leads, e-books, formulaires, dossiers clients, leads Hong Kong, désinscriptions et autres fiches de la plateforme. Le hub Portugal n’est pas lu ici.';

const WHY: Record<KnownMatchedOn, string> = {
  email: 'même adresse e-mail',
  domaine: 'même nom de domaine',
  telephone: 'même numéro de téléphone',
  restaurant: 'nom de restaurant proche',
  patron: 'même nom que le patron',
  email_proche: 'adresse e-mail qui contient le nom du restaurant',
};
/** Par quoi la fiche et le contact ont été rapprochés. */
export const knownWhy = (m: Pick<KnownMatch, 'matched_on'>): string => WHY[m.matched_on] ?? 'rapprochement non précisé';

const quoted = (label: string | null | undefined) => (label ? ` « ${label} »` : '');
const shortTitle = (title: string) => title.split(' : ')[0];

/** Ce qu'on sait déjà de ce contact, selon l'endroit où il a été trouvé. */
export function knownWhat(m: Pick<KnownMatch, 'source' | 'contact_state'>): string {
  const state = m.contact_state ?? '';
  switch (m.source) {
    case 'lead': return `lead du suivi commercial${state ? `, étape${quoted(stageLabel(state))}` : ''}`;
    case 'ebook': {
      const ebook = (EBOOKS as Record<string, { title: string } | undefined>)[state];
      return `a téléchargé l’e-book${quoted(ebook ? shortTitle(ebook.title) : state || null)}`;
    }
    case 'hk_lead': return `lead Hong Kong${state ? `, étape${quoted(HK_STAGES.find((s) => s.key === state)?.label ?? state)}` : ''}`;
    case 'formulaire': return 'a rempli le formulaire de la page restauration';
    case 'client': return `dossier de la plateforme${quoted(CLIENT_CATEGORIES.find((c) => c.key === state)?.label ?? (state || null))}`;
    case 'contact_client': return `contact d’un dossier de la plateforme${quoted(CLIENT_CATEGORIES.find((c) => c.key === state)?.label ?? (state || null))}`;
    case 'desinscription': return 's’est désinscrit de nos e-mails';
    case 'fiche': return `autre fiche de prospection${quoted(PROSPECT_STATUS_LABEL[state as ProspectStatus] ?? (state || null))}`;
    default: return 'déjà dans la plateforme';
  }
}

/** Qui est ce contact : son nom et sa société, avec ce qu'on a. */
export function knownWho(m: Pick<KnownMatch, 'source' | 'contact_name' | 'contact_company'>): string {
  const name = m.contact_name?.trim();
  const company = m.contact_company?.trim();
  if (name && company) return `${name} (${company})`;
  return name || company || (m.source === 'desinscription' ? 'Cette adresse' : 'Contact sans nom');
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : null);

/** La ligne complète : « Marc Delmas (Le Comptoir) : lead du suivi commercial, étape « RDV pris », depuis le 12 déc. 2026. » */
export function knownLine(m: KnownMatch): string {
  const since = day(m.contact_at);
  return `${knownWho(m)} : ${knownWhat(m)}${since ? `, depuis le ${since}` : ''}.`;
}

/** Lien vers la fiche du lead dans le suivi commercial, quand le rapprochement en porte un. */
export const knownLeadLink = (m: Pick<KnownMatch, 'lead_id'>): string | null => (m.lead_id ? `/?view=commercial&vue=liste&lead=${m.lead_id}` : null);

/**
 * Rapprochements rangés par fiche : les sûrs d'abord, puis les plus récents. Un même contact rendu deux fois
 * (même source, même référence) ne compte qu'une fois.
 */
export function knownByProspect(matches: KnownMatch[]): Map<string, KnownMatch[]> {
  const out = new Map<string, KnownMatch[]>();
  const seen = new Set<string>();
  for (const m of matches) {
    const key = `${m.prospect_id}|${m.source}|${m.contact_ref ?? ''}|${m.contact_state ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.set(m.prospect_id, [...(out.get(m.prospect_id) ?? []), m]);
  }
  const rank = (m: KnownMatch) => (m.certainty === 'sur' ? 0 : 1);
  for (const list of out.values()) list.sort((a, b) => rank(a) - rank(b) || (b.contact_at ?? '').localeCompare(a.contact_at ?? ''));
  return out;
}

/** Niveau d'une fiche : « sur » dès qu'un rapprochement l'est, « a_verifier » sinon, rien sans rapprochement. */
export function knownLevel(list: KnownMatch[] | undefined): KnownCertainty | null {
  if (!list?.length) return null;
  return list.some((m) => m.certainty === 'sur') ? 'sur' : 'a_verifier';
}

/** Pastille de la liste : rouge quand c'est sûr, orange quand c'est à vérifier. */
export function knownBadge(list: KnownMatch[] | undefined): { label: string; tone: Tone } | null {
  const level = knownLevel(list);
  if (!level) return null;
  return level === 'sur' ? { label: 'Déjà connu', tone: 'bad' } : { label: 'Déjà connu ? À vérifier', tone: 'warn' };
}

/** Titre de l'avertissement sur la fiche. */
export function knownTitle(list: KnownMatch[] | undefined): string {
  return knownLevel(list) === 'sur' ? 'Déjà connu de Daftime' : 'Peut-être déjà connu de Daftime : à vérifier';
}

/** Question posée avant de valider une fiche rapprochée d'un contact : on peut passer outre, en le sachant. */
export function knownConfirm(restaurant: string, list: KnownMatch[]): { title: string; description: string } {
  const [first, ...others] = list;
  const more = others.length ? ` Et ${others.length} autre${others.length > 1 ? 's' : ''} rapprochement${others.length > 1 ? 's' : ''}.` : '';
  return {
    title: knownLevel(list) === 'sur' ? `${restaurant} est déjà connu de Daftime` : `${restaurant} est peut-être déjà connu de Daftime`,
    description: `${knownLine(first)} Rapproché par ${knownWhy(first)}.${more} Si tu valides, l’analyse lui partira comme à un inconnu.`,
  };
}
