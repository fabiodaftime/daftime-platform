// Moteur de RENDU multi-pages : PLAN (composé par l'IA) + data VALIDÉE + THÈME.
// Graphes premium via ECharts ; carte choroplèthe pour les breakdowns par pays.
// Les chiffres viennent de la data (zéro hallucination).
//
// POINT D'ENTRÉE (audit de production P9b, lot 5) : renderDashboard monte le kit du rendu, demande chaque bloc du
// plan à sa famille, met les pages en forme et assemble le document. Un fichier par rôle, dans _shared :
//   renderTypes.ts      types (contexte, plan, bloc)
//   renderKit.ts        formats et petits outils purs (montants, couleurs sûres, variations)
//   renderContext.ts    kit d'un rendu (thème, graphiques, accès aux chiffres, tuiles de chiffres)
//   renderLayout.ts     largeur des blocs et rangées d'une page
//   renderBlocks*.ts    les blocs, par famille : Key (chiffres clés, 3 points), Result (résultat et marge),
//                       Trend (évolution), Split (répartition), Targets (objectifs), Cash (trésorerie),
//                       Forecast (prévisionnel)
//   renderStyles.ts     feuilles de style ; renderScript.ts : script du navigateur (graphiques, onglets, devise)
// Ajouter un bloc : son type dans Widget (renderTypes.ts), sa fonction dans la famille qui lui ressemble, une ligne
// dans la table de la famille ; s'il est pleine largeur ou large, son type dans renderLayout.ts.

import type { FxPair } from "./countryParams.ts";
import { ratesToReporting } from "./fx.ts";
import { detokMoney, esc, fmtPlain, periodLabel, spanifyMoney } from "./renderKit.ts";
import { cellCls, layoutCells } from "./renderLayout.ts";
import { makeKit, type Block } from "./renderContext.ts";
import { pageCss } from "./renderStyles.ts";
import { chartsScript } from "./renderScript.ts";
import { KEY_BLOCKS } from "./renderBlocksKey.ts";
import { RESULT_BLOCKS } from "./renderBlocksResult.ts";
import { TREND_BLOCKS } from "./renderBlocksTrend.ts";
import { SPLIT_BLOCKS } from "./renderBlocksSplit.ts";
import { TARGET_BLOCKS } from "./renderBlocksTargets.ts";
import { CASH_BLOCKS } from "./renderBlocksCash.ts";
import { FORECAST_BLOCKS } from "./renderBlocksForecast.ts";
import type { DashPlan, RenderCtx, Widget } from "./renderTypes.ts";

export type { Breakdown, BreakdownColumn, BreakdownRow, DashPlan, Metric, RenderCtx, Widget } from "./renderTypes.ts";
export { LOWER_IS_BETTER, shareRows, upcomingNoted } from "./renderKit.ts";
export { kpiGridCss } from "./renderStyles.ts";
export { WIDTH_SIXTHS, layoutCells, rowSizes } from "./renderLayout.ts";

// Tous les blocs, par type de widget.
const BLOCKS: Record<string, Block> = { ...KEY_BLOCKS, ...RESULT_BLOCKS, ...TREND_BLOCKS, ...SPLIT_BLOCKS, ...TARGET_BLOCKS, ...CASH_BLOCKS, ...FORECAST_BLOCKS };

