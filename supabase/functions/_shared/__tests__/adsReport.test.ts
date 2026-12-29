import { describe, expect, it } from 'vitest';
import { buildAdsReport, renderAdsReport, reportRanges, TIRED, type ReportLead, type ReportReach } from '../adsReport.ts';
import type { InsightRow } from '../metaAds.ts';

const TODAY = '2027-01-08';   // un vendredi : semaine du 1er au 7 janvier
const row = (o: Partial<InsightRow> = {}): InsightRow => ({
  day: '2027-01-05', campaign_id: 'c1', campaign_name: 'Dashboard', adset_id: 'pt', adset_name: 'Testing 7.3.3 Ebook PT', ad_id: 'menu', ad_name: 'Pub 01 - Le menu', objective: null,
  spend: 50, impressions: 1000, clicks: 30, link_clicks: 20, actions: { landing_page_view: 15 }, currency: 'AED', ...o,
});
const lead = (o: Partial<ReportLead> = {}): ReportLead => ({
  id: 'l1', name: 'Camille', company: 'Le Bistrot', city: 'Portugal', created_at: '2027-01-05T09:00:00Z', origin: 'ebook-10-chiffres', stage_label: 'Contacté, à relancer',
  utm: { utm_campaign: 'c1', utm_term: 'pt', utm_content: 'menu' }, grade: 'B', booked_at: null, ...o,
});
const build = (o: Partial<Parameters<typeof buildAdsReport>[0]> = {}) => buildAdsReport({ today: TODAY, currency: 'AED', rows: [row()], reach: [], leads: [lead()], late: 0, ...o });

describe('périodes', () => {
  it('7 jours complets jusqu’à la veille, les 7 jours d’avant, et 30 jours', () => {
    expect(reportRanges(TODAY)).toEqual({ week: { since: '2027-01-01', until: '2027-01-07' }, before: { since: '2026-12-25', until: '2026-12-31' }, month: { since: '2026-12-09', until: '2027-01-07' } });
  });
  it('un lead se compte au jour de Dubaï : 21 h UTC la veille du début, c’est déjà la semaine', () => {
    const r = build({ leads: [lead({ id: 'a', created_at: '2026-12-31T21:00:00Z' }), lead({ id: 'b', created_at: '2026-12-31T19:00:00Z' }), lead({ id: 'c', created_at: '2027-01-07T21:00:00Z' })] });
    expect([r.total.week.leads, r.total.before.leads, r.total.month.leads]).toEqual([1, 1, 2]);
  });
});

describe('chiffres', () => {
  it('calculs de la semaine, comparés à la semaine d’avant et aux 30 jours', () => {
    const r = build({ rows: [row(), row({ day: '2026-12-28', spend: 30, link_clicks: 10 }), row({ day: '2026-12-12', spend: 20, link_clicks: 10 })] });
    expect(r.total.week).toMatchObject({ spend: 50, clicks: 20, visits: 15, leads: 1, cpm: 50, cpc: 2.5, ctr: 0.02, perLead: 50, booked: 0, perBooked: null });
    expect(r.total.before).toMatchObject({ spend: 30, cpc: 3, leads: 0, perLead: null });
    expect(r.total.month).toMatchObject({ spend: 100, clicks: 40, leads: 1, perLead: 100 });
  });
  it('un rendez-vous compte la semaine où il est obtenu, même pour un lead plus ancien', () => {
    const r = build({ leads: [lead({ created_at: '2026-12-15T09:00:00Z', booked_at: '2027-01-06T10:00:00Z' })] });
    expect(r.total.week).toMatchObject({ leads: 0, booked: 1, perBooked: 50 });
    expect(r.ads[0].week).toMatchObject({ leads: 0, booked: 1 });
  });
  it('rattache par la pub, sinon par l’ensemble ; un e-book sans marqueur reste dans le total ; un lead d’ailleurs est ignoré', () => {
    const r = build({ leads: [
      lead({ id: 'pub' }), lead({ id: 'ensemble', utm: { utm_campaign: 'c1', utm_term: 'pt', utm_content: '{{ad.id}}' } }),
      lead({ id: 'sans', utm: {} }), lead({ id: 'ailleurs', origin: 'ecommerce', utm: { utm_campaign: 'autre' } }), lead({ id: 'video', origin: 'restauration' }),
    ] });
    expect(r.total.week.leads).toBe(4); expect(r.sets[0].week.leads).toBe(3); expect(r.ads[0].week.leads).toBe(2); expect(r.unplaced).toBe(2);
  });
  it('répétition : la ligne exacte de la période, jamais une autre semaine ; d’ensemble seulement pour une campagne unique', () => {
    const reach: ReportReach[] = [
      { level: 'campaign', entity_id: 'c1', window_days: 7, until: '2027-01-07', frequency: 2.4 }, { level: 'campaign', entity_id: 'c1', window_days: 30, until: '2027-01-07', frequency: 3.1 },
      { level: 'adset', entity_id: 'pt', window_days: 7, until: '2027-01-06', frequency: 9 },
    ];
    const r = build({ reach });
    expect([r.total.week.frequency, r.total.before.frequency, r.total.month.frequency, r.sets[0].week.frequency]).toEqual([2.4, null, 3.1, null]);
    expect(build({ reach, rows: [row(), row({ campaign_id: 'c2', ad_id: 'x' })] }).total.week.frequency).toBeNull();
  });
});

