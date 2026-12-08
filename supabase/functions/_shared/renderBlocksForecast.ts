// BLOCS DU RAPPORT — PRÉVISIONNEL DU DOSSIER (lit ctx.forecast ; vides sans prévisionnel).
// Un bloc = une fonction (widget du plan, kit du rendu) → HTML ; "" quand ses chiffres manquent (le bloc ne s'affiche pas).
// Code déplacé tel quel depuis dashboardRender.ts (audit de production P9b, lot 5) : même HTML, mêmes graphiques, même ordre.

import { monthShort, type FcRow } from "./forecast.ts";
import { esc, fmt, fmtPlain } from "./renderKit.ts";
import type { Widget } from "./renderTypes.ts";
import type { Block, RenderKit } from "./renderContext.ts";

function forecastKpis(w: Widget, k: RenderKit): string {
  const { ctx, fcTile, fcSign } = k;
  // PRÉVISIONNEL — où on en est face au plan : écarts du mois, cumul, atterrissage de l'exercice, point bas de trésorerie.
  const f = ctx.forecast;
  if (!f) return "";
  const cur = ctx.currency, m = (x: number | null) => fmt(x, cur, cur), mp = (x: number | null) => fmtPlain(x, cur, cur);
  const tiles: string[] = [];
  const gap = (label: string, r: FcRow | undefined, sub: string) => {
    if (!r || r.gap == null) return;
    tiles.push(fcTile(label, fcSign(r.gap) + m(Math.abs(r.gap)), fcSign(r.gap) + mp(Math.abs(r.gap)), sub, r.good == null ? null : r.good ? "good" : "bad"));
  };
  const vs = (r?: FcRow) => (r ? `prévu ${m(r.forecast)} · réalisé ${m(r.actual)}` : "");
  const mRow = (id: string) => f.month?.rows.find((r) => r.id === id), cRow = (id: string) => f.cumul?.rows.find((r) => r.id === id);
  gap("CA du mois : écart au prévu", mRow("ca"), vs(mRow("ca")));
  gap("Résultat du mois : écart au prévu", mRow(f.result_id), vs(mRow(f.result_id)));
  if (f.cumul) gap("Résultat cumulé : écart au prévu", cRow(f.result_id), `${f.cumul.n} mois : ${monthShort(f.cumul.from)} à ${monthShort(f.cumul.to)}`);
  if (f.landing) {
    const L = f.landing, real = L.actual_months > 0, span = `${f.labels[0]} à ${f.labels[f.labels.length - 1]}`;
    const land = (label: string, plan: string, x: { forecast: number; landing: number }) => {
      const d = x.landing - x.forecast;
      tiles.push(real
        ? fcTile(label, m(x.landing), mp(x.landing), `prévu ${m(x.forecast)} · ${d ? fcSign(d) + m(Math.abs(d)) : "au plan"}`, d ? (d > 0 ? "good" : "bad") : null)
        : fcTile(plan, m(x.forecast), mp(x.forecast), span, null));
    };
    land("Atterrissage du CA sur l'exercice", "CA prévu sur 12 mois", L.ca);
    land("Atterrissage du résultat sur l'exercice", "Résultat prévu sur 12 mois", L.result);
  }
  if (f.cash?.low) tiles.push(fcTile("Point bas de trésorerie projetée", m(f.cash.low.value), mp(f.cash.low.value), `fin ${monthShort(f.cash.low.period)}${f.cash.low.value < 0 ? " · passage sous zéro" : ""}`, f.cash.low.value < 0 ? "bad" : null));
  if (!tiles.length) return "";
  const shown = tiles.slice(0, 6);
  return `${w.title ? `<div class="kpis-t">${esc(w.title)}</div>` : ""}<div class="kpis k${shown.length}">${shown.join("")}</div>`;
}

