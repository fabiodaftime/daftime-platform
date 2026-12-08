// BLOCS DU RAPPORT — RÉPARTITION ET DÉTAIL : parts, classements, carte, calendrier, distribution, entonnoir, tableau par canal, nuage.
// Un bloc = une fonction (widget du plan, kit du rendu) → HTML ; "" quand ses chiffres manquent (le bloc ne s'affiche pas).
// Code déplacé tel quel depuis dashboardRender.ts (audit de production P9b, lot 5) : même HTML, mêmes graphiques, même ordre.

import { esc, fmt, fmtPlain, safeColor, shareRows } from "./renderKit.ts";
import type { BreakdownColumn, BreakdownRow, Widget } from "./renderTypes.ts";
import type { Block, RenderKit } from "./renderContext.ts";

// noms FR → EN pour matcher la carte mondiale ECharts (noms anglais).
const COUNTRY_EN: Record<string, string> = {
  "france": "France", "suisse": "Switzerland", "switzerland": "Switzerland", "belgique": "Belgium", "belgium": "Belgium",
  "luxembourg": "Luxembourg", "allemagne": "Germany", "germany": "Germany", "espagne": "Spain", "spain": "Spain",
  "italie": "Italy", "italy": "Italy", "royaume-uni": "United Kingdom", "united kingdom": "United Kingdom",
  "états-unis": "United States", "etats-unis": "United States", "united states": "United States",
  "pays-bas": "Netherlands", "netherlands": "Netherlands", "portugal": "Portugal", "canada": "Canada",
  "émirats arabes unis": "United Arab Emirates", "emirats arabes unis": "United Arab Emirates", "uae": "United Arab Emirates",
  "autriche": "Austria", "irlande": "Ireland", "suède": "Sweden", "danemark": "Denmark", "norvège": "Norway", "pologne": "Poland",
  "grèce": "Greece", "japon": "Japan", "australie": "Australia", "arabie saoudite": "Saudi Arabia", "qatar": "Qatar", "maroc": "Morocco",
};
// Codes ISO 3166-1 alpha-2 (exports Shopify / 3PL) → noms de la carte. DOM-TOM et Monaco rattachés à la France.
const ISO2_EN: Record<string, string> = {
  FR: "France", RE: "France", GP: "France", MQ: "France", GF: "France", YT: "France", MC: "France",
  BE: "Belgium", CH: "Switzerland", LU: "Luxembourg", DE: "Germany", ES: "Spain", IT: "Italy", PT: "Portugal", NL: "Netherlands",
  GB: "United Kingdom", UK: "United Kingdom", IE: "Ireland", AT: "Austria", SE: "Sweden", DK: "Denmark", NO: "Norway", FI: "Finland",
  PL: "Poland", CZ: "Czech Rep.", GR: "Greece", RO: "Romania", HU: "Hungary",
  US: "United States", CA: "Canada", MX: "Mexico", BR: "Brazil", AU: "Australia", NZ: "New Zealand", JP: "Japan", KR: "Korea", CN: "China",
  SG: "Singapore", HK: "China", AE: "United Arab Emirates", SA: "Saudi Arabia", QA: "Qatar", KW: "Kuwait", IL: "Israel", TR: "Turkey",
  MA: "Morocco", TN: "Tunisia", DZ: "Algeria", ZA: "South Africa", IN: "India",
};
const toEN = (n: string) => { const t = n.trim(); return ISO2_EN[t.toUpperCase()] ?? COUNTRY_EN[t.toLowerCase()] ?? t; };

function bar(w: Widget, k: RenderKit): string {
  const { charts, chartId, M, has, col, chCard } = k;
  const ids = (w.metrics ?? []).filter((id) => has(id));
  if (!ids.length) return "";
  const id = chartId();
  charts.push({ id, kind: "bar", labels: ids.map((mid) => M[mid].label), data: ids.map((mid) => M[mid].value), colors: ids.map((mid, i) => (M[mid].value! < 0 ? "#e24b4a" : col(i))) });
  return chCard(id, w.title ?? "Comparaison");
}

