// Onglet Prospection : ce que chaque vue montre, et le brouillon d'une fiche en cours de correction.
// Sans React ni Supabase, pour être testé seul. Le contrat (statuts, étapes, calcul, e-mail) vient du module partagé.
import {
  ALL_HYPOTHESIS_KEYS, DETAIL_HYPOTHESIS_KEYS, HYPOTHESIS_KEYS, HYPOTHESIS_LABEL, MARKET_LABEL, OPTIONAL_HYPOTHESIS_KEYS, analysisOf, emailDraft, money, prospectView,
  type EmailDraft, type HypothesisKey, type HypothesisSource, type ProspectFact, type ProspectMarket, type ProspectRow, type ProspectStats, type ProspectStep,
} from '../../../supabase/functions/_shared/prospects';
import { breakEvenPhrase, otherFixedOf, type ProspectHypotheses, type Provenance } from '../../../supabase/functions/_shared/prospectAnalysis';
import type { Tone } from '@/components/common/StatusBadge';

/** Ton de la pastille d'étape : à faire en orange, en route en bleu, réaction du patron en vert. */
export const STEP_TONE: Record<ProspectStep, Tone> = {
  a_valider: 'warn', pret: 'neutral', envoye: 'info', ouvert: 'info', ajuste: 'good', pdf: 'good', rdv: 'good', rappel: 'warn', depot: 'warn', clos: 'neutral',
};

// « Recherche » vient en premier : c'est de là que naissent les fiches. L'onglet s'ouvre quand même sur « À valider ».
export const SUB_VIEWS = ['recherche', 'a-valider', 'en-cours', 'a-traiter', 'tournee', 'resultats'] as const;
export type SubView = (typeof SUB_VIEWS)[number];
export const SUB_VIEW_LABEL: Record<SubView, string> = {
  recherche: 'Recherche', 'a-valider': 'À valider', 'en-cours': 'En cours', 'a-traiter': 'À traiter', tournee: 'Tournée papier', resultats: 'Résultats',
};
export const subViewOf = (v: string | null | undefined): SubView => (SUB_VIEWS.includes(v as SubView) ? (v as SubView) : 'a-valider');

/** Ordre des marchés à l'écran : celui du pilote (Lisbonne, Dubaï, Hong Kong). */
export const MARKETS: ProspectMarket[] = ['pt', 'ae', 'hk'];
export const marketOf = (v: string | null | undefined): ProspectMarket | null => (MARKETS.includes(v as ProspectMarket) ? (v as ProspectMarket) : null);

/** « Portugal · Lisbonne » ; le marché seul quand la ville porte le même nom (« Dubaï »). */
export function placeLabel(p: Pick<ProspectRow, 'market' | 'city'>): string {
  const market = MARKET_LABEL[p.market] ?? p.market;
  const city = (p.city ?? '').trim();
  return city && city.toLowerCase() !== market.toLowerCase() ? `${market} · ${city}` : market;
}

const byText = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').localeCompare(b ?? '', 'fr', { sensitivity: 'base' });
const latest = (...dates: (string | null | undefined)[]) => dates.filter(Boolean).sort().pop() ?? '';

/** Fiches à valider : par lot, puis par nom de restaurant. */
export function toValidate(rows: ProspectRow[]): ProspectRow[] {
  return rows.filter((p) => prospectView(p) === 'a_valider').sort((a, b) => byText(a.batch, b.batch) || byText(a.restaurant, b.restaurant));
}

/** Fiches validées ou parties, sans demande en attente : le dernier mouvement en premier. */
export function inProgress(rows: ProspectRow[]): ProspectRow[] {
  const moved = (p: ProspectRow) => latest(p.validated_at, p.sent_at, p.last_email_at, p.paper_given_at, p.opened_at, p.adjusted_at, p.pdf_requested_at, p.booking_clicked_at, p.handled_at);
  return rows.filter((p) => prospectView(p) === 'en_cours').sort((a, b) => moved(b).localeCompare(moved(a)) || byText(a.restaurant, b.restaurant));
}