function forecastChart(w: Widget, k: RenderKit): string {
  const { ctx, th, primary, charts, chartId, chCard } = k;
  // PRÉVU / RÉALISÉ mois par mois sur l'exercice, pour un poste (CA par défaut ; "result" = palier de résultat).
  const f = ctx.forecast;
  if (!f) return "";
  const key = w.metrics?.[0] ?? "ca", lid = key === "result" ? f.result_id : key;
  const fc = f.forecast[lid], ac = f.actual[lid];
  if (!fc?.some((x) => x != null)) return "";
  const series = [{ name: "Prévu", color: th.dark ? "#5b6178" : "#C9C5BD", data: fc }]; // le plan en retrait, le réalisé en avant
  if (ac?.some((x) => x != null)) series.push({ name: "Réalisé", color: primary, data: ac });
  const id = chartId();
  charts.push({ id, kind: "group", labels: f.labels, series });
  return chCard(id, w.title ?? `${f.lines.find((l) => l.id === lid)?.label ?? lid} : ${series.length > 1 ? "prévu et réalisé" : "prévu"}, mois par mois`);
}

function forecastTable(w: Widget, k: RenderKit): string {
  const { ctx, th, fcSign } = k;
  // PRÉVU / RÉALISÉ / ÉCART poste par poste : le mois du rapport, puis le cumul des mois à la fois prévus et réalisés.
  // Vert = bonne nouvelle (CA au-dessus du prévu, charge en dessous).
  const f = ctx.forecast;
  if (!f || (!f.month && !f.cumul)) return "";
  const cur = ctx.currency;
  const val = (x: number | null, kind: string) => (x == null ? "" : esc(fmt(x, kind === "driver" ? "" : cur, cur)));
  const gapHtml = (r: FcRow) => r.gap == null ? "" : r.gap === 0 ? '<span class="chg flat">=</span>'
    : `<span class="chg ${r.good == null ? "flat" : r.good ? "up" : "down"}">${fcSign(r.gap)}${val(Math.abs(r.gap), r.kind)}${r.gap_pct != null ? ` (${Math.abs(r.gap_pct).toLocaleString("fr-FR")} %)` : ""}</span>`;
  const cells = (r: FcRow | undefined) => r ? `<td class="num prev">${val(r.forecast, r.kind)}</td><td class="num">${val(r.actual, r.kind)}</td><td class="num">${gapHtml(r)}</td>` : "<td></td><td></td><td></td>";
  const body = f.lines.filter((l) => l.kind !== "cash_move").map((l) => {
    const a = f.month?.rows.find((r) => r.id === l.id), b = f.cumul?.rows.find((r) => r.id === l.id);
    if (!a && !b) return "";
    const cls = l.kind === "result" ? "tot fin" : l.kind === "revenue" ? "tot" : l.kind === "driver" ? "det" : "chg-l";
    return `<tr class="${cls}"><td>${esc(l.label)}</td>${f.month ? cells(a) : ""}${f.cumul ? cells(b) : ""}</tr>`;
  }).join("");
  const head = `<thead><tr><th>Poste</th>${f.month ? `<th class="num">Prévu ${esc(monthShort(f.month.period))}</th><th class="num">Réalisé</th><th class="num">Écart</th>` : ""}` +
    `${f.cumul ? `<th class="num">Prévu cumulé</th><th class="num">Réalisé cumulé</th><th class="num">Écart</th>` : ""}</tr></thead>`;
  const note = f.cumul ? `Cumul sur ${f.cumul.n} mois (${monthShort(f.cumul.from)} à ${monthShort(f.cumul.to)}) : les mois à la fois prévus et réalisés.` : "";
  return `<div class="card"><div class="card-t">${esc(w.title ?? "Réalisé face au prévisionnel, poste par poste")}</div><div class="pnl-w"><table class="pnl">${head}<tbody>${body}</tbody></table></div>${note || w.text ? `<div class="pnl-n">${esc([note, w.text].filter(Boolean).join(" "))}</div>` : ""}</div>`;
}

