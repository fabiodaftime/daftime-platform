// Les deux langues de la landing « restauration » doivent rester alignées. Le type `Texts` (content.ts) garantit
// déjà les mêmes clés ; ce test couvre ce que le type ne voit pas : les mêmes accroches numérotées, les mêmes
// listes, les mêmes actions, et les règles de rédaction de la version anglaise.
import { describe, expect, it } from 'vitest';
import * as fr from './content.fr';
import * as en from './content.en';
import { KINDS } from './config';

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
    expect(en.FIRST_STATIC_VARIANT).toBe(fr.FIRST_STATIC_VARIANT);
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
