// @vitest-environment node
// INSTANTANÉ DU RENDU DU RAPPORT (audit de production P9b, lot 5) : le HTML complet que produit renderDashboard, figé
//  - sur les cas restauration rejoués sans IA (Le Pavillon Démo, 4 mois ; Dar Zefira), avec le plan, la trésorerie,
//    le prévisionnel et la fiabilité que generate-dashboard leur donnerait ;
//  - sur un plan qui montre CHAQUE bloc de la bibliothèque, en rapport clair et dans plusieurs anciennes ambiances.
// Le découpage de dashboardRender.ts par bloc ne change rien : ni un octet du HTML, ni l'ordre des graphiques.
// Empreinte sur le HTML aux espaces insécables près (ils varient avec la version d'ICU de Node, pas avec le moteur).
// Un écart n'est pas forcément une erreur : si le changement du rendu est voulu, relance avec
//   npx vitest run supabase/functions/_shared/__tests__/dashboardRenderSnapshot.test.ts -u
// et dis dans la PR quel rendu change et pourquoi.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderDashboard, type DashPlan, type RenderCtx, type Widget } from "../dashboardRender.ts";
import { reportReliability } from "../reliability.ts";
import { cleanEvents } from "../cashEvents.ts";
import { actualsFromStandardized, applyForecast, forecastLines, forecastView, monthKey, type ByMonth } from "../forecast.ts";
import { replayCase, type CaseBase, type CaseTexts, type ReportReplay } from "./restaurantCases/replay.ts";

const load = <T>(f: string): T => JSON.parse(readFileSync(new URL(`./restaurantCases/${f}`, import.meta.url), "utf8")) as T;
const print = (html: string) => {
  const flat = html.replace(/[  ]/g, " ");
  return { octets: flat.length, graphiques: (flat.match(/ id="ch\d+"/g) ?? []).length, empreinte: createHash("sha256").update(flat).digest("hex").slice(0, 32) };
};

// Ni réseau (taux de change : table de repli) ni fuseau local (les mois s'écrivent en UTC, comme en production).
const TZ = process.env.TZ;
beforeAll(() => { process.env.TZ = "UTC"; vi.stubGlobal("fetch", () => Promise.reject(new Error("pas de réseau dans les cas de test"))); });
afterAll(() => { vi.unstubAllGlobals(); if (TZ == null) delete process.env.TZ; else process.env.TZ = TZ; });

const FX = { fxRate: 8.42, fxSource: "BCE", fxDay: "2026-11-28" };

/** Le contexte de rendu tel que generate-dashboard le monte pour un mois rejoué. */
function caseCtx(base: CaseBase, name: string, r: ReportReplay, data: unknown, past: { period: string; data: unknown }[]): { ctx: RenderCtx; plan: DashPlan } {
  const rep = r.rep;
  let forecast = null;
  if (base.forecast_monthly && base.forecast_months) {
    const fc: ByMonth = {};
    const [from, to] = base.forecast_months;
    for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCMonth(d.getUTCMonth() + 1))
      fc[monthKey(d.toISOString().slice(0, 10))] = { ...base.forecast_monthly };
    forecast = forecastView({ lines: forecastLines(base.activity), forecast: fc, actuals: actualsFromStandardized(past), period: r.period, events: cleanEvents(base.cash_events) });
  }
  return {
    ctx: { client: name, period: r.period, currency: base.currency, activity: base.activity, metrics: rep.metrics, history: rep.history, breakdowns: rep.breakdowns,
      targets: rep.targets, bridge: rep.mainBridge, points: rep.pointFacts, cashForecast: rep.cashForecast, paymentLevers: rep.paymentLevers, forecast,
      reliability: reportReliability(data, base.currency), ...FX },
    plan: applyForecast(r.plan as DashPlan, forecast),
  };
}

async function renderCase(file: string, name: string) {
  const base = load<CaseBase>(`${file}.base.json`);
  const { months, reports } = await replayCase(base, load<CaseTexts>(`${file}.texts.json`));
  const out: Record<string, ReturnType<typeof print>> = {};
  const all: { ctx: RenderCtx; plan: DashPlan }[] = [];
  for (const r of reports) {
    const m = months.find((x) => x.period === r.period)!;
    const past = months.filter((x) => x.period <= r.period).map((x) => ({ period: x.period, data: x.data as unknown }));
    const c = caseCtx(base, name, r, m.data, past);
    all.push(c);
    out[r.period] = print(renderDashboard(c.ctx, c.plan));
  }
  return { out, all };
}

