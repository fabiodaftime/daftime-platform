// @vitest-environment node
// Hypothèses dites comme telles (audit de production du 7 déc. 2026, chantier P7, constat C41) : sans CM1 du mois,
// aucune marge n'est supposée pour chiffrer la « marge perdue » des retours ; la bascule de devise du rapport suit le
// pays du dossier (voir countryParams.test.ts et hkd.test.ts).
import { describe, expect, it } from "vitest";
import { selectMonthPoints } from "../monthPoints.ts";

// Mois e-commerce dont les retours dérapent (12 % des ventes brutes contre 5 %), CM2 et pub dans le vert.
const now = { ca: 100_000, gross_sales: 120_000, refunds: 14_400, orders: 1_000, ads_total: 10_000 };
const prev = { gross_sales: 110_000, refunds: 5_500 };
const retours = (v: Record<string, number>) => selectMonthPoints(v, null, "EUR", undefined, null, { prev }).find((p) => p.key === "retours");

describe("retours qui dérapent", () => {
  it("CM1 du mois connue : marge perdue chiffrée avec elle", () => {
    const pt = retours({ ...now, cm1: 40_000 });
    // ventes reprises en plus : (12 % − 5 %) × 120 000 = 8 400 ; × CM1 40 % = 3 360
    expect(pt?.text).toMatch(/soit environ 3\s360\s€ de marge perdue\./);
  });
  it("CM1 inconnue : pas de 60 % supposé, les ventes reprises en plus (un fait) et la marge non chiffrée", () => {
    const pt = retours(now);
    expect(pt?.text).toMatch(/soit environ 8\s400\s€ de ventes reprises en plus \(ta marge du mois n'est pas connue : la marge perdue n'est pas chiffrée\)\./);
    expect(pt?.text).not.toMatch(/marge perdue\.$/);
    expect(pt?.text).not.toMatch(/5\s040/); // l'ancien chiffre : 8 400 × 60 %
  });
});
