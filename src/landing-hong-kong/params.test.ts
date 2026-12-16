import { describe, expect, it } from 'vitest';
import { HK_ORIGIN } from '@/lib/hkLeads';
import { type Angle, calFor } from './config';
import { calWithParams, withLeadContext } from './params';

const ANGLES: Angle[] = ['structure', 'emirats', 'portugal'];

describe('landings Hong Kong — provenance transmise à cal.com', () => {
  it.each(ANGLES)('%s : la pub part en metadata[…] sur l’iframe et sur le lien de repli', (angle) => {
    const base = calFor(angle);
    const cal = calWithParams(base, angle, '?a=2&utm_source=fb&utm_campaign=120250805754980352&utm_content=120250806845200352&fbclid=XYZ');
    for (const [avant, apres] of [[base.url, cal.url], [base.fullUrl, cal.fullUrl]]) {
      const u = new URL(apres);
      expect(u.origin + u.pathname).toBe(new URL(avant).origin + new URL(avant).pathname);
      expect(u.searchParams.get('metadata[utm_source]')).toBe('fb');
      expect(u.searchParams.get('metadata[utm_campaign]')).toBe('120250805754980352');
      expect(u.searchParams.get('metadata[utm_content]')).toBe('120250806845200352');
      expect(u.searchParams.get('utm_campaign')).toBe('120250805754980352');
      expect(u.searchParams.get('metadata[variant]')).toBe('2');
      expect(Object.keys(HK_ORIGIN)).toContain(u.searchParams.get('metadata[origin]'));
    }
    // les réglages de l'iframe restent en place
    expect(new URL(cal.url).searchParams.get('embed')).toBe('true');
    expect(new URL(cal.url).searchParams.get('theme')).toBe('light');
  });

  it('sans publicité, seule la page est transmise', () => {
    const u = new URL(withLeadContext(calFor('structure').fullUrl, 'structure', ''));
    expect([...u.searchParams.keys()]).toEqual(['metadata[origin]']);
    expect(u.searchParams.get('metadata[origin]')).toBe('hong-kong');
  });

  it('valeur trop longue coupée, adresse illisible rendue telle quelle', () => {
    const u = new URL(withLeadContext(calFor('structure').fullUrl, 'structure', `?utm_source=&utm_campaign=${'x'.repeat(300)}`));
    expect(u.searchParams.has('utm_source')).toBe(false);
    expect(u.searchParams.get('metadata[utm_campaign]')).toHaveLength(200);
    expect(withLeadContext('pas une adresse', 'structure', '?utm_source=fb')).toBe('pas une adresse');
  });
});
