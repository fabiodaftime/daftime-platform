// @vitest-environment node
// Conversions franches (audit de production du 7 déc. 2026, chantier P7, constat C8) : le mois dit ce qu'il a
// vraiment converti, au cours BCE de quel jour ; un taux de secours est signalé dans le mois et marqué « hypothèse »
// dans le rapport, y compris pour la bascule de devise du rapport.
import { describe, expect, it } from "vitest";
import { conversionsOf, convert, fxHypotheses, fxSummary, noteConversion, trackConversions } from "../fx.ts";
import { mergeParsed, finalize } from "../standardizeCore.ts";
import { reliabilityBrief, reportReliability } from "../reliability.ts";
import { renderDashboard } from "../dashboardRender.ts";
import type { Catalog } from "../templates.ts";

const HKD_RATES = { HKD: 1, USD: 7.7812, EUR: 8.4105 };

describe("suivi des conversions", () => {
  it("note les devises converties et celles sans taux, jamais la devise du dossier", () => {
    const f = trackConversions(HKD_RATES, "HKD");
    expect(convert(100, "usd", f)).toBeCloseTo(778.12);
    expect(convert(100, "HKD", f)).toBe(100);
    expect(convert(100, "QAR", f)).toBe(100); // sans taux : compté tel quel… mais dit
    expect(convert(100, undefined, f)).toBe(100);
    noteConversion(f, "EUR", true);
    expect(conversionsOf(f)).toEqual({ converted: ["EUR", "USD"], missing: ["QAR"] });
  });
  it("le suivi ne change ni les clés ni l'empreinte du cache des lectures", () => {
    const f = trackConversions(HKD_RATES, "HKD");
    convert(1, "USD", f);
    expect(JSON.stringify(f)).toBe(JSON.stringify(HKD_RATES));
    expect(Object.keys(f)).toEqual(Object.keys(HKD_RATES));
    expect(conversionsOf({ ...f })).toBeNull(); // une copie n'emporte pas le suivi
    expect(conversionsOf(HKD_RATES)).toBeNull();
  });
});

describe("ce que le mois dit de ses conversions", () => {
  it("aucune devise étrangère : info, sans prétendre avoir converti", () => {
    const s = fxSummary({ reporting: "HKD", source: "BCE", day: "2026-11-27", factor: HKD_RATES, used: { converted: [], missing: [] } });
    expect(s.flags).toEqual([{ id: "_fx", severity: "info", label: expect.stringContaining("Aucune conversion ce mois") }]);
    expect(s.meta.converted).toBeUndefined();
  });
  it("cours BCE : le jour du cours et le taux de chaque devise", () => {
    const s = fxSummary({ reporting: "HKD", source: "BCE", day: "2026-11-27", factor: HKD_RATES, used: { converted: ["USD"], missing: [] } });
    expect(s.flags[0].severity).toBe("info");
    expect(s.flags[0].label).toBe("Devises converties vers HKD au cours BCE du 27/11/2026 : 1 USD = 7,7812 HKD.");
    expect(s.meta).toMatchObject({ reporting: "HKD", source: "BCE", day: "2026-11-27", converted: ["USD"] });
    expect(s.meta.fallback).toBeUndefined();
  });
  it("taux de secours : signalé (orange) et noté comme hypothèse", () => {
    const s = fxSummary({ reporting: "HKD", source: "repli", factor: { HKD: 1, USD: 7.8 }, used: { converted: ["USD"], missing: [] } });
    expect(s.flags[0].severity).toBe("warn");
    expect(s.flags[0].label).toMatch(/Taux de secours pour 1 USD ≈ 7,8 HKD.*hypothèse/);
    expect(s.meta.fallback).toEqual(["USD"]);
  });
  it("parité fixe avec le dollar (USD → AED) : pas une hypothèse, même sans la BCE", () => {
    const s = fxSummary({ reporting: "AED", source: "repli", factor: { AED: 1, USD: 3.6725 }, used: { converted: ["USD"], missing: [] } });
    expect(s.flags[0].severity).toBe("info");
    expect(s.flags[0].label).toContain("à parité fixe avec le dollar");
    expect(s.meta.fallback).toBeUndefined();
  });
  it("devise sans taux : dite, montants comptés tels quels", () => {
    const s = fxSummary({ reporting: "HKD", source: "BCE", day: "2026-11-27", factor: HKD_RATES, used: { converted: [], missing: ["QAR"] } });
    expect(s.flags.map((f) => `${f.severity} ${f.id}`)).toEqual(["info _fx", "warn _fx_missing"]);
    expect(s.flags[0].label).toBe("Aucune conversion ce mois.");
    expect(s.meta.missing).toEqual(["QAR"]);
  });
  it("table non suivie (anciens appels) : l'ancien libellé", () => {
    const s = fxSummary({ reporting: "EUR", source: "test", factor: { EUR: 1 }, used: null });
    expect(s.flags[0].label).toBe("Devises converties vers EUR (taux test).");
  });
});