// TOUS LES BLOCS : un plan qui demande chaque type de la bibliothèque, sur les chiffres de novembre du Pavillon,
// complétés de ce que le cas n'a pas (objectifs, ventes par pays et par jour, tableau par canal, leviers de paiement).
function everyBlock(c: { ctx: RenderCtx; plan: DashPlan }): { ctx: RenderCtx; plan: DashPlan } {
  const M = c.ctx.metrics;
  const ids = Object.keys(M).filter((id) => M[id].value != null);
  const money = ids.filter((id) => !["%", "x", "j", ""].includes(M[id].unit));
  const withHist = ids.filter((id) => c.ctx.history.series[id]);
  const withChg = ids.filter((id) => M[id].change_pct != null);
  const targets: Record<string, number> = { ...(c.ctx.targets ?? {}) };
  for (const id of money.slice(0, 5)) targets[id] = Math.round((M[id].value as number) * 1.1);
  const breakdowns = {
    ...(c.ctx.breakdowns ?? {}),
    pays: { label: "Ventes par pays", rows: [{ label: "FR", value: 52_000 }, { label: "RE", value: 4_000 }, { label: "Belgique", value: 9_500 }, { label: "US", value: 7_200 }, { label: "Japon", value: 1_100 }] },
    jours: { label: "Ventes par jour", rows: Array.from({ length: 30 }, (_, i) => ({ label: `2026-11-${String(i + 1).padStart(2, "0")}`, value: 40_000 + ((i * 7919) % 23_000) })) },
    familles: { label: "Ventes par famille", rows: [{ label: "Cuisine / Plats", value: 610_000 }, { label: "Cuisine / Entrées", value: 180_000 }, { label: "Bar / Vins", value: 240_000 }, { label: "Bar / Cocktails", value: 95_000 }, { label: "Desserts", value: 70_000 }] },
    canaux: { label: "Performance par canal", total_row: true,
      columns: [{ key: "ca", label: "CA", unit: "CUR" as const, emphasis: true, sort: true }, { key: "commission", label: "Commission", unit: "CUR" as const }, { key: "marge_pct", label: "Marge", unit: "%" as const }, { key: "aov", label: "Panier", unit: "CUR" as const }],
      rows: [{ label: "Salle", value: 1_120_000, values: { ca: 1_120_000, commission: 0, marge_pct: 24.5, aov: 412 } },
        { label: "Foodpanda", value: 180_000, values: { ca: 180_000, commission: 54_000, marge_pct: -3.2, aov: 260 } },
        { label: "Deliveroo", value: 95_000, values: { ca: 95_000, commission: 28_500, marge_pct: 1.8, aov: 245 } },
        { label: "Traiteur", value: 40_000, values: { ca: 40_000, commission: 0, marge_pct: 31, aov: 2_100 } }] },
  };
  const cf = c.ctx.cashForecast;
  const paymentLevers = cf ? { period: c.ctx.period, total: 310_000, hypothesis: "Hypothèse : chaque fournisseur accepte 30 jours de plus.",
    items: [{ key: "suppliers", label: "Fournisseurs de matières", monthly: 250_000, how: "payés à la livraison", lever: "30 jours fin de mois" }, { key: "rent", label: "Loyer", monthly: 60_000, how: "payé d'avance", lever: "loyer mensuel à terme échu" }],
    scenario: { weeks: cf.weeks.map((x) => ({ week_start: x.week_start, balance: x.balance + 310_000 })), low: { date: cf.start.date, balance: cf.start.balance } } } : null;
  const W = (type: Widget["type"], extra: Partial<Widget> = {}): Widget => ({ type, ...extra });
  const pages: DashPlan["pages"] = [
    { title: "Chiffres clés", widgets: [W("points"), W("kpi_row", { metrics: ids.slice(0, 6), title: "Le mois" }), W("callout", { title: "À retenir", text: "Le prime cost <reste> tenu.", tone: "warn" }), W("callout", { text: "Bonne nouvelle.", tone: "good" }), W("scorecard"), W("trend_grid", { metrics: withHist.slice(0, 8) })] },
    { title: "Résultat", widgets: [W("waterfall", { metrics: ["ca", "marge_brute", "marge_personnel", "marge_avant_loyer", "ebitda"] }), W("waterfall", { metrics: ["gross_sales", "discounts", "ca"] }), W("waterfall", { metrics: money.slice(0, 4) }), W("bridge"),
      W("pnl", { metrics: ["ca", "food_cost", "marge_brute", "payroll", "marge_personnel", "rent", "ebitda"], totals: ["ca", "marge_brute", "marge_personnel", "ebitda"], details: ["food_cost"], text: "Note du compte de résultat." }),
      W("table", { metrics: money.slice(0, 8) }), W("flow"), W("diverging", { metrics: withChg.slice(0, 10) }), W("comparison", { metrics: withChg.slice(0, 6) }), W("slope", { metrics: withChg.slice(0, 6) })] },
    { title: "Évolution", widgets: [W("line", { metrics: withHist.slice(0, 3) }), W("area", { metrics: withHist.slice(0, 2) }), W("stacked", { metrics: withHist.slice(0, 3) }), W("stacked_area", { metrics: withHist.slice(0, 3) }), W("river", { metrics: withHist.slice(0, 3) }),
      W("combo", { metrics: withHist.slice(0, 2), line: withHist[2] }), W("matrix", { metrics: withHist.slice(0, 4) }), W("radar", { metrics: withChg.slice(0, 5) })] },
    { title: "Répartition", widgets: [W("bar", { metrics: money.slice(0, 5) }), W("donut", { metrics: money.slice(0, 4) }), W("map", { breakdown: "pays" }), W("calendar", { breakdown: "jours" }), W("histogram", { breakdown: "jours" }), W("ranking", { breakdown: "familles" }), W("treemap", { breakdown: "familles" }),
      W("rose", { metrics: money.slice(0, 5) }), W("polar", { breakdown: "familles" }), W("sunburst", { breakdown: "familles" }), W("pictorial", { breakdown: "familles" }), W("lollipop", { breakdown: "familles" }), W("share", { metrics: money.slice(0, 10) }),
      W("funnel", { metrics: money.slice(0, 4) }), W("matrix_table", { breakdown: "canaux", highlight: "both" }), W("scatter", { breakdown: "canaux" })] },
    { title: "Objectifs", widgets: [W("gauge", { metrics: money.slice(0, 1) }), W("bullet", { metrics: money.slice(0, 5) }), W("rings", { metrics: money.slice(0, 4) }), W("gauge_grid", { metrics: money.slice(0, 4) })] },
    { title: "Trésorerie", widgets: [W("cash_forecast"), W("scheduled"), W("cash_cover"), W("payment_levers")] },
    { title: "Largeurs", widgets: [W("line", { metrics: withHist.slice(0, 1), width: "half" }), W("bar", { metrics: money.slice(0, 3), width: "half" }), W("donut", { metrics: money.slice(0, 3), width: "third" }), W("treemap", { breakdown: "familles", width: "two_thirds" }), W("ranking", { breakdown: "familles", width: "full" }), W("unknown" as Widget["type"])] },
    ...c.plan.pages.filter((p) => p.widgets.some((w) => w.type.startsWith("forecast_"))),
  ];
  return { ctx: { ...c.ctx, targets, breakdowns, paymentLevers }, plan: { pages } };
}

