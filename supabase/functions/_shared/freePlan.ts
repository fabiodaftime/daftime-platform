// MISE EN PAGE DES DOSSIERS « HORS CASCADE » — module PUR (audit de production C37 ; choix n° 11 validé par Fabio le
// 8 déc. 2026). Un dossier sans cascade de marges (coach, agence immobilière, marketplace sans marge produit, restaurant
// dont les matières manquent ce mois…) suit désormais la règle du livrable doctrinal :
//   - la STRUCTURE vient du code : mêmes pages chaque mois, dans l'ordre de raisonnement (le mois → les pages du
//     catalogue de l'activité → trésorerie → répartitions → les chiffres), aucun tirage au hasard, aucun graphe vide ;
//   - l'IA n'écrit que les LECTURES, qui passent le contrôle des chiffres (readingNumbers.ts) ;
//   - les REPÈRES posent une question, ils ne rendent pas de verdict (doctrine § 0 et § 2.5) : pas de « Diagnostic du
//     mois » (sains / à surveiller / en alerte) dans ce livrable.
// Source de la liste des pages : `activity_types.config.dashboard.pages` (titre, indicateurs `must`, idées). Les idées
// ne servent qu'à rattacher une répartition nommée (ex. « sales_by_channel ») à sa page.

import { effectiveBench, type BenchOverride } from "./benchmarks.ts";
import type { DashPlan, Metric, Widget } from "./dashboardRender.ts";
import type { ReportData } from "./reportData.ts";

export interface BriefPage { title: string; must: string[]; ideas: string }

/** Pages du catalogue de l'activité (`config.dashboard.pages`), nettoyées. Sans catalogue : aucune. */
export function briefPages(config: unknown): BriefPage[] {
  const pages = (config as { dashboard?: { pages?: unknown } } | null)?.dashboard?.pages;
  if (!Array.isArray(pages)) return [];
  return pages
    .map((p) => p as { title?: unknown; must?: unknown; ideas?: unknown })
    .filter((p) => typeof p?.title === "string" && p.title.trim())
    .map((p) => ({
      title: String(p.title).trim(),
      must: Array.isArray(p.must) ? p.must.filter((x): x is string => typeof x === "string") : [],
      ideas: typeof p.ideas === "string" ? p.ideas : "",
    }));
}

// Tuiles de tête : la marge et le résultat d'abord, la trésorerie, le CA en repère de volume (doctrine § 1).
export const FREE_HEAD_KPIS = ["ebitda", "marge_ebitda", "resultat_net", "marge_brute", "taux_marge_brute", "cash_end", "ca"];
export const FREE_CHAIN = ["ca", "marge_brute", "ebitda", "resultat_net"];
// Postes de charges connus des catalogues : la répartition « où part l'argent » ne lit que ceux-là (jamais un total).
export const FREE_COST_IDS = ["cogs", "food_cost", "beverage_cost", "contractors", "trainer_costs", "agent_commissions", "payroll", "rent",
  "marketing", "platform_fees", "marketplace_fees", "payment_fees", "shipping_cost", "logistics", "delivery_fees", "energy", "software", "other_opex"];
const NOT_AMOUNT = new Set(["%", "x", "j", ""]);

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const mentions = (text: string, key: string) => new RegExp(`(^|[^a-z0-9_])${key}([^a-z0-9_]|$)`, "i").test(text);

