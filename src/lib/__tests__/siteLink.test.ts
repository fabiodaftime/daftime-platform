import { describe, expect, it } from 'vitest';
import { brandIsSet, fullSiteUrl, sameSite, siteFollowUp } from '../siteLink';

describe('adresse du site', () => {
  it('complète une adresse saisie sans https', () => {
    expect(fullSiteUrl(' www.lepavillon.hk ')).toBe('https://www.lepavillon.hk/');
    expect(fullSiteUrl('http://lepavillon.hk/carte')).toBe('http://lepavillon.hk/carte');
  });
  it('refuse ce qui ne ressemble pas à un site', () => {
    expect(fullSiteUrl('')).toBe('');
    expect(fullSiteUrl('pavillon')).toBe('');
    expect(fullSiteUrl('le pavillon.hk')).toBe('');
  });
  it('reconnaît le même site sous des écritures différentes', () => {
    expect(sameSite('https://www.lepavillon.hk/', 'lepavillon.hk/carte')).toBe(true);
    expect(sameSite('https://lepavillon.hk', 'https://autre.hk')).toBe(false);
    expect(sameSite('', '')).toBe(false);
  });
});

describe("ce qui se lance de l'autre côté", () => {
  const url = 'https://lepavillon.hk/';
  const charte = { colors: { primary: '#123456' } };

  it('depuis le Contexte : déduit la charte si le dossier n\'en a pas', () => {
    expect(siteFollowUp('context', url, { brand: null })).toBe('brand');
    expect(siteFollowUp('context', url, { brand: { site_url: url } })).toBe('brand');
  });
  it('depuis le Contexte : ne touche pas à une charte déjà posée pour ce site ou réglée à la main', () => {
    expect(siteFollowUp('context', url, { brand: { ...charte, site_url: 'https://www.lepavillon.hk' } })).toBeNull();
    expect(siteFollowUp('context', url, { brand: charte })).toBeNull();
    expect(siteFollowUp('context', url, { brand: { palette: ['#111111'] } })).toBeNull();
  });
  it('depuis le Contexte : refait la charte si elle venait d\'un autre site', () => {
    expect(siteFollowUp('context', url, { brand: { ...charte, site_url: 'https://ancien-site.com' } })).toBe('brand');
  });
  it('depuis la Personnalisation : lit le site pour le contexte s\'il ne l\'a pas été', () => {
    expect(siteFollowUp('brand', url, {})).toBe('context');
    expect(siteFollowUp('brand', url, { contextSiteUrl: 'https://ancien-site.com/' })).toBe('context');
    expect(siteFollowUp('brand', url, { contextSiteUrl: 'https://www.lepavillon.hk/' })).toBeNull();
  });
  it('ne lance rien sur une adresse inutilisable', () => {
    expect(siteFollowUp('context', 'pavillon', { brand: null })).toBeNull();
    expect(siteFollowUp('brand', '', {})).toBeNull();
  });
  it('charte posée : une couleur principale ou une palette suffit', () => {
    expect(brandIsSet(null)).toBe(false);
    expect(brandIsSet({ site_url: url })).toBe(false);
    expect(brandIsSet({ palette: [] })).toBe(false);
    expect(brandIsSet(charte)).toBe(true);
  });
});
