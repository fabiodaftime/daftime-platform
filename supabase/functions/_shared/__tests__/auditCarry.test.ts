// @vitest-environment node
// Report d'audit d'un mois sur l'autre (C27) : le mois note le report qu'il a repris ; si le mois précédent est relu et
// que son report change, le mois suivant le sait.
import { describe, expect, it } from "vitest";
import { carryOutdated, carrySignature, carryUsed } from "../auditPlan.ts";

const carry = { period: "2026-10-01", pspTransit: 20_000, deliveryTransit: { foodpanda: 700, keeta: 0 }, payables: { metro: 1200.5 } };

describe("report d'audit repris d'un mois sur l'autre", () => {
  it("l'empreinte ignore l'ordre des clés et les fractions de centime", () => {
    expect(carrySignature({ deliveryTransit: { keeta: 0, foodpanda: 700 }, payables: { metro: 1200.501 }, pspTransit: 20_000, period: "2026-10-01" }))
      .toBe(carrySignature(carry));
    expect(carrySignature({ ...carry, pspTransit: 20_100 })).not.toBe(carrySignature(carry));
    expect(carrySignature(null)).toBe(carrySignature(undefined));
  });

  it("note de quel mois et de quelle version vient le report repris", () => {
    expect(carryUsed("2026-10-01", { id: "v3", data: { audit_carry: carry } })).toEqual({ from: "2026-10-01", id: "v3", sig: carrySignature(carry) });
    expect(carryUsed("2026-10-01", null)).toEqual({ from: "2026-10-01", id: null, sig: carrySignature(null) });
  });

  it("signale un report changé depuis la lecture du mois, pas une relecture qui le laisse identique", () => {
    const used = carryUsed("2026-10-01", { id: "v3", data: { audit_carry: carry } });
    expect(carryOutdated(used, { data: { audit_carry: { ...carry } } })).toBe(false);
    expect(carryOutdated(used, { data: { audit_carry: { ...carry, pspTransit: 18_500 } } })).toBe(true);
    expect(carryOutdated(used, null)).toBe(true);                                   // mois précédent sans version courante
    expect(carryOutdated(carryUsed("2026-10-01", null), { data: { audit_carry: carry } })).toBe(true); // lu depuis
    expect(carryOutdated(undefined, { data: { audit_carry: carry } })).toBeNull();  // mois lu avant le 8 déc. 2026
  });
});
