// @vitest-environment node
// Fiabilité des chiffres dans le rapport : quels montants sont signalés au lecteur, et comment.
import { describe, expect, it } from "vitest";
import { reportReliability } from "../reliability.ts";
import { renderDashboard } from "../dashboardRender.ts";

const R = (id: string, value: number, o: Record<string, unknown> = {}) => ({ id, label: id.toUpperCase(), value, unit: "EUR", ...o });
const file = (name: string) => ({ trace: [{ src: `${name} — total` }] });
// Un mois e-commerce aux données imparfaites : coût des marchandises estimé, trésorerie saisie à la main, pub sans pièce.
const sd = {
  sections: [{ rows: [
    R("ca", 347_320, { confidence: "parsed", ...file("ventes.csv") }),
    R("cogs", 116_752, { confidence: "estimated" }),
    R("payment_fees", 10_123, { confidence: "estimated" }),
    R("ads_total", 110_370, { source: "dépense des plateformes du mois" }),
    R("other_opex", 900, { confidence: "estimated" }),                 // sous le seuil de travail : pas signalé
    R("payroll", 25_245, { confidence: "parsed", ...file("banque.xlsx") }),
    R("cash_end", 139_675, { confidence: "manual", source: "trésorerie déclarée par le conseiller" }),
    R("cm1", 230_568, { derived: true }),
    R("orders", 4_282, { unit: "", source: "sans pièce" }),            // pas un montant : pas signalé
  ] }],
  controls: [
    { id: "cash", status: "ecart", detail: "Variation de trésorerie 51 649 € vs flux net du relevé 35 125 € : écart 16 524 €." },
    { id: "psp_payouts", status: "ecart", detail: "Shopify Payments : 44 404 € payés par les clients ce mois — 0 € versés sur les comptes du relevé." },
    { id: "history", status: "ecart", detail: "pub +49 %" },
    { id: "vat", status: "ok", detail: "ok" },
  ],
};

describe("montants fragiles du rapport", () => {
  const rel = reportReliability(sd, "EUR")!;
  it("retient les montants estimés, déclarés ou sans pièce au-dessus du seuil de travail, du plus gros au plus petit", () => {
    expect(rel.figures.map((f) => [f.id, f.proof])).toEqual([["cash_end", "declare"], ["cogs", "estime"], ["ads_total", "sans_piece"], ["payment_fees", "estime"]]);
    expect(rel.figures.find((f) => f.id === "cogs")!.why).toMatch(/coût d'achat/);
  });
  it("dit les écarts de trésorerie, sans tiret long, et laisse les autres contrôles à l'audit", () => {
    expect(rel.cash).toHaveLength(2);
    expect(rel.cash[0]).toBe("Écart avec les relevés bancaires : Variation de trésorerie 51 649 € vs flux net du relevé 35 125 € : écart 16 524 €.");
    expect(rel.cash.join(" ")).not.toMatch(/[—–]/);
  });
  it("lève la marque quand la revue d'audit justifie le chiffre, la garde si elle confirme la réserve", () => {
    const r = reportReliability(sd, "EUR", { posts: { cogs: { status: "ok", note: "coûts confirmés" }, cash_end: { status: "reserve" } } })!;
    expect(r.figures.map((f) => f.id)).toEqual(["cash_end", "ads_total", "payment_fees"]);
  });
  it("ne signale rien sur des données propres", () => {
    const clean = { sections: [{ rows: [R("ca", 100_000, { confidence: "corroborated" }), R("payroll", 30_000, { confidence: "parsed", ...file("paie.pdf") })] }], controls: [{ id: "cash", status: "ok", detail: "ok" }] };
    expect(reportReliability(clean, "EUR")).toBeNull();
  });
});

describe("rendu de la fiabilité", () => {
  const M = (id: string, value: number, unit = "EUR") => ({ value, label: id.toUpperCase(), unit, change_pct: null });
  const ctx = { client: "Test", period: "2026-07-01", currency: "EUR", activity: "ecommerce",
    metrics: { ca: M("ca", 347_320), cogs: M("cogs", 116_752), payroll: M("payroll", 25_245), cash_end: M("cash_end", 139_675), ads_total: M("ads_total", 110_370) },
    history: { months: ["juil. 26"], series: {}, labels: {} } };
  const plan = { pages: [
    { title: "Le mois", widgets: [{ type: "kpi_row" as const, items: [{ metric: "ca" }, { metric: "cogs" }] }] },
    { title: "Trésorerie", widgets: [{ type: "kpi_row" as const, items: [{ metric: "cash_end" }] }] },
    { title: "Équipe", widgets: [{ type: "table" as const, title: "Charges", metrics: ["payroll", "ca"] }] },
  ] };
  const html = renderDashboard({ ...ctx, reliability: reportReliability(sd, "EUR") }, plan);
  const page = (i: number) => html.split('<section class="page')[i + 1];
  it("marque le chiffre fragile, pas les autres", () => {
    expect(page(0)).toContain('COGS <span class="fra" title="estimé, des articles vendus n&#39;ont pas de coût d&#39;achat renseigné">estimé</span>');
    expect(page(0)).not.toContain('CA <span class="fra"');
  });
  it("note en pied de page ce que la page montre, et rien sur une page sans montant fragile", () => {
    expect(page(0)).toMatch(/Fiabilité des chiffres<\/div><div>COGS \(116.752.€\) : estimé/);
    expect(page(0)).toContain("portent la même incertitude");
    expect(page(0)).not.toContain("Écart avec les relevés");
    expect(page(1)).toMatch(/CASH_END \(139.675.€\) : déclarée, non rapprochée des relevés bancaires\./);
    expect(page(1)).toContain("Écart avec les relevés bancaires");
    expect(page(2)).not.toContain('class="rel"');
  });
  it("sort le même rapport qu'avant quand rien n'est à signaler", () => {
    const h = renderDashboard(ctx, plan);
    expect(h).not.toContain('class="fra"');
    expect(h).not.toContain('class="rel"');
  });
});