describe("lecture du mois : la conversion d'une pièce en dollars est dite", () => {
  const TPL: Catalog = { sections: [{ key: "pnl", label: "Compte de résultat" }],
    lines: [{ id: "ca", label: "Chiffre d'affaires net", section: "pnl", unit: "CUR", core: true }], checks: [] };
  const run = (source: string, factor: Record<string, number>, day?: string) => {
    const f = trackConversions(factor, "HKD");
    const m = mergeParsed([], new Map(), (id) => id, "HKD");
    const out = finalize({ tpl: TPL, activity: "ecommerce", currency: "HKD", period: "2026-11-01", entity: null, merged: m,
      llmExtracts: [{ file: "facture.pdf", type: "invoice", values: { ca: 1000 }, currency: "USD", by: "ia" }],
      factor: f, fxSource: source, fxDay: day, skipped: [] });
    return out.data as { flags: { id: string; severity: string; label: string }[]; meta: { fx: Record<string, unknown> }; sections: { rows: { id: string; value: number }[] }[] };
  };
  it("cours BCE : montant converti, conversion nommée", () => {
    const d = run("BCE", HKD_RATES, "2026-11-27");
    expect(d.sections[0].rows.find((r) => r.id === "ca")?.value).toBeCloseTo(7781.2);
    expect(d.flags.find((f) => f.id === "_fx")).toMatchObject({ severity: "info", label: expect.stringContaining("1 USD = 7,7812 HKD") });
    expect(d.meta.fx).toMatchObject({ converted: ["USD"], day: "2026-11-27" });
  });
  it("taux de secours : signalé dans le mois, puis hypothèse dans le rapport", () => {
    const d = run("repli", { HKD: 1, USD: 7.8 });
    expect(d.flags.find((f) => f.id === "_fx")?.severity).toBe("warn");
    expect(d.meta.fx).toMatchObject({ fallback: ["USD"] });
    const rel = reportReliability(d, "HKD");
    expect(rel?.fx).toEqual([expect.stringMatching(/^Hypothèse : les montants en USD sont convertis en HKD à un taux de secours \(1 USD ≈ 7,8 HKD\)/)]);
    expect(reliabilityBrief(rel)).toContain("- conversion : Hypothèse");
  });
});

describe("lecture du mois : un nombre lu dans une pièce en dollars n'est pas converti", () => {
  // Cas du 30 déc. 2026 : compte de résultat en USD dans un dossier en MXN. Les charges se convertissent, pas les
  // unités vendues ni les commandes (6 931 unités étaient devenues 135 238).
  const TPL: Catalog = { sections: [{ key: "pnl", label: "Compte de résultat" }, { key: "kpi", label: "Indicateurs" }],
    lines: [{ id: "ads_total", label: "Dépense publicitaire totale", section: "pnl", unit: "CUR", core: true },
      { id: "orders", label: "Nombre de commandes", section: "kpi", unit: "" },
      { id: "units", label: "Unités vendues", section: "kpi", unit: "" }], checks: [] };
  it("montant converti, commandes et unités intactes", () => {
    const f = trackConversions({ MXN: 1, USD: 19.512 }, "MXN");
    const out = finalize({ tpl: TPL, activity: "ecommerce", currency: "MXN", period: "2026-11-01", entity: null, merged: mergeParsed([], new Map(), (id) => id, "MXN"),
      llmExtracts: [{ file: "pnl_en_USD.xlsx", type: "pnl", values: { ads_total: 133_707, orders: 6_922, units: 6_931 }, currency: "USD", by: "ia" }],
      factor: f, fxSource: "BCE", fxDay: "2026-11-27", skipped: [] });
    const rows = (out.data as { sections: { rows: { id: string; value: number }[] }[] }).sections.flatMap((x) => x.rows);
    const v = (id: string) => rows.find((r) => r.id === id)?.value;
    expect(v("ads_total")).toBeCloseTo(133_707 * 19.512, 0);
    expect(v("orders")).toBe(6_922);
    expect(v("units")).toBe(6_931);
  });
});

describe("rapport", () => {
  it("hypothèses du mois depuis meta.fx", () => {
    expect(fxHypotheses({ reporting: "HKD", factor: { USD: 7.8 }, fallback: ["USD"] })[0]).toContain("taux de secours");
    expect(fxHypotheses({ reporting: "HKD", missing: ["QAR"] })).toEqual(["Hypothèse : des montants en QAR sont comptés comme s'ils étaient en HKD, faute de taux de change connu."]);
    expect(fxHypotheses({ reporting: "HKD", converted: ["USD"] } as never)).toEqual([]);
    expect(fxHypotheses(null)).toEqual([]);
  });
  const base = { client: "T", period: "2026-11-01", currency: "HKD", metrics: { ca: { value: 100_000, label: "CA", unit: "HKD", change_pct: null } },
    history: { months: [], series: {}, labels: {} } };
  const plan = { pages: [{ title: "Vue d'ensemble", widgets: [{ type: "kpi_row", items: [{ metric: "ca" }] }] }, { title: "Détail", widgets: [{ type: "kpi_row", items: [{ metric: "ca" }] }] }] };
  it("hypothèse de conversion dite sur chaque page", () => {
    const h = renderDashboard({ ...base, fxRate: 8.41, fxSource: "BCE", fxDay: "2026-11-27",
      reliability: { figures: [], cash: [], fx: ["Hypothèse : les montants en USD sont convertis en HKD à un taux de secours."] } }, plan);
    expect(h.match(/convertis en HKD à un taux de secours/g)?.length).toBe(2);
  });
  it("bascule de devise : cours BCE daté, ou taux de secours marqué « hypothèse »", () => {
    const bce = renderDashboard({ ...base, fxRate: 8.4105, fxSource: "BCE", fxDay: "2026-11-27" }, plan);
    expect(bce).toContain("1 EUR = 8,4105 HKD — cours BCE du 27/11/2026, conversion indicative");
    expect(bce).not.toMatch(/class="fra"[^>]*>hypothèse/);
    const secours = renderDashboard({ ...base, fxRate: 8.424, fxSource: "repli" }, plan);
    expect(secours).toMatch(/1 EUR ≈ 8,424 HKD — taux de secours/);
    expect(secours).toMatch(/class="fra"[^>]*>hypothèse<\/span><\/div>/);
    const sans = renderDashboard({ ...base }, plan); // aucun taux fourni : constante embarquée = hypothèse
    expect(sans).toMatch(/class="fra"[^>]*>hypothèse<\/span><\/div>/);
  });
});