export function renderDashboard(ctx: RenderCtx, plan: DashPlan): string {
  const k = makeKit(ctx, plan);
  const { th, M, has, rangeOf, drillKeys } = k;
  const widgetHtml = (w: Widget): string => (Object.prototype.hasOwnProperty.call(BLOCKS, w.type) ? BLOCKS[w.type](w, k) : "");

  // NOTE DE FIABILITÉ en pied de page : les montants fragiles que la page montre, et pourquoi ; sur la page de la
  // trésorerie, les écarts avec les relevés. Rien si la page ne montre aucun de ces montants.
  const CASH_WIDGETS = new Set(["cash_forecast", "cash_cover", "scheduled", "payment_levers", "forecast_cash"]);
  const anyCashWidget = (plan.pages ?? []).some((p) => (p.widgets ?? []).some((w) => CASH_WIDGETS.has(w.type)));
  const pageNote = (shown: Widget[]): string => {
    const rel = ctx.reliability;
    if (!rel || !shown.length) return "";
    const ids = new Set(shown.flatMap((w) => [...(w.items?.map((i) => i.metric) ?? []), ...(w.metrics ?? []), ...(w.line ? [w.line] : [])]).filter(has));
    const figs = rel.figures.filter((f) => ids.has(f.id));
    const cash = shown.some((w) => CASH_WIDGETS.has(w.type)) || (!anyCashWidget && ids.has("cash_end")) ? rel.cash : [];
    // Hypothèses de conversion (taux de secours, devise sans taux) : elles touchent tous les montants, dites sur chaque page.
    const fx = rel.fx ?? [];
    if (!figs.length && !cash.length && !fx.length) return "";
    const lines = figs.map((f) => `${f.label} (${fmtPlain(f.value, f.unit, ctx.currency)}) : ${f.why}.${f.range ? ` ${rangeOf(f)}.` : ""}`);
    if (figs.some((f) => !/^cash_/.test(f.id))) lines.push("Les marges et les ratios calculés avec ces montants portent la même incertitude.");
    return `<div class="rel"><div class="rel-t">Fiabilité des chiffres</div>${[...lines, ...cash, ...fx].map((l) => `<div>${esc(l)}</div>`).join("")}</div>`;
  };
  const rendered = (plan.pages ?? [])
    .map((p) => {
      const cells = (p.widgets ?? []).map((w) => ({ w, html: widgetHtml(w), cls: cellCls(w.type), width: w.width }));
      const note = pageNote(cells.filter((c) => c.html.trim()).map((c) => c.w));
      return { title: p.title, cells: layoutCells([...cells, ...(note ? [{ html: note, cls: "full" }] : [])]) };
    })
    .filter((p) => p.cells.trim().length > 0);
  const nav = rendered.map((p, i) => `<button class="tab ${i === 0 ? "on" : ""}" data-i="${i}">${esc(p.title)}</button>`).join("");
  const main = rendered.map((p, i) =>
    `<section class="page ${i === 0 ? "on" : ""}" data-i="${i}"><div class="page-h"><h2>${esc(p.title)}</h2><span class="page-meta">${esc(periodLabel(ctx.period))}</span></div><div class="grid">${p.cells}</div></section>`).join("");
  const ACT: Record<string, string> = { ecommerce: "E-commerce", ecommerce_marketplace: "E-commerce multicanal", immobilier: "Immobilier", coaching: "Coaching", formation: "Formation", saas: "SaaS", hotellerie: "Hôtellerie", restauration: "Restauration", restaurant: "Restauration" };
  const eyebrow = ACT[ctx.activity ?? ""] ?? "Rapport financier";
  // Bascule devise (indicatif) : la paire du pays du dossier, si sa devise en fait partie ; sinon affichage simple.
  const fxOther = fxPairOf(ctx.currency, ctx.fxPair);
  // Taux de la bascule : cours BCE du mois ; sans lui (BCE injoignable, ou taux non fourni), taux de secours dit
  // « hypothèse » à côté de la bascule, jamais présenté comme un cours (audit C8).
  const fxKnown = typeof ctx.fxRate === "number" && isFinite(ctx.fxRate) && ctx.fxRate > 0;
  // Sans cours lu ni taux de secours connu pour cette devise : pas de bascule plutôt qu'un taux inventé.
  const altCur = !fxOther || (!fxKnown && !(fxOther in FX_FALLBACK)) ? null : ctx.currency === "EUR" ? fxOther : "EUR";
  const fxRate = fxKnown ? ctx.fxRate! : (FX_FALLBACK[fxOther ?? "AED"] ?? 3.9663);
  const fxHyp = !fxKnown || (ctx.fxSource != null && !String(ctx.fxSource).startsWith("BCE"));
  const fxNum = fxRate.toLocaleString("fr-FR", { maximumFractionDigits: 4 });
  const curTitle = fxHyp
    ? `1 EUR ≈ ${fxNum} ${fxOther ?? "AED"} — taux de secours, le cours du mois n'a pas pu être lu : conversion supposée (hypothèse)`
    : String(ctx.fxSource ?? "").startsWith("BCE")
    ? `1 EUR = ${fxNum} ${fxOther ?? "AED"} — cours BCE${ctx.fxDay ? ` du ${ctx.fxDay.slice(8, 10)}/${ctx.fxDay.slice(5, 7)}/${ctx.fxDay.slice(0, 4)}` : " du mois"}, conversion indicative`
    : `1 EUR ≈ ${fxNum} ${fxOther ?? "AED"} — conversion indicative`; // taux fourni par l'appelant, source non dite
  const curToggle = altCur
    ? `<div class="cur-switch" title="${esc(curTitle)}"><button data-cur="${esc(ctx.currency)}" class="on">${esc(ctx.currency)}</button><button data-cur="${esc(altCur)}">${esc(altCur)}</button>${fxHyp ? `<span class="fra" title="${esc(curTitle)}">hypothèse</span>` : ""}</div>`
    : `<div class="hero-cur">${esc(ctx.currency)}</div>`;

  const glass = th.background === "glass" || th.kpi === "glass";
  const logo = (ctx.brand as { logo?: string; logo_url?: string } | null)?.logo ?? (ctx.brand as { logo_url?: string } | null)?.logo_url;
  const safeFont = (th.googleFont ?? "").replace(/[^a-zA-Z0-9 ]/g, "").trim().slice(0, 40); // anti-injection dans l'URL
  const fams = (th.googleFonts?.length ? th.googleFonts : safeFont ? [safeFont] : []).map((f) => f.replace(/[^a-zA-Z0-9 ]/g, "").trim()).filter(Boolean).slice(0, 3);
  const famQ = fams.map((f) => `family=${f.replace(/ /g, "+")}${f === "Inter" ? ":wght@400;500;600;700" : ""}`).join("&");
  const fontLinkReport = famQ ? `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?${famQ}&display=swap">` : "";
  const fontLinkLegacy = safeFont ? `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${safeFont.replace(/ /g, "+")}:wght@400;500;600;700&display=swap">` : "";
  const fontLink = th.report ? fontLinkReport : fontLinkLegacy;

  const drillMap: Record<string, string[]> = {};
  for (const id of Object.keys(M)) { const dk = drillKeys(id); if (dk.length) drillMap[id] = dk; }
  const chartsJs = chartsScript(k, drillMap, fxRate, fxOther);

  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(ctx.client)} — ${esc(periodLabel(ctx.period))}</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.min.js"></script>