const LEGACY = [{ mood: "aurora" }, { mood: "ocean" }, { mood: "noir" }, { mood: "royal" }, { mood: "pastel" }, { mood: "editorial" }, { mood: "glass", header: "band" as const }];

describe("instantané du rendu du rapport", () => {
  it("cas restauration rejoués, et chaque bloc de la bibliothèque dans chaque ambiance", async () => {
    const pav = await renderCase("pavillon-demo", "Le Pavillon Démo");
    const dar = await renderCase("dar-zefira", "Dar Zefira");
    const nov = pav.all[pav.all.length - 1];
    const every = everyBlock(nov);
    const brand = { logo_url: "https://example.test/logo.png", colors: { primary: "#1A1D56", accent: "#D6D303" } };
    const blocs: Record<string, ReturnType<typeof print>> = {
      rapport: print(renderDashboard(every.ctx, every.plan)),
      rapport_marque: print(renderDashboard({ ...every.ctx, brand, fxSource: "repli", fxRate: undefined }, every.plan)),
      rapport_euros: print(renderDashboard({ ...every.ctx, currency: "EUR", fxPair: ["EUR", "AED"] }, every.plan)),
      ...Object.fromEntries(LEGACY.map((t) => [`ambiance_${t.mood}`, print(renderDashboard({ ...every.ctx, brand, theme: { ...t, legacy: true } }, every.plan))])),
    };
    // Le plan « tous les blocs » rend bien chaque bloc (un bloc vide ne prouverait rien).
    const html = renderDashboard(every.ctx, every.plan);
    for (const t of ["Les 3 points du mois", "Diagnostic du mois", "Tendances clés", "Compte de résultat", "Performance par canal", "Ventes par pays", "Objectifs", "Trésorerie à 13 semaines", "échéances", "Ce que couvre ta trésorerie", "L&#39;argent que tu avances", "Prévisionnel"])
      expect(html).toContain(t);
    await expect(JSON.stringify({ pavillon_demo: pav.out, dar_zefira: dar.out, tous_les_blocs: blocs }, null, 1) + "\n").toMatchFileSnapshot("./__snapshots__/dashboardRender.render.json");
  });
});
