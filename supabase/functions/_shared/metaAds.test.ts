import { describe, expect, it } from 'vitest';
import {
  accountUrl, apiVersion, byDay, groupBy, insightsUrl, matchesCampaign, metaError, normalizeAccountId, parseInsight, parseReach, periodRange, rates, reachSnapshots, reachUrl, reachWindowRange, resultKind, resultOf, sumRows, validRange, customRange,
  syncWindow, type InsightRow,
} from './metaAds';

const row = (p: Partial<InsightRow>): InsightRow => ({
  day: '2026-11-20', campaign_id: 'c1', campaign_name: 'PT | Leads indépendants', adset_id: 's1', adset_name: 'Lisbonne 30-55', ad_id: 'a1', ad_name: 'Vidéo témoignage',
  objective: 'OUTCOME_LEADS', spend: 10, impressions: 1000, clicks: 30, link_clicks: 20, actions: {}, currency: 'EUR', ...p,
});

describe('requêtes', () => {
  it('identifiant de compte publicitaire : avec ou sans « act_ », sans espaces ; refuse le reste', () => {
    expect(normalizeAccountId('act_1234567890')).toBe('1234567890');
    expect(normalizeAccountId(' 1234 5678-90 ')).toBe('1234567890');
    expect(normalizeAccountId('ACT_1234567890')).toBe('1234567890');
    expect(normalizeAccountId('mon compte')).toBeNull();
    expect(normalizeAccountId('123')).toBeNull();
    expect(normalizeAccountId(null)).toBeNull();
  });

  it('version de l\'API : celle du réglage si elle est bien formée, sinon la version par défaut', () => {
    expect(apiVersion('v26.0')).toBe('v26.0');
    expect(apiVersion('26')).toBe('v25.0');
    expect(apiVersion(undefined)).toBe('v25.0');
  });

  it('URL du compte et des statistiques : par publicité, par jour, sans le jeton', () => {
    expect(accountUrl('v25.0', '123456')).toBe('https://graph.facebook.com/v25.0/act_123456?fields=name,currency,account_status,timezone_name');
    const u = new URL(insightsUrl('v25.0', '123456', { since: '2026-11-01', until: '2026-11-30' }));
    expect(u.pathname).toBe('/v25.0/act_123456/insights');
    expect(u.searchParams.get('level')).toBe('ad');
    expect(u.searchParams.get('time_increment')).toBe('1');
    expect(JSON.parse(u.searchParams.get('time_range')!)).toEqual({ since: '2026-11-01', until: '2026-11-30' });
    expect(u.searchParams.get('fields')).toContain('inline_link_clicks');
    expect(u.search).not.toContain('access_token');
    expect(new URL(insightsUrl('v25.0', '123456', { since: '2026-11-01', until: '2026-11-30' }, 'CURSOR')).searchParams.get('after')).toBe('CURSOR');
  });

  it('fenêtre : 90 jours la première fois, puis la semaine d\'avant le dernier relevé, jamais plus de 90 jours', () => {
    expect(syncWindow('2026-12-02', null)).toEqual({ since: '2026-09-04', until: '2026-12-02' });
    expect(syncWindow('2026-12-02', '2026-12-01')).toEqual({ since: '2026-11-24', until: '2026-12-02' });
    expect(syncWindow('2026-12-02', '2026-01-01')).toEqual({ since: '2026-09-04', until: '2026-12-02' });
  });

  it('périodes de l\'écran', () => {
    // comme dans le gestionnaire de Meta : des jours complets, aujourd'hui exclu
    expect(periodRange('7d', '2026-12-02')).toEqual({ since: '2026-11-25', until: '2026-12-01' });
    expect(periodRange('30d', '2026-12-02')).toEqual({ since: '2026-11-02', until: '2026-12-01' });
    expect(periodRange('month', '2026-12-02')).toEqual({ since: '2026-12-01', until: '2026-12-02' });
    expect(periodRange('last_month', '2026-12-02')).toEqual({ since: '2026-11-01', until: '2026-11-30' });
    expect(periodRange('last_month', '2027-01-15')).toEqual({ since: '2026-12-01', until: '2026-12-31' });
  });
});

