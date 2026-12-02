import { describe, expect, it } from 'vitest';
import { CAL, LINKS } from './config';
import { withCampaignParams } from './params';

describe('LP Portugal — paramètres de campagne transmis à cal.com', () => {
  it('sans paramètre de campagne, l’adresse cal.com est inchangée', () => {
    expect(withCampaignParams(CAL.url, '')).toBe(CAL.url);
    expect(withCampaignParams(CAL.fullUrl, '?a=3')).toBe(CAL.fullUrl);
  });

  it('chaque utm_* part sous sa forme simple et sous la forme metadata[…] lue par le webhook', () => {
    const out = new URL(withCampaignParams(CAL.url, '?a=3&utm_source=meta&utm_medium=paid&utm_id=120249314681320352&utm_campaign=Portugal%20-%20Accounting&fbclid=XYZ'));
    expect(out.origin + out.pathname).toBe('https://cal.com/fabio-vieira-daftime-advisory/intro-call-daftime-portugal-20min');
    // les réglages de l'iframe restent en place
    expect(out.searchParams.get('embed')).toBe('true');
    expect(out.searchParams.get('theme')).toBe('light');
    expect(out.searchParams.get('utm_source')).toBe('meta');
    expect(out.searchParams.get('metadata[utm_source]')).toBe('meta');
    expect(out.searchParams.get('metadata[utm_id]')).toBe('120249314681320352');
    expect(out.searchParams.get('metadata[utm_campaign]')).toBe('Portugal - Accounting');
    // ni la variante de la page ni l'identifiant de clic ne partent chez cal.com
    expect(out.searchParams.get('a')).toBeNull();
    expect(out.searchParams.get('fbclid')).toBeNull();
    expect(out.searchParams.get('metadata[fbclid]')).toBeNull();
  });

  it('valeur vide ignorée, valeur trop longue coupée, adresse illisible rendue telle quelle', () => {
    const out = new URL(withCampaignParams(CAL.fullUrl, `?utm_source=&utm_campaign=${'x'.repeat(300)}`));
    expect(out.searchParams.has('utm_source')).toBe(false);
    expect(out.searchParams.get('metadata[utm_campaign]')).toHaveLength(200);
    expect(withCampaignParams('pas une adresse', '?utm_source=meta')).toBe('pas une adresse');
  });

  it('le lien du simulateur porte la campagne, pour qu’elle suive le visiteur jusqu’à son rendez-vous', () => {
    const out = new URL(withCampaignParams(LINKS.simulator, '?a=1&utm_source=meta&utm_campaign=Portugal%20-%20Accounting'));
    expect(out.origin + out.pathname).toBe('https://hub.daftimeportugal.com/simulator/');
    expect(out.searchParams.get('utm_source')).toBe('meta');
    expect(out.searchParams.get('utm_campaign')).toBe('Portugal - Accounting');
    expect(withCampaignParams(LINKS.simulator, '')).toBe(LINKS.simulator);
  });
});
