// @vitest-environment node
// Seuils rapportés à la devise (audit de production du 7 déc. 2026, chantier P7, constat C35) : plus de plancher fixe
// de 500, 1 000 ou 5 000 « unités de devise » (500 dirhams ne valent pas 500 euros) ; ce qui pèse se rapporte au seuil
// du dossier ; les repères matières, personnel et prime cost vivent dans benchmarks.ts seulement.
import { describe, expect, it } from "vitest";
import { FLOOR, pointThreshold, roundingTol } from "../materiality.ts";
import { monthDrift } from "../variations.ts";
import { runControls } from "../controls.ts";
import { paymentLevers, type ClassifiedDebit } from "../paymentLevers.ts";
import { selectRestaurantPoints } from "../restaurant.ts";
import { PLAUSIBLE, TICKET_JUMP_PCT, effectiveBench, plausibleText } from "../benchmarks.ts";
import type { ParsedExtract } from "../parsers.ts";

describe("arrondi et seuil, une seule source", () => {
  it("tolérance d'arrondi : une part du montant, jamais moins d'une unité", () => {
    expect(roundingTol(100, 0.002)).toBe(FLOOR);
    expect(roundingTol(-200_000, 0.002)).toBe(400);
  });
  it("dérive citée dans les 3 points : la moitié du seuil du dossier, quelle que soit la devise", () => {
    expect(pointThreshold(400_000)).toBe(2_000);       // 0,5 % du CA au réglage par défaut (1 %)
    expect(pointThreshold(400_000, 2)).toBe(4_000);    // seuil relevé par l'équipe
    expect(pointThreshold(null)).toBe(FLOOR);
  });
});

describe("variations sans seuil du dossier : rapportées au mois, pas à 500 unités", () => {
  const row = (id: string, value: number | null, unit = "CUR") => ({ id, label: id, unit, value });
  it("même mois en euros et en dirhams (×4) : mêmes variations signalées", () => {
    const eur = monthDrift([row("cash_end", 10_000), row("other", 1_400)], [[row("cash_end", 6_000), row("other", 1_000)]]);
    const aed = monthDrift([row("cash_end", 40_000), row("other", 5_600)], [[row("cash_end", 24_000), row("other", 4_000)]]);
    expect(eur.map((d) => d.id)).toEqual(aed.map((d) => d.id));
    expect(eur.map((d) => d.id)).toContain("other"); // +40 % et 400 € sur un mois à 10 000 € : signalé (l'ancien plancher de 500 le taisait)
  });
});

describe("contrôles e-commerce : tolérance au seuil du dossier", () => {
  const bank: ParsedExtract = { parser: "bank_signed", role: "bank", source_type: "bank_statement", currency: "AED", values: {}, aux: { netFlow: 1_000 } } as ParsedExtract;
  const v = { cash_start: 20_000, cash_end: 21_800, ca: 100_000 }; // variation 1 800, flux 1 000 : écart de 800
  const cash = (threshold: number | null) => runControls(v, null, [bank], "AED", { activity: "ecommerce", threshold }).find((c) => c.id === "cash")!;
  it("écart sous le seuil du dossier : juste", () => expect(cash(1_000).status).toBe("ok"));
  it("écart au-dessus du seuil et de 1 % de la trésorerie : écart", () => expect(cash(300).status).toBe("ecart"));
  it("sans seuil : 1 % de la trésorerie de début (200), plus les 500 d'avant", () => expect(cash(null).status).toBe("ecart"));
});

describe("leviers de paiement : poste retenu dès qu'il compte au seuil du dossier", () => {
  const debits: ClassifiedDebit[] = [{ tx_date: "2026-08-03", amount: -800, cat: "stock", counterparty: "Fournisseur" }];
  it("800 sous un seuil de 1 000 : rien", () => expect(paymentLevers(debits, "2026-08-01", [], null, 1_000)).toBeNull());
  it("800 au-dessus d'un seuil de 500 : retenu", () => expect(paymentLevers(debits, "2026-08-01", [], null, 500)?.items[0].monthly).toBe(800));
});

describe("repères : un seul endroit (benchmarks.ts)", () => {
  it("bornes plausibles et saut de ticket", () => {
    expect(plausibleText("food_cost_rate")).toBe("15 à 50 %");
    expect(PLAUSIBLE.payroll_rate).toEqual({ lo: 15, hi: 50 });
    expect(TICKET_JUMP_PCT).toBe(25);
  });
  it("prime cost des 3 points : le repère du dossier, ajustable", () => {
    const base = selectRestaurantPoints({ prime_cost_rate: 62 }, null, "HKD").find((p) => p.key === "prime_cost")!;
    expect(base.text).toContain("(60 à 65 % au plus)");
    const tight = selectRestaurantPoints({ prime_cost_rate: 62 }, null, "HKD", null, { benchmarks: { prime_cost_rate: { good: 55, warn: 58 } } }).find((p) => p.key === "prime_cost")!;
    expect(tight.tone).toBe("warn");
    expect(tight.text).toContain("au-delà de 58 %");
    expect(effectiveBench("prime_cost_rate", "restaurant")).toMatchObject({ good: 60, warn: 65 });
  });
  it("personnel hors bornes plausibles : écart ; couverts inconnus : la pièce est demandée", () => {
    const cs = runControls({ ca: 100_000, payroll: 55_000 }, null, [], "HKD", { activity: "restaurant" });
    expect(cs.find((c) => c.id === "payroll")?.status).toBe("ecart");
    expect(cs.find((c) => c.id === "ticket")).toMatchObject({ status: "non_controlable", gesture: "piece" });
  });
});