export function buildFreePlan(d: ReportData, brief: BriefPage[] = [], forced: Widget[] = []): DashPlan {
  const has = (id: string) => d.metrics[id]?.value != null;
  const pick = (...ids: string[]) => ids.filter(has);
  const uniq = (ids: string[]) => [...new Set(ids)];
  const months = d.history.months.length;
  // Une évolution se montre dès deux mois connus (comme le livrable restauration).
  const trend = (id: string) => months >= 2 && (d.history.series[id] ?? []).filter((x) => x != null).length >= 2;
  const amount = (id: string) => has(id) && !NOT_AMOUNT.has(d.metrics[id].unit ?? "");
  const span = `${months} derniers mois`;
  const W = (w: Widget | null | false | undefined | "" | 0) => (w ? [w] : []);
  const pages: DashPlan["pages"] = [];
  const placedBk = new Set<string>();
  let cashPlaced = false;

  // Une répartition se montre selon sa forme : à colonnes → tableau (jamais un CA sans sa marge), par pays → carte,
  // sinon → classement. Chacune une seule fois.
  const bkWidget = (key: string): Widget | null => {
    const b = d.breakdowns?.[key];
    if (placedBk.has(key) || !b?.rows?.length) return null;
    const w: Widget | null = b.columns?.length ? { type: "matrix_table", title: b.label, breakdown: key, highlight: "both" }
      : /countr|pays/i.test(key) ? { type: "map", title: b.label, breakdown: key }
      : b.rows.length >= 2 ? { type: "ranking", title: b.label, breakdown: key } : null;
    if (w) placedBk.add(key);
    return w;
  };
  const cashWidgets = (): Widget[] =>
    [...W(d.cashForecast && { type: "cash_forecast" }), ...W(d.paymentLevers?.items?.length && { type: "payment_levers" })];
  // Un indicateur n'est tracé qu'une fois dans tout le rapport (pas deux fois la même courbe).
  const graphed = new Set<string>();
  const mark = (w: Widget | null | false | undefined | "" | 0) => { if (w) for (const id of w.metrics ?? []) graphed.add(id); return w; };

  // 1. LE MOIS — les 3 points, la marge et le résultat d'abord, la cascade du résultat, le pont d'écarts, la tendance.
  const head = uniq([...FREE_HEAD_KPIS, ...(brief[0]?.must ?? [])]).filter(has).slice(0, 6);
  const chain = pick(...FREE_CHAIN);
  const costs = pick(...FREE_COST_IDS).filter((k) => amount(k) && (d.metrics[k].value as number) > 0)
    .sort((a, b) => (d.metrics[b].value as number) - (d.metrics[a].value as number));
  const top = pick("ebitda", "resultat_net").find(trend);
  pages.push({ key: "mois", title: "Le mois", widgets: [
    { type: "points", title: "Les 3 points du mois" },
    ...W(head.length && { type: "kpi_row", items: head.map((metric) => ({ metric })) }),
    ...W(chain.length >= 2 && { type: "waterfall", title: "Du chiffre d'affaires au résultat", metrics: chain }),
    ...W(d.mainBridge && { type: "bridge" }),
    ...W(mark(costs.length >= 3 && { type: "share", title: "Où part l'argent ce mois", metrics: costs })),
    ...W(mark(trend("ca") && top && { type: "line", title: `CA et résultat — ${span}`, metrics: ["ca", top] })),
    ...W(mark(trend("ca") && !top && { type: "line", title: `CA — ${span}`, metrics: ["ca"] })),
  ] });

  // 2. LES PAGES DU CATALOGUE DE L'ACTIVITÉ (la 1re, la vue d'ensemble, a nourri « Le mois »), dans leur ordre.
  for (const p of brief.slice(1)) {
    const isCash = /tr[ée]so|cash/i.test(p.title);
    // Page trésorerie du catalogue : le solde de début, la variation et le solde de fin vont ensemble.
    const ids = uniq([...p.must, ...(isCash ? ["cash_end", "cash_variation", "cash_start"] : [])]).filter(has);
    if (!ids.length) continue;
    const amounts = ids.filter((id) => amount(id) && !graphed.has(id));
    const trends = amounts.filter(trend).slice(0, 2);
    const bks = Object.keys(d.breakdowns ?? {}).filter((k) => !placedBk.has(k) && mentions(p.ideas, k) && d.breakdowns?.[k]?.rows?.length);
    const cash = isCash && !cashPlaced ? cashWidgets() : [];
    // Une page = au moins deux blocs, ou au moins deux indicateurs (sa lecture s'y ajoute).
    const graphs = (trends.length ? 1 : amounts.length >= 2 ? 1 : 0) + bks.length + cash.length;
    if (graphs === 0 && ids.length < 2) continue;
    pages.push({ key: slug(p.title), title: p.title, widgets: [
      { type: "kpi_row", items: ids.slice(0, 5).map((metric) => ({ metric })) },
      ...W(mark(trends.length && { type: "line", title: `${trends.map((id) => d.metrics[id].label).join(" et ")} — ${span}`, metrics: trends })),
      ...W(mark(!trends.length && amounts.length >= 2 && { type: "bar", title: p.title, metrics: amounts })),
      ...bks.map(bkWidget).filter((w): w is Widget => !!w),
      ...cash,
    ] });
    if (cash.length || isCash) cashPlaced = true;
  }

  // 3. TRÉSORERIE (double lecture : « je tiens ? ») si aucune page du catalogue ne l'a portée.
  if (!cashPlaced) {
    const cash: Widget[] = [
      ...W(pick("cash_end", "cash_variation", "cash_start").length >= 2 && { type: "kpi_row", items: pick("cash_end", "cash_variation", "cash_start").map((metric) => ({ metric })) }),
      ...cashWidgets(),
      ...W(trend("cash_end") && !graphed.has("cash_end") && { type: "line", title: `Trésorerie de fin de mois — ${span}`, metrics: ["cash_end"] }),
    ];
    if (cash.length >= 2) pages.push({ key: "tresorerie", title: "Trésorerie", widgets: cash });
  }

  // 4. RÉPARTITIONS restées sans page (canaux, pays, produits…).
  const rest = Object.keys(d.breakdowns ?? {}).map(bkWidget).filter((w): w is Widget => !!w);
  if (rest.length >= 2) pages.push({ key: "repartitions", title: "Répartitions", widgets: rest });
  else pages[0].widgets.push(...rest);

  // 5. LES CHIFFRES : une table par section (vérification, export).
  const tables: Widget[] = d.sections.filter((s) => s.rows.some((r) => typeof r.value === "number"))
    .map((s) => ({ type: "table", title: s.label, metrics: s.rows.map((r) => r.id!).filter(Boolean) }));
  if (tables.length) pages.push({ key: "chiffres", title: "Les chiffres", widgets: tables });

  // Graphiques OBLIGATOIRES du client : ajoutés s'ils ont leur donnée et apportent du neuf (jamais en doublon).
  const shown = new Set(pages.filter((p) => p.key !== "chiffres").flatMap((p) => p.widgets.flatMap((w) => [...(w.items?.map((i) => i.metric) ?? []), ...(w.metrics ?? [])])));
  const sig = (x: Widget) => `${x.type}:${(x.metrics ?? []).join(",")}:${x.breakdown ?? ""}`;
  for (const w of forced) {
    if (!w?.type) continue;
    const ids = [...(w.items?.map((i) => i.metric) ?? []), ...(w.metrics ?? [])];
    if (w.breakdown ? placedBk.has(w.breakdown) || !d.breakdowns?.[w.breakdown]?.rows?.length : !ids.some(has) || ids.every((id) => shown.has(id))) continue;
    if (pages.some((p) => p.widgets.some((x) => sig(x) === sig(w)))) continue;
    if (w.breakdown) placedBk.add(w.breakdown);
    pages[0].widgets.push(w);
  }
  return { pages };
}