describe('lecture d\'une ligne de Meta', () => {
  it('nombres en texte, actions en liste, clics vers le lien', () => {
    const r = parseInsight({
      campaign_id: '1', campaign_name: 'PT | Leads', adset_id: '2', adset_name: 'Lisbonne', ad_id: '3', ad_name: 'Vidéo', objective: 'OUTCOME_LEADS',
      spend: '12.345', impressions: '1500', clicks: '40', inline_link_clicks: '25', account_currency: 'EUR', date_start: '2026-11-20', date_stop: '2026-11-20',
      actions: [{ action_type: 'link_click', value: '25' }, { action_type: 'lead', value: '2' }, { action_type: 'lead', value: '1' }, { action_type: 'vide', value: '0' }, null],
    });
    expect(r).toEqual({
      day: '2026-11-20', campaign_id: '1', campaign_name: 'PT | Leads', adset_id: '2', adset_name: 'Lisbonne', ad_id: '3', ad_name: 'Vidéo', objective: 'OUTCOME_LEADS',
      spend: 12.35, impressions: 1500, clicks: 40, link_clicks: 25, actions: { link_click: 25, lead: 3 }, currency: 'EUR',
    });
  });

  it('une ligne sans publicité, sans campagne ou sans jour est écartée ; les champs absents valent zéro', () => {
    expect(parseInsight({ campaign_id: '1', date_start: '2026-11-20' })).toBeNull();
    expect(parseInsight({ ad_id: '3', campaign_id: '1', date_start: 'hier' })).toBeNull();
    expect(parseInsight('x')).toBeNull();
    expect(parseInsight({ ad_id: '3', campaign_id: '1', date_start: '2026-11-20' })).toMatchObject({ spend: 0, impressions: 0, link_clicks: 0, actions: {}, adset_id: '' });
  });

  it('filtre de campagnes : fragments, sans casse ni accents ; vide = tout', () => {
    expect(matchesCampaign('PT | Leads indépendants', '')).toBe(true);
    expect(matchesCampaign('PT | Leads indépendants', 'pt |')).toBe(true);
    expect(matchesCampaign('UAE | Golden visa', 'pt |, portugal')).toBe(false);
    expect(matchesCampaign('Portugal Independants', 'indépendants')).toBe(true);
    expect(matchesCampaign(null, 'pt')).toBe(false);
  });
});

describe('erreurs de Meta', () => {
  it('jeton, droits, limites, compte', () => {
    expect(metaError(400, { error: { code: 190, message: 'Error validating access token' } }).reason).toBe('token_invalid');
    expect(metaError(400, { error: { code: 200, message: 'Permissions error' } }).reason).toBe('permission');
    expect(metaError(400, { error: { code: 17, message: 'User request limit reached' } }).reason).toBe('rate_limited');
    expect(metaError(400, { error: { code: 80004, message: 'too many calls' } }).reason).toBe('rate_limited');
    expect(metaError(400, { error: { code: 100, message: 'Invalid parameter' } }).reason).toBe('bad_account');
    expect(metaError(500, null)).toEqual({ reason: 'meta_error', message: 'HTTP 500' });
  });
});