/**
 * Fiche validée, avec une adresse, dont le mail n'est pas encore parti : c'est à l'équipe de l'envoyer depuis sa
 * boîte Gmail, puis de le noter. Sans adresse, la fiche ne part qu'en papier.
 */
export const awaitsSending = (p: Pick<ProspectRow, 'status' | 'sent_at' | 'email'>): boolean =>
  p.status === 'valide' && !p.sent_at && !!p.email?.trim();

/** Le mail qui part pour cette fiche : le texte figé à la validation, sinon le texte proposé. Rien sans calcul possible. */
export function outgoingMail(p: ProspectRow, url: string): EmailDraft | null {
  const subject = p.email_subject?.trim();
  const body = p.email_body?.trim();
  if (subject && body) return { subject, body };
  const proposed = emailDraft(p, url);
  return proposed ? { subject: subject || proposed.subject, body: body || proposed.body } : null;
}

/** Ce que le patron a demandé, et quand (la demande la plus récente). */
export function requestOf(p: Pick<ProspectRow, 'callback_requested_at' | 'deposit_at'>): { label: string; at: string | null } {
  const label = [p.callback_requested_at ? 'Rappel demandé' : null, p.deposit_at ? 'Z déposé' : null].filter(Boolean).join(' et ');
  return { label: label || 'Aucune demande', at: latest(p.callback_requested_at, p.deposit_at) || null };
}

/** Demandes pas encore traitées : la plus ancienne en premier, c'est elle qui attend depuis le plus longtemps. */
export function toHandle(rows: ProspectRow[]): ProspectRow[] {
  return rows.filter((p) => prospectView(p) === 'a_traiter').sort((a, b) => (requestOf(a).at ?? '').localeCompare(requestOf(b).at ?? ''));
}

/** Tournée papier d'un marché : fiches validées ou envoyées, par quartier puis par restaurant. Toutes, sans marché. */
export function paperRound(rows: ProspectRow[], market?: ProspectMarket | null): ProspectRow[] {
  return rows
    .filter((p) => (p.status === 'valide' || p.status === 'envoye') && (!market || p.market === market))
    .sort((a, b) => byText(a.district, b.district) || byText(a.restaurant, b.restaurant));
}

/**
 * Ce que le papier représente pour une fiche de la tournée :
 * - `papier-seul` : pas d'adresse e-mail, le mail n'a pas pu partir. La remise en main propre est le seul contact.
 * - `mail-envoye` : le mail est parti. Le papier vient en plus, comme une relance.
 * - `mail-a-envoyer` : il y a une adresse mais le mail n'est pas encore noté comme parti. Le mail d'abord.
 */
export type PaperChannel = 'papier-seul' | 'mail-envoye' | 'mail-a-envoyer';
export const paperChannel = (p: Pick<ProspectRow, 'sent_at' | 'email'>): PaperChannel =>
  p.sent_at ? 'mail-envoye' : p.email?.trim() ? 'mail-a-envoyer' : 'papier-seul';

/** La tournée d'un marché en deux listes : celles que seul le papier peut joindre, puis celles que le mail a déjà jointes ou va joindre. */
export function paperGroups(rows: ProspectRow[], market?: ProspectMarket | null): { only: ProspectRow[]; also: ProspectRow[] } {
  const all = paperRound(rows, market);
  return { only: all.filter((p) => paperChannel(p) === 'papier-seul'), also: all.filter((p) => paperChannel(p) !== 'papier-seul') };
}

/** Nombre de fiches sous chaque onglet : le même chiffre que la liste qu'il ouvre. */
export function subViewCounts(rows: ProspectRow[], searching = 0): Record<SubView, number> {
  return {
    recherche: searching,   // restaurants qu'une recherche est encore en train de lire
    'a-valider': toValidate(rows).length, 'en-cours': inProgress(rows).length, 'a-traiter': toHandle(rows).length,
    tournee: paperRound(rows).length, resultats: rows.length,
  };
}

