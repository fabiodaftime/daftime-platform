// BLOCS DU RAPPORT — CHIFFRES CLÉS ET LECTURE DU MOIS : tuiles de chiffres, tendances, diagnostic, 3 points, encadrés.
// Un bloc = une fonction (widget du plan, kit du rendu) → HTML ; "" quand ses chiffres manquent (le bloc ne s'affiche pas).
// Code déplacé tel quel depuis dashboardRender.ts (audit de production P9b, lot 5) : même HTML, mêmes graphiques, même ordre.

import { assess } from "./benchmarks.ts";
import { esc, fmt, changeHtml } from "./renderKit.ts";
import type { Widget } from "./renderTypes.ts";
import type { Block, RenderKit } from "./renderContext.ts";

function kpiRow(w: Widget, k: RenderKit): string {
  const { has, kpiTile } = k;
  const ids = (w.items?.map((i) => i.metric) ?? w.metrics ?? []).filter((id) => has(id)).slice(0, 6);
  if (!ids.length) return "";
  return `${w.title ? `<div class="kpis-t">${esc(w.title)}</div>` : ""}<div class="kpis k${ids.length}">${ids.map((id, i) => kpiTile(id, i)).join("")}</div>`;
}

function trendGrid(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, M, has, col, hist } = k;
  const ids = (w.metrics ?? []).filter((id) => has(id) && hist(id) && ctx.history.months.length > 1).slice(0, 8);
  if (!ids.length) return "";
  return `<div class="card"><div class="card-t">${esc(w.title ?? "Tendances clés")}</div><div class="tg">${ids.map((id, i) => {
    const m = M[id]; const c = col(i); const spId = chartId();
    charts.push({ id: spId, kind: "spark", color: c, data: hist(id) });
    return `<div class="tg-c"><div class="tg-l">${esc(m.label)}</div><div class="tg-v">${esc(fmt(m.value, m.unit, ctx.currency))}</div><div class="tg-f">${changeHtml(m.change_pct, id) || '<span class="chg flat">—</span>'}</div><div class="tg-s echart" id="${spId}"></div></div>`;
  }).join("")}</div></div>`;
}

function scorecard(w: Widget, k: RenderKit): string {
  const { ctx, M, has } = k;
  // Diagnostic synthétique : compte les indicateurs sains / à surveiller / en alerte (via les repères).
  type SI = { label: string; value: number; unit: string; level: string; note: string };
  const items: SI[] = (w.metrics ?? Object.keys(M)).map((id) => {
    if (!has(id)) return null; const v = assess(id, M[id].value, ctx.activity, ctx.benchmarks);
    return v ? { label: M[id].label, value: M[id].value as number, unit: M[id].unit, level: v.level, note: v.note } : null;
  }).filter(Boolean) as SI[];
  if (items.length < 3) return "";
  const cnt = (lv: string) => items.filter((x) => x.level === lv).length;
  const chip = (x: SI) => `<div class="sc-chip b-${x.level}"><span class="sc-dot"></span><div><div class="sc-cl">${esc(x.label)} · <b>${esc(fmt(x.value, x.unit, ctx.currency))}</b></div><div class="sc-cn">${esc(x.note)}</div></div></div>`;
  const strengths = items.filter((x) => x.level === "good").slice(0, 5);
  const alerts = items.filter((x) => x.level !== "good").sort((a, b) => (a.level === "bad" ? 0 : 1) - (b.level === "bad" ? 0 : 1)).slice(0, 6);
  return `<div class="card sc"><div class="card-t">${esc(w.title ?? "Diagnostic du mois")}</div>` +
    `<div class="sc-stats"><div class="sc-stat b-good"><div class="sc-n">${cnt("good")}</div><div class="sc-sl">sains</div></div>` +
    `<div class="sc-stat b-warn"><div class="sc-n">${cnt("warn")}</div><div class="sc-sl">à surveiller</div></div>` +
    `<div class="sc-stat b-bad"><div class="sc-n">${cnt("bad")}</div><div class="sc-sl">en alerte</div></div></div>` +
    `<div class="sc-cols"><div><div class="sc-h">Points forts</div>${strengths.length ? strengths.map(chip).join("") : '<div class="sc-empty">—</div>'}</div>` +
    `<div><div class="sc-h">Points de vigilance</div>${alerts.length ? alerts.map(chip).join("") : '<div class="sc-empty">—</div>'}</div></div></div>`;
}

function points(w: Widget, k: RenderKit): string {
  const { ctx } = k;
  // LES 3 POINTS DU MOIS : une ligne chacun (filtre > exhaustivité), dans l'ordre doctrinal.
  const pts = (ctx.points ?? []).slice(0, 3);
  if (!pts.length) return "";
  return `<div class="card pts"><div class="card-t">${esc(w.title ?? "Les 3 points du mois")}</div><ol class="pts-l">${pts.map((p) =>
    `<li class="pt ${p.tone}"><span class="pt-d"></span><span>${esc(p.text)}</span></li>`).join("")}</ol></div>`;
}

function callout(w: Widget, k: RenderKit): string {
  if (!w.text) return "";
  const tone = w.tone ?? "info";
  const ic = tone === "good" ? "✓" : tone === "warn" ? "!" : "i";
  return `<div class="callout ${tone}"><span class="co-ic">${ic}</span><div>${w.title ? `<div class="co-t">${esc(w.title)}</div>` : ""}<div>${esc(w.text)}</div></div></div>`;
}

export const KEY_BLOCKS: Record<string, Block> = {
  kpi_row: kpiRow, trend_grid: trendGrid, scorecard, points, callout,
};
