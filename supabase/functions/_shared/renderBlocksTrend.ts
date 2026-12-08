// BLOCS DU RAPPORT — ÉVOLUTION DANS LE TEMPS : courbes, aires, barres empilées, flux, combiné, carte de chaleur, radar.
// Un bloc = une fonction (widget du plan, kit du rendu) → HTML ; "" quand ses chiffres manquent (le bloc ne s'affiche pas).
// Code déplacé tel quel depuis dashboardRender.ts (audit de production P9b, lot 5) : même HTML, mêmes graphiques, même ordre.

import { esc } from "./renderKit.ts";
import type { Widget } from "./renderTypes.ts";
import type { Block, RenderKit } from "./renderContext.ts";

function line(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, M, col, lab } = k;
  const ids = (w.metrics ?? []).filter((id) => ctx.history.series[id]);
  if (!ids.length || ctx.history.months.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "line", labels: ctx.history.months, series: ids.map((mid, i) => ({ name: ctx.history.labels[mid] ?? M[mid]?.label ?? mid, data: ctx.history.series[mid], color: col(i) })) });
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? `${ids.map(lab).join(" · ")} — évolution`)}</div><div class="echart" id="${id}"></div></div>`;
}

function area(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, col, chCard, hist, lab } = k;
  const ids = (w.metrics ?? []).filter(hist);
  if (!ids.length || ctx.history.months.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "area", labels: ctx.history.months, series: ids.slice(0, 4).map((mid, i) => ({ name: lab(mid), data: hist(mid), color: col(i) })) });
  return chCard(id, w.title ?? "Tendance");
}

function stacked(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, M, col } = k;
  const ids = (w.metrics ?? []).filter((id) => ctx.history.series[id]);
  if (ids.length < 2 || ctx.history.months.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "stackbar", labels: ctx.history.months, series: ids.map((mid, i) => ({ name: ctx.history.labels[mid] ?? M[mid]?.label ?? mid, data: ctx.history.series[mid], color: col(i) })) });
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? "Évolution")}</div><div class="echart" id="${id}"></div></div>`;
}

function stackedArea(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, col, chCard, hist, lab } = k;
  const ids = (w.metrics ?? []).filter(hist);
  if (ids.length < 2 || ctx.history.months.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "stackarea", labels: ctx.history.months, series: ids.map((mid, i) => ({ name: lab(mid), data: hist(mid), color: col(i) })) });
  return chCard(id, w.title ?? "Composition dans le temps");
}

function river(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, col, chCard, hist, lab } = k;
  const ids = (w.metrics ?? []).filter(hist);
  if (ids.length < 2 || ctx.history.months.length < 3) return "";
  const data: [string, number, string][] = []; const colors: string[] = [];
  ids.forEach((mid, i) => { const nm = lab(mid); colors.push(col(i)); ctx.history.months.forEach((mo, j) => { const v = hist(mid)[j]; data.push([mo, v == null ? 0 : Math.max(0, v), nm]); }); });
  const id = chartId();
  charts.push({ id, kind: "river", data, labels: ctx.history.months, colors });
  return chCard(id, w.title ?? "Flux dans le temps");
}

function combo(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, M, col, distinctFrom, chCard, hist, lab } = k;
  const barIds = (w.metrics ?? []).filter(hist);
  const lineId = w.line && hist(w.line) ? w.line : null;
  if (!barIds.length || !lineId || ctx.history.months.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "combo", labels: ctx.history.months, bars: barIds.slice(0, 3).map((mid, i) => ({ name: lab(mid), data: hist(mid), color: col(i) })), line: { name: lab(lineId), data: hist(lineId), color: distinctFrom(col(0)) }, lineUnit: M[lineId]?.unit ?? "" });
  return chCard(id, w.title ?? "Évolution combinée");
}

function matrix(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, chCard, hist, lab } = k;
  const ids = (w.metrics ?? []).filter(hist);
  if (ids.length < 2 || ctx.history.months.length < 3) return "";
  const rowlabels = ids.map(lab); const collabels = ctx.history.months;
  const data: [number, number, number, number][] = [];
  ids.forEach((mid, r) => { const arr = hist(mid).map((v) => (v == null ? 0 : v)); const mx = Math.max(...arr.map(Math.abs)) || 1; arr.forEach((v, c) => data.push([c, r, Math.round((Math.abs(v) / mx) * 100), v])); });
  const id = chartId();
  charts.push({ id, kind: "matrix", rowlabels, collabels, data });
  return chCard(id, w.title ?? "Carte de chaleur des indicateurs");
}

function radar(w: Widget, k: RenderKit): string {
  const { ctx, primary, accent, charts, chartId, M, has } = k;
  const ids = (w.metrics ?? []).filter(has);
  if (ids.length < 3) return "";
  const id = chartId();
  // Référentiel COMMUN à 100 (sinon hexagone régulier illisible) : % de la cible si dispo, sinon % vs M-1.
  const tgtCount = ids.filter((mid) => ctx.targets?.[mid] != null && (ctx.targets[mid] as number) > 0).length;
  const prevOf = (mid: string) => { const v = M[mid].value ?? 0; const p = M[mid].change_pct; return p != null && p !== -100 ? v / (1 + p / 100) : v; };
  let series: { name: string; value: number[]; color: string; dash?: boolean }[];
  let refLabel: string;
  if (tgtCount >= Math.ceil(ids.length / 2)) {
    refLabel = "Atteinte des objectifs (100 % = cible)";
    series = [
      { name: "Réalisé", value: ids.map((mid) => { const t = ctx.targets?.[mid]; return t && t > 0 ? Math.round(((M[mid].value ?? 0) / t) * 100) : 100; }), color: primary },
      { name: "Objectif", value: ids.map(() => 100), color: accent, dash: true },
    ];
  } else {
    refLabel = "Performance vs M-1 (100 = stable)";
    series = [
      { name: "Ce mois", value: ids.map((mid) => { const p = prevOf(mid); return p ? Math.round(((M[mid].value ?? 0) / p) * 100) : 100; }), color: primary },
      { name: "M-1", value: ids.map(() => 100), color: accent, dash: true },
    ];
  }
  const peak = Math.max(120, ...series.flatMap((s) => s.value));
  const indicators = ids.map((mid) => ({ name: M[mid].label, max: Math.ceil(peak / 10) * 10 }));
  charts.push({ id, kind: "radar", indicators, series, ref: 100 });
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? "Profil de performance")} <span class="card-sub">· ${esc(refLabel)}</span></div><div class="echart" id="${id}"></div></div>`;
}

export const TREND_BLOCKS: Record<string, Block> = {
  line, area, stacked, stacked_area: stackedArea, river, combo, matrix, radar,
};