/** Le refus de calcul du module partagé nomme l'hypothèse par sa clé (« openDays ») : on met son libellé à la place. */
export function reasonText(reason: string): string {
  const m = /^(.*: )(\w+)$/.exec(reason);
  const label = m && (HYPOTHESIS_LABEL as Record<string, string>)[m[2]];
  return label ? `${m[1]}${label.toLowerCase()}` : reason;
}

/** `reason` : ce qui empêche le calcul, quand `ok` est faux. */
export interface BreakEven { ok: boolean; text: string; reason: string | null }

/** Point mort d'une fiche, chiffres du patron compris : « entre 75 et 100 couverts par jour », ou ce qui bloque. */
export function breakEvenOf(p: Pick<ProspectRow, 'hypotheses' | 'sources' | 'adjusted'>): BreakEven {
  const a = analysisOf(p);
  // Comparaison explicite : le projet compile sans `strict`, un simple `a.ok ?` ne départage pas les deux formes.
  if (a.ok === false) return { ok: false, text: 'Hypothèse à corriger', reason: reasonText(a.reason) };
  return { ok: true, text: breakEvenPhrase(a), reason: null };
}

/** Les chiffres que le patron a remplacés sur sa page, une ligne par chiffre. */
export function adjustedLines(p: Pick<ProspectRow, 'adjusted' | 'hypotheses'>): string[] {
  const a = p.adjusted ?? {};
  const cur = p.hypotheses?.currency ?? '';
  return [
    a.covers !== undefined ? `${a.covers} couverts par jour` : null,
    a.ticket !== undefined ? `Ticket moyen ${money(a.ticket, cur)}` : null,
    a.rent !== undefined ? `Loyer ${money(a.rent, cur)}` : null,
    a.staff !== undefined ? `Salaires ${money(a.staff, cur)}` : null,
    a.seats !== undefined ? `${a.seats} places assises` : null,
    a.otherFixed !== undefined ? `Autres charges ${money(a.otherFixed, cur)}` : null,
    a.ownerPay !== undefined ? (a.ownerPay > 0 ? `Veut se verser ${money(a.ownerPay, cur)} par mois` : 'Ne compte pas de rémunération pour lui') : null,
  ].filter((l): l is string => !!l);
}

export const totalStats = (stats: ProspectStats[]): ProspectStats => stats.reduce(
  (t, s) => ({
    batch: 'Total', total: t.total + s.total, aValider: t.aValider + s.aValider, envoyes: t.envoyes + s.envoyes, ouverts: t.ouverts + s.ouverts,
    ajustes: t.ajustes + s.ajustes, pdfs: t.pdfs + s.pdfs, rdv: t.rdv + s.rdv, rappels: t.rappels + s.rappels, depots: t.depots + s.depots, stops: t.stops + s.stops,
  }),
  { batch: 'Total', total: 0, aValider: 0, envoyes: 0, ouverts: 0, ajustes: 0, pdfs: 0, rdv: 0, rappels: 0, depots: 0, stops: 0 },
);

/** Cibles du pilote : 30 % d'analyses ouvertes, 40 % d'ouvreurs qui ajustent, 5 Z ou rendez-vous sur 60 envois. */
export const PILOT_TARGETS = { openRate: 30, adjustRate: 40, converted: 5, convertedOutOf: 60 } as const;