function forecastPlan(w: Widget, k: RenderKit): string {
  const { ctx, th } = k;
  // L'EXERCICE MOIS PAR MOIS : réalisé sur les mois clos (fond teinté), prévisionnel ensuite ; total = atterrissage.
  const f = ctx.forecast;
  if (!f) return "";
  const cur = ctx.currency;
  const real = f.months.map((_, i) => f.actual.ca?.[i] != null);
  const val = (x: number | null, kind: string) => (x == null ? "" : esc(fmt(x, kind === "driver" ? "" : cur, cur)));
  const line = (label: string, kind: string, cls: string, xs: (number | null)[], total: boolean) => {
    const t = xs.some((x) => x != null) ? xs.reduce((s: number, x) => s + (x ?? 0), 0) : null;
    return `<tr class="${cls}"><td>${esc(label)}</td>${xs.map((x, i) => `<td class="num${real[i] ? " real" : ""}">${val(x, kind)}</td>`).join("")}<td class="num sum">${total ? val(t, kind) : ""}</td></tr>`;
  };
  const body = f.lines.map((l) => line(l.label, l.kind, l.kind === "result" ? "tot fin" : l.kind === "revenue" ? "tot" : l.kind === "driver" || l.kind === "cash_move" ? "det" : "chg-l",
    f.months.map((_, i) => (real[i] && l.kind !== "cash_move" ? f.actual[l.id]?.[i] ?? null : f.forecast[l.id]?.[i] ?? null)), true)).join("") +
    (f.cash ? line("Trésorerie fin de mois", "cash", "tot", f.months.map((_, i) => f.cash!.actual[i] ?? f.cash!.projected[i] ?? null), false) : "");
  const head = `<thead><tr><th>Poste</th>${f.labels.map((l, i) => `<th class="num${real[i] ? " real" : ""}">${esc(l)}<span>${real[i] ? "réalisé" : "prévu"}</span></th>`).join("")}<th class="num">Total</th></tr></thead>`;
  return `<div class="card"><div class="card-t">${esc(w.title ?? "L'exercice mois par mois")}</div><div class="pnl-w"><table class="pnl fcplan">${head}<tbody>${body}</tbody></table></div>` +
    `<div class="pnl-n">Mois clos : chiffres réalisés. Mois suivants : prévisionnel. Le total donne l'atterrissage de l'exercice.${w.text ? ` ${esc(w.text)}` : ""}</div></div>`;
}

function forecastCash(w: Widget, k: RenderKit): string {
  const { ctx, primary, BAD, charts, chartId, distinctFrom } = k;
  // TRÉSORERIE DE L'EXERCICE : réalisée fin de mois, puis projetée (résultat prévu + autres mouvements saisis).
  const c = ctx.forecast?.cash;
  if (!c) return "";
  const low = c.low, under = !!low && low.value < 0;
  const series: { name: string; data: (number | null)[]; color: string; dash?: boolean }[] = [];
  if (c.actual.some((x) => x != null)) series.push({ name: "Réalisée", data: c.actual, color: primary });
  series.push({ name: "Projetée (prévisionnel)", data: c.projected, color: under ? BAD : distinctFrom(primary), dash: true });
  const id = chartId();
  charts.push({ id, kind: "line", labels: c.labels, series });
  const lowTxt = low ? `Point bas projeté : ${fmt(low.value, ctx.currency, ctx.currency)} fin ${monthShort(low.period)}${under ? " (passage sous zéro)" : ""}` : "";
  const evTxt = c.events?.length ? `Échéances notées comptées : ${c.events.slice(0, 5).map((o) => `${o.label} ${o.amount < 0 ? "−" : "+"}${fmt(Math.abs(o.amount), ctx.currency, ctx.currency)} (${monthShort(o.date)})`).join(", ")}${c.events.length > 5 ? ` et ${c.events.length - 5} autre(s)` : ""}.` : "";
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? "Trésorerie projetée sur l'exercice")}</div>` +
    `${lowTxt ? `<div class="co-t" style="margin:2px 0 6px;color:${under ? "#dc2626" : "inherit"}">${esc(lowTxt)}</div>` : ""}<div class="echart" id="${id}"></div>` +
    `<div style="font-size:11.5px;opacity:.7;margin-top:6px">Projection (hypothèse) : dernière trésorerie réalisée, à laquelle s'ajoutent chaque mois le résultat prévu, les autres mouvements saisis au prévisionnel et les échéances notées au dossier (loyer annuel, impôt, matériel…). Les décalages de paiement ne sont pas modélisés.${evTxt ? ` ${esc(evTxt)}` : ""}</div></div>`;
}

export const FORECAST_BLOCKS: Record<string, Block> = {
  forecast_kpis: forecastKpis, forecast_chart: forecastChart, forecast_table: forecastTable, forecast_plan: forecastPlan, forecast_cash: forecastCash,
};
