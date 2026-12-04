// @vitest-environment node
// Livrable RESTAURATION : catalogue (cascade, ratios, point mort), pont d'écarts, 3 points du mois, plan du
// rapport, rendu en HKD, contrôles croisés et tri des pièces manquantes.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RESTAURANT_CATALOG } from "../restaurantCatalog.ts";
import { parseExpr } from "../expr.ts";
import { flatValues } from "../marginBridge.ts";
import { buildRestaurantPlan, caSplit, isRestaurantReport, restaurantBridge, selectRestaurantPoints, RESTAURANT_PAGES } from "../restaurant.ts";
import { prepareReport } from "../reportData.ts";
import { renderDashboard } from "../dashboardRender.ts";
import { assess } from "../benchmarks.ts";
import { classifyGap } from "../conceptSources.ts";
import { reliabilityIndex, runControls } from "../controls.ts";
import { numbersPreserved } from "../monthPoints.ts";
import { dejargonFor, doctrineFor, sectorOf, voiceFor } from "../sector.ts";
import { hasCascade } from "../reportPlan.ts";
import { establishmentFallbacks, finalize, type Merged } from "../standardizeCore.ts";
import { EXPECTED_FAMILIES } from "../detectSource.ts";
import { CATALOG, CURRENCY, NOV, OCT, PERIOD, cashForecast, reportInput, standardized } from "./restaurantFixture.ts";

const nov = flatValues(standardized(NOV)), oct = flatValues(standardized(OCT));