/** Réalisé du pilote, sur les fiches parties seulement (e-mail envoyé ou analyse remise en main propre). */
export function pilotActuals(rows: ProspectRow[]): { sent: number; opened: number; adjusted: number; converted: number } {
  const sent = rows.filter((p) => p.sent_at || p.paper_given_at);
  const opened = sent.filter((p) => p.opened_at || p.adjusted_at || p.pdf_requested_at);
  return {
    sent: sent.length, opened: opened.length,
    adjusted: opened.filter((p) => p.adjusted_at).length,
    converted: sent.filter((p) => p.deposit_at || p.booking_clicked_at).length,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Brouillon d'une fiche ouverte dans le volet
// ---------------------------------------------------------------------------------------------------------

/** Nombre saisi au clavier (« 8 700 », « 30,5 ») ; NaN quand le champ est vide ou illisible. */
export function parseAmount(raw: string): number {
  const s = raw.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  return s === '' ? NaN : Number(s);
}

export interface ProspectDraft {
  values: Record<HypothesisKey, string>;
  sources: Record<HypothesisKey, { kind: Provenance; note: string }>;
  facts: ProspectFact[];
  owner_name: string;
  owner_first_name: string;
  email: string;
  email_kind: 'patron' | 'general' | '';
  /** Vrai tant que le mail est le texte proposé : il suit alors les hypothèses corrigées. */
  emailAuto: boolean;
  subject: string;
  body: string;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const text = (v: string) => v.trim() || null;

/** Brouillon de départ. `url` : adresse de la page d'analyse, citée dans le mail proposé. */
export function draftOf(p: ProspectRow, url: string): ProspectDraft {
  const proposed = emailDraft(p, url);
  const subject = (p.email_subject ?? '').trim();
  const body = (p.email_body ?? '').trim();
  const emailAuto = (!subject && !body) || (!!proposed && p.email_subject === proposed.subject && p.email_body === proposed.body);
  const values = {} as ProspectDraft['values'];
  const sources = {} as ProspectDraft['sources'];
  for (const k of ALL_HYPOTHESIS_KEYS) {
    const v = p.hypotheses?.[k];
    values[k] = typeof v === 'number' && Number.isFinite(v) ? String(v).replace('.', ',') : '';
    sources[k] = { kind: p.sources?.[k]?.kind ?? 'suppose', note: p.sources?.[k]?.note ?? '' };
  }
  return {
    values, sources,
    facts: (p.facts ?? []).map((f) => ({ label: f.label ?? '', value: f.value ?? '', source: f.source ?? '' })),
    owner_name: p.owner_name ?? '', owner_first_name: p.owner_first_name ?? '', email: p.email ?? '', email_kind: p.email_kind ?? '',
    emailAuto,
    subject: emailAuto ? '' : p.email_subject || proposed?.subject || '',
    body: emailAuto ? '' : p.email_body || proposed?.body || '',
  };
}

/** Un chiffre facultatif est rempli dès que son champ n'est pas vide. */
const filled = (d: ProspectDraft, k: HypothesisKey) => (d.values[k] ?? '').trim() !== '';

/** Vrai quand au moins une ligne du détail des autres charges est remplie : leur somme fait alors le total. */
export const hasOtherDetail = (d: ProspectDraft): boolean => DETAIL_HYPOTHESIS_KEYS.some((k) => filled(d, k));

/** Chiffres du brouillon qu'on ne sait pas lire : un des six obligatoires vide, ou un facultatif mal saisi. */
export function unreadableKeys(d: ProspectDraft): HypothesisKey[] {
  const detail = hasOtherDetail(d);
  return [
    // Avec un détail, le total des autres charges n'est plus saisi : il se calcule.
    ...HYPOTHESIS_KEYS.filter((k) => !(k === 'otherFixed' && detail) && !Number.isFinite(parseAmount(d.values[k]))),
    ...OPTIONAL_HYPOTHESIS_KEYS.filter((k) => filled(d, k) && !(parseAmount(d.values[k]) >= 0)),
  ];
}

/**
 * Hypothèses du brouillon : la devise et le reste de la fiche sont gardés, seuls les chiffres saisis changent. Un
 * chiffre facultatif laissé vide n'est pas enregistré ; le total des autres charges suit le détail quand il y en a un.
 */
export function draftHypotheses(p: Pick<ProspectRow, 'hypotheses'>, d: ProspectDraft): ProspectHypotheses {
  const h: ProspectHypotheses = { ...p.hypotheses };
  for (const k of HYPOTHESIS_KEYS) h[k] = parseAmount(d.values[k]);
  for (const k of OPTIONAL_HYPOTHESIS_KEYS) {
    if (filled(d, k)) h[k] = parseAmount(d.values[k]); else delete h[k];
  }
  if (hasOtherDetail(d)) h.otherFixed = otherFixedOf(h);
  return h;
}

/** Provenances du brouillon ; une note vide n'est pas enregistrée, ni la provenance d'un chiffre facultatif absent. */
export function draftSources(d: ProspectDraft): Partial<Record<HypothesisKey, HypothesisSource>> {
  const out: Partial<Record<HypothesisKey, HypothesisSource>> = {};
  const keys = [...HYPOTHESIS_KEYS, ...OPTIONAL_HYPOTHESIS_KEYS.filter((k) => filled(d, k))];
  for (const k of keys) out[k] = d.sources[k].note.trim() ? { kind: d.sources[k].kind, note: d.sources[k].note.trim() } : { kind: d.sources[k].kind };
  return out;
}

/** La fiche telle qu'elle serait une fois le brouillon enregistré : sert au calcul en direct et au mail proposé. */
export function draftRow(p: ProspectRow, d: ProspectDraft): ProspectRow {
  return {
    ...p, hypotheses: draftHypotheses(p, d), sources: draftSources(d), facts: d.facts,
    owner_name: text(d.owner_name), owner_first_name: text(d.owner_first_name), email: text(d.email), email_kind: d.email_kind || null,
  };
}

/** Le mail montré dans le volet : le texte proposé tant qu'il n'a pas été retouché, sinon le texte saisi. */
export function draftEmail(p: ProspectRow, d: ProspectDraft, url: string): EmailDraft | null {
  return d.emailAuto ? emailDraft(draftRow(p, d), url) : { subject: d.subject, body: d.body };
}

export type CorrectionPatch = Partial<Pick<ProspectRow,
  'hypotheses' | 'sources' | 'facts' | 'email_subject' | 'email_body' | 'owner_name' | 'owner_first_name' | 'email' | 'email_kind'>>;

/**
 * Ce que le brouillon change par rapport à la fiche enregistrée (vide : rien à enregistrer). Un mail resté sur le
 * texte proposé n'est pas stocké : il continue de suivre les hypothèses jusqu'à la validation.
 */
export function correctionsOf(p: ProspectRow, d: ProspectDraft, url: string): CorrectionPatch {
  const next = draftRow(p, d);
  const patch: CorrectionPatch = {};
  if (!same(next.hypotheses, p.hypotheses)) patch.hypotheses = next.hypotheses;
  const optional = new Set<HypothesisKey>(OPTIONAL_HYPOTHESIS_KEYS);
  // Un chiffre obligatoire sans provenance enregistrée compte comme « supposé » ; un facultatif absent n'en a pas.
  const stored = (k: HypothesisKey) => p.sources?.[k] ?? (optional.has(k) ? null : { kind: 'suppose' });
  if (ALL_HYPOTHESIS_KEYS.some((k) => !same(next.sources[k] ?? null, stored(k)))) {
    const merged = { ...(p.sources ?? {}), ...next.sources };
    for (const k of OPTIONAL_HYPOTHESIS_KEYS) if (!next.sources[k]) delete merged[k];
    patch.sources = merged;
  }
  if (!same(next.facts, p.facts ?? [])) patch.facts = next.facts;
  for (const k of ['owner_name', 'owner_first_name', 'email', 'email_kind'] as const) {
    if ((next[k] ?? null) !== (p[k] ?? null)) (patch as Record<string, unknown>)[k] = next[k];
  }
  if (d.emailAuto) {
    // Un texte proposé déjà stocké (fiche validée puis rouverte, par exemple) n'est effacé que s'il ne dit plus la même chose.
    const shown = emailDraft(next, url);
    const stored = !!(p.email_subject || p.email_body);
    if (stored && (!shown || shown.subject !== p.email_subject || shown.body !== p.email_body)) { patch.email_subject = null; patch.email_body = null; }
  } else {
    if (text(d.subject) !== text(p.email_subject ?? '')) patch.email_subject = text(d.subject);
    if (text(d.body) !== text(p.email_body ?? '')) patch.email_body = text(d.body);
  }
  return patch;
}