describe('remarques', () => {
  const tired = (frequency: number): ReportReach[] => [{ level: 'adset', entity_id: 'pt', window_days: 7, until: '2027-01-07', frequency }];
  it('audience fatiguée, à partir du repère', () => {
    expect(build({ reach: tired(TIRED) }).remarks).toHaveLength(1); expect(build({ reach: tired(TIRED - 0.1) }).remarks).toEqual([]);
  });
  it('pub qui dépense sans lead : jugée sur 30 jours, et seulement si elle tourne encore', () => {
    const dry = [row(), row({ ad_id: 'salle', ad_name: 'Salle pleine', spend: 60 }), row({ ad_id: 'salle', ad_name: 'Salle pleine', spend: 260, day: '2026-12-20' }), row({ ad_id: 'vieille', ad_name: 'Vieille', spend: 900, day: '2026-12-15' })];
    const leads = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => lead({ id: `l${i}` }));   // 1 270 AED pour 8 leads : seuil à 318 AED
    expect(build({ rows: dry, leads }).remarks).toEqual(['Salle pleine : 320\u00a0AED en 30 jours, aucun lead.']);
    expect(build({ rows: dry, leads: [...leads, lead({ id: 'x', utm: { utm_content: 'salle' } })] }).remarks).toEqual([]);
  });
  it('coût par clic : signalé à partir de 30 % d’écart et de 20 clics de chaque côté', () => {
    const cpc = (spend: number, link_clicks: number) => build({ rows: [row(), row({ day: '2026-12-28', spend, link_clicks })] }).remarks;
    expect(cpc(30, 20)[0]).toContain('hausse de 67 %'); expect(cpc(45, 20)).toEqual([]); expect(cpc(15, 10)).toEqual([]);
  });
  it('relances en retard', () => expect(build({ late: 8 }).remarks[0]).toContain('8 leads en retard'));
});

describe('mail', () => {
  it('objet, tous les indicateurs demandés, et texte équivalent', () => {
    const m = renderAdsReport(build(), 'Fabio');
    expect(m.subject).toBe('Tes pubs du 1er au 7 janvier : 50 AED, 1 lead, 0 rendez-vous');
    for (const x of ['Dépensé', 'Impressions', 'CPM', 'Répétition', 'Clics', 'CTR', 'CPC', 'Visites', 'Leads', 'Coût par lead', 'Rendez-vous', 'Coût par RDV']) { expect(m.html).toContain(x); expect(m.text).toContain(x); }
    expect(m.text).toContain('Ebook PT : 50 AED'); expect(m.text).not.toContain('Testing');
  });
  it('échappe ce que les leads et Meta écrivent', () => {
    const m = renderAdsReport(build({ rows: [row({ ad_name: '<b>x</b>' })], leads: [lead({ name: '<script>', company: 'A & B' })] }), 'Fabio');
    expect(m.html).not.toContain('<script>'); expect(m.html).not.toContain('<b>x</b>'); expect(m.html).toContain('A &amp; B');
  });
  it('semaine sans dépense, et relevé Meta en échec : le mail reste lisible et le dit', () => {
    const m = renderAdsReport(build({ rows: [], leads: [], stale: 'Meta n’a pas répondu ce matin.' }), 'Fabio');
    expect(m.text).toContain('Aucune dépense'); expect(m.text).toContain('Meta n’a pas répondu'); expect(m.text).not.toMatch(/NaN|Infinity|undefined|null/);
  });
});
