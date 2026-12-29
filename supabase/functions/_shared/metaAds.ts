// Meta Ads en lecture (phase 56, repris du hub Daftime Portugal, D-72) : construction des requêtes à l'API Marketing
// (point d'entrée Insights), lecture des lignes rendues, erreurs, et calculs d'affichage (sommes, taux, résultat retenu).
// Module pur : aucune I/O. Utilisé par l'edge function meta-ads-sync et par l'écran « Publicités » de l'équipe.
// Pas de conversion de devise ici (contrairement au hub) : le compte publicitaire du cabinet est en dirhams, comme
// la plateforme. Référence : developers.facebook.com, Marketing API → Insights (GET /act_<id>/insights).

export const META_API_VERSION = 'v25.0';
export const GRAPH = 'https://graph.facebook.com';
// Une ligne par publicité et par jour. La portée n'est pas relevée ici : elle ne s'additionne ni entre jours ni entre
// publicités (voir reachUrl). `conversions` porte les événements que `actions` range en vrac sous « custom » : rendez-vous
// pris (schedule), contact…
export const INSIGHT_FIELDS = ['campaign_id', 'campaign_name', 'adset_id', 'adset_name', 'ad_id', 'ad_name', 'objective', 'spend', 'impressions', 'clicks', 'inline_link_clicks', 'actions', 'conversions', 'account_currency', 'date_start'];
export const FIRST_SYNC_DAYS = 90;
// Meta corrige ses chiffres pendant quelques jours (attribution des conversions) : chaque relevé reprend la semaine.
export const REFRESH_DAYS = 7;

export const apiVersion = (v: unknown): string => (typeof v === 'string' && /^v\d{1,2}\.\d$/.test(v.trim()) ? v.trim() : META_API_VERSION);

// « act_123 », « 123 », « 1234-5678 » → « 123… » ; null si ce n'est pas un identifiant de compte publicitaire.
export function normalizeAccountId(raw: unknown): string | null {
  const s = String(raw ?? '').trim().replace(/^act_/i, '').replace(/[\s-]/g, '');
  return /^\d{5,20}$/.test(s) ? s : null;
}

export const accountUrl = (version: string, accountId: string): string =>
  `${GRAPH}/${version}/act_${accountId}?fields=name,currency,account_status,timezone_name`;

// `after` : curseur de la page suivante (paging.cursors.after). Le jeton ne passe jamais dans l'URL : il va en en-tête.
export function insightsUrl(version: string, accountId: string, range: { since: string; until: string }, after?: string | null): string {
  const p = new URLSearchParams({
    level: 'ad', time_increment: '1', limit: '500',
    fields: INSIGHT_FIELDS.join(','),
    time_range: JSON.stringify({ since: range.since, until: range.until }),
  });
  if (after) p.set('after', after);
  return `${GRAPH}/${version}/act_${accountId}/insights?${p.toString()}`;
}

