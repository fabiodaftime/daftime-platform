// @vitest-environment node
// Contrôles croisés + indice de fiabilité : OK / écart / non contrôlable (pièce nommée).
import { describe, expect, it } from "vitest";
import { reliabilityIndex, runControls } from "../controls.ts";
import type { ParsedExtract } from "../parsers.ts";

const ex = (aux: Record<string, unknown>): ParsedExtract => ({ parser: "x", role: "bank", source_type: "other", currency: "EUR", values: {}, sources: {}, aux });
const kept = [ex({ netFlow: -1_000, inflow: 118_000, totalDebits: 100_000, unqualifiedTotal: 5_000, vatPaid: 10_000 }), ex({ salesTTC: 120_000, taxesCollected: 20_000, cogsLines: 1_000 })];
const v = { ca: 100_000, cogs: 40_000, shipping_cost: 13_000, orders: 1_000, ads_total: 30_000, cash_start: 50_000, cash_end: 49_000 };
const prev = { ca: 95_000, cogs: 38_000, shipping_cost: 12_000, orders: 1_000, ads_total: 15_000 };
const byId = (cs: ReturnType<typeof runControls>) => Object.fromEntries(cs.map((c) => [c.id, c]));

describe("contrôles croisés", () => {
  const c = byId(runControls(v, prev, kept, "EUR", { cogsMissing: 50 }));
  it("trésorerie cohérente avec le relevé", () => expect(c.cash.status).toBe("ok"));
  it("encaissements ≈ ventes TTC", () => expect(c.cash_in.status).toBe("ok"));
  it("coût logistique par commande : +8 % = OK", () => expect(c.logistics.status).toBe("ok"));
  it("5 % des lignes sans coût = écart avec action", () => {
    expect(c.cogs_cov.status).toBe("ecart");
    expect(c.cogs_cov.action).toMatch(/coûts de revient/);
  });
  it("TVA reversée ≈ moitié de la collectée du mois précédent (déductible sur achats) = cohérent", () => {
    expect(c.vat.status).toBe("ok");
    expect(c.vat.detail).toMatch(/pour ≈ 19\s000\s€ collectée le mois précédent \(53\s%/);
  });
  it("aucune TVA reversée = écart avec piste (règle DGFIP)", () => {
    const k2 = [ex({ netFlow: -1_000, inflow: 118_000, totalDebits: 100_000, unqualifiedTotal: 5_000, vatPaid: 0 }), ex({ salesTTC: 120_000, taxesCollected: 20_000, cogsLines: 1_000 })];
    const c2 = byId(runControls(v, prev, k2, "EUR"));
    expect(c2.vat.status).toBe("ecart");
    expect(c2.vat.action).toMatch(/DGFIP/);
  });
  it("pub doublée vs M-1 = poste qui bouge de plus de 40 %", () => {
    expect(c.history.status).toBe("ecart");
    expect(c.history.detail).toMatch(/pub \+100 %/);
  });
  it("sans relevé : non contrôlable avec la pièce à fournir", () => {
    const n = byId(runControls({ ca: 1 }, null, [], "EUR"));
    expect(n.cash).toMatchObject({ status: "non_controlable" });
    expect(n.cash_in.action).toMatch(/Total sales over time/);
    expect(n.history.action).toMatch(/Tous les mois/);
  });
});

describe("indice de fiabilité", () => {
  it("contrôles qui ont tourné × débits classés ; la complétude est dite à part (choix n° 5 du 8 déc. 2026)", () => {
    const cs = runControls(v, prev, kept, "EUR", { cogsMissing: 50 });
    const r = reliabilityIndex(v, cs, kept);
    expect(r.completeness).toBe(1);
    expect(r.classified).toBe(0.95);
    expect(r.score).toBeGreaterThan(70);
    expect(r.score).toBeLessThan(95);
    // Une pièce absente ne baisse pas le score : seule la complétude bouge.
    const noCash = reliabilityIndex({ ...v, cash_end: undefined }, cs, kept);
    expect(noCash.completeness).toBeLessThan(1);
    expect(noCash.score).toBe(r.score);
    // Aucun contrôle n'a pu tourner : pas de score, et la complétude dit ce qui manque.
    const poor = reliabilityIndex({ ca: 1 }, runControls({ ca: 1 }, null, [], "EUR"), []);
    expect(poor.missing).toContain("trésorerie");
    expect(poor.score).toBeNull();
    expect(poor.tested).toBe(0);
  });
});

describe("débits bancaires qualifiés : tous les comptes comptent", () => {
  const cur = ex({ netFlow: -1_000, inflow: 118_000, totalDebits: 100_000, unqualifiedTotal: 20_000 }), sav = ex({ netFlow: 30_000, inflow: 30_000, totalDebits: 0 });
  const second = ex({ netFlow: -5_000, inflow: 0, totalDebits: 100_000 });
  it("un compte d'épargne sans sortie lu en premier ne fait pas disparaître le contrôle", () => {
    const a = byId(runControls(v, prev, [sav, cur], "EUR")), b = byId(runControls(v, prev, [cur, sav], "EUR"));
    expect(a.debits).toBeDefined(); expect(a.debits).toEqual(b.debits); expect(a.debits.status).toBe("ecart");   // 80 % classés
  });
  it("les débits de deux comptes s'additionnent", () => {
    const c2 = byId(runControls(v, prev, [cur, second], "EUR"));
    expect(c2.debits.status).toBe("ok"); expect(c2.debits.detail).toMatch(/^90 % des débits classés/);
  });
});
