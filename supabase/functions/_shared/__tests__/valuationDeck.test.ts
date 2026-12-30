import { describe, expect, it } from "vitest";
import { valuate, valuationScenarios, type MonthValues, type ValuationInputs } from "../valuation.ts";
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
const text = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/[\u202f\u00a0]/g, " ").replace(/\s+/g, " ");
const slides = (html: string) => html.match(/<section class="slide/g)?.length ?? 0;

describe("présentation de la valorisation", () => {
  it("une couverture, la valeur, les faits, le secteur, une diapositive par méthode, les limites, les sources", () => {
    const html = deck(months(12), { balance: { financial_debt: 0 }, owner_pay: 20000, owner_market_pay: 30000 });
    expect(slides(html)).toBe(9);
    const t = text(html);
    expect(t).toContain("Valorisation Maison Test Situation à fin décembre 2025");
    expect(t).toContain("Ce que vaut Maison Test");
    expect(t).toContain("D'où partent les chiffres");
    expect(t).toContain("Comment se vend une boutique en ligne");
    expect(t).toContain("Ce qui fait monter ou baisser la valeur");
    expect(t).toContain("Méthode 1 sur 3 : multiple du résultat");
    expect(t).toContain("Méthode 2 sur 3 : flux de trésorerie actualisés");
    expect(t).toContain("Source de test , 2026");
    expect(t).toContain("relevées le 30/12/2026");
    expect(t).toContain("1 / 9");
    expect(t).toContain("9 / 9");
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
  it("les chiffres sont alignés, quelle que soit la police de la charte", () => {
    const html = deck(months(12), {}, { brand: { fonts: { heading: "Cormorant", body: "Montserrat" } } });
    expect(html).toContain("family=Cormorant");
    expect(html).toMatch(/body\{[^}]*font-variant-numeric:lining-nums/);
    // Une règle qui redéfinit les chiffres (colonnes de montants) garde l'alignement en hauteur.
    const rules = html.match(/font-variant-numeric:[^;}]+/g) ?? [];
    expect(rules.length).toBeGreaterThan(5);
    for (const r of rules) expect(r).toContain("lining-nums");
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
  it("moins de 12 mois : le constaté d'abord, le ramené à 12 mois ensuite", () => {
    // 6 mois à 10 000 de CA et 1 500 de résultat : 60 000 et 9 000 constatés, 120 000 et 18 000 ramenés à 12 mois.
    const m = months(6), t = text(deck(m, { adjustments: [{ label: "Déménagement", amount: 600 }] }, { months: m }));
    expect(t).toContain("Chiffre d'affaires net 60 000 EUR sur 6 mois, soit 120 000 EUR ramené à 12 mois");
    expect(t).toContain("Résultat d'exploitation 9 000 EUR 15,0 % du CA, soit 18 000 EUR ramené à 12 mois");
    expect(t).toContain("Résultat d'exploitation, de janvier 2025 à juin 2025 9 000 EUR Ramené à 12 mois 18 000 EUR Déménagement");
    expect(t).toContain("sur les 6 mois d'activité jusqu'à juin 2025, ramenés à 12 mois");
    expect(t).toContain("ton chiffre d'affaires, tous deux ramenés à 12 mois.");
    expect(t).toContain("EUR ramené à 12 mois Multiple retenu");
    expect(t).not.toContain("Résultat d'exploitation, sur 12 mois");
    // Sur 12 mois, rien n'est ramené : le chiffre est celui des comptes, dit « sur 12 mois ».
    const y = months(12), full = text(deck(y, {}, { months: y }));
    expect(full).toContain("Chiffre d'affaires net 120 000 EUR sur 12 mois");
    expect(full).toContain("Résultat d'exploitation, sur 12 mois 18 000 EUR");
    expect(full).not.toContain("ramené");
  });
  it("période courte, dirigeant et retraitements nombreux : huit lignes au plus avant le résultat retraité", () => {
    const html = deck(months(6), { owner_pay: 1000, owner_market_pay: 2000, adjustments: Array.from({ length: 6 }, (_, i) => ({ label: `Ligne ${i + 1}`, amount: 100 })) });
    const t = text(html);
    expect(t).toContain("Ligne 3");
    expect(t).not.toContain("Ligne 4");
    expect(t).toContain("3 autres retraitements + 600 EUR");
    expect(html.match(/<table class="bridge dense">([\s\S]*?)<\/table>/)![1].match(/<tr/g)).toHaveLength(9);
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
    expect(slides(html)).toBe(10);
    expect(text(html)).toContain("Sources (suite)");
    expect(text(html)).toContain("10 / 10");
    const cited = new Set(v.methods.flatMap((x) => x.sources).map((x) => x.source));
    expect(cited.size).toBeGreaterThanOrEqual(6);
    for (const name of cited) expect(html.split('<ul class="sources').slice(1).join("")).toContain(name.replace(/&/g, "&amp;"));
    // Peu de sources : pas de diapositive de suite.
    expect(text(deck(months(12)))).not.toContain("Sources (suite)");
  });
  it("nom de fichier sans accent ni espace", () => {
    expect(deckFileName("Yoracare · Europe & Amérique du Nord", "2026-11-01")).toBe("valorisation-yoracare-europe-amerique-du-nord-2026-11.html");
  });
});

// Propre à la société : ses mois, sa cascade, ses dossiers. Propre au secteur : ses chiffres, ce qu'un repreneur y regarde.
describe("présentation propre à la société et au secteur", () => {
  const shop = (n: number, ca = 10000): MonthValues[] => Array.from({ length: n }, (_, i) => ({ period: p(i), validated: true,
    values: { ca, ebitda: ca * 0.15, cogs: ca * 0.2, ads_total: ca * 0.3, payment_fees: ca * 0.03, payroll: ca * 0.1, orders: ca / 50 } }));
  const full = (o: { activity: string; currency?: string; m: MonthValues[]; inputs?: ValuationInputs; extra?: Partial<Parameters<typeof valuationDeck>[0]> }) => {
    const args = { activity: o.activity, location: "france", currency: o.currency ?? "EUR", months: o.m, asOf: o.m[o.m.length - 1].period, inputs: o.inputs ?? {} };
    const v = valuate(args)!;
    return valuationDeck({ name: "Maison Test", currency: args.currency, v, inputs: args.inputs, months: o.m, scenarios: valuationScenarios(args, v), benchDate: "30/12/2026", preparedOn: "30 décembre 2026", ...o.extra });
  };

  it("avec les mois du dossier : l'activité mois par mois et où part le chiffre d'affaires", () => {
    const html = full({ activity: "ecommerce", m: shop(12), extra: { place: "France" } });
    const t = text(html);
    expect(t).toContain("E-commerce · France");
    expect(t).toContain("Maison Test en chiffres");
    expect(t).toContain("Commandes 2 400 panier moyen de 50 EUR");
    expect(t).toContain("Publicité 30,0 % du CA 1 EUR de pub ramène 3,33 EUR de ventes");
    expect(html.split('<div class="bars">')[1].split('<section')[0].match(/<div class="bar">/g)?.length).toBe(12); // une barre par mois de la période
    expect(t).toContain("Où part ton chiffre d'affaires");
    expect(t).toContain("Publicité 30,0");
    expect(t).toContain("Autres charges 22,0");
    expect(t).toContain("Ce qu'il reste : le résultat 15,0");
    expect(t).not.toContain("D'où partent les chiffres");
    expect(t).toContain("La dépendance à la pub");
    expect(html).not.toMatch(/<script/i);
  });
  it("ce qui ferait bouger la valeur : le même calcul avec une hypothèse changée", () => {
    const t = text(full({ activity: "ecommerce", m: shop(12), inputs: { multiples: { resultat: 1.55 } } }));
    expect(t).toContain("Ce qui ferait bouger la valeur");
    expect(t).toContain("Un point de marge en plus");
    expect(t).toContain("Au milieu de la fourchette du secteur multiple du résultat de 2,60x au lieu de 1,55x");
    expect(t).toContain("Retenu pour Maison Test");
    expect(t).not.toContain("Ce qui fait monter ou baisser la valeur");
  });
  it("un poids à décimale s'écrit tel qu'il a été saisi", () => {
    const t = text(full({ activity: "ecommerce", m: shop(12), inputs: { weights: { multiple_resultat: 65, dcf: 17.5, multiple_ca: 17.5 } } }));
    expect(t).toContain("65 % du poids");
    expect(t).toContain("17,5 % du poids");
    expect(t).not.toContain("18 % du poids");
  });
  it("un groupe : ce que pèse chacun de ses dossiers, mois par mois", () => {
    const a = shop(12, 8000), b = shop(12, 2000).slice(6); // le second dossier ouvre au 7e mois
    const html = full({ activity: "ecommerce", m: shop(12), extra: { place: "Dubaï", members: [{ name: "Mexique <b>", months: b }, { name: "Europe", months: a }] } });
    const t = text(html);
    expect(t).toContain("E-commerce · Dubaï · Groupe de 2 shops");
    expect(t).toContain("Les 2 shops du groupe");
    expect(t.indexOf("Europe")).toBeLessThan(t.indexOf("Mexique")); // le plus gros d'abord
    expect(t).toContain("88,9 %"); // 96 000 sur 108 000
    expect(html).not.toContain("Mexique <b>");
    expect(html).toContain("Mexique &lt;b&gt;");
    // Un seul dossier, ou aucun : pas de diapositive de groupe.
    expect(text(full({ activity: "ecommerce", m: shop(12), extra: { members: [{ name: "Europe", months: a }] } }))).not.toContain("du groupe");
  });
  it("restaurant : couverts, matières et personnel, loyer ; rien de l'e-commerce", () => {
    const resto: MonthValues[] = Array.from({ length: 12 }, (_, i) => ({ period: p(i), validated: true,
      values: { ca: 100000, food_cost: 30000, payroll: 33000, rent: 10000, ebitda: 15000, covers: 2000 } }));
    const t = text(full({ activity: "restaurant", currency: "HKD", m: resto }));
    expect(t).toContain("Comment se vend un restaurant");
    expect(t).toContain("Couverts 24 000 ticket moyen de 50 HKD");
    expect(t).toContain("Matières et personnel 63,0 % du CA");
    expect(t).toContain("Matières 30,0");
    expect(t).toContain("Loyer 10,0");
    expect(t).toContain("Le loyer Repère du métier");
    expect(t).not.toContain("Commandes");
    expect(t).not.toContain("Publicité");
    expect(t).not.toMatch(/prime cost[^ ]/i);
  });
  it("hôtel : occupation, prix moyen par nuit, les murs", () => {
    const hotel: MonthValues[] = Array.from({ length: 12 }, (_, i) => ({ period: p(i), validated: true,
      values: { ca: 120000, room_revenue: 100000, room_nights: 800, available_room_nights: 1200, distribution_fees: 11000, payroll: 36000, gop: 36000, ebitda: 30000 } }));
    const t = text(full({ activity: "hotel", m: hotel, inputs: { rooms: 40, owns_walls: true, balance: { fixed_assets: 3000000, financial_debt: 0 } } }));
    expect(t).toContain("Comment se vend un hôtel");
    expect(t).toContain("Occupation 66,7 % 9 600 nuitées vendues");
    expect(t).toContain("Prix moyen par nuit 125 EUR");
    expect(t).toContain("Chez toi : tu possèdes les murs (40 chambres).");
    expect(t).toContain("Commissions de réservation");
  });
  it("des charges qui se recouvrent : la cascade n'est pas montrée, la présentation tient quand même", () => {
    const odd = shop(12).map((x) => ({ ...x, values: { ...x.values, cogs: 9500 } }));
    const t = text(full({ activity: "ecommerce", m: odd }));
    expect(t).not.toContain("Où part ton chiffre d'affaires");
    expect(t).toContain("D'où partent les chiffres");
  });
});
