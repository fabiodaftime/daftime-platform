import { describe, expect, it } from "vitest";
import { valuate, type MonthValues, type ValuationInputs } from "../valuation.ts";
import { benchFor } from "../valuationBenchmarks.ts";
import { sectorWords, valuationProfile, type Fmt } from "../valuationProfile.ts";

const fmt: Fmt = { cur: "EUR", money: (n) => `${Math.round(n)} EUR`, pct: (r, d = 0) => `${(r * 100).toFixed(d).replace(".", ",")} %`, num: (n, d = 0) => n.toFixed(d).replace(".", ",") };
const p = (i: number) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`;
const rows = (n: number, values: (i: number) => Record<string, number>, from = 0): MonthValues[] =>
  Array.from({ length: n }, (_, i) => ({ period: p(from + i), validated: true, values: values(i) }));
const portrait = (activity: string, months: MonthValues[], inputs: ValuationInputs = {}, members?: { name: string; months: MonthValues[] }[]) => {
  const v = valuate({ activity, location: "france", currency: "EUR", months, asOf: months[months.length - 1].period, inputs })!;
  return valuationProfile({ months, v, inputs, bench: benchFor(v.sector), fmt, members });
};
const shop = (ca: number) => ({ ca, ebitda: ca * 0.15, cogs: ca * 0.2, ads_total: ca * 0.3, payment_fees: ca * 0.02, platform_fees: ca * 0.01, payroll: ca * 0.1, orders: ca / 50 });

describe("portrait du dossier pour la valorisation", () => {
  it("la cascade : les charges du secteur, le reste déduit, et le résultat pour finir", () => {
    const c = portrait("ecommerce", rows(12, () => shop(10000))).cascade!;
    expect(c.map((r) => r.label)).toEqual(["Produits", "Frais de paiement et de plateforme", "Publicité", "Personnel", "Autres charges", "Ce qu'il reste : le résultat"]);
    expect(c.map((r) => Math.round(r.share * 1000) / 10)).toEqual([20, 3, 30, 10, 22, 15]);
    expect(c.reduce((t, r) => t + r.share, 0)).toBeCloseTo(1, 9);
    expect(c[c.length - 1]).toMatchObject({ kind: "result", amount: 18000 });
  });
  it("des charges qui dépassent ce que laisse le résultat : pas de cascade plutôt qu'une cascade fausse", () => {
    expect(portrait("ecommerce", rows(12, () => ({ ...shop(10000), cogs: 9500 }))).cascade).toBeNull();
    // Aucune charge connue : rien à montrer non plus.
    expect(portrait("ecommerce", rows(12, () => ({ ca: 10000, ebitda: 10000 }))).cascade).toBeNull();
  });
  it("la période est celle de la valorisation : les mois d'avant la première vente n'y sont pas", () => {
    const months = [...rows(3, () => ({ ca: 0 })), ...rows(9, () => shop(10000), 3)];
    const pr = portrait("ecommerce", months);
    expect(pr.series).toHaveLength(9);
    expect(pr.series[0].period).toBe(p(3));
    expect(pr.series.every((s) => s.result === 1500)).toBe(true);
  });
  it("e-commerce : commandes et panier, poids de la pub, ce qu'un repreneur de boutique regarde", () => {
    const pr = portrait("ecommerce", rows(12, () => shop(10000)), { years_in_business: 0.75 });
    expect(pr.kpis).toEqual([
      { label: "Commandes", value: "2400", sub: "panier moyen de 50 EUR" },
      { label: "Publicité", value: "30,0 % du CA", sub: "1 EUR de pub ramène 3,33 EUR de ventes" },
    ]);
    expect(pr.lens.title).toBe("Comment se vend une boutique en ligne");
    expect(pr.lens.points.map((x) => x.label)).toEqual(["L'ancienneté", "La tendance", "La dépendance à la pub", "La rentabilité"]);
    expect(pr.lens.points[0].score).toBe(-1);
    expect(pr.lens.points[2].score).toBeNull(); // un constat, pas une note
  });
  it("restaurant : couverts, matières et personnel, loyer, face aux repères du métier", () => {
    const pr = portrait("restaurant", rows(12, () => ({ ca: 100000, food_cost: 30000, payroll: 33000, rent: 22000, ebitda: 8000, covers: 2000 })));
    expect(pr.kpis.map((k) => k.label)).toEqual(["Couverts", "Matières et personnel"]);
    expect(pr.kpis[1].value).toBe("63,0 % du CA");
    expect(pr.cascade!.map((r) => r.label)).toEqual(["Matières", "Personnel", "Loyer", "Autres charges", "Ce qu'il reste : le résultat"]);
    const [prime, rent] = pr.lens.points;
    expect(prime).toMatchObject({ label: "Matières et personnel", you: "63,0 % du CA", score: 0 }); // entre 60 et 65 %
    expect(rent).toMatchObject({ label: "Le loyer", you: "22,0 % du CA", score: -1 }); // au-delà de 20 %
    expect(pr.lens.points.length).toBeLessThanOrEqual(4);
  });
  it("hôtel : occupation, prix moyen, et les murs", () => {
    const pr = portrait("hotel", rows(12, () => ({ ca: 120000, room_revenue: 100000, room_nights: 800, available_room_nights: 1200, payroll: 36000, gop: 36000, ebitda: 30000 })), { rooms: 40 });
    expect(pr.kpis).toEqual([
      { label: "Occupation", value: "66,7 %", sub: "9600 nuitées vendues" },
      { label: "Prix moyen par nuit", value: "125 EUR", sub: "83 EUR par chambre disponible" },
    ]);
    expect(pr.lens.points.find((x) => x.label === "Les murs")!.you).toBe("exploité sans les murs (40 chambres)");
  });
  it("une activité sans profil sectoriel : pas de chiffre du métier inventé", () => {
    const pr = portrait("services", rows(12, () => ({ ca: 50000, ebitda: 9000, payroll: 28000 })), { years_in_business: 3 });
    expect(pr.kpis).toEqual([]);
    expect(pr.lens.title).toBe("Comment se vend une société comme la tienne");
    expect(pr.cascade!.map((r) => r.label)).toEqual(["Personnel", "Autres charges", "Ce qu'il reste : le résultat"]);
  });
  it("un chiffre absent du dossier ne s'affiche pas", () => {
    const pr = portrait("ecommerce", rows(12, () => ({ ca: 10000, ebitda: 1500, cogs: 2000 })));
    expect(pr.kpis).toEqual([]);
    expect(pr.lens.points.some((x) => x.label === "La dépendance à la pub")).toBe(false);
  });
  it("un groupe : part, résultat et marge de chaque dossier, le plus gros d'abord, mois alignés sur ceux du groupe", () => {
    const group = rows(12, () => shop(10000));
    const pr = portrait("ecommerce", group, {}, [
      { name: "Mexique", months: rows(6, () => ({ ca: 2000, ebitda: 400 }), 6) },
      { name: "Europe", months: rows(12, () => ({ ca: 8000, ebitda: 800 })) },
      { name: "Fermé", months: rows(12, () => ({ ca: 0 })) },
    ]);
    expect(pr.members.map((m) => m.name)).toEqual(["Europe", "Mexique"]);
    expect(pr.members[0]).toMatchObject({ revenue: 96000, result: 9600, margin: 0.1 });
    expect(pr.members[1]).toMatchObject({ revenue: 12000, result: 2400, margin: 0.2 });
    expect(pr.members[0].share + pr.members[1].share).toBeCloseTo(1, 9);
    expect(pr.members[1].byMonth).toEqual([0, 0, 0, 0, 0, 0, 2000, 2000, 2000, 2000, 2000, 2000]);
    // Un seul dossier avec du chiffre d'affaires : ce n'est pas une répartition.
    expect(portrait("ecommerce", group, {}, [{ name: "Europe", months: group }]).members).toEqual([]);
  });
  it("les mots du secteur", () => {
    expect(sectorWords("restaurant").a).toBe("un restaurant");
    expect(sectorWords("ecommerce").members).toBe("shops");
  });
});