// Portée et répétition : Meta les calcule sur la période entière et pour un niveau donné (une personne vue deux jours
// ne compte qu'une fois), elles se demandent donc à part, sans découpage par jour. Chaque relevé en garde un état sur
// deux fenêtres fixes (REACH_WINDOWS, phase 86) ; pour toute autre période, l'écran les demande à Meta.
export const REACH_FIELDS = ['campaign_id', 'campaign_name', 'adset_id', 'ad_id', 'reach', 'frequency', 'impressions'];
export function reachUrl(version: string, accountId: string, range: { since: string; until: string }, level: Level, after?: string | null): string {
  const p = new URLSearchParams({ level, limit: '500', fields: REACH_FIELDS.join(','), time_range: JSON.stringify({ since: range.since, until: range.until }) });
  if (after) p.set('after', after);
  return `${GRAPH}/${version}/act_${accountId}/insights?${p.toString()}`;
}
export interface ReachRow { id: string; campaign_name: string | null; reach: number; frequency: number | null }
export function parseReach(raw: unknown, level: Level): ReachRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = str(r[`${level}_id`]); const reach = Math.round(num(r.reach));
  if (!id || !reach) return null;
  const f = num(r.frequency) || num(r.impressions) / reach;
  return { id, campaign_name: str(r.campaign_name), reach, frequency: f > 0 ? Math.round(f * 100) / 100 : null };
}
// Période demandée par l'écran : deux dates civiles dans l'ordre, au plus 400 jours.
export function validRange(since: unknown, until: unknown): { since: string; until: string } | null {
  const ok = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
  if (!ok(since) || !ok(until) || since > until) return null;
  return (Date.parse(`${until}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000 > 400 ? null : { since, until };
}

// --- Dates civiles -------------------------------------------------------------------------------------------------
const addDays = (ymd: string, n: number): string => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

// Fenêtre d'un relevé : 90 jours la première fois, sinon depuis une semaine avant le dernier relevé (au plus 90 jours).
export function syncWindow(today: string, lastSyncDay: string | null): { since: string; until: string } {
  if (!lastSyncDay) return { since: addDays(today, -(FIRST_SYNC_DAYS - 1)), until: today };
  const since = addDays(lastSyncDay, -REFRESH_DAYS);
  const floor = addDays(today, -(FIRST_SYNC_DAYS - 1));
  return { since: since < floor ? floor : since > today ? today : since, until: today };
}

export const PERIODS = ['7d', '30d', '90d', 'month', 'last_month'] as const;
export type Period = (typeof PERIODS)[number];
export function periodRange(p: Period, today: string): { since: string; until: string } {
  if (p === 'month') return { since: `${today.slice(0, 7)}-01`, until: today };
  if (p === 'last_month') {
    const first = `${today.slice(0, 7)}-01`;
    const end = addDays(first, -1);
    return { since: `${end.slice(0, 7)}-01`, until: end };
  }
  // « N derniers jours » comme dans le gestionnaire de Meta : N jours complets, aujourd'hui exclu.
  const n = p === '7d' ? 7 : p === '30d' ? 30 : 90;
  return { since: addDays(today, -n), until: addDays(today, -1) };
}

// États de portée et répétition gardés à chaque relevé (phase 86) : mêmes périodes que les boutons « 7 jours » et
// « 30 jours » de l'écran, pour que la base et l'écran disent le même chiffre.
export const REACH_WINDOWS = [7, 30] as const;
export type ReachWindow = (typeof REACH_WINDOWS)[number];
export const reachWindowRange = (days: ReachWindow, today: string): { since: string; until: string } => periodRange(days === 7 ? '7d' : '30d', today);
export interface ReachSnapshot { level: Level; entity_id: string; window_days: ReachWindow; since: string; until: string; reach: number; frequency: number | null }
export function reachSnapshots(days: ReachWindow, range: { since: string; until: string }, levels: Partial<Record<Level, readonly Pick<ReachRow, 'id' | 'reach' | 'frequency'>[]>>): ReachSnapshot[] {
  return LEVELS.flatMap((level) => (levels[level] ?? []).map((r) => ({ level, entity_id: r.id, window_days: days, since: range.since, until: range.until, reach: r.reach, frequency: r.frequency })));
}

// Période choisie à la main (onglet Publicités) : dates civiles, la fin ne dépasse pas aujourd'hui, au plus 400 jours
// (la limite des relevés de portée). null si la saisie n'est pas encore une période lisible.
export const CUSTOM_MAX_DAYS = 400;
export function customRange(since: string, until: string, today: string): { since: string; until: string } | null {
  return validRange(since, until <= today ? until : today);
}

// --- Lecture d'une ligne ---------------------------------------------------------------------------------------------
export interface InsightRow {
  day: string; campaign_id: string; campaign_name: string | null; adset_id: string; adset_name: string | null; ad_id: string; ad_name: string | null;
  objective: string | null; spend: number; impressions: number; clicks: number; link_clicks: number; actions: Record<string, number>; currency: string | null;
}

const num = (v: unknown): number => { const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : 0; };
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

// Ligne rendue par Meta → ligne de la plateforme ; null si elle n'a ni publicité ni jour (rien à ranger).
export function parseInsight(raw: unknown): InsightRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const ad = str(r.ad_id), day = str(r.date_start), campaign = str(r.campaign_id);
  if (!ad || !campaign || !day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const actions: Record<string, number> = {};
  const read = (list: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const a of Array.isArray(list) ? list : []) {
      if (!a || typeof a !== 'object') continue;
      const t = str((a as Record<string, unknown>).action_type); const v = num((a as Record<string, unknown>).value);
      if (t && v > 0) out[t] = (out[t] ?? 0) + v;
    }
    return out;
  };
  // un même événement publié dans les deux listes ne compte qu'une fois
  for (const src of [read(r.actions), read(r.conversions)]) for (const [t, v] of Object.entries(src)) actions[t] = Math.max(actions[t] ?? 0, v);
  return {
    day, campaign_id: campaign, campaign_name: str(r.campaign_name), adset_id: str(r.adset_id) ?? '', adset_name: str(r.adset_name), ad_id: ad, ad_name: str(r.ad_name),
    objective: str(r.objective), spend: Math.round(num(r.spend) * 100) / 100, impressions: Math.round(num(r.impressions)), clicks: Math.round(num(r.clicks)),
    link_clicks: Math.round(num(r.inline_link_clicks)), actions, currency: str(r.account_currency),
  };
}

// \p{M} : toutes les marques diacritiques. Ecrit ainsi plutot qu'avec une plage de codes : une sequence d'echappement
// Unicode ne survit pas toujours a un deploiement colle a la main.
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// Filtre de campagnes : fragments séparés par des virgules, sans casse ni accents ; vide = toutes les campagnes.
// Le compte publicitaire est partagé entre les bureaux : la plateforme ne garde que les campagnes « dashboard ».
export function matchesCampaign(name: string | null | undefined, filter: string | null | undefined): boolean {
  const parts = String(filter ?? '').split(',').map((p) => fold(p.trim())).filter(Boolean);
  if (!parts.length) return true;
  const n = fold(name ?? '');
  return parts.some((p) => n.includes(p));
}

// --- Erreurs de Meta ---------------------------------------------------------------------------------------------------
export type MetaFailure = 'token_invalid' | 'permission' | 'rate_limited' | 'bad_account' | 'meta_error';
export function metaError(status: number, body: unknown): { reason: MetaFailure; message: string } {
  const e = (body && typeof body === 'object' ? (body as Record<string, unknown>).error : null) as Record<string, unknown> | null;
  const code = Number(e?.code ?? 0);
  const message = String(e?.message ?? `HTTP ${status}`).slice(0, 300);
  if (code === 190 || status === 401) return { reason: 'token_invalid', message };
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code >= 80000 && code <= 80014) || status === 429) return { reason: 'rate_limited', message };
  if (code === 10 || (code >= 200 && code <= 299) || status === 403) return { reason: 'permission', message };
  if (code === 100 || code === 803 || status === 404) return { reason: 'bad_account', message };
  return { reason: 'meta_error', message };
}

// --- Calculs d'affichage -------------------------------------------------------------------------------------------------
export interface Totals { spend: number; impressions: number; clicks: number; link_clicks: number; actions: Record<string, number> }
type Summable = Pick<InsightRow, 'spend' | 'impressions' | 'clicks' | 'link_clicks' | 'actions'>;

export function sumRows(rows: readonly Summable[]): Totals {
  const t: Totals = { spend: 0, impressions: 0, clicks: 0, link_clicks: 0, actions: {} };
  for (const r of rows) {
    t.spend += Number(r.spend) || 0; t.impressions += Number(r.impressions) || 0; t.clicks += Number(r.clicks) || 0; t.link_clicks += Number(r.link_clicks) || 0;
    for (const [k, v] of Object.entries(r.actions ?? {})) t.actions[k] = (t.actions[k] ?? 0) + (Number(v) || 0);
  }
  t.spend = Math.round(t.spend * 100) / 100;
  return t;
}

// Ce que Meta appelle « résultat » dépend de l'objectif de la campagne. On retient la première famille qui a
// compté quelque chose, de la plus proche d'un client à la plus lointaine : un rendez-vous pris vaut plus qu'un
// « prospect », qui n'est souvent qu'un clic sur le bouton de la page. Dans une famille, Meta publie souvent le même
// événement sous plusieurs noms (total et détail) : on prend le plus grand, pas la somme.
export const RESULT_KINDS = ['schedule', 'lead', 'contact', 'message', 'landing', 'link'] as const;
export type ResultKind = (typeof RESULT_KINDS)[number];
export const RESULT_ACTIONS: Record<ResultKind, readonly string[]> = {
  lead: ['lead', 'onsite_conversion.lead_grouped', 'offsite_conversion.fb_pixel_lead', 'onsite_web_lead', 'leadgen_grouped'],
  schedule: ['schedule_total', 'schedule_website', 'offsite_conversion.fb_pixel_schedule'],
  contact: ['contact_total', 'contact_website', 'offsite_conversion.fb_pixel_contact'],
  message: ['onsite_conversion.messaging_conversation_started_7d', 'onsite_conversion.total_messaging_connection'],
  landing: ['landing_page_view'],
  link: ['link_click'],
};
export function resultOf(actions: Record<string, number> | null | undefined, kinds: readonly ResultKind[] = RESULT_KINDS): { kind: ResultKind; value: number } | null {
  for (const kind of kinds) {
    const value = Math.max(0, ...RESULT_ACTIONS[kind].map((a) => Number(actions?.[a]) || 0));
    if (value > 0) return { kind, value };
  }
  return null;
}

export interface Rates { ctr: number | null; cpc: number | null; cpm: number | null; result: { kind: ResultKind; value: number } | null; costPerResult: number | null }
// Famille de résultat d'une période : celle du total, appliquée ensuite à chaque ligne pour qu'une colonne dise une seule chose.
export const resultKind = (t: Totals): ResultKind | null => resultOf(t.actions)?.kind ?? null;
const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
// Taux de clic et coût par clic sur les clics vers le lien (ceux qui sortent de Meta), pas sur tous les clics.
export function rates(t: Totals, kind?: ResultKind): Rates {
  const result = resultOf(t.actions, kind ? [kind] : RESULT_KINDS);
  return {
    ctr: ratio(t.link_clicks, t.impressions), cpc: ratio(t.spend, t.link_clicks), cpm: t.impressions > 0 ? (t.spend / t.impressions) * 1000 : null,
    result, costPerResult: result ? ratio(t.spend, result.value) : null,
  };
}

export const LEVELS = ['campaign', 'adset', 'ad'] as const;
export type Level = (typeof LEVELS)[number];
export interface Group { id: string; name: string; parent: string | null; totals: Totals; days: number }
type Groupable = Summable & Pick<InsightRow, 'day' | 'campaign_id' | 'campaign_name' | 'adset_id' | 'adset_name' | 'ad_id' | 'ad_name'>;

// Regroupement par campagne, ensemble ou publicité, trié par dépense décroissante.
export function groupBy(rows: readonly Groupable[], level: Level): Group[] {
  const map = new Map<string, { name: string; parent: string | null; rows: Groupable[]; days: Set<string> }>();
  for (const r of rows) {
    const id = level === 'campaign' ? r.campaign_id : level === 'adset' ? r.adset_id || r.campaign_id : r.ad_id;
    const name = (level === 'campaign' ? r.campaign_name : level === 'adset' ? r.adset_name : r.ad_name) ?? id;
    const parent = level === 'campaign' ? null : level === 'adset' ? r.campaign_name : r.adset_name ?? r.campaign_name;
    const g = map.get(id) ?? { name, parent: parent ?? null, rows: [], days: new Set<string>() };
    g.rows.push(r); g.days.add(r.day); g.name = name;
    map.set(id, g);
  }
  return [...map.entries()].map(([id, g]) => ({ id, name: g.name, parent: g.parent, totals: sumRows(g.rows), days: g.days.size }))
    .sort((a, b) => b.totals.spend - a.totals.spend || a.name.localeCompare(b.name));
}

// Dépense jour par jour sur toute la période, jours sans diffusion compris (à zéro).
export function byDay(rows: readonly Pick<InsightRow, 'day' | 'spend'>[], range: { since: string; until: string }): { day: string; spend: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.day, (m.get(r.day) ?? 0) + (Number(r.spend) || 0));
  const out: { day: string; spend: number }[] = [];
  for (let d = range.since; d <= range.until && out.length < 400; d = addDays(d, 1)) out.push({ day: d, spend: Math.round((m.get(d) ?? 0) * 100) / 100 });
  return out;
}