describe('calculs d\'affichage', () => {
  it('sommes et taux : clics vers le lien, coût pour mille, coût par résultat', () => {
    const t = sumRows([row({ actions: { lead: 2, link_click: 20 } }), row({ day: '2026-11-21', spend: 15.5, impressions: 2000, link_clicks: 30, actions: { lead: 1 } })]);
    expect(t).toEqual({ spend: 25.5, impressions: 3000, clicks: 60, link_clicks: 50, actions: { lead: 3, link_click: 20 } });
    const r = rates(t);
    expect(r.ctr).toBeCloseTo(50 / 3000); expect(r.cpc).toBeCloseTo(0.51); expect(r.cpm).toBeCloseTo(8.5);
    expect(r.result).toEqual({ kind: 'lead', value: 3 }); expect(r.costPerResult).toBeCloseTo(8.5);
  });

  it('sans diffusion : aucun taux inventé', () => {
    expect(rates(sumRows([]))).toEqual({ ctr: null, cpc: null, cpm: null, result: null, costPerResult: null });
  });

  it('résultat retenu : la famille la plus proche d\'un client ; dans une famille le plus grand, pas la somme', () => {
    expect(resultOf({ link_click: 40, landing_page_view: 30 })).toEqual({ kind: 'landing', value: 30 });
    expect(resultOf({ lead: 3, 'offsite_conversion.fb_pixel_lead': 3, link_click: 40 })).toEqual({ kind: 'lead', value: 3 });
    // un rendez-vous pris passe avant un « prospect »
    expect(resultOf({ lead: 52, schedule_total: 23, schedule_website: 23, link_click: 668 })).toEqual({ kind: 'schedule', value: 23 });
    expect(resultKind({ spend: 1, impressions: 1, clicks: 1, link_clicks: 1, actions: { lead: 2 } })).toBe('lead');
    expect(resultKind({ spend: 0, impressions: 0, clicks: 0, link_clicks: 0, actions: {} })).toBeNull();
    expect(resultOf({ 'onsite_conversion.messaging_conversation_started_7d': 5, lead: 0 })).toEqual({ kind: 'message', value: 5 });
    expect(resultOf({ lead: 3, link_click: 40 }, ['link'])).toEqual({ kind: 'link', value: 40 });
    expect(resultOf({})).toBeNull(); expect(resultOf(null)).toBeNull();
  });

  it('regroupe par campagne, ensemble ou publicité, par dépense décroissante', () => {
    const rows = [
      row({}), row({ day: '2026-11-21', spend: 5 }),
      row({ campaign_id: 'c2', campaign_name: 'PT | Sociétés', adset_id: 's2', adset_name: 'Porto', ad_id: 'a2', ad_name: 'Carrousel', spend: 40 }),
      row({ ad_id: 'a3', ad_name: 'Image', spend: 1 }),
    ];
    expect(groupBy(rows, 'campaign').map((g) => [g.name, g.totals.spend, g.days])).toEqual([['PT | Sociétés', 40, 1], ['PT | Leads indépendants', 16, 2]]);
    expect(groupBy(rows, 'adset').map((g) => [g.name, g.parent])).toEqual([['Porto', 'PT | Sociétés'], ['Lisbonne 30-55', 'PT | Leads indépendants']]);
    expect(groupBy(rows, 'ad').map((g) => g.name)).toEqual(['Carrousel', 'Vidéo témoignage', 'Image']);
  });

  it('dépense par jour : tous les jours de la période, à zéro sans diffusion', () => {
    expect(byDay([row({}), row({ spend: 2.5 }), row({ day: '2026-11-22', spend: 1 })], { since: '2026-11-19', until: '2026-11-22' }))
      .toEqual([{ day: '2026-11-19', spend: 0 }, { day: '2026-11-20', spend: 12.5 }, { day: '2026-11-21', spend: 0 }, { day: '2026-11-22', spend: 1 }]);
  });

  it('portée et répétition : demandées sur la période entière, par niveau', () => {
    const u = new URL(reachUrl('v25.0', '123456', { since: '2026-11-02', until: '2026-12-01' }, 'adset'));
    expect(u.pathname).toBe('/v25.0/act_123456/insights');
    expect(u.searchParams.get('level')).toBe('adset');
    expect(u.searchParams.get('time_increment')).toBeNull();
    expect(u.searchParams.get('fields')).toContain('frequency');
    expect(u.search).not.toContain('access_token');
    expect(parseReach({ adset_id: 's1', campaign_name: 'Portugal - Accounting', reach: '23268', frequency: '2.570010', impressions: '59799' }, 'adset'))
      .toEqual({ id: 's1', campaign_name: 'Portugal - Accounting', reach: 23268, frequency: 2.57 });
    // sans la répétition, elle se déduit : impressions / portée
    expect(parseReach({ campaign_id: 'c1', reach: '2000', impressions: '3320' }, 'campaign')?.frequency).toBe(1.66);
    expect(parseReach({ campaign_id: 'c1', reach: '0' }, 'campaign')).toBeNull();
    expect(parseReach({ adset_id: 's1', reach: '10' }, 'ad')).toBeNull();
  });

  it('répétition gardée en base : mêmes jours que les boutons 7 et 30 jours, une ligne par niveau et par entité', () => {
    expect(reachWindowRange(7, '2026-12-29')).toEqual(periodRange('7d', '2026-12-29'));
    expect(reachWindowRange(30, '2026-12-29')).toEqual(periodRange('30d', '2026-12-29'));
    const range = reachWindowRange(7, '2026-12-29');
    expect(range).toEqual({ since: '2026-12-22', until: '2026-12-28' });
    expect(reachSnapshots(7, range, { ad: [{ id: 'a1', reach: 900, frequency: 1.4 }], campaign: [{ id: 'c1', reach: 4000, frequency: null }] })).toEqual([
      { level: 'campaign', entity_id: 'c1', window_days: 7, since: '2026-12-22', until: '2026-12-28', reach: 4000, frequency: null },
      { level: 'ad', entity_id: 'a1', window_days: 7, since: '2026-12-22', until: '2026-12-28', reach: 900, frequency: 1.4 },
    ]);
    expect(reachSnapshots(30, range, {})).toEqual([]);
  });

  it('conversions : les rendez-vous pris rejoignent les actions, sans double compte', () => {
    const row = parseInsight({ ad_id: 'a1', campaign_id: 'c1', date_start: '2026-11-20', spend: '10',
      actions: [{ action_type: 'lead', value: '3' }, { action_type: 'offsite_conversion.fb_pixel_custom', value: '2' }],
      conversions: [{ action_type: 'schedule_total', value: '2' }, { action_type: 'schedule_website', value: '2' }, { action_type: 'lead', value: '3' }] })!;
    expect(row.actions).toEqual({ lead: 3, 'offsite_conversion.fb_pixel_custom': 2, schedule_total: 2, schedule_website: 2 });
    expect(resultOf(row.actions)).toEqual({ kind: 'schedule', value: 2 });
  });

  it('période demandée par l\'écran : deux dates dans l\'ordre, pas plus de 400 jours', () => {
    expect(validRange('2026-11-02', '2026-12-01')).toEqual({ since: '2026-11-02', until: '2026-12-01' });
    expect(validRange('2026-12-01', '2026-11-02')).toBeNull();
    expect(validRange('2025-01-01', '2026-12-01')).toBeNull();
    expect(validRange('2026-11-02', "2026-12-01'; drop")).toBeNull();
    expect(validRange(undefined, '2026-12-01')).toBeNull();
  });
});

describe('customRange', () => {
  it('garde une période choisie, ramène la fin à aujourd’hui, refuse le reste', () => {
    expect(customRange('2026-10-01', '2026-10-31', '2026-12-05')).toEqual({ since: '2026-10-01', until: '2026-10-31' });
    expect(customRange('2026-11-15', '2026-12-20', '2026-12-05')).toEqual({ since: '2026-11-15', until: '2026-12-05' });
    expect(customRange('2026-11-15', '2026-11-15', '2026-12-05')).toEqual({ since: '2026-11-15', until: '2026-11-15' });
    expect(customRange('2026-11-20', '2026-11-10', '2026-12-05')).toBeNull();
    expect(customRange('2026-12-10', '2026-12-20', '2026-12-05')).toBeNull();
    expect(customRange('', '2026-11-10', '2026-12-05')).toBeNull();
    expect(customRange('2025-01-01', '2026-12-01', '2026-12-05')).toBeNull();
  });
});
