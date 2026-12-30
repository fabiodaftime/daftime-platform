import { describe, expect, it } from "vitest";
import { valuate, type MonthValues, type ValuationInputs } from "../valuation.ts";
import { deckFileName, deckLimits, safeLogo, valuationDeck } from "../valuationDeck.ts";
import type { Bench, SectorBench } from "../valuationBenchmarks.ts";

const B = (low: number, mid: number, high: number): Bench => ({ low, mid, high, scope: "périmètre de test", source: "Source de test", url: "https://exemple.test/repere", date: "2026" });
const BENCH: SectorBench = {
  sector: "ecommerce", label: "E-commerce",
  resultMultiple: { ...B(3, 4, 6), basis: "EBITDA" }, revenueMultiple: B(0.5, 1, 2),
  discountRate: B(9, 10, 11), sizePremium: B(3, 5, 8), terminalGrowth: B(1.5, 2, 2.5), margin: B(8, 12, 18),
};
const p = (i: number) => `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`;
const months = (n: number, ebitda: (i: number) => number = () => 1500): MonthValues[] =>
  Array.from({ length: n }, (_, i) => ({ period: p(i), validated: true, values: { ca: 10000, ebitda: ebitda(i), payroll: 1000, other_opex: 500, cogs: 2000 } }));
const run = (m: MonthValues[], inputs: ValuationInputs = {}) => valuate({ activity: "ecommerce", location: "france", currency: "EUR", months: m, asOf: m[m.length - 1].period, inputs, bench: BENCH })!;
const deck = (m: MonthValues[], inputs: ValuationInputs = {}, extra: Partial<Parameters<typeof valuationDeck>[0]> = {}) =>
  valuationDeck({ name: "Maison Test", currency: "EUR", v: run(m, inputs), inputs, benchDate: "30/12/2026", preparedOn: "30 décembre 2026", ...extra });
const text = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/[\u202f\u00a0]/g, " ").replace(/\s+/g, " ");
const slides = (html: string) => html.match(/<section class="slide/g)?.length ?? 0;

describe("présentation de la valorisation", () => {
  it("une couverture, la valeur, les faits, une diapositive par méthode, les limites, les sources", () => {
    const html = deck(months(12), { balance: { financial_debt: 0 }, owner_pay: 20000, owner_market_pay: 30000 });
    expect(slides(html)).toBe(8);
    const t = text(html);
    expect(t).toContain("Valorisation Maison Test Situation à fin décembre 2025");
    expect(t).toContain("Ce que vaut ta boîte");
    expect(t).toContain("Méthode 1 sur 3 : multiple du résultat");
    expect(t).toContain("Méthode 2 sur 3 : flux de trésorerie actualisés");
    expect(t).toContain("Source de test , 2026");
    expect(t).toContain("relevées le 30/12/2026");
    expect(t).toContain("1 / 8");
    expect(t).toContain("8 / 8");
  });
  it("les montants sont ceux de l'écran, les sigles restent côté cabinet", () => {
    const v = run(months(12), { balance: { financial_debt: 0 } });
    const t = text(valuationDeck({ name: "Maison Test", currency: "EUR", v }));
    expect(t).toContain(`${Math.round(v.equity!.mid).toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ")} EUR`);
    expect(t).not.toMatch(/\bDCF\b|\bEBITDA\b|\bSDE\b|\bWACC\b/);
  });
  it("aucun script, et ce qui vient du dossier est échappé", () => {
    const html = deck(months(12), { adjustments: [{ label: "<img src=x onerror=alert(1)>", amount: 500 }] }, { name: "<script>alert(1)</script>" });
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
  it("charte du dossier : couleurs, polices et logo ; une valeur douteuse est écartée", () => {
    const html = deck(months(12), {}, { brand: { colors: { primary: "#0F5132", accent: "#E8A33D", text: "#10231B" }, fonts: { heading: "Fraunces", body: "DM Sans" }, logo: "https://exemple.test/logo.png" } });
    expect(html).toContain(".cover{background:#0F5132");
    expect(html).toContain("family=Fraunces");
    expect(html).toContain('<img src="https://exemple.test/logo.png"');
    const bad = deck(months(12), {}, { brand: { colors: { primary: "red;}body{display:none", accent: "#E8A33D" }, logo: "javascript:alert(1)" } });
    expect(bad).not.toContain("red;}");
    expect(bad).not.toContain("body{display");
    expect(bad).not.toContain("javascript:");
    expect(safeLogo("http://exemple.test/logo.png")).toBeNull();
    expect(safeLogo("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
  });
  it("sans charte : l'habillage Daftime", () => {
    expect(deck(months(12))).toContain(".cover{background:#14374B");
  });
  it("les retraitements sont montrés ramenés à 12 mois, six et plus sont regroupés", () => {
    const t = text(deck(months(6), { adjustments: [{ label: "Déménagement", amount: 600 }] }));
    expect(t).toContain("Déménagement 600 EUR sur la période, ramené à 12 mois + 1 200 EUR");
    const many = text(deck(months(12), { adjustments: Array.from({ length: 7 }, (_, i) => ({ label: `Ligne ${i + 1}`, amount: 100 })) }));
    expect(many).toContain("Ligne 4");
    expect(many).not.toContain("Ligne 5");
    expect(many).toContain("3 autres retraitements + 300 EUR");
  });
  it("les limites sont dites au client à partir des chiffres", () => {
    const young = months(9, (i) => (i >= 6 ? 500 : 1500));
    const l = deckLimits(run(young));
    expect(l[0]).toBe("9 mois d'activité seulement : les chiffres sont ramenés à 12 mois, sans tenir compte de la saisonnalité.");
    expect(l.some((x) => x.startsWith("La marge baisse : 5,0 % sur les 3 derniers mois, contre 15,0 % avant."))).toBe(true);
    expect(l.some((x) => x.startsWith("Les dettes ne sont pas connues"))).toBe(true);
    expect(l.join(" ")).not.toMatch(/vérifie|complète|explique|saisis/i); // jamais une consigne au conseiller
    expect(deckLimits(run(months(12)), { balance: { financial_debt: 0 }, owner_pay: 10000, owner_market_pay: 10000 }).filter((x) => !x.startsWith("Les trois méthodes"))).toEqual([]);
  });
  it("des sources nombreuses passent sur une diapositive de suite, sans en perdre une", () => {
    // Les repères publiés de l'e-commerce citent sept publications aux périmètres longs : une diapositive n'y suffit pas.
    const v = valuate({ activity: "ecommerce", location: "france", currency: "EUR", months: months(12), asOf: p(11), inputs: {} })!;
    const html = valuationDeck({ name: "Maison Test", currency: "EUR", v, inputs: {}, benchDate: "30/12/2026", preparedOn: "30 décembre 2026" });
    expect(slides(html)).toBe(9);
    expect(text(html)).toContain("Sources (suite)");
    expect(text(html)).toContain("9 / 9");
    const cited = new Set(v.methods.flatMap((x) => x.sources).map((x) => x.source));
    expect(cited.size).toBeGreaterThanOrEqual(6);
    for (const name of cited) expect(html.split('<ul class="sources').slice(1).join("")).toContain(name.replace(/&/g, "&amp;"));
    // Peu de sources : pas de diapositive de suite.
    expect(text(deck(months(12)))).not.toContain("Sources (suite)");
  });
  it("nom de fichier sans accent ni espace", () => {
    expect(deckFileName("Yocare · Europe & Amérique du Nord", "2026-11-01")).toBe("valorisation-yocare-europe-amerique-du-nord-2026-11.html");
  });
});