describe("catalogue restauration", () => {
  it("la migration phase51 porte exactement le catalogue du code", () => {
    const sql = readFileSync(new URL("../../../migrations/20261204120000_phase51_restaurant_catalog_v2.sql", import.meta.url), "utf8");
    const json = sql.slice(sql.indexOf("$cat$") + 5, sql.lastIndexOf("$cat$"));
    expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(RESTAURANT_CATALOG)));
    expect(sql).toMatch(/coalesce\(config, '\{\}'::jsonb\) \|\|/);       // fusion des clés : rien d'autre n'est écrasé
    expect(sql).toMatch(/WHERE slug = 'restaurant';\s*$/);
    expect(sql.match(/UPDATE /g)).toHaveLength(1);
  });
  it("identifiants uniques, sections connues, formules et contrôles analysables", () => {
    const ids = RESTAURANT_CATALOG.lines.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    const secs = new Set(RESTAURANT_CATALOG.sections.map((s) => s.key));
    for (const l of RESTAURANT_CATALOG.lines) {
      expect(secs.has(l.section), l.id).toBe(true);
      const f = (l as { formula?: string }).formula;
      if (f) expect(() => parseExpr(f), l.id).not.toThrow();
    }
    for (const c of RESTAURANT_CATALOG.checks) expect(() => parseExpr(c.expr), c.id).not.toThrow();
  });
  it("garde les identifiants du catalogue de la phase 16 (mois déjà standardisés lisibles)", () => {
    const ids = new Set(RESTAURANT_CATALOG.lines.map((l) => l.id));
    for (const id of ["ca", "food_cost", "marge_brute", "payroll", "rent", "energy", "other_opex", "ebitda", "da", "resultat_exploitation", "taxes", "resultat_net",
      "taux_marge_brute", "food_cost_rate", "payroll_rate", "marge_ebitda", "covers", "ticket_moyen", "open_days", "ca_par_jour", "rooms", "room_nights", "room_revenue",
      "occupancy", "adr", "revpar", "cash_start", "cash_end", "cash_variation"]) expect(ids.has(id), id).toBe(true);
  });
  it("cascade : CA → après matières → après personnel → avant loyer → résultat d'exploitation", () => {
    expect(nov.marge_brute).toBe(1_008_000);
    expect(nov.prime_cost).toBe(934_000);
    expect(nov.marge_personnel).toBe(526_000);
    expect(nov.marge_avant_loyer).toBe(355_500);
    expect(nov.ebitda).toBe(123_500);
    expect(nov.ca - nov.food_cost - nov.payroll - nov.delivery_fees - nov.payment_fees - nov.energy - nov.marketing - nov.other_opex - nov.rent).toBe(nov.ebitda);
  });
  it("ratios du métier", () => {
    expect(nov.food_cost_rate).toBeCloseTo(30.96, 2);
    expect(nov.payroll_rate).toBeCloseTo(33.01, 2);
    expect(nov.prime_cost_rate).toBeCloseTo(63.97, 2);
    expect(nov.rent_rate).toBeCloseTo(15.89, 2);
    expect(nov.marge_ebitda).toBeCloseTo(8.46, 2);
    expect(nov.beverage_cost_rate).toBeCloseTo(23.95, 2);              // boissons / ventes de boissons
    expect(nov.kitchen_cost_rate).toBeCloseTo(33.43, 2);               // (matières − boissons) / ventes de nourriture
    expect(nov.delivery_fee_rate).toBe(28);
    expect(nov.discount_rate).toBeCloseTo(3.95, 2);                    // (remises + offerts) / ventes brutes
    expect(nov.ticket_moyen).toBeCloseTo(368.13, 2);                   // hors ventes en livraison
    expect(nov.covers_per_day).toBe(140);
    expect(nov.seat_turnover).toBeCloseTo(2.33, 2);
  });
  it("point mort : charges fixes / taux de marge sur coûts variables, traduit en couverts par jour", () => {
    expect(nov.variable_costs).toBe(507_500);
    expect(nov.fixed_costs).toBe(829_000);
    expect(nov.breakeven_ca).toBeCloseTo(829_000 / (1 - 507_500 / 1_460_000), 0);
    expect(nov.breakeven_covers_day).toBeCloseTo((nov.breakeven_ca / 1_460_000) * 3_640 / 26, 1);
    expect(nov.safety_margin).toBeCloseTo(12.97, 1);
  });
  it("un palier n'est jamais inventé : loyer inconnu → pas de résultat d'exploitation ni de point mort", () => {
    const { rent: _r, ...noRent } = NOV;
    const v = flatValues(standardized(noRent));
    expect(v.marge_avant_loyer).toBe(355_500);
    expect(v.ebitda).toBeUndefined();
    expect(v.breakeven_ca).toBeUndefined();
    const { payroll: _p, ...noPayroll } = NOV;
    const w = flatValues(standardized(noPayroll));
    expect(w.marge_brute).toBe(1_008_000);
    expect(w.marge_personnel).toBeUndefined();
    expect(w.prime_cost_rate).toBeUndefined();
  });
  it("contrôles du catalogue : matières sous 15 % du CA signalées", () => {
    const { flags } = (await0(NOV, { food_cost: 150_000 }));
    expect(flags.map((f) => f.id)).toContain("food_cost_plausible");
  });
});
// Recalcule un mois avec des entrées modifiées et renvoie les alertes du catalogue.
function await0(base: Record<string, number>, patch: Record<string, number>) {
  const data = standardized({ ...base, ...patch }) as unknown as { flags: { id: string }[] };
  return { flags: data.flags };
}