function donut(w: Widget, k: RenderKit): string {
  const { charts, chartId, M, has, col } = k;
  const ids = (w.metrics ?? []).filter((id) => has(id) && (M[id].value ?? 0) > 0);
  if (ids.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "pie", items: ids.map((mid, i) => ({ name: M[mid].label, value: M[mid].value, color: col(i) })) });
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? "Répartition")}</div><div class="echart" id="${id}"></div></div>`;
}

function map(w: Widget, k: RenderKit): string {
  const { ctx, primary, charts, chartId } = k;
  const bk = w.breakdown ? ctx.breakdowns?.[w.breakdown] : undefined;
  if (!bk || !bk.rows?.length) return "";
  const id = chartId();
  // Codes pays agrégés (RE + FR → France). Couleur sur la RACINE de la valeur : le pays n°1 n'écrase
  // pas les autres (sinon tout sauf lui paraît gris) ; le tooltip garde la valeur réelle.
  const agg = new Map<string, number>();
  for (const r of bk.rows) { const n = toEN(r.label); agg.set(n, (agg.get(n) ?? 0) + r.value); }
  const items = [...agg].map(([name, v]) => ({ name, value: Math.sqrt(Math.max(0, v)), raw: v }));
  const EU = /^(France|Belgium|Switzerland|Luxembourg|Germany|Spain|Italy|Portugal|Netherlands|United Kingdom|Ireland|Austria|Sweden|Denmark|Norway|Finland|Poland|Czech Rep\.|Greece|Romania|Hungary)$/;
  const tot = [...agg.values()].reduce((s, v) => s + v, 0) || 1;
  const euShare = [...agg].filter(([n]) => EU.test(n)).reduce((s, [, v]) => s + v, 0) / tot;
  charts.push({ id, kind: "map", items, color: primary, min: Math.min(...items.map((x) => x.value)), max: Math.max(...items.map((x) => x.value)) || 1, europe: euShare >= 0.7 });
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? bk.label)}</div><div class="echart echart-map" id="${id}"></div></div>`;
}

