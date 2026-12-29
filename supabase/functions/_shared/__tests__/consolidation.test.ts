import { describe, expect, it } from "vitest";
import { consolidate, type MemberMonth } from "../consolidation.ts";
import { buildStandardized, type Catalog } from "../templates.ts";
import { proofOf, type Row } from "../proof.ts";
import { fxHypotheses } from "../fx.ts";

// Catalogue réduit à la cascade de la doctrine : CA → CM1 → CM2 → CM3, point mort pub = CA / CM2.
const CAT: Catalog = {
  slug: "ecommerce",
  sections: [{ key: "pl", label: "Compte de résultat" }, { key: "kpi", label: "Indicateurs" }],
  lines: [
    { id: "ca", label: "CA net", section: "pl", unit: "CUR" },
    { id: "cogs", label: "Coût des produits", section: "pl", unit: "CUR" },
    { id: "cm1", label: "CM1", section: "pl", unit: "CUR", formula: "ca - cogs" },
    { id: "shipping_cost", label: "Logistique", section: "pl", unit: "CUR" },
    { id: "cm2", label: "CM2", section: "pl", unit: "CUR", formula: "cm1 - shipping_cost" },
    { id: "ads_total", label: "Publicité", section: "pl", unit: "CUR" },
    { id: "cm3", label: "CM3", section: "pl", unit: "CUR", formula: "cm2 - ads_total" },
    { id: "cm3_rate", label: "CM3 (%)", section: "kpi", unit: "%", formula: "cm3 / ca * 100" },
    { id: "breakeven_roas", label: "Point mort pub", section: "kpi", unit: "x", formula: "ca / cm2" },
    { id: "orders", label: "Commandes", section: "kpi", unit: "" },
    { id: "repeat_60d", label: "Rachat à 60 jours", section: "kpi", unit: "%" },
  ] as Catalog["lines"],
  checks: [],
};

const month = (currency: string, inputs: Record<string, number>, o: { validated?: boolean; estimated?: string[] } = {}) => {
  const d = buildStandardized(CAT, inputs, {}, currency).data as { sections: { rows: Row[] }[]; meta: Record<string, unknown> };
  for (const r of d.sections.flatMap((s) => s.rows)) if (!r.derived) r.confidence = o.estimated?.includes(r.id) ? "estimated" : "corroborated";
  d.meta.validated = o.validated ?? true;
  return d;
};
const member = (name: string, currency: string, rate: number | null, data: MemberMonth["data"]): MemberMonth =>
  ({ client_id: name.toLowerCase(), name, currency, rate, data, version: 1 });
const flat = (data: Record<string, unknown>) =>
  Object.fromEntries((data.sections as { rows: Row[] }[]).flatMap((s) => s.rows).map((r) => [r.id, r.value as number]));
const control = (data: Record<string, unknown>, id: string) => (data.controls as { id: string; status: string; detail: string; soft?: boolean }[]).find((c) => c.id === id);

const EU = { ca: 100000, cogs: 40000, shipping_cost: 10000, ads_total: 20000, orders: 1000, repeat_60d: 22 };
const MX = { ca: 400000, cogs: 240000, shipping_cost: 80000, ads_total: 100000, orders: 500, repeat_60d: 8 }; // en MXN