/**
 * Repères du dossier pour les lectures de l'IA, SANS verdict : « libellé = valeur · repère : … ». Le repère sert à poser
 * la bonne question (doctrine § 2.5), jamais à dire qu'un chiffre est bon ou mauvais. Repères ajustés du dossier compris.
 */
export function referenceLines(metrics: Record<string, Metric>, activity?: string, overrides?: Record<string, BenchOverride>): string[] {
  return Object.entries(metrics).map(([id, m]) => {
    if (m?.value == null || !isFinite(m.value)) return null;
    // Le repère sans son mot de jugement (« sain < 3 % » → « < 3 % ») ; un repère sans chiffre ne pose aucune question.
    const ref = (effectiveBench(id, activity, overrides)?.ref ?? "").replace(/^(sain|cible|viser|repère)\s+/i, "").trim();
    return /\d/.test(ref) ? `- ${m.label} = ${m.value}${m.unit ? ` ${m.unit}` : ""} · repère : ${ref}` : null;
  }).filter((x): x is string => !!x);
}

/** Consigne des lectures hors cascade : les repères posent une question, ils ne jugent pas. */
export const REFERENCE_RULE = "Les REPÈRES fournis posent une question, ils ne rendent pas de verdict : ne qualifie jamais un chiffre de bon, mauvais, sain, inquiétant ou problématique. Si un indicateur s'écarte nettement de son repère, dis l'écart avec les chiffres fournis et la question à se poser (fait, hypothèse, vérification).";