function calendar(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId } = k;
  const bk = w.breakdown ? ctx.breakdowns?.[w.breakdown] : undefined;
  if (!bk || !bk.rows.length) return "";
  const data = bk.rows.filter((r) => /^\d{4}-\d{2}-\d{2}/.test(r.label)).map((r) => [r.label.slice(0, 10), r.value]);
  if (!data.length) return "";
  const id = chartId();
  const max = Math.max(...data.map((d) => Math.abs(d[1] as number))) || 1;
  charts.push({ id, kind: "calendar", data, max, range: ctx.period.slice(0, 7) });
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? bk.label)}</div><div class="echart echart-cal" id="${id}"></div></div>`;
}

function histogram(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, col, chCard } = k;
  const bk = w.breakdown ? ctx.breakdowns?.[w.breakdown] : undefined;
  const vals = bk ? bk.rows.map((r) => r.value).filter((v) => isFinite(v)) : [];
  if (vals.length < 5) return "";
  const mn = Math.min(...vals), mx = Math.max(...vals);
  if (mx <= mn) return "";
  const nb = Math.min(10, Math.max(5, Math.round(Math.sqrt(vals.length))));
  const wd = (mx - mn) / nb; const counts = new Array(nb).fill(0);
  vals.forEach((v) => { let b = Math.floor((v - mn) / wd); if (b >= nb) b = nb - 1; if (b < 0) b = 0; counts[b]++; });
  const unit = bk!.rows[0]?.unit ?? "";
  const labels = counts.map((_, i) => fmt(Math.round(mn + i * wd), unit, ctx.currency));
  const id = chartId();
  charts.push({ id, kind: "bar", labels, data: counts, colors: counts.map(() => col(0)) });
  return chCard(id, w.title ?? `Distribution — ${bk!.label}`);
}

function ranking(w: Widget, k: RenderKit): string {
  const { ctx, th, col, repRows, repLabel } = k;
  const rows = repRows(w).slice(0, 8);
  if (rows.length < 2) return "";
  const max = Math.max(...rows.map((r) => Math.abs(r.value))) || 1;
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  return `<div class="card"><div class="card-t">${esc(repLabel(w, "Classement"))}</div><div class="rank">${rows.map((r, i) => {
    const pct = Math.max(4, Math.round((Math.abs(r.value) / max) * 100));
    const share = Math.round((r.value / total) * 1000) / 10;
    return `<div class="rk-row"><div class="rk-l" title="${esc(r.label)}">${esc(r.label)}</div><div class="rk-track"><div class="rk-bar" style="width:${pct}%;background:${th.report ? (i === 0 ? th.ink : `${th.ink}99`) : col(i)}"></div></div><div class="rk-v">${esc(fmt(r.value, r.unit ?? "", ctx.currency))} <span class="rk-s">${share}%</span></div></div>`;
  }).join("")}</div></div>`;
}

function treemap(w: Widget, k: RenderKit): string {
  const { charts, chartId, col, chCard, repRows, repLabel } = k;
  const rows = repRows(w, { positive: true }).slice(0, 12);
  if (rows.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "treemap", items: rows.map((r, i) => ({ name: r.label, value: Math.abs(r.value), color: col(i) })) });
  return chCard(id, repLabel(w, "Répartition"));
}

function rose(w: Widget, k: RenderKit): string {
  const { charts, chartId, col, chCard, repRows, repLabel } = k;
  const rows = repRows(w, { positive: true }).slice(0, 10);
  if (rows.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "rose", items: rows.map((r, i) => ({ name: r.label, value: r.value, color: col(i) })) });
  return chCard(id, repLabel(w, "Répartition"));
}

function polar(w: Widget, k: RenderKit): string {
  const { charts, chartId, col, chCard, repRows, repLabel } = k;
  const rows = repRows(w).slice(0, 8);
  if (rows.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "polarbar", labels: rows.map((r) => r.label), data: rows.map((r) => Math.abs(r.value)), colors: rows.map((_, i) => col(i)), max: (Math.max(...rows.map((r) => Math.abs(r.value))) || 1) * 1.1 });
  return chCard(id, repLabel(w, "Classement"));
}

function sunburst(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, col, chCard } = k;
  const bk = w.breakdown ? ctx.breakdowns?.[w.breakdown] : undefined;
  if (!bk || bk.rows.length < 2) return "";
  const sep = /\s*[\/–→>·]\s*|\s-\s/;
  let data: any[];
  if (bk.rows.some((r) => sep.test(r.label))) {
    const groups: Record<string, { name: string; children: any[]; value: number }> = {};
    bk.rows.forEach((r) => { const parts = r.label.split(sep); const p = (parts[0] || "Autre").trim(); const child = (parts.slice(1).join(" ").trim()) || r.label; if (!groups[p]) groups[p] = { name: p, children: [], value: 0 }; groups[p].children.push({ name: child, value: Math.abs(r.value) }); groups[p].value += Math.abs(r.value); });
    data = Object.values(groups).map((g, i) => ({ name: g.name, itemStyle: { color: col(i) }, children: g.children }));
  } else {
    data = bk.rows.slice(0, 12).map((r, i) => ({ name: r.label, value: Math.abs(r.value), itemStyle: { color: col(i) } }));
  }
  const id = chartId();
  charts.push({ id, kind: "sunburst", data });
  return chCard(id, w.title ?? bk.label);
}

function pictorial(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, col, chCard, repRows, repLabel } = k;
  const rows = repRows(w).slice(0, 7);
  if (rows.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "pictorial", labels: rows.map((r) => r.label), data: rows.map((r) => Math.abs(r.value)), colors: rows.map((_, i) => col(i)), max: (Math.max(...rows.map((r) => Math.abs(r.value))) || 1) * 1.15, fmts: rows.map((r) => fmt(r.value, r.unit ?? "", ctx.currency)) });
  return chCard(id, repLabel(w, "Comparaison"));
}

function lollipop(w: Widget, k: RenderKit): string {
  const { ctx, charts, chartId, col, chCard, repRows, repLabel } = k;
  const rows = repRows(w).slice(0, 8);
  if (rows.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "lollipop", labels: rows.map((r) => r.label), data: rows.map((r) => Math.abs(r.value)), colors: rows.map((_, i) => col(i)), max: (Math.max(...rows.map((r) => Math.abs(r.value))) || 1) * 1.15, fmts: rows.map((r) => fmt(r.value, r.unit ?? "", ctx.currency)) });
  return chCard(id, repLabel(w, "Classement"));
}

function share(w: Widget, k: RenderKit): string {
  const { ctx, col, repRows, repLabel } = k;
  const rows = shareRows(repRows(w, { positive: true }).filter((r) => r.value > 0));
  if (rows.length < 2) return "";
  const total = rows.reduce((s, r) => s + r.value, 0) || 1;
  const seg = rows.map((r, i) => `<div class="sh-seg" style="width:${((r.value / total) * 100).toFixed(2)}%;background:${col(i)}" title="${esc(r.label)} : ${esc(fmtPlain(r.value, r.unit ?? "", ctx.currency))}"></div>`).join("");
  const leg = rows.map((r, i) => `<div class="sh-li"><span class="sh-dot" style="background:${col(i)}"></span>${esc(r.label)} <b>${((r.value / total) * 100).toFixed(1)}%</b></div>`).join("");
  return `<div class="card"><div class="card-t">${esc(repLabel(w, "Répartition"))}</div><div class="sh-bar">${seg}</div><div class="sh-leg">${leg}</div></div>`;
}

function funnel(w: Widget, k: RenderKit): string {
  const { ctx, th, charts, chartId, M, has, col, chCard } = k;
  const ids = (w.metrics ?? []).filter(has);
  if (ids.length < 2) return "";
  const top = M[ids[0]].value || 1;
  const items = ids.map((id, i) => {
    const m = M[id]; const val = m.value ?? 0;
    const prev = i > 0 ? (M[ids[i - 1]].value ?? 0) : 0;
    const conv = i > 0 && prev > 0 ? Math.round((val / prev) * 1000) / 10 : null;
    return { name: m.label, value: val, color: th.report ? [th.ink, `${th.ink}B3`, `${th.ink}66`, `${th.ink}40`][i] ?? `${th.ink}33` : col(i), real: fmt(val, m.unit, ctx.currency), pct: Math.round((val / top) * 1000) / 10, conv };
  });
  const id = chartId();
  charts.push({ id, kind: "funnel", items });
  return chCard(id, w.title ?? "Entonnoir de conversion");
}

function matrixTable(w: Widget, k: RenderKit): string {
  const { ctx, th, primary } = k;
  // Tableau MULTI-COLONNES trié (perf par canal/produit) : une ligne = un canal, N colonnes chiffrées.
  // Rendu dans le corps HTML (via fmt → jetons [[CV:]]) → la bascule FX s'applique aux montants.
  const bk = w.breakdown ? ctx.breakdowns?.[w.breakdown] : undefined;
  if (!bk || !bk.rows?.length || !bk.columns?.length) return "";
  const cols = bk.columns;
  const val = (r: BreakdownRow, key: string): number | undefined =>
    r.values?.[key] ?? (key === (cols.find((c) => c.sort)?.key) ? r.value : undefined);
  const sortCol = (w.sort_by && cols.find((c) => c.key === w.sort_by)) || cols.find((c) => c.sort) || cols.find((c) => c.emphasis) || cols[0];
  const dir = w.sort_dir ?? "desc";
  const rows = [...bk.rows].sort((a, b) => {
    const av = val(a, sortCol.key), bv = val(b, sortCol.key);
    const an = av == null ? -Infinity : av, bn = bv == null ? -Infinity : bv;
    return dir === "asc" ? an - bn : bn - an;
  });
  const empCol = cols.find((c) => c.emphasis);
  const empMax = empCol ? (Math.max(...rows.map((r) => Math.abs(val(r, empCol.key) ?? 0))) || 1) : 1;
  const hiVals = rows.map((r) => val(r, sortCol.key) ?? 0);
  const best = Math.max(...hiVals), worst = Math.min(...hiVals);
  const wantBest = w.highlight === "best" || w.highlight === "both";
  const wantWorst = w.highlight === "worst" || w.highlight === "both";
  const unitCur = (u?: string) => (u === "CUR" ? ctx.currency : (u ?? ""));
  const cell = (r: BreakdownRow, c: BreakdownColumn) => {
    const v = val(r, c.key);
    const inner = v == null ? "–" : fmt(v, unitCur(c.unit), ctx.currency);
    const negCss = (typeof v === "number" && v < 0) ? "color:#dc2626;font-weight:600;" : ""; // valeur négative (perte) → rouge
    if (empCol && c.key === empCol.key) {
      const pct = Math.max(3, Math.round((Math.abs(v ?? 0) / empMax) * 100));
      return `<td class="num" style="position:relative"><div style="position:absolute;left:0;top:2px;bottom:2px;width:${pct}%;background:${primary}22;border-radius:3px;z-index:0"></div><span style="position:relative;z-index:1;${negCss}">${esc(inner)}</span></td>`;
    }
    return `<td class="num" style="${negCss}">${esc(inner)}</td>`;
  };
  const head = `<thead><tr><th></th>${cols.map((c) => `<th class="num">${esc(c.label)}</th>`).join("")}</tr></thead>`;
  const body = rows.map((sv) => {
    const s = val(sv, sortCol.key) ?? 0;
    const bg = wantBest && s === best ? "background:#10b9811f" : wantWorst && s === worst ? "background:#ef44441f" : "";
    return `<tr${bg ? ` style="${bg}"` : ""}><td>${esc(sv.label)}</td>${cols.map((c) => cell(sv, c)).join("")}</tr>`;
  }).join("");
  let totalRow = "";
  if ((w.total_row ?? bk.total_row) && rows.length) {
    const additive = (c: BreakdownColumn) => (c.unit === "CUR" || c.unit === "" || c.unit == null) && c.key !== "aov"; // pas de somme pour %/x/j ni pour une moyenne (AOV)
    const tot = (c: BreakdownColumn) => {
      if (!additive(c)) return `<td class="num"></td>`;
      const s = rows.reduce((acc, r) => acc + (val(r, c.key) ?? 0), 0);
      return `<td class="num">${esc(fmt(s, unitCur(c.unit), ctx.currency))}</td>`;
    };
    totalRow = `<tr class="tot"><td>Total</td>${cols.map(tot).join("")}</tr>`;
  }
  return `<div class="card"><div class="card-t">${esc(w.title ?? bk.label)}</div><div style="overflow-x:auto"><table class="tbl">${head}<tbody>${body}${totalRow}</tbody></table></div></div>`;
}

function scatter(w: Widget, k: RenderKit): string {
  const { ctx, th, accent } = k;
  // Nuage de points : X = volume (CA), Y = marge % → repère les gros volumes à FAIBLE marge.
  // Lit un breakdown À COLONNES (channel_performance / category_performance…). SVG (corps HTML).
  const bk = w.breakdown ? ctx.breakdowns?.[w.breakdown] : undefined;
  if (!bk || !bk.rows?.length || !bk.columns?.length) return "";
  const cols = bk.columns;
  const uc = (u?: string) => (u === "CUR" ? ctx.currency : (u ?? ""));
  const xCol = cols.find((c) => c.emphasis) || cols.find((c) => c.unit === "CUR") || cols[0];
  const yCol = cols.find((c) => c.unit === "%");
  if (!xCol || !yCol) return "";
  const pts = bk.rows.map((r) => ({ label: r.label, x: r.values?.[xCol.key], y: r.values?.[yCol.key] }))
    .filter((p) => typeof p.x === "number" && typeof p.y === "number") as { label: string; x: number; y: number }[];
  if (pts.length < 2) return "";
  const W = 320, H = 190, pl = 6, pr = 6, ptp = 8, pb = 16;
  const maxX = Math.max(...pts.map((p) => p.x)) || 1;
  const ys = pts.map((p) => p.y); const maxY = Math.max(...ys, 0), minY = Math.min(...ys, 0);
  const sx = (v: number) => pl + (v / maxX) * (W - pl - pr);
  const sy = (v: number) => (H - pb) - ((v - minY) / ((maxY - minY) || 1)) * (H - pb - ptp);
  const zeroY = minY < 0 ? sy(0) : null;
  const circles = pts.map((p) => {
    const rr = 3 + (p.x / maxX) * 5;
    const c = p.y < 0 ? "#dc2626" : accent;
    return `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="${rr.toFixed(1)}" fill="${c}" fill-opacity="0.65" stroke="${c}" stroke-width="1"><title>${esc(p.label)} — ${esc(fmtPlain(p.x, uc(xCol.unit), ctx.currency))} · ${esc(fmtPlain(p.y, "%"))}</title></circle>`;
  }).join("");
  const worst = pts.reduce((a, b) => (b.y < a.y ? b : a));
  const big = pts.reduce((a, b) => (b.x > a.x ? b : a));
  const lab = (p: { label: string; x: number; y: number }, color: string) =>
    `<text x="${Math.min(sx(p.x) + 6, W - 40).toFixed(1)}" y="${(sy(p.y) + 3).toFixed(1)}" font-size="8" fill="${color}">${esc(p.label.slice(0, 20))}</text>`;
  const svg = `<svg viewBox="0 0 ${W} ${H}" class="w-full" style="display:block">`
    + (zeroY != null ? `<line x1="${pl}" y1="${zeroY.toFixed(1)}" x2="${W - pr}" y2="${zeroY.toFixed(1)}" stroke="#dc2626" stroke-dasharray="3 3" stroke-width="1"/>` : "")
    + circles + lab(worst, "#dc2626") + (big !== worst ? lab(big, safeColor(accent, "#ec4899")) : "") + `</svg>`;
  return `<div class="card"><div class="card-t">${esc(w.title ?? bk.label)}</div>${svg}<div style="font-size:10px;color:${th.muted};margin-top:4px">Horizontal : ${esc(xCol.label)} · Vertical : ${esc(yCol.label)} · taille ∝ ${esc(xCol.label)}</div></div>`;
}

export const SPLIT_BLOCKS: Record<string, Block> = {
  bar, donut, map, calendar, histogram, ranking, treemap, rose, polar, sunburst, pictorial, lollipop, share, funnel, matrix_table: matrixTable, scatter,
};
