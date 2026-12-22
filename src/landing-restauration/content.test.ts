// Les deux langues de la landing « restauration » doivent rester alignées. Le type `Texts` (content.ts) garantit
// déjà les mêmes clés ; ce test couvre ce que le type ne voit pas : les mêmes accroches numérotées, les mêmes
// listes, les mêmes actions, et les règles de rédaction de la version anglaise.
import { describe, expect, it } from 'vitest';
import * as fr from './content.fr';
import * as en from './content.en';
import { EBOOK_COVER, KINDS, KPI_ON_PHONE, ebookForVariant, ebookUrl } from './config';

/** Tous les textes d'un module, fonctions comprises (appelées avec des valeurs d'essai). */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return strings((value as (...a: unknown[]) => unknown)(2, 'x'));
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

describe('landing restauration : français et anglais alignés', () => {
  it('a les mêmes accroches numérotées (?a=N) dans les deux langues', () => {
    expect(Object.keys(en.HERO_VARIANTS)).toEqual(Object.keys(fr.HERO_VARIANTS));
  });

  it('a les mêmes listes, dans le même ordre', () => {
    expect(en.PROOF).toHaveLength(fr.PROOF.length);
    expect(en.FAQ).toHaveLength(fr.FAQ.length);
    expect(en.KPI_PREVIEW.cells).toHaveLength(fr.KPI_PREVIEW.cells.length);
    expect(en.OFFER.included).toHaveLength(fr.OFFER.included.length);
    expect(en.DOCS.checklist).toHaveLength(fr.DOCS.checklist.length);
    expect(en.OPTIONS.items.map((o) => o.cta)).toEqual(fr.OPTIONS.items.map((o) => o.cta));
  });

  it('ne traduit que des types d’établissement qui existent', () => {
    for (const kind of Object.keys(en.KIND_LABELS)) expect(KINDS as readonly string[]).toContain(kind);
  });

  it('n’affiche en anglais ni tiret cadratin, ni devise, ni reste de français', () => {
    for (const text of strings(en)) {
      expect(text).not.toMatch(/—/);
      expect(text).not.toMatch(/€|\bEUR\b|\bAED\b|\bHKD\b/);
      expect(text).not.toMatch(/[àâçèêëîïôùûœ]/i); // « café » (é) est de l'anglais courant
    }
  });
});

describe('landing restauration : option e-book', () => {
  it('n’existe qu’en français, avec un texte par e-book', () => {
    expect(en.EBOOK).toBeNull();
    expect(Object.keys(fr.EBOOK.books).sort()).toEqual(Object.keys(EBOOK_COVER).sort());
  });

  it('propose l’e-book trésorerie aux deux pubs qui parlent de trésorerie, les 10 chiffres aux autres', () => {
    expect(ebookForVariant(4)).toBe('tresorerie'); // vidéo « le trou de juillet »
    expect(ebookForVariant(6)).toBe('tresorerie'); // statique « du chiffre, mais pas de cash »
    for (const n of [0, 1, 2, 3, 5, 7, 8, 99]) expect(ebookForVariant(n)).toBe('10-chiffres');
  });

  it('garde la pub d’origine dans le lien, et rien d’autre', () => {
    expect(ebookUrl('10-chiffres', '')).toBe('/ebook/10-chiffres');
    expect(ebookUrl('tresorerie', '?a=4&utm_source=meta&utm_campaign=1202&utm_content=1203&fbclid=abc')).toBe(
      '/ebook/tresorerie?utm_source=meta&utm_campaign=1202&utm_content=1203',
    );
  });
});

describe('landing restauration : premier écran', () => {
  it('prolonge chaque vidéo par un sous-titre court, sans marché annoncé', () => {
    for (const n of [1, 2, 3, 4]) {
      const sub = fr.HERO_VARIANTS[n].sub ?? '';
      expect(sub.length).toBeGreaterThan(40);
      expect(sub.length).toBeLessThanOrEqual(165); // quatre lignes au plus sur un téléphone
      expect(sub).not.toMatch(/—|Dubaï|dirham|AED/i);
    }
  });

  it('ne montre l’écran de caisse sur téléphone qu’à l’arrivée générique et à la pub qui le montre', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8].filter((n) => KPI_ON_PHONE.has(n))).toEqual([0, 2]);
  });
});