describe("pont d'écarts restaurant", () => {
  const b = restaurantBridge(nov, oct, "octobre")!;
  it("niveau résultat d'exploitation, bornes égales aux paliers affichés", () => {
    expect(b.level).toBe("ebitda");
    expect(b.levelLabel).toBe("résultat d'exploitation");
    expect(b.from).toBe(oct.ebitda);
    expect(b.to).toBe(nov.ebitda);
    expect(b.delta).toBe(-87_400);
  });
  it("les effets s'additionnent exactement à la variation", () => {
    expect(b.effects.reduce((s, e) => s + e.value, 0)).toBeCloseTo(b.delta, 1);
    const by = Object.fromEntries(b.effects.map((e) => [e.key, e.value]));
    expect(by.couverts).toBeCloseTo(-260 * (1_440_000 / 3_900) * 0.7, 0);   // 260 couverts perdus × ticket × marge après matières d'octobre
    expect(by.livraison).toBeCloseTo(14_000, 0);
    expect(by.personnel).toBe(-8_000);
    expect(by.exploitation).toBe(-9_400);
    expect(by.loyer).toBeUndefined();                                       // loyer inchangé : pas d'effet affiché
    expect(b.effects[0].key).toBe("couverts");                              // triés par impact
  });
  it("loyer inconnu → pont limité au résultat avant loyer, dit explicitement", () => {
    const { rent: _r, ebitda: _e, ...c } = nov;
    const x = restaurantBridge(c, oct, "octobre")!;
    expect(x.level).toBe("marge_avant_loyer");
    expect(x.to).toBe(nov.marge_avant_loyer);
    expect(x.missing).toMatch(/loyer inconnu/);
    expect(x.effects.reduce((s, e) => s + e.value, 0)).toBeCloseTo(x.delta, 1);
  });
  it("couverts inconnus → un seul effet d'activité, toujours exact", () => {
    const { covers: _c, ...c } = nov;
    const x = restaurantBridge(c, oct, "octobre")!;
    expect(x.effects.some((e) => e.key === "activite")).toBe(true);
    expect(x.effects.some((e) => e.key === "couverts" || e.key === "ticket")).toBe(false);
    expect(x.effects.reduce((s, e) => s + e.value, 0)).toBeCloseTo(x.delta, 1);
    expect(x.missing).toMatch(/couverts inconnus/);
  });
  it("personnel inconnu → marge après matières ; matières inconnues → pas de pont", () => {
    const { payroll: _p, ...c } = nov;
    expect(restaurantBridge(c, oct, "octobre")!.level).toBe("marge_brute");
    const { food_cost: _f, ...d } = nov;
    expect(restaurantBridge(d, oct, "octobre")).toBeNull();
  });
  it("un poste de frais lu sur un seul mois est signalé", () => {
    const { energy: _e, ...o } = oct;
    expect(restaurantBridge(nov, o, "octobre")!.missing).toMatch(/énergie : lu sur un seul des deux mois/);
  });
});

