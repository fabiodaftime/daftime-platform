import { describe, expect, it } from "vitest";
import { baseActuals, baseSpan, buildBase, dcfValue, rangePosition, valuate, valuationScenarios, valuationSummary, weightLabel, type MonthValues, type ValuationInputs } from "../valuation.ts";
import { BENCHMARKS, benchFor, type Bench, type SectorBench } from "../valuationBenchmarks.ts";

const B = (low: number, mid: number, high: number): Bench => ({ low, mid, high, scope: "périmètre de test", source: "Source de test", url: "https://exemple.test", date: "2026" });
// Repères fictifs, fixés pour les tests : le calcul ne dépend pas des repères publiés du moment.
const BENCH: SectorBench = {
  sector: "ecommerce", label: "E-commerce",
  resultMultiple: { ...B(3, 4, 6), basis: "EBITDA" }, revenueMultiple: B(0.5, 1, 2),
  discountRate: B(9, 10, 11), sizePremium: B(3, 5, 8), terminalGrowth: B(1.5, 2, 2.5), margin: B(8, 12, 18),
};
const p = (i: number) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`;
/** n mois à partir de janvier 2025 : CA et résultat mensuels constants (ou fonction du rang). */
const months = (n: number, ca: number | ((i: number) => number), ebitda: number | null, extra: Record<string, number> = {}, validated = true): MonthValues[] =>
  Array.from({ length: n }, (_, i) => ({ period: p(i), validated,
    values: { ca: typeof ca === "function" ? ca(i) : ca, ...(ebitda != null ? { ebitda } : {}), payroll: 1000, other_opex: 500, cogs: 2000, ...extra } }));
const run = (m: MonthValues[], inputs: ValuationInputs = {}, asOf = m[m.length - 1].period, bench = BENCH) =>
  valuate({ activity: "ecommerce", location: "france", currency: "EUR", months: m, asOf, inputs, bench })!;

describe("base de la valorisation", () => {
  it("12 derniers mois, et croissance contre les mêmes mois un an plus tôt", () => {
    const b = buildBase(months(24, (i) => (i < 12 ? 10000 : 12000), 2000), p(23), "ecommerce")!;
    expect(b.months).toBe(12);
    expect(b.revenue).toBe(144000);
    expect(b.result).toBe(24000);
    expect(b.growth).toBeCloseTo(0.2, 5);
    expect(b.annualised).toBe(false);
  });
  it("moins de 12 mois : ramené à 12, et dit", () => {
    const v = run(months(6, 10000, 1000));
    expect(v.base.revenue).toBe(120000);
    expect(v.base.result).toBe(12000);
    expect(v.base.annualised).toBe(true);
    expect(v.warnings.some((w) => w.includes("6 mois de chiffres"))).toBe(true);
    expect(v.base.growth).toBeNull();
  });
  it("signale un résultat qui ne compte jamais de personnel, et les mois non validés", () => {
    const m = months(12, 10000, 3000, {}, false).map((x) => ({ ...x, values: { ca: 10000, ebitda: 3000, cogs: 2000, other_opex: 500 } }));
    const v = run(m);
    expect(v.base.missingCosts).toEqual(["personnel"]);
    expect(v.warnings.some((w) => w.includes("personnel"))).toBe(true);
    expect(v.warnings.some((w) => w.includes("12 mois sur 12 ne sont pas validés"))).toBe(true);
  });
  it("les mois à zéro d'avant la première vente ne comptent pas, un mois à zéro ensuite si", () => {
    // Export annuel d'une boutique ouverte en mars : janvier et février à zéro, sans résultat.
    const m: MonthValues[] = Array.from({ length: 11 }, (_, i) => ({ period: p(i), validated: i >= 2,
      values: i < 2 ? { ca: 0 } : { ca: 9000, ebitda: 900, payroll: 100, other_opex: 100, cogs: 2000 } }));
    const b = buildBase(m, p(10), "ecommerce")!;
    expect(b.months).toBe(9);
    expect(b.from).toBe(p(2));
    expect(b.validated).toBe(9);
    expect(b.revenue).toBe(108000);
    expect(b.result).toBe(10800);
    expect(b.margin).toBeCloseTo(0.1, 6);
    // Un mois sans vente au milieu reste un mois d'activité.
    const hole = m.map((x, i) => (i === 5 ? { ...x, values: { ...x.values, ca: 0 } } : x));
    expect(buildBase(hole, p(10), "ecommerce")!.months).toBe(9);
    // Aucun mois vendu : la base garde les mois lus (rien à écarter).
    expect(buildBase(m.slice(0, 2), p(1), "ecommerce")!.months).toBe(2);
  });
  it("aucun mois avant la date : pas de valorisation", () => {
    expect(valuate({ activity: "ecommerce", currency: "EUR", months: months(3, 1000, 100), asOf: "2024-01-01", bench: BENCH })).toBeNull();
  });
});

describe("ce qui a été constaté, avant d'être ramené à 12 mois", () => {
  it("moins de 12 mois : le chiffre d'affaires et le résultat de la période", () => {
    const v = run(months(9, 10000, 2000));
    expect(v.base.revenue).toBeCloseTo(120000, 6);
    expect(v.base.result).toBeCloseTo(24000, 6);
    const a = baseActuals(v.base);
    expect(a.months).toBe(9);
    expect(a.revenue).toBeCloseTo(90000, 6);
    expect(a.result).toBeCloseTo(18000, 6);
    expect(a.resultMonths).toBe(9);
    const s = valuationSummary(v, "EUR", "Maison Test");
    expect(s).toMatch(/Chiffre d'affaires : 120\s000 EUR \(90\s000 EUR constatés sur 9 mois, ramenés à 12\)/);
    expect(s).toMatch(/Résultat d'exploitation : 24\s000 EUR \(18\s000 EUR constatés sur 9 mois, ramenés à 12\)/);
    expect(s).toMatch(/24\s000 EUR ramené à 12 mois/);
  });
  it("la période est dite telle qu'elle est : 9 mois ramenés à 12, ou 12 mois", () => {
    expect(baseSpan(run(months(9, 10000, 2000)).base, "septembre 2025")).toBe("9 mois d'activité jusqu'à septembre 2025, ramenés à 12 mois");
    expect(baseSpan(run(months(12, 10000, 2000)).base, "décembre 2025")).toBe("12 mois jusqu'à décembre 2025");
  });
  it("12 mois : rien n'est ramené, rien à rappeler", () => {
    const v = run(months(12, 10000, 2000));
    expect(baseActuals(v.base)).toEqual({ months: 12, revenue: null, result: null, resultMonths: 12 });
    const s = valuationSummary(v, "EUR", "Maison Test");
    expect(s).not.toContain("constatés");
    expect(s).not.toContain("ramené à 12 mois");
  });
  it("résultat connu sur une partie des mois : rappelé sur ces mois-là", () => {
    const m = months(12, 10000, null).map((x, i) => (i >= 6 ? { ...x, values: { ...x.values, ebitda: 2000 } } : x));
    const a = baseActuals(run(m).base);
    expect(a.revenue).toBeNull();
    expect(a.result).toBeCloseTo(12000, 6);
    expect(a.resultMonths).toBe(6);
  });
});

describe("retraitements", () => {
  it("exceptionnels, puis dirigeant ramené au coût d'un remplaçant", () => {
    const v = run(months(12, 10000, 2000), { adjustments: [{ label: "Litige", amount: 6000 }], owner_pay: 0, owner_market_pay: 10000 });
    expect(v.resultAdjusted).toBe(30000);    // 24 000 + 6 000
    expect(v.sde).toBe(30000);
    expect(v.resultNormalised).toBe(20000);  // un remplaçant coûterait 10 000
  });
  it("moins de 12 mois : l'exceptionnel est retiré avant de ramener à 12, la paie du dirigeant reste annuelle", () => {
    // 6 mois à 1 000 de résultat, dont une charge exceptionnelle de 600 : (6 000 + 600) × 12 / 6 = 13 200.
    const v = run(months(6, 10000, 1000), { adjustments: [{ label: "Déménagement", amount: 600 }], owner_market_pay: 2000 });
    expect(v.base.resultScale).toBe(2);
    expect(v.resultAdjusted).toBe(13200);
    expect(v.resultNormalised).toBe(11200);
  });
});

describe("pente de la marge", () => {
  const falling = (n: number): MonthValues[] => Array.from({ length: n }, (_, i) => ({ period: p(i), validated: true,
    values: { ca: 10000, ebitda: i >= n - 3 ? 500 : 1500, payroll: 100, other_opex: 100, cogs: 2000 } }));
  it("la marge des 3 derniers mois est comparée à celle d'avant, et sa baisse est dite", () => {
    const v = run(falling(9));
    expect(v.base.trend!.recent).toBeCloseTo(0.05, 6);
    expect(v.base.trend!.earlier).toBeCloseTo(0.15, 6);
    expect(v.warnings.some((w) => w.startsWith("La marge baisse : 5,0 % sur les 3 derniers mois, contre 15,0 % avant"))).toBe(true);
  });
  it("marge stable, ou moins de 6 mois de résultat : rien n'est dit", () => {
    expect(run(months(12, 10000, 1000)).warnings.some((w) => w.startsWith("La marge baisse"))).toBe(false);
    const short = run(falling(5));
    expect(short.base.trend).toBeNull();
    expect(short.warnings.some((w) => w.startsWith("La marge baisse"))).toBe(false);
  });
});

describe("choix des trois méthodes", () => {
  const balance = { cash: 10000, inventory: 20000, financial_debt: 30000 };
  it("dossier rentable avec un bilan : multiple du résultat, flux actualisés, actif net", () => {
    const v = run(months(24, 10000, 2000), { balance, owner_pay: 1, owner_market_pay: 1 });
    expect(v.methods.map((m) => m.id)).toEqual(["multiple_resultat", "dcf", "actif_net"]);
    expect(v.methods.reduce((s, m) => s + m.weight, 0)).toBeCloseTo(1, 6);
    expect(v.skipped.map((s) => s.id)).toEqual(["multiple_ca"]);
    expect(v.skipped[0].applicable).toBe(true);
  });
  it("dossier en perte : le multiple du CA remplace celui du résultat, l'actif net passe devant", () => {
    const v = run(months(24, 10000, -500), { balance });
    expect(v.methods.map((m) => m.id).sort()).toEqual(["actif_net", "multiple_ca"]);
    expect(v.skipped.find((s) => s.id === "multiple_resultat")?.why).toContain("négatif");
    expect(v.skipped.find((s) => s.id === "dcf")?.why).toContain("marge négative");
    expect(v.warnings[0]).toContain("Seulement 2 méthodes");
    // Une marge visée rend les flux projetables : la troisième méthode revient.
    const w = run(months(24, 10000, -500), { balance, target_margin: 8 });
    expect(w.methods.map((m) => m.id).sort()).toEqual(["actif_net", "dcf", "multiple_ca"]);
  });
  it("sans bilan : le multiple du CA complète", () => {
    const v = run(months(24, 10000, 2000));
    expect(v.methods.map((m) => m.id)).toEqual(["multiple_resultat", "dcf", "multiple_ca"]);
    expect(v.skipped.find((s) => s.id === "actif_net")?.why).toContain("aucun élément du bilan");
  });
  it("le conseiller impose ses méthodes et ses poids", () => {
    const v = run(months(24, 10000, 2000), { balance, methods: ["multiple_ca", "dcf", "multiple_resultat"], weights: { multiple_ca: 50, dcf: 25, multiple_resultat: 25 } });
    expect(v.methods.map((m) => m.id).sort()).toEqual(["dcf", "multiple_ca", "multiple_resultat"]);
    expect(v.methods.find((m) => m.id === "multiple_ca")?.weight).toBeCloseTo(0.5, 6);
  });
  it("hôtel avec ses murs et ses chambres : la valeur par chambre entre dans les trois", () => {
    const v = valuate({ activity: "hotel", currency: "EUR", months: months(24, 100000, 30000), asOf: p(23),
      inputs: { rooms: 40, owns_walls: true }, bench: { ...BENCH, sector: "hotel", perRoom: { ...B(80000, 120000, 200000), currency: "EUR" } } })!;
    expect(v.methods.map((m) => m.id)).toContain("par_chambre");
    // Marge au-dessus du secteur, croissance nulle, ancienneté inconnue : un tiers du chemin vers le haut de la fourchette.
    expect(v.methods.find((m) => m.id === "par_chambre")!.enterprise.mid).toBeCloseTo(40 * (120000 + 80000 / 3), 3);
  });
});

describe("calcul des méthodes", () => {
  it("multiple du résultat : résultat retraité × multiple, puis dette nette retirée", () => {
    const v = run(months(12, 10000, 2000), { balance: { cash: 5000, financial_debt: 25000 }, owner_pay: 1, owner_market_pay: 1 });
    const m = v.methods.find((x) => x.id === "multiple_resultat")!;
    // Marge de 20 %, au-dessus du secteur (8 à 18) ; ancienneté et croissance inconnues comptent comme neutres :
    // un tiers du chemin entre le milieu (4x) et le haut (6x) de la fourchette.
    expect(v.position.score).toBeCloseTo(1 / 3, 6);
    expect(m.enterprise.mid).toBeCloseTo(24000 * (4 + 2 / 3), 3);
    expect(v.netDebt).toBe(20000);
    expect(m.equity.mid).toBeCloseTo(24000 * (4 + 2 / 3) - 20000, 3);
    expect(m.enterprise.low).toBeLessThan(m.enterprise.mid);
  });
  it("place dans la fourchette : jeune et en recul, en bas ; ancien et en croissance, en haut", () => {
    const young = buildBase(months(24, (i) => (i < 12 ? 10000 : 8000), 1000), p(23), "ecommerce")!;
    expect(rangePosition(young, { years_in_business: 1 }, BENCH, 0.1).score).toBeCloseTo(-2 / 3, 5);
    const old = buildBase(months(24, (i) => (i < 12 ? 10000 : 13000), 1000), p(23), "ecommerce")!;
    expect(rangePosition(old, { years_in_business: 8 }, BENCH, 0.25).score).toBe(1);
  });
  it("un multiple imposé remplace celui du secteur, et c'est dit", () => {
    const v = run(months(12, 10000, 2000), { multiples: { resultat: 3.5 } });
    const m = v.methods.find((x) => x.id === "multiple_resultat")!;
    expect(m.enterprise.mid).toBe(24000 * 3.5);
    expect(m.hypotheses[0]).toContain("fixé par le conseiller");
  });
  it("flux actualisés : sans croissance ni investissement, la valeur est le flux divisé par le taux", () => {
    const d = dcfValue({ revenue: 100000, margin: 0.2, g1: 0, gT: 0, tax: 0, capex: 0, wc: 0, rate: 0.1 })!;
    expect(d.value).toBeCloseTo(200000, 3);                 // 20 000 / 10 %
    expect(d.flows).toEqual([20000, 20000, 20000, 20000, 20000]);
    expect(d.terminalShare).toBeCloseTo(1 / 1.1 ** 5, 5);
  });
  it("flux actualisés : l'impôt, l'investissement et le besoin de financement réduisent le flux", () => {
    const d = dcfValue({ revenue: 100000, margin: 0.2, g1: 0.1, gT: 0.02, tax: 0.25, capex: 0.02, wc: 0.1, rate: 0.12 })!;
    // An 1 : CA 110 000, résultat 22 000, investissement 2 200, impôt (22 000 − 2 200) × 25 % = 4 950, besoin 10 % × 10 000.
    expect(d.flows[0]).toBeCloseTo(22000 - 4950 - 2200 - 1000, 6);
    expect(dcfValue({ revenue: 1, margin: 0.2, g1: 0, gT: 0.1, tax: 0, capex: 0, wc: 0, rate: 0.1 })).toBeNull(); // taux = croissance
  });
  it("flux actualisés du dossier : taux = secteur + prime de taille, fourchette à ± 1 point", () => {
    const v = run(months(24, 10000, 2000), { owner_pay: 1, owner_market_pay: 1 });
    const d = v.methods.find((x) => x.id === "dcf")!;
    expect(d.hypotheses.join(" ")).toContain("15,0 %");     // 10 + 5
    expect(d.enterprise.low).toBeLessThan(d.enterprise.mid);
    expect(d.enterprise.high).toBeGreaterThan(d.enterprise.mid);
    expect(d.grid).toHaveLength(9);
  });
  it("actif net : actifs moins dettes, stock et créances décotés en valeur basse", () => {
    const v = run(months(12, 10000, -100), { balance: { cash: 10000, inventory: 20000, receivables: 5000, fixed_assets: 15000, payables: 8000, financial_debt: 12000 } });
    const a = v.methods.find((x) => x.id === "actif_net")!;
    expect(a.equity.mid).toBe(50000 - 20000);
    expect(a.equity.low).toBe(30000 - 6000 - 500);
    expect(a.hypotheses.join(" ")).toContain("dettes fiscales et sociales");
  });
});

describe("synthèse", () => {
  it("moyenne pondérée des trois méthodes ; l'actif net d'une activité légère n'est qu'un plancher", () => {
    const v = run(months(24, 10000, 2000), { balance: { cash: 1000, inventory: 2000, financial_debt: 0 }, owner_pay: 1, owner_market_pay: 1 });
    const expected = v.methods.reduce((s, m) => s + m.equity.mid * m.weight, 0);
    expect(v.equity!.mid).toBeCloseTo(expected, 6);
    // Poids : 100 (multiple), 80 (flux), 25 (plancher) ; l'actif net (3 000) ne compte pas dans l'écart.
    const net = v.methods.find((m) => m.id === "actif_net")!;
    expect(net.weight).toBeCloseTo(25 / 205, 6);
    expect(net.why).toContain("valeur plancher");
    expect(v.spread).toBeLessThan(0.5);
    expect(v.warnings.some((w) => w.includes("divergent"))).toBe(false);
  });
  it("bilan lourd : l'actif net reprend son poids et l'écart est signalé", () => {
    // Stock de 40 000 pour 120 000 de CA : plus du quart du chiffre d'affaires.
    const v = run(months(24, 10000, 2000), { balance: { cash: 1000, inventory: 40000, financial_debt: 0 }, owner_pay: 1, owner_market_pay: 1 });
    const net = v.methods.find((m) => m.id === "actif_net")!;
    expect(net.weight).toBeCloseTo(70 / 250, 6);
    expect(v.spread).toBeGreaterThan(0.5);
    expect(v.warnings.some((w) => w.includes("divergent"))).toBe(true);
  });
  it("actif net au-dessus de la valeur tirée du résultat : dit en premier lieu", () => {
    // Peu de résultat, beaucoup de créances clients : le bilan (53 000) vaut plus que l'activité.
    const v = run(months(24, 10000, 200), { balance: { cash: 1000, inventory: 2000, receivables: 50000, financial_debt: 0 }, owner_pay: 1, owner_market_pay: 1 });
    expect(v.warnings.some((w) => w.includes("L'actif net dépasse"))).toBe(true);
  });
  it("élision : « d'autres charges », pas « de autres »", () => {
    const m = months(12, 10000, 3000).map((x) => ({ ...x, values: { ca: 10000, ebitda: 3000, cogs: 2000, payroll: 1000 } }));
    const w = run(m).warnings.find((x) => x.includes("ne compte jamais"));
    expect(w).toBeDefined();
    expect(w).not.toMatch(/ de [aeiouyh]/);
  });
  it("le texte distingue les faits, les hypothèses et les sources", () => {
    const v = run(months(24, 10000, 2000), { owner_pay: 1, owner_market_pay: 1 });
    const t = valuationSummary(v, "EUR", "Shop test", "30/12/2026");
    expect(t).toContain("Valeur des titres");
    expect(t).toContain("Les faits (12 mois)");
    expect(t).toContain("Hypothèse :");
    expect(t).toContain("Source de test, 2026");
  });
});

describe("repères publiés", () => {
  const all = Object.values(BENCHMARKS).flatMap((b) => [b.resultMultiple, ...(b.resultMultiple?.also ?? []), b.revenueMultiple, b.perRoom, b.discountRate, b.sizePremium, b.terminalGrowth, b.margin])
    .filter((x): x is Bench => !!x);
  it("chaque repère porte sa source, son adresse, sa date et une fourchette ordonnée", () => {
    for (const b of all) {
      expect(b.source.length, b.scope).toBeGreaterThan(5);
      expect(b.url, b.source).toMatch(/^https:\/\//);
      expect(b.date.length, b.source).toBeGreaterThan(3);
      expect(b.low <= b.mid && b.mid <= b.high, b.source).toBe(true);
    }
  });
  it("e-commerce : la fourchette vient des ventes conclues d'un courtier de boutiques en ligne, recoupée par deux autres", () => {
    const e = benchFor("ecommerce");
    expect(e.resultMultiple).toMatchObject({ basis: "SDE", low: 1.8, mid: 2.6, high: 3.2 });
    expect(e.resultMultiple!.source).toMatch(/Quiet Light/);
    expect(e.resultMultiple!.also!.map((s) => s.source.split(",")[0])).toEqual(["FE International", "Ecomswap"]);
    expect(e.revenueMultiple).toMatchObject({ low: 0.3, mid: 0.4, high: 0.5 });
    // Une boutique sans rien de connu d'elle : au centre de la fourchette, et les trois publications sont citées.
    const v = valuate({ activity: "ecommerce", currency: "EUR", months: months(12, 100000, 12000), asOf: p(11), inputs: {} })!;
    const m = v.methods.find((x) => x.id === "multiple_resultat")!;
    expect(m.sources.map((s) => s.source.split(",")[0])).toEqual(["Quiet Light", "FE International", "Ecomswap"]);
    expect(m.enterprise.low / (12 * 12000)).toBeGreaterThanOrEqual(1.8);
    expect(m.enterprise.high / (12 * 12000)).toBeLessThanOrEqual(3.2);
  });
});

describe("ce qui ferait bouger la valeur", () => {
  const args = (inputs: ValuationInputs = {}) => ({ activity: "ecommerce", location: "france", currency: "EUR", months: months(12, 10000, 1500), asOf: p(11), inputs, bench: BENCH });
  it("un point de marge en plus : le même calcul, avec 1 % du chiffre d'affaires de résultat en plus", () => {
    const a = args({ balance: { financial_debt: 0 } }), v = valuate(a)!;
    const s = valuationScenarios(a, v).find((x) => x.id === "marge")!;
    expect(s.detail).toMatch(/^1\s200\sEUR de résultat en plus sur 12 mois/);
    expect(s.equity.mid).toBeGreaterThan(v.equity!.mid);
    // Le même résultat qu'un retraitement de 1 200 saisi à la main.
    const hand = valuate({ ...a, inputs: { ...a.inputs, adjustments: [{ label: "x", amount: 1200 }] } })!;
    expect(s.equity.mid).toBeCloseTo(hand.equity!.mid, 6);
  });
  it("sur moins de 12 mois, le gain est compté sur 12 mois, pas ramené une seconde fois", () => {
    const a = { ...args(), months: months(6, 10000, 1500), asOf: p(5) }, v = valuate(a)!;
    const s = valuationScenarios(a, v).find((x) => x.id === "marge")!;
    expect(v.base.revenue).toBe(120000);
    const hand = valuate({ ...a, inputs: { adjustments: [{ label: "x", amount: 600 }] } })!; // 600 sur 6 mois = 1 200 sur 12
    expect(s.equity.mid).toBeCloseTo(hand.equity!.mid, 6);
  });
  it("au milieu de la fourchette : seulement quand le multiple retenu en est éloigné", () => {
    const far = args({ multiples: { resultat: 3 } }), vFar = valuate(far)!;
    const s = valuationScenarios(far, vFar).find((x) => x.id === "milieu")!;
    expect(s.detail).toBe("multiple du résultat de 4,00x au lieu de 3,00x");
    expect(s.equity.mid).toBeGreaterThan(vFar.equity!.mid);
    const near = args({ multiples: { resultat: 4.1 } });
    expect(valuationScenarios(near, valuate(near)!).some((x) => x.id === "milieu")).toBe(false);
  });
  it("le multiple retenu et les flux des 5 ans sont rendus avec chaque méthode", () => {
    const v = run(months(12, 10000, 1500), { multiples: { resultat: 3 } });
    expect(v.methods.find((x) => x.id === "multiple_resultat")!.multiple!.mid).toBe(3);
    expect(v.methods.find((x) => x.id === "multiple_ca")!.multiple!.mid).toBeGreaterThan(0);
    expect(v.methods.find((x) => x.id === "dcf")!.flows).toHaveLength(5);
  });
  it("un poids s'écrit sans arrondir sa décimale", () => {
    expect(weightLabel(0.175)).toBe("17,5 %");
    expect(weightLabel(0.65)).toBe("65 %");
    expect(weightLabel(0.5)).toBe("50 %");
    expect(weightLabel(1 / 3)).toBe("33,3 %");
  });
});
