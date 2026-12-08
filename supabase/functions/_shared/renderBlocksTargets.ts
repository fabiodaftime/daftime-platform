// BLOCS DU RAPPORT — OBJECTIFS DU DOSSIER : jauges, barres d'objectif, anneaux.
// Un bloc = une fonction (widget du plan, kit du rendu) → HTML ; "" quand ses chiffres manquent (le bloc ne s'affiche pas).
// Code déplacé tel quel depuis dashboardRender.ts (audit de production P9b, lot 5) : même HTML, mêmes graphiques, même ordre.

import { esc, fmt, fmtPlain } from "./renderKit.ts";
import type { Widget } from "./renderTypes.ts";
import type { Block, RenderKit } from "./renderContext.ts";

function gauge(w: Widget, k: RenderKit): string {
  const { ctx, primary, accent, charts, chartId, M, has } = k;
  const id = w.metrics?.[0];
  if (!id || !has(id)) return "";
  const target = ctx.targets?.[id];
  if (target == null || !isFinite(target) || target <= 0) return "";
  const m = M[id]; const gid = chartId();
  charts.push({ id: gid, kind: "gauge", value: m.value, target, color: primary, accent, fmt: fmt(m.value, m.unit, ctx.currency), targetFmt: fmt(target, m.unit, ctx.currency) });
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? m.label)}</div><div class="echart echart-gauge" id="${gid}"></div></div>`;
}

function bullet(w: Widget, k: RenderKit): string {
  const { ctx, M, col, hasTarget } = k;
  const ids = (w.metrics ?? []).filter(hasTarget);
  if (!ids.length) return "";
  return `<div class="card"><div class="card-t">${esc(w.title ?? "Objectifs")}</div><div class="blt">${ids.slice(0, 6).map((id, i) => {
    const m = M[id]; const t = ctx.targets![id]; const v = m.value ?? 0; const pct = Math.min(100, Math.round((v / t) * 100)); const c = col(i); const ok = v >= t;
    return `<div class="blt-row"><div class="blt-h"><span>${esc(m.label)}</span><span class="blt-vv">${esc(fmt(v, m.unit, ctx.currency))} <span class="blt-pct ${ok ? "ok" : ""}">${pct}%</span></span></div><div class="blt-track"><div class="blt-fill" style="width:${pct}%;background:${c}"></div><div class="blt-tgt" title="cible ${esc(fmtPlain(t, m.unit, ctx.currency))}"></div></div></div>`;
  }).join("")}</div></div>`;
}

function rings(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, M, col, hasTarget } = k;
  const ids = (w.metrics ?? []).filter(hasTarget).slice(0, 4);
  if (!ids.length) return "";
  const id = chartId();
  charts.push({ id, kind: "rings", rings: ids.map((mid, i) => ({ pct: Math.min(100, Math.round(((M[mid].value ?? 0) / ctx.targets![mid]) * 100)), color: col(i), name: M[mid].label })), center: `${ids.length} obj.` });
  const leg = ids.map((mid, i) => `<div class="sh-li"><span class="sh-dot" style="background:${col(i)}"></span>${esc(M[mid].label)} <b>${Math.round(((M[mid].value ?? 0) / ctx.targets![mid]) * 100)}%</b></div>`).join("");
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? "Objectifs")}</div><div class="echart echart-gauge" id="${id}"></div><div class="sh-leg">${leg}</div></div>`;
}

function gaugeGrid(w: Widget, k: RenderKit): string {
  const { ctx, accent, charts, chartId, M, col, hasTarget } = k;
  const ids = (w.metrics ?? []).filter(hasTarget).slice(0, 4);
  if (!ids.length) return "";
  return `<div class="card"><div class="card-t">${esc(w.title ?? "Objectifs")}</div><div class="gg">${ids.map((id, i) => {
    const m = M[id]; const t = ctx.targets![id]; const gid = chartId();
    charts.push({ id: gid, kind: "gauge", value: m.value, target: t, color: col(i), accent, fmt: fmt(m.value, m.unit, ctx.currency), targetFmt: fmt(t, m.unit, ctx.currency) });
    return `<div class="gg-c"><div class="echart echart-gg" id="${gid}"></div><div class="gg-l">${esc(m.label)}</div></div>`;
  }).join("")}</div></div>`;
}

export const TARGET_BLOCKS: Record<string, Block> = {
  gauge, bullet, rings, gauge_grid: gaugeGrid,
};
