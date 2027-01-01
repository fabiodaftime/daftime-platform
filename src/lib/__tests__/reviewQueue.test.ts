import { describe, expect, it } from 'vitest';
import { carryDrafts, draftsOf, enqueueDecision, rowAfterDecision, withDecisions, withInput, withSavedRow, type QueuedDecision } from '../reviewQueue';
import { isDecided } from '../../../supabase/functions/_shared/dataGuide';
import { needsCheck } from '../../../supabase/functions/_shared/verdict';

const P = '2027-01-01';
const q = (id: string, value: number | null, extra: Partial<QueuedDecision> = {}): QueuedDecision =>
  ({ id, value, source: 'test', period: P, filesPeriod: P, at: `2027-01-05T10:00:0${Object.keys(extra).length}.000Z`, by: 'Fabio', ...extra });
const month = () => ({
  meta: { template: true },
  sections: [{ key: 'a', rows: [
    { id: 'revenue', label: 'CA', value: 1000, confidence: 'parsed' },
    { id: 'food', label: 'Matières', value: 452, confidence: 'arbitrated', candidates: [{ value: 452, file: 'inv.xlsx', retained: true }, { value: 472, file: 'achats.xlsx', retained: false }] },
    { id: 'energy', label: 'Énergie', value: 80, confidence: 'estimated' },
    { id: 'fees', label: 'Frais', value: 21, confidence: 'conflict' },
    { id: 'rent', label: 'Loyer', value: 300, confidence: 'manual', source: 'correction du conseiller : bail', auto: 280 },
    { id: 'margin', label: 'Marge', value: 548, derived: true },
  ] }],
});

describe('rowAfterDecision', () => {
  it('une valeur retenue devient une décision, et sort des chiffres à vérifier', () => {
    const row = rowAfterDecision(month().sections[0].rows[1], q('food', 472));
    expect(row.value).toBe(472);
    expect(isDecided(row)).toBe(true);
    expect(needsCheck(row)).toBe(false);
    expect(row.auto).toBe(452); // ce que le moteur retenait seul reste affiché
    expect(row.source).toBe('correction du conseiller : test');
  });
  it('une estimation confirmée reste une estimation, mais n\'est plus à vérifier', () => {
    const row = rowAfterDecision(month().sections[0].rows[2], q('energy', 80));
    expect(row.confidence).toBe('estimated');
    expect(row.estimate_confirmed).toEqual({ by: 'Fabio', at: expect.any(String) });
    expect(needsCheck(row)).toBe(false);
  });
  it('une estimation remplacée par une autre valeur devient une décision ordinaire', () => {
    const row = rowAfterDecision(month().sections[0].rows[2], q('energy', 95));
    expect(row.confidence).toBe('manual');
    expect(row.estimate_confirmed).toBeUndefined();
  });
  it('le retour au choix automatique rend la valeur du moteur et n\'est plus une décision', () => {
    const row = rowAfterDecision(month().sections[0].rows[4], q('rent', null));
    expect(row.value).toBe(280);
    expect(isDecided(row)).toBe(false);
  });
  it('garder sa valeur efface la mention « à revoir »', () => {
    const stale = { ...month().sections[0].rows[4], decision_stale: { seen: 280, now: 290 } };
    expect(needsCheck(stale)).toBe(true);
    expect(needsCheck(rowAfterDecision(stale, q('rent', 300)))).toBe(false);
  });
});

describe('enqueueDecision', () => {
  it('remplace une décision pas encore envoyée sur le même poste', () => {
    const saved = month().sections[0].rows[1];
    const out = enqueueDecision(enqueueDecision([], q('food', 472), saved), q('food', 452, { source: 'autre' }), saved);
    expect(out).toHaveLength(1);
    expect(out[0].value).toBe(452);
  });
  it('un retour au choix automatique annule ce qui attendait, sans rien envoyer', () => {
    const saved = month().sections[0].rows[1];
    expect(enqueueDecision([q('food', 472)], q('food', null), saved)).toEqual([]);
  });
  it('un retour au choix automatique part au serveur si le poste y est tranché, ou si une décision est en route', () => {
    const decided = month().sections[0].rows[4];
    expect(enqueueDecision([], q('rent', null), decided)).toHaveLength(1);
    const sent = q('food', 472, { sent: true });
    expect(enqueueDecision([sent], q('food', null, { source: '' }), month().sections[0].rows[1])).toHaveLength(2);
  });
  it('ne touche pas aux autres postes', () => {
    const out = enqueueDecision([q('fees', 24)], q('food', 472), month().sections[0].rows[1]);
    expect(out.map((d) => d.id)).toEqual(['fees', 'food']);
  });
});

describe('withDecisions', () => {
  it('applique la file dans l\'ordre, au seul mois concerné', () => {
    const data = month();
    const out = withDecisions(data, [q('food', 472), q('fees', 24), q('food', 460, { sent: false, source: 'b' })], P);
    const rows = out.sections[0].rows;
    expect(rows[1].value).toBe(460);
    expect(rows[3].value).toBe(24);
    expect(rows[0]).toBe(data.sections[0].rows[0]); // lignes non touchées : inchangées
    expect(withDecisions(data, [q('food', 472, { period: '2026-12-01' })], P)).toBe(data);
  });
});

describe('valeurs en cours de saisie', () => {
  it('draftsOf ne retient que les postes saisis dont la valeur a changé', () => {
    const saved = month();
    const edit = withInput(withInput(saved, 'revenue', 1100), 'fees', null);
    expect(draftsOf(edit, saved)).toEqual([
      { id: 'revenue', label: 'CA', value: 1100, from: 1000 },
      { id: 'fees', label: 'Frais', value: null, from: 21 },
    ]);
    expect(draftsOf(saved, saved)).toEqual([]);
  });
  it('withSavedRow remet la ligne comme en base', () => {
    const saved = month();
    const edit = withInput(saved, 'revenue', 1100);
    expect(draftsOf(withSavedRow(edit, saved, 'revenue'), saved)).toEqual([]);
  });
  it('carryDrafts repose les saisies sur les chiffres relus, sans toucher aux lignes calculées ou disparues', () => {
    const saved = month();
    const drafts = draftsOf(withInput(saved, 'revenue', 1100), saved);
    const fresh = month();
    fresh.sections[0].rows[1].value = 472; // le mois a été relu entre-temps
    const out = carryDrafts(fresh, [...drafts, { id: 'gone', label: 'x', value: 1, from: 0 }, { id: 'margin', label: 'Marge', value: 1, from: 548 }]);
    expect(out.sections[0].rows[0].value).toBe(1100);
    expect(out.sections[0].rows[1].value).toBe(472);
    expect(out.sections[0].rows[5].value).toBe(548);
    expect(draftsOf(out, fresh)).toEqual([{ id: 'revenue', label: 'CA', value: 1100, from: 1000 }]);
  });
});