describe("consolidation d'un groupe", () => {
  it("additionne les postes lus, convertis au cours du mois, et recalcule la cascade sur le total", () => {
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [
      member("Europe", "EUR", 1, month("EUR", EU)), member("Mexique", "MXN", 0.05, month("MXN", MX)),
    ], { source: "BCE", day: "2026-03-27" });
    const v = flat(out.data);
    expect(v.ca).toBe(120000);          // 100 000 + 400 000 × 0,05
    expect(v.cogs).toBe(52000);
    expect(v.cm1).toBe(68000);
    expect(v.cm2).toBe(54000);          // 68 000 − (10 000 + 4 000)
    expect(v.cm3).toBe(29000);          // 54 000 − (20 000 + 5 000)
    expect(v.orders).toBe(1500);        // un volume s'additionne sans conversion
    expect(v.breakeven_roas).toBeCloseTo(120000 / 54000, 2); // recalculé sur le total, jamais moyenné
    expect(v.repeat_60d).toBeUndefined(); // un taux saisi ne s'additionne pas
    expect((out.data.meta as { validation: { ok: boolean } }).validation.ok).toBe(true);
    expect(control(out.data, "conso_perimetre")?.status).toBe("ok");
    expect(control(out.data, "conso_taux")?.detail).toContain("1 MXN = 0.05 EUR");
  });

  it("montre ce que chaque dossier apporte, avec le point mort pub de chaque shop", () => {
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [
      member("Europe", "EUR", 1, month("EUR", EU)), member("Mexique", "MXN", 0.05, month("MXN", MX)),
    ]);
    const bk = (out.data.breakdowns as Record<string, { rows: { label: string; values: Record<string, number> }[]; total_row?: boolean }>).by_entity;
    expect(bk.rows.map((r) => r.label)).toEqual(["Europe", "Mexique", "Total du groupe"]);
    expect(bk.rows[1].values.ca).toBe(20000);              // converti en EUR
    expect(bk.rows[1].values.cm3).toBe(-1000);             // le Mexique perd de l'argent après pub : le total le cachait
    expect(bk.rows[0].values.breakeven_roas).toBe(2);      // 100 000 / 50 000 : celui du shop
    expect(bk.rows[1].values.breakeven_roas).toBe(5);      // 400 000 / 80 000 : un ratio ne se convertit pas
    expect(bk.rows[0].values.share + bk.rows[1].values.share).toBeCloseTo(100, 1);
    expect(bk.total_row).toBe(true);
  });

  it("un dossier sans mois lu : le total existe, mais la validation du groupe est bloquée", () => {
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [member("Europe", "EUR", 1, month("EUR", EU)), member("Mexique", "MXN", 0.05, null)]);
    expect(flat(out.data).ca).toBe(100000);
    const val = (out.data.meta as { validation: { ok: boolean; blocking: string[] } }).validation;
    expect(val.ok).toBe(false);
    expect(val.blocking).toEqual(["Mexique : mois non lu"]);
    expect(control(out.data, "conso_perimetre")?.status).toBe("ecart");
  });

  it("aucun taux de change : le dossier n'est pas additionné à un taux supposé", () => {
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [member("Europe", "EUR", 1, month("EUR", EU)), member("Mexique", "MXN", null, month("MXN", MX))]);
    expect(flat(out.data).ca).toBe(100000);
    expect((out.data.meta as { validation: { blocking: string[] } }).validation.blocking[0]).toContain("aucun taux de change MXN → EUR");
  });

  it("un mois lu mais pas validé chez un membre : contrôle en écart, sans bloquer", () => {
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [
      member("Europe", "EUR", 1, month("EUR", EU)), member("Mexique", "MXN", 0.05, month("MXN", MX, { validated: false })),
    ]);
    expect(control(out.data, "conso_valides")?.status).toBe("ecart");
    expect(control(out.data, "conso_valides")?.detail).toContain("Mexique");
    expect((out.data.meta as { validation: { ok: boolean } }).validation.ok).toBe(true);
  });

  it("le total hérite de la preuve la plus faible de ses dossiers", () => {
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [
      member("Europe", "EUR", 1, month("EUR", EU)), member("Mexique", "MXN", 0.05, month("MXN", MX, { estimated: ["cogs"] })),
    ]);
    const rows = (out.data.sections as { rows: (Row & { note?: string })[] }[]).flatMap((s) => s.rows);
    expect(proofOf(rows.find((r) => r.id === "cogs"))).toBe("estime");
    expect(rows.find((r) => r.id === "cogs")?.note).toContain("Mexique");
    expect(proofOf(rows.find((r) => r.id === "ca"))).toBe("recoupe");
  });

  it("signale un poste de coût présent dans un dossier et absent d'un autre, sans bloquer", () => {
    const { ads_total: _a, ...mxNoAds } = MX;
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [member("Europe", "EUR", 1, month("EUR", EU)), member("Mexique", "MXN", 0.05, month("MXN", mxNoAds))]);
    const c = control(out.data, "conso_postes");
    expect(c?.status).toBe("ecart");
    expect(c?.soft).toBe(true);
    expect(c?.detail).toContain("Publicité : absent de Mexique");
    expect((out.data.meta as { validation: { ok: boolean } }).validation.ok).toBe(true);
  });

  it("un taux de secours est dit comme une hypothèse, dans les contrôles et dans le rapport", () => {
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [
      member("Europe", "EUR", 1, month("EUR", EU)), member("US", "USD", 0.93, month("USD", EU)),
    ], { source: "repli" });
    expect(control(out.data, "conso_taux")?.status).toBe("ecart");
    const hyp = fxHypotheses((out.data.meta as { fx: Parameters<typeof fxHypotheses>[0] }).fx);
    expect(hyp[0]).toContain("taux de secours");
  });

  it("aucun dossier lu : rien à valider", () => {
    const out = consolidate(CAT, "EUR", "2026-03-01", "Groupe", [member("Europe", "EUR", 1, null)]);
    expect((out.data.meta as { validation: { ok: boolean; blocking: string[] } }).validation.blocking[0]).toContain("aucun dossier du groupe");
    expect(out.data.breakdowns).toEqual({});
  });
});