${fontLink}
<style>
${pageCss(k)}</style></head><body class="${glass ? "glassbg" : ""}${th.report ? " report" : ""}">
<div class="dash">
  ${th.report ? `<header class="rhead"><div class="rhead-row">${logo ? `<img class="rhead-logo" src="${esc(logo)}" alt="">` : ""}<div class="rhead-id"><div class="eyebrow">${esc(eyebrow === "Rapport financier" ? "Rapport financier mensuel" : `${eyebrow} · rapport mensuel`)}</div><h1>${esc(ctx.client)}</h1></div><div class="rhead-right"><div class="rhead-period">${esc(periodLabel(ctx.period))}</div>${curToggle}</div></div></header>` : `<header class="hero"><div class="hero-row">${logo ? `<img src="${esc(logo)}" alt="" style="height:44px;max-width:150px;object-fit:contain;background:#fff;border-radius:10px;padding:5px 9px">` : ""}<div class="hero-id"><div class="eyebrow">${esc(eyebrow)}</div><h1>${esc(ctx.client)}</h1></div><div class="hero-right"><div class="hero-period">${esc(periodLabel(ctx.period))}</div>${curToggle}</div></div></header>`}
  <nav class="tabs">${nav}</nav>
  <main>${spanifyMoney(main)}</main>
  <footer class="foot">${esc(ctx.client)} · ${esc(periodLabel(ctx.period))} · ${esc(ctx.currency)} — Document confidentiel</footer>
</div>
<aside id="drill" class="drawer" aria-hidden="true"><div class="drawer-bg"></div><div class="drawer-panel"><button class="drawer-x" aria-label="Fermer">×</button><div class="drawer-h" id="drill-h"></div><div class="drawer-body" id="drill-body"></div></div></aside>
<script>${detokMoney(chartsJs).replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--")}</script>
</body></html>`;
}

// Bascule devise : la paire vient du pays du dossier (table country_params, repli sur le code ; chantier P7 lot 4),
// toujours (EUR, devise locale) puisque le cours est celui de la BCE. Elle ne s'affiche que si la devise du dossier en
// fait partie. Pays inconnu (paire non fournie) : la devise décide — AED ou HKD → bascule avec l'euro ; un dossier en
// euros n'a plus de bascule supposée vers le dirham (audit C41 : la paire suit le dossier, ce n'est pas une hypothèse).
// Renvoie la devise locale de la paire (FXO du script), ou null sans bascule.
const FX_FALLBACK: Record<string, number> = { AED: 3.9663, HKD: 8.42 }; // unités pour 1 EUR, repli si la BCE ne répond pas
export function fxPairOf(currency: string, pair?: FxPair | null): string | null {
  const c = String(currency ?? "").trim().toUpperCase();
  const p: string[] | null = pair === undefined ? (c in FX_FALLBACK ? [c, "EUR"] : null) : pair;
  if (!c || !p || !p.includes(c) || !p.includes("EUR") || p[0] === p[1]) return null;
  return p[0] === "EUR" ? p[1] : p[0];
}

// Variante async : calcule le taux EUR / devise locale (BCE + parités USD via fx.ts) puis rend.
// À utiliser depuis les edge functions (generate-dashboard, restyle-dashboard, dashboard-chat).
export async function renderDashboardWithFx(ctx: RenderCtx, plan: DashPlan): Promise<string> {
  let { fxRate, fxSource, fxDay } = ctx;
  const other = fxPairOf(ctx.currency, ctx.fxPair);
  if (fxRate == null && other) {
    try {
      const r = await ratesToReporting(ctx.period, other); // factor.EUR = unités de la devise locale pour 1 EUR
      if (typeof r.factor.EUR === "number" && isFinite(r.factor.EUR) && r.factor.EUR > 0) { fxRate = r.factor.EUR; fxSource = r.source; fxDay = r.day; }
    } catch { /* taux de secours embarqué dans le rendu, dit « hypothèse » */ }
  }
  return renderDashboard({ ...ctx, fxRate, fxSource, fxDay }, plan);
}
