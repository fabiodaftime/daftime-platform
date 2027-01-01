import { describe, expect, it } from "vitest";
import {
  analyseProspect, breakEvenPhrase, coversPhrase, otherFixedOf, roomPhrase, ticketStepFor, type ProspectHypotheses,
} from "./prospectAnalysis.ts";

/** Le Comptoir, exemple fictif du brouillon de campagne : 87 couverts par jour, fourchette 75 à 100. */
const comptoir: ProspectHypotheses = {
  currency: "EUR",
  ticket: 32,
  openDays: 26,
  foodCostPct: 30,
  staff: 34000,
  rent: 8000,
  otherFixed: 8700,
};

describe("analyseProspect", () => {
  it("donne le point mort du Comptoir et sa fourchette", () => {
    const a = analyseProspect(comptoir);
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.marginPerCover).toBeCloseTo(22.4, 5);
    expect(a.fixedCosts).toBe(50700);
    expect(Math.round(a.breakEvenCovers)).toBe(87);
    expect(a.breakEvenRevenue).toBeCloseTo(50700 / 0.7, 5);
    expect(a.range).toEqual({ low: 75, high: 100, exact: false });
    expect(breakEvenPhrase(a)).toBe("entre 75 et 100 couverts par jour");
  });

  it("traduit chaque charge en couverts, et la somme fait le point mort", () => {
    const a = analyseProspect(comptoir);
    if (!a.ok) throw new Error(a.reason);
    expect(Math.round(a.coversFor.staff)).toBe(58);
    expect(Math.round(a.coversFor.rent)).toBe(14);
    expect(Math.round(a.coversFor.other)).toBe(15);
    expect(a.coversFor.staff + a.coversFor.rent + a.coversFor.other).toBeCloseTo(a.breakEvenCovers, 8);
  });

  it("donne trois niveaux de fréquentation, avec un résultat nul au point mort", () => {
    const a = analyseProspect(comptoir);
    if (!a.ok) throw new Error(a.reason);
    expect(a.scenarios.map((s) => s.covers)).toEqual([70, 87, 110]);
    expect(Math.round(a.scenarios[0].result)).toBe(-9932);
    expect(Math.abs(a.scenarios[1].result)).toBeLessThan(50);
    expect(Math.round(a.scenarios[2].result)).toBe(13364);
    expect(a.scenarios[1].reference).toBe(true);
    expect(a.safetyMargin).toBeNull();
  });

  it("chiffre les trois leviers aux couverts de référence", () => {
    const a = analyseProspect(comptoir);
    if (!a.ok) throw new Error(a.reason);
    expect(a.levers.ticketStep).toBe(1);
    expect(a.levers.ticket).toBe(2262);
    expect(Math.round(a.levers.materialsPoint)).toBe(724);
    expect(Math.round(a.levers.fiveCovers)).toBe(2912);
  });

  it("suit la cascade de la doctrine : après matières, après personnel, avant loyer, résultat", () => {
    const a = analyseProspect({ ...comptoir, covers: 110 });
    if (!a.ok) throw new Error(a.reason);
    const s = a.scenarios[1];
    expect(s.covers).toBe(110);
    expect(s.revenue).toBe(110 * 26 * 32);
    expect(s.afterMaterials).toBeCloseTo(s.revenue * 0.7, 6);
    expect(s.afterStaff).toBeCloseTo(s.afterMaterials - 34000, 6);
    expect(s.beforeRent).toBeCloseTo(s.afterStaff - 8700, 6);
    expect(s.result).toBeCloseTo(s.beforeRent - 8000, 6);
    expect(a.coversDeclared).toBe(true);
    expect(a.safetyMargin).toBeCloseTo((s.revenue - a.breakEvenRevenue) / s.revenue, 8);
    // Ce que paie un couvert : la somme des postes et du reste fait le ticket.
    const p = a.perCover;
    expect(p.materials + p.staff + p.other + p.rent + p.rest).toBeCloseTo(p.ticket, 8);
    expect(a.ratios.primeCost).toBeCloseTo(a.ratios.materials + a.ratios.staff, 8);
  });

  it("referme la fourchette quand le loyer et le personnel viennent du patron", () => {
    const a = analyseProspect(comptoir, { staff: "declare", rent: "declare" });
    if (!a.ok) throw new Error(a.reason);
    expect(a.range).toEqual({ low: 87, high: 87, exact: true });
    expect(breakEvenPhrase(a)).toBe("87 couverts par jour");
    // Un seul des deux saisi : la fourchette reste ouverte.
    const b = analyseProspect(comptoir, { staff: "declare", rent: "suppose" });
    if (!b.ok) throw new Error(b.reason);
    expect(b.range.exact).toBe(false);
  });

  it("refuse de calculer plutôt que de rendre un chiffre faux", () => {
    expect(analyseProspect({ ...comptoir, ticket: 0 }).ok).toBe(false);
    expect(analyseProspect({ ...comptoir, foodCostPct: 100 }).ok).toBe(false);
    expect(analyseProspect({ ...comptoir, openDays: 0 }).ok).toBe(false);
    expect(analyseProspect({ ...comptoir, rent: Number.NaN }).ok).toBe(false);
    expect(analyseProspect({ ...comptoir, staff: 0, rent: 0, otherFixed: 0 }).ok).toBe(false);
  });

  it("adapte le pas du levier ticket à la devise", () => {
    expect(ticketStepFor("EUR")).toBe(1);
    expect(ticketStepFor("aed")).toBe(5);
    expect(ticketStepFor("HKD")).toBe(10);
    const a = analyseProspect({ ...comptoir, currency: "HKD", ticket: 320, staff: 340000, rent: 80000, otherFixed: 87000 });
    if (!a.ok) throw new Error(a.reason);
    expect(a.levers.ticket).toBe(a.referenceCovers * 26 * 10);
  });
});