describe("les 3 points du mois (restaurant)", () => {
  const bridge = restaurantBridge(nov, oct, "octobre");
  const pts = selectRestaurantPoints(nov, bridge, CURRENCY, null, { prev: oct });
  it("ordre de raisonnement : résultat, point mort, puis LE point à regarder", () => {
    expect(pts.map((p) => p.key)).toEqual(["gagne", "point_mort", "personnel"]);
  });
  it("point 1 : résultat d'exploitation, cause principale, où part le CA", () => {
    expect(pts[0].text).toMatch(/Ton restaurant dégage 123[\s  ]500[\s  ]HKD de résultat d'exploitation \(8,5 % du CA\)/);
    expect(pts[0].text).toMatch(/En baisse de 87[\s  ]400[\s  ]HKD vs octobre, d'abord à cause de : fréquentation/);
    expect(pts[0].text).toMatch(/Sur 100 de CA, 31 partent en matières, 33 en personnel \(prime cost : 64 %\) et 15,9 en loyer/);
    expect(pts[0].text).not.toMatch(/EBITDA/);
  });
  it("point 2 : point mort en couverts par jour, marge de sécurité", () => {
    expect(pts[1].text).toBe("Il te faut 122 couverts par jour pour couvrir tes charges ; tu en fais 140 : marge de sécurité de 13 %.");
    expect(pts[1].tone).toBe("info");
  });
  it("point 3 : la dérive la plus coûteuse (personnel : masse salariale stable, CA en baisse)", () => {
    expect(pts[2].text).toMatch(/Ton personnel pèse 33 % du CA contre 30,8 % le mois dernier/);
    expect(pts[2].text).toMatch(/le planning n'a pas suivi l'activité/);
  });
  it("sous le point mort : couverts manquants et équivalent en ticket", () => {
    const low = flatValues(standardized({ ...NOV, ca: 1_180_000, gross_sales: 1_240_000, food_sales: 880_000, beverage_sales: 300_000, covers: 2_940, food_cost: 366_000 }));
    const p = selectRestaurantPoints(low, null, CURRENCY, null, {});
    expect(p[0].tone).toBe("warn");
    expect(p[0].text).toMatch(/Ton restaurant perd/);
    expect(p[1].text).toMatch(/Tu es sous ton point mort : 113 couverts par jour, alors qu'il en faut \d+/);
    expect(p[1].text).toMatch(/Il manque \d+ couverts par jour, ou \d+[\s  ]HKD de plus par couvert/);
  });
  it("trésorerie en tension : passe en tête du 3e point, avec les échéances fixes", () => {
    const f = { start: { date: "2026-11-30", balance: 688_000 }, low: { date: "2027-01-08", balance: -42_000 }, below_zero: "2027-01-05",
      scheduled: [{ counterparty: "Loyer", days: [1], amount: 232_000 }, { counterparty: "Salaires", days: [7], amount: 290_000 }] };
    const p = selectRestaurantPoints(nov, bridge, CURRENCY, f, { prev: oct });
    expect(p[2].key).toBe("tresorerie");
    expect(p[2].text).toMatch(/passe sous zéro le 05\/01/);
    expect(p[2].text).toMatch(/Échéances fixes repérées : 522[\s  ]000[\s  ]HKD par mois \(Salaires, Loyer\)/);
  });
  it("loyer inconnu : résultat avant loyer et prime cost, sans point mort inventé", () => {
    const { rent: _r, ...noRent } = NOV;
    const p = selectRestaurantPoints(flatValues(standardized(noRent)), null, CURRENCY, null, {});
    expect(p[0].text).toMatch(/résultat avant loyer/);
    expect(p[0].text).toMatch(/Loyer inconnu : ce n'est pas encore ton résultat/);
    expect(p[1].key).toBe("prime_cost");
    expect(p[1].text).toMatch(/absorbent 64 % de ton CA/);
  });
  it("ratio matières qui dérape : chiffré en marge perdue", () => {
    const hot = flatValues(standardized({ ...NOV, food_cost: 496_000 }));
    const p = selectRestaurantPoints(hot, null, CURRENCY, null, { prev: oct });
    expect(p[2].key).toBe("matieres");
    expect(p[2].text).toMatch(/Ton ratio matières est passé de 30 % à 34 % du CA/);
  });
  it("garde-fou de reformulation : les chiffres d'un point restent vérifiables", () => {
    expect(numbersPreserved(pts[1].text, "Il te faut 122 couverts par jour ; tu en sers 140, soit 13 % de marge de sécurité.")).toBe(true);
    expect(numbersPreserved(pts[1].text, "Il te faut 120 couverts par jour ; tu en sers 140.")).toBe(false);
  });
});

describe("rapport restaurant (données, plan, rendu)", () => {
  const rep = prepareReport(reportInput());
  it("données : secteur, pont, points, répartition du CA, tendances des ratios", () => {
    expect(rep.sector).toBe("restaurant");
    expect(isRestaurantReport(rep)).toBe(true);
    expect(hasCascade(rep)).toBe(false);                               // pas la cascade CM de l'e-commerce
    expect(rep.mainBridge?.level).toBe("ebitda");
    expect(rep.mainBridge?.base).toBe("octobre");
    expect(rep.bridgeAvg?.base).toBe("moyenne des 3 mois précédents");
    expect(rep.pointFacts).toHaveLength(3);
    expect(rep.history.series.prime_cost_rate.filter((x) => x != null)).toHaveLength(4);
    const split = rep.breakdowns!.ca_split;
    expect(split.rows.reduce((s, r) => s + r.value, 0)).toBe(NOV.ca);   // la somme fait exactement le CA
    expect(rep.metrics.ebitda.label).toBe("Résultat d'exploitation");
    expect(rep.metrics.cm3_per_order).toBeUndefined();                  // aucun dérivé e-commerce
    expect(rep.sections.some((s) => /Par commande/.test(s.label ?? ""))).toBe(false);
  });
  it("un mois standardisé avec l'ancien catalogue donne quand même les indicateurs calculés", () => {
    const old = { sections: [{ label: "Compte de résultat", rows: Object.entries(NOV).map(([id, value]) => ({ id, label: id, value, unit: "" })) }] };
    const r = prepareReport({ ...reportInput(false), sdData: old });
    expect(r.metrics.prime_cost_rate?.value).toBeCloseTo(63.97, 2);
    expect(r.metrics.breakeven_covers_day?.value).toBeGreaterThan(100);
    expect(isRestaurantReport(r)).toBe(true);
  });
  const plan = buildRestaurantPlan(rep);
  it("plan : structure fixe, résultat d'abord, aucun widget e-commerce", () => {
    expect(plan.pages.map((p) => p.title)).toEqual([...RESTAURANT_PAGES]);
    const mois = plan.pages[0].widgets;
    expect(mois[0].type).toBe("points");
    expect(mois[1].items!.map((i) => i.metric)).toEqual(["ebitda", "marge_ebitda", "prime_cost_rate", "covers_per_day", "ca", "cash_end"]);
    expect(mois.find((w) => w.type === "waterfall")!.metrics).toEqual(["ca", "marge_brute", "marge_personnel", "marge_avant_loyer", "ebitda"]);
    expect(mois.some((w) => w.type === "bridge")).toBe(true);
    expect(plan.pages.find((p) => p.key === "tresorerie")!.widgets.map((w) => w.type)).toEqual(expect.arrayContaining(["cash_forecast", "scheduled"]));
    const ids = JSON.stringify(plan);
    for (const bad of ["cm1", "cm3", "mer", "ads_total", "orders", "refund"]) expect(ids).not.toContain(`"${bad}"`);
  });
  it("plan : un onglet « Compte de résultat » avec le tableau complet et ce qui a bougé", () => {
    const page = plan.pages[1];
    expect(page.title).toBe("Compte de résultat");
    const pnl = page.widgets[0];
    expect(pnl.type).toBe("pnl");
    // Ordre de la cascade : CA, matières, marge, personnel, marge, frais, résultat avant loyer, loyer, résultat.
    const order = pnl.metrics!.filter((x) => ["ca", "food_cost", "marge_brute", "payroll", "marge_personnel", "marge_avant_loyer", "rent", "ebitda"].includes(x));
    expect(order).toEqual(["ca", "food_cost", "marge_brute", "payroll", "marge_personnel", "marge_avant_loyer", "rent", "ebitda"]);
    expect(page.widgets.map((w) => w.type)).toEqual(expect.arrayContaining(["comparison", "ranking", "stacked"]));
  });
  it("plan : dès le premier mois (aucun historique), des graphiques sont posés d'office", () => {
    const p = buildRestaurantPlan(prepareReport({ ...reportInput(false), history: [] }));
    const types = (key: string) => p.pages.find((pg) => pg.key === key)?.widgets.map((w) => w.type) ?? [];
    expect(types("resultat")).toEqual(expect.arrayContaining(["pnl", "ranking"]));
    expect(types("couts").filter((t) => t === "bar").length).toBeGreaterThanOrEqual(2);
    const graphs = p.pages.filter((pg) => pg.key !== "chiffres").flatMap((pg) => pg.widgets).filter((w) => !["kpi_row", "points", "table", "pnl"].includes(w.type));
    expect(graphs.length).toBeGreaterThanOrEqual(6);
  });
  it("plan : sans loyer, le palier de tête retombe sur le résultat avant loyer", () => {
    const { rent: _r, ...noRent } = NOV;
    const r = prepareReport({ ...reportInput(false), sdData: standardized(noRent) });
    const p = buildRestaurantPlan(r);
    expect(p.pages[0].widgets[1].items![0].metric).toBe("marge_avant_loyer");
    expect(p.pages[0].widgets.find((w) => w.type === "waterfall")!.metrics).toEqual(["ca", "marge_brute", "marge_personnel", "marge_avant_loyer"]);
    const pnl = p.pages[1].widgets[0];
    expect(pnl.metrics).not.toContain("ebitda");
    expect(pnl.text).toMatch(/le loyer/);
    expect(p.pages[0].widgets.some((w) => w.type === "share" && w.metrics?.includes("food_cost"))).toBe(true);
  });
  it("sans matières : pas de rapport restaurant à structure fixe (composition libre)", () => {
    const { food_cost: _f, ...noFood } = NOV;
    expect(isRestaurantReport(prepareReport({ ...reportInput(false), sdData: standardized(noFood) }))).toBe(false);
  });
  const html = renderDashboard({ client: "Restaurant Exemple", period: PERIOD, currency: CURRENCY, activity: "restaurant", metrics: rep.metrics, history: rep.history,
    breakdowns: rep.breakdowns, targets: rep.targets, bridge: rep.mainBridge, points: rep.pointFacts, cashForecast: rep.cashForecast, paymentLevers: rep.paymentLevers }, plan);
  it("mise en page : rapport pleine largeur, aucun graphique seul à mi-largeur, tuiles en rangées équilibrées", () => {
    expect(html).toContain(".report .dash{max-width:none}");
    expect(html).not.toMatch(/class="cell (half|wide)"/);
    for (const page of html.split('<section class="page').slice(1)) {
      // Entre deux blocs pleine largeur, chaque série de graphiques remplit ses rangées : r1 seule, r2 par deux, r3 par trois.
      const cells = [...page.matchAll(/<div class="cell (\w+)">/g)].map((m) => m[1]);
      for (let i = 0; i < cells.length;) {
        const size = cells[i] === "full" ? 1 : Number(cells[i].slice(1));
        expect(cells.slice(i, i + size), page.slice(0, 80)).toEqual(Array(size).fill(cells[i]));
        i += size;
      }
    }
    // La barre de répartition est une bande : toujours pleine largeur.
    expect(html).toMatch(/<div class="cell full"><div class="card"><div class="card-t">Où part chaque 100 de CA/);
    expect(html).toMatch(/<div class="kpis k\d+">/);
  });
  it("rendu : vocabulaire du métier, devise HKD, repères sectoriels, point mort sur la tuile couverts", () => {
    expect(html).toContain("Restauration");
    for (const t of RESTAURANT_PAGES) expect(html).toContain(t.replace("&", "&amp;"));
    expect(html).toContain('var FXO="HKD"');
    expect(html).toMatch(/point mort 122 couverts\/j · sécurité \+13 %/);
    expect(html).toContain("repère ≤ 60-65 %");
    expect(html).toContain("Pourquoi ton résultat d&#39;exploitation a bougé (vs octobre)");
    expect(html).toContain("Tes échéances fixes à venir");
    expect(html).toContain("Landlord — loyer et charges");
    expect(html).toContain("Où part chaque 100 de CA");
    for (const l of ["Après matières", "Après personnel", "Avant loyer", "Frais d'exploitation"]) expect(html, l).toContain(l);
    // Compte de résultat : tableau dédié, charges en négatif, paliers en gras, mois précédent en regard.
    expect(html).toContain("Compte de résultat du mois");
    const pnl = html.slice(html.indexOf('<table class="pnl">'), html.indexOf("</table>", html.indexOf('<table class="pnl">')));
    expect(pnl).toContain("% du CA");
    expect(pnl).toContain("Écart");
    expect(pnl).toMatch(/<tr class="chg-l"><td>Matières consommées[^<]*<\/td><td class="num"><span class="cv" data-c="HKD" data-v="-452000">/);
    expect(pnl).toMatch(/Personnel[^<]*<\/td>.*?<span class="chg down">\+ /);   // une charge qui monte : en rouge
    expect(pnl).toMatch(/<tr class="tot fin"><td>Résultat d&#39;exploitation<\/td>/);
    expect(pnl).toContain("100 %");
    expect(html).not.toMatch(/EBITDA|CM1|CM3|ROAS|n\/d/);
  });
});

describe("échéances fixes et trésorerie (relevés fictifs)", () => {
  const f = cashForecast();
  it("le loyer, les salaires et les abonnements sont repérés comme échéances fixes", () => {
    const names = f.scheduled.map((s) => s.counterparty);
    for (const n of ["Landlord — loyer et charges", "Salaires", "MPF (cotisations retraite)", "CLP Power", "Remboursement emprunt travaux"]) expect(names).toContain(n);
    expect(names).not.toContain("Règlements cartes");
  });
});

describe("repères, secteur et vocabulaire", () => {
  it("repères restauration : prime cost, loyer, résultat", () => {
    expect(assess("prime_cost_rate", 58, "restaurant")?.level).toBe("good");
    expect(assess("prime_cost_rate", 64, "restaurant")?.level).toBe("warn");
    expect(assess("prime_cost_rate", 70, "restaurant")?.level).toBe("bad");
    expect(assess("rent_rate", 15.9, "restaurant")).toMatchObject({ level: "warn" });
    expect(assess("rent_rate", 15.9, "restaurant")!.note).toMatch(/centre cher/);
    expect(assess("food_cost_rate", 31, "restaurant")?.level).toBe("good");
    expect(assess("prime_cost_rate", 58, "ecommerce")).toBeNull();      // aucun effet sur les autres secteurs
    expect(assess("cm3_rate", 20, "ecommerce")?.level).toBe("good");
  });
  it("secteur, doctrine et jargon", () => {
    expect(sectorOf("restaurant")).toBe("restaurant");
    expect(sectorOf("ecommerce_marketplace")).toBe("ecommerce");
    expect(sectorOf("services")).toBe("generic");
    expect(doctrineFor("restaurant")).toMatch(/PRIME COST/);
    expect(doctrineFor("ecommerce")).toMatch(/CM1 → CM2 → CM3/);
    expect(voiceFor("restaurant").keep).toMatch(/prime cost/);
    expect(dejargonFor("restaurant")("Ton EBITDA et ton BFR")).toBe("Ton résultat d'exploitation et ton argent immobilisé");
    expect(dejargonFor("ecommerce")("Ton EBITDA et ton BFR")).toBe("Ton EBITDA et ton argent immobilisé");
  });
  it("pièces manquantes : seul le CA bloque ; matières, couverts et trésorerie se demandent au client", () => {
    expect(classifyGap("ca", "restaurant")).toMatchObject({ statut: "missing_bug" });
    expect(classifyGap("ca", "restaurant").ask).toMatch(/rapport de caisse/);
    expect(classifyGap("food_cost", "restaurant").statut).toBe("missing_obtainable");
    expect(classifyGap("covers", "restaurant").statut).toBe("missing_obtainable");
    expect(classifyGap("cash_end", "restaurant").ask).not.toMatch(/shop/i);
    expect(classifyGap("ca", "ecommerce").ask).toMatch(/Shopify/);      // inchangé pour l'e-commerce
    expect(classifyGap("orders").statut).toBe("missing_bug");
  });
});

describe("contrôles croisés d'un restaurant", () => {
  const ctl = runControls(nov, oct, [], CURRENCY, { activity: "restaurant" });
  it("contrôles du métier, aucun contrôle e-commerce", () => {
    const ids = ctl.map((c) => c.id);
    expect(ids).toEqual(["cash", "cash_in", "food_cost", "payroll", "ticket", "rent", "history"]);
    expect(JSON.stringify(ctl)).not.toMatch(/Shopify|3PL|shop\b/);
    expect(ctl.find((c) => c.id === "food_cost")!.status).toBe("ok");
    expect(ctl.find((c) => c.id === "ticket")!.status).toBe("ok");
    expect(ctl.find((c) => c.id === "rent")!.status).toBe("ok");
  });
  it("matières anormalement basses et loyer manquant signalés", () => {
    const x = runControls({ ...nov, food_cost: 120_000, rent: undefined }, oct, [], CURRENCY, { activity: "restaurant" });
    expect(x.find((c) => c.id === "food_cost")).toMatchObject({ status: "ecart" });
    expect(x.find((c) => c.id === "food_cost")!.action).toMatch(/factures fournisseurs manquent/);
    expect(x.find((c) => c.id === "rent")).toMatchObject({ status: "non_controlable" });
  });
  it("indice de fiabilité : complétude jugée sur les postes du restaurant", () => {
    expect(reliabilityIndex(nov, ctl, [], "restaurant").missing).toEqual([]);
    expect(reliabilityIndex({ ...nov, rent: undefined, covers: undefined }, ctl, [], "restaurant").missing).toEqual(["loyer", "couverts"]);
    expect(reliabilityIndex(nov, ctl, []).missing).toEqual(expect.arrayContaining(["coût des marchandises", "commandes"])); // e-commerce inchangé
  });
});

describe("paramètres stables de l'établissement (onboarding)", () => {
  const params = { seats: 60, headcount: 22, rent: 232_000, open_days_per_week: 6 };
  it("complètent un mois où la pièce manque, jamais un chiffre lu dans un document", () => {
    expect(establishmentFallbacks({ ca: 1 }, params)).toEqual([{ id: "seats", value: 60 }, { id: "headcount", value: 22 }, { id: "rent", value: 232_000 }]);
    expect(establishmentFallbacks({ seats: 48, rent: 240_000 }, params)).toEqual([{ id: "headcount", value: 22 }]);
    expect(establishmentFallbacks({}, null)).toEqual([]);
    expect(establishmentFallbacks({}, { seats: 0, rent: NaN })).toEqual([]);
  });
  it("sans facture de loyer, le résultat d'exploitation est calculé avec le loyer du bail — et tracé comme tel", () => {
    const { rent: _r, seats: _s, headcount: _h, ...docs } = NOV;
    const merged = (): Merged => ({ values: { ...docs }, sources: {}, traces: {}, confidence: {}, flags: [], breakdowns: {}, kept: [], revenueDocs: [], effRoleOf: () => "", questions: [] });
    const base = { tpl: CATALOG, activity: "restaurant", currency: CURRENCY, period: PERIOD, entity: null, llmExtracts: [], factor: {}, fxSource: "test", skipped: [] };
    const sans = flatValues(finalize({ ...base, merged: merged() }).data as never);
    expect(sans.ebitda).toBeUndefined();
    const out = finalize({ ...base, merged: merged(), establishment: params });
    const avec = flatValues(out.data as never);
    expect(avec.ebitda).toBe(nov.ebitda);
    expect(avec.seat_turnover).toBe(nov.seat_turnover);
    const rent = (out.data as { sections: { rows: { id: string; source?: string; confidence?: string }[] }[] }).sections.flatMap((x) => x.rows).find((r) => r.id === "rent")!;
    expect(rent.source).toMatch(/paramètres de l'établissement/);
    expect(rent.confidence).toBe("manual");
  });
  it("couverture des sources : la grille d'un restaurant attend la caisse, les encaissements et la banque", () => {
    expect(EXPECTED_FAMILIES.restaurant).toEqual(["sales", "payments", "bank"]);
  });
});
