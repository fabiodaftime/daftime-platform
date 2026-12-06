// @vitest-environment node
// Fourchette d'un montant estimé : la part justifiée par une pièce ne bouge pas, la part estimée est prise à ± 25 %.
import { describe, expect, it } from "vitest";
import { estimateRange, rangeSwingPct } from "../estimateRange.ts";
import { applyCostParams, estimatePaymentFees, type Merged } from "../standardizeCore.ts";
import { parseFile } from "../parsers.ts";
import * as F from "./fixtures.ts";

// Juillet d'un vrai dossier e-commerce, tel que le moteur l'a enregistré.
const COGS = { id: "cogs", label: "COGS", value: 116_752.7, unit: "EUR", confidence: "estimated", trace: [
  { src: "Cost of goods sold by order - 2026-01-01 - 2026-08-31.csv — Σ «Cost of goods sold» (coût par article Shopify) · Month=2026-07 · 8631 ligne(s) de vente", value: 106_448.15 },
  { src: "complément coûts SKU (onboarding) : 1043 ligne(s) sans coût Shopify × coût de revient, 1 unité par ligne (estimation)", value: 9_927.15 },
  { src: "coût observé du même produit (médiane de ses autres ventes avec coût, par variante sinon par produit) : 42 ligne(s) sans coût Shopify, 1 unité par ligne (estimation)", value: 377.4 },
] };
const GAP = [{ id: "_cogs_gap", label: "COGS : 259 ligne(s) de vente sans coût ni dans Shopify, ni dans tes coûts SKU, ni sur d'autres ventes du produit — COGS encore sous-estimé." }];
const FEES = { id: "payment_fees", label: "Frais de paiement", value: 10_123.54, unit: "EUR", confidence: "estimated", trace: [
  { src: "Stripe : 219 903 EUR payés (brut, 2182 transactions) + 21 603 EUR versés (net) × 1,5 % + 0,25 EUR/transaction — tarif standard (hypothèse)", value: 4_241.88 },
  { src: "Klarna : 66 311 EUR versés (net) × 3,3 % + 0,35 EUR/transaction — tarif standard (hypothèse)", value: 2_570.3 },
  { src: "Shopify Payments : 44 404 EUR payés (brut, 407 transactions) × 1,8 % + 0,25 EUR/transaction — tarif standard (hypothèse)", value: 901.02 },
  { src: "Scalapay : 32 588 EUR versés (net) × 5 % — tarif standard (hypothèse)", value: 1_715.17 },
  { src: "PayPal : 20 171 EUR versés (net) × 2,9 % + 0,35 EUR/transaction — tarif standard (hypothèse)", value: 695.17 },
] };

describe("fourchette d'un montant estimé", () => {
  it("coût des marchandises : seule la part estimée bouge, les lignes sans aucun coût montent la borne haute", () => {
    expect(estimateRange(COGS)).toEqual({ low: 114_177, high: 119_329, estimated: 10_305 });
    expect(estimateRange(COGS, GAP)).toEqual({ low: 114_177, high: 123_112, estimated: 10_305, gap: { lines: 259, value: 3_783 } });
  });
  it("frais de paiement aux tarifs standards : tout le montant est estimé", () => {
    expect(estimateRange(FEES)).toEqual({ low: 7_593, high: 12_654, estimated: 10_124 });
  });
  it("logistique : fin de mois au rythme observé, ou paramètre par commande", () => {
    expect(estimateRange({ id: "shipping_cost", label: "Logistique", value: 30_000, unit: "EUR", confidence: "estimated", trace: [
      { src: "FA-1.csv — Σ «Price»", value: 20_000 },
      { src: "estimation du 21 au 31 : rythme des factures reçues (1 000 EUR/jour) — pas encore de facture", value: 10_000 },
    ] })).toEqual({ low: 27_500, high: 32_500, estimated: 10_000 });
    expect(estimateRange({ id: "shipping_cost", label: "Logistique", value: 12_800, unit: "EUR", confidence: "estimated",
      trace: [{ src: "hypothèse : 12.8 EUR/commande (onboarding) × 1000 commandes", value: 12_800 }] })).toEqual({ low: 9_600, high: 16_000, estimated: 12_800 });
  });
  it("pas de fourchette sans part estimée connue, ni pour un chiffre lu sur une pièce", () => {
    expect(estimateRange({ ...COGS, confidence: "parsed" })).toBeNull();
    expect(estimateRange({ id: "cogs", label: "COGS", value: 100, unit: "EUR", confidence: "estimated" })).toBeNull();
    expect(estimateRange({ id: "x", label: "X", value: 100, unit: "EUR", confidence: "estimated", trace: [{ src: "facture.pdf (IA)", value: 100 }] })).toBeNull();
    expect(estimateRange(undefined)).toBeNull();
  });
  it("écart le plus grand, en % du chiffre d'affaires", () => {
    expect(rangeSwingPct(116_752.7, { low: 114_177, high: 123_112 }, 347_320.82)).toBeCloseTo(1.83, 2);
    expect(rangeSwingPct(100, { low: 90, high: 110 }, null)).toBeNull();
  });
});

// Les marqueurs « (estimation) » et « (hypothèse) » sont écrits par le moteur : ce qu'il produit doit rester lisible ici.
describe("la fourchette lit les traces écrites par le moteur", () => {
  const base = () => ({ sources: {}, traces: {}, confidence: {}, flags: [], breakdowns: {}, questions: [], revenueDocs: [], effRoleOf: () => "analytics" });
  it("coût des marchandises complété par le coût observé", () => {
    const H = `"Month","Sale ID","Order name","Product title at time of sale","Product variant title at time of sale","Cost of goods sold","Month (previous_year)","Cost of goods sold (previous_year)","Cost of goods sold (previous_year) "`;
    const row = (mo: string, id: number, t: string, v: string, c: number) => `"${mo}",${id},"#${id}","${t}","${v}",${c},"2025-01-01",0,`;
    const NAME = "Cost of goods sold by order - 2026-01-01 - 2026-08-31.csv";
    const csv = [H, row("2026-07-01", 1, "BODY B", "M", 8), row("2026-08-01", 2, "BODY B", "M", 0), row("2026-08-01", 3, "ROBE A", "S", 20)].join("\n");
    const e = { ...parseFile(NAME, csv, F.ctx("2026-08-01"))!, file: NAME };
    const m = { ...base(), values: { ...e.values }, kept: [e] } as unknown as Merged;
    applyCostParams(m, null, "EUR");
    expect(m.values.cogs).toBe(28);
    expect(estimateRange({ id: "cogs", label: "COGS", value: m.values.cogs!, unit: "EUR", confidence: m.confidence.cogs, trace: m.traces.cogs }))
      .toEqual({ low: 26, high: 30, estimated: 8 });
  });
  it("frais de paiement estimés aux tarifs standards", () => {
    const m = { ...base(), values: { ca: 10_000, orders: 100 }, kept: [{ aux: { pspInflows: { Klarna: { gross: 0, net: 965, n: 1 } } } }] } as unknown as Merged;
    estimatePaymentFees(m, "EUR");
    const fee = m.values.payment_fees!;
    expect(fee).toBeGreaterThan(0);
    expect(estimateRange({ id: "payment_fees", label: "Frais", value: fee, unit: "EUR", confidence: m.confidence.payment_fees, trace: m.traces.payment_fees }))
      .toEqual({ low: Math.round(fee * 0.75), high: Math.round(fee * 1.25), estimated: Math.round(fee) });
  });
});