describe("un point mort plus solide : détail des charges, frais de carte, salle, paie du patron", () => {
  const ok = (h: ProspectHypotheses, sources?: Parameters<typeof analyseProspect>[1]) => {
    const a = analyseProspect(h, sources);
    if (!a.ok) throw new Error(a.reason);
    return a;
  };

  it("ne change rien à une fiche qui n'a qu'un total d'autres charges", () => {
    const a = ok(comptoir);
    expect(a.otherDetail).toBeNull();
    expect(a.otherFixed).toBe(8700);
    expect(a.paymentPct).toBe(0);
    expect(a.room).toBeNull();
    expect(a.ownerPay).toBeNull();
    expect(a.scenarios[1].payment).toBe(0);
    expect(a.scenarios[1].other).toBe(8700);
  });

  it("prend la somme du détail à la place du total, dès qu'une ligne est remplie", () => {
    const detailed = { ...comptoir, otherFixed: 99999, energy: 3000, admin: 2000, upkeep: 1500, marketing: 1200 };
    expect(otherFixedOf(detailed)).toBe(7700);
    const a = ok(detailed);
    expect(a.otherFixed).toBe(7700);
    expect(a.fixedCosts).toBe(34000 + 8000 + 7700);
    expect(a.otherDetail).toEqual([
      { key: "energy", amount: 3000 }, { key: "admin", amount: 2000 }, { key: "upkeep", amount: 1500 }, { key: "marketing", amount: 1200 },
    ]);
    // Une seule ligne suffit : les autres sont simplement absentes, pas comptées à zéro par erreur de total.
    expect(otherFixedOf({ ...comptoir, energy: 3000 })).toBe(3000);
    expect(otherFixedOf({ ...comptoir, energy: null, admin: undefined })).toBe(8700);
  });

  it("compte les frais de carte comme un coût variable, avec les matières", () => {
    const a = ok({ ...comptoir, paymentPct: 1.5 });
    expect(a.marginPerCover).toBeCloseTo(32 * 0.685, 5);
    expect(a.breakEvenRevenue).toBeCloseTo(50700 / 0.685, 5);
    expect(a.breakEvenCovers).toBeCloseTo(50700 / (32 * 0.685 * 26), 5);
    // Cascade de la doctrine : les frais de carte se retirent entre « après équipe » et « avant loyer ».
    const ref = a.scenarios[1];
    expect(ref.payment).toBeCloseTo(ref.revenue * 0.015, 5);
    expect(ref.other).toBeCloseTo(8700 + ref.payment, 5);
    expect(ref.beforeRent).toBeCloseTo(ref.afterStaff - ref.other, 5);
    expect(ref.result).toBeCloseTo(ref.revenue * 0.685 - 50700, 5);
    // Le ticket d'un couvert se partage toujours sans reste oublié.
    const p = a.perCover;
    expect(p.materials + p.staff + p.other + p.rent + p.rest).toBeCloseTo(p.ticket, 5);
    // Un ticket relevé laisse son prix moins les frais de carte.
    expect(a.levers.ticket).toBeCloseTo(a.referenceCovers * 26 * 1 * 0.985, 5);
  });

  it("refuse des matières et des frais de carte qui mangent tout le ticket", () => {
    expect(analyseProspect({ ...comptoir, foodCostPct: 98, paymentPct: 2 })).toEqual({ ok: false, reason: "matières et frais de carte à 100 % du ticket ou plus" });
    expect(analyseProspect({ ...comptoir, paymentPct: -1 })).toEqual({ ok: false, reason: "hypothèse manquante ou négative : paymentPct" });
  });

  it("lit le point mort face à la salle, sur la fourchette affichée", () => {
    const a = ok({ ...comptoir, seats: 60 });
    expect(a.room).toEqual({ seats: 60, low: 75 / 60, high: 100 / 60 });
    expect(roomPhrase(60, a.room!)).toBe("votre salle de 60 places remplie 1,3 à 1,7 fois par jour");
    // Un seul chiffre quand le loyer et les salaires viennent du patron.
    const exact = ok({ ...comptoir, seats: 58 }, { staff: "declare", rent: "declare" });
    expect(roomPhrase(58, exact.room!)).toBe("votre salle de 58 places remplie 1,5 fois par jour");
    // Une grande salle qu'un service à moitié plein suffit à couvrir.
    expect(roomPhrase(200, ok({ ...comptoir, seats: 200 }).room!)).toBe("38 à 50 % de votre salle de 200 places, une fois par jour");
    // Des places absentes ou absurdes : la page n'en parle pas.
    expect(ok({ ...comptoir, seats: 0 }).room).toBeNull();
    expect(ok({ ...comptoir, seats: null }).room).toBeNull();
  });

  it("donne un second seuil quand le patron veut aussi se verser une rémunération", () => {
    const a = ok({ ...comptoir, seats: 60, ownerPay: 4000 });
    expect(a.ownerPay?.pay).toBe(4000);
    expect(a.ownerPay?.covers).toBeCloseTo(54700 / (22.4 * 26), 5);
    expect(a.ownerPay?.range).toEqual({ low: 80, high: 110, exact: false });
    expect(coversPhrase(a.ownerPay!.range)).toBe("entre 80 et 110 couverts par jour");
    expect(a.ownerPay?.room).toEqual({ low: 80 / 60, high: 110 / 60 });
    // Le point mort lui-même ne bouge pas : la rémunération est un seuil de plus, pas une charge cachée.
    expect(a.range).toEqual({ low: 75, high: 100, exact: false });
    expect(a.fixedCosts).toBe(50700);
    // Sans montant, ou à zéro, pas de second seuil.
    expect(ok({ ...comptoir, ownerPay: 0 }).ownerPay).toBeNull();
    expect(ok({ ...comptoir, ownerPay: null }).ownerPay).toBeNull();
    // Un seul chiffre dès que loyer et salaires sont ceux du patron.
    expect(ok({ ...comptoir, ownerPay: 4000 }, { staff: "declare", rent: "declare" }).ownerPay?.range).toEqual({ low: 94, high: 94, exact: true });
  });

  describe("une salle qui se remplit tout juste une fois", () => {
    it("parle en part de la salle jusqu'à la salle pleine", () => {
      expect(roomPhrase(24, { low: 18 / 24, high: 24 / 24 })).toBe("75 à 100 % de votre salle de 24 places, une fois par jour");
      expect(roomPhrase(50, { low: 0.7, high: 1.02 })).toBe("70 à 100 % de votre salle de 50 places, une fois par jour");
      expect(roomPhrase(40, { low: 1.4, high: 1.9 })).toBe("votre salle de 40 places remplie 1,4 à 1,9 fois par jour");
    });
  });
});
