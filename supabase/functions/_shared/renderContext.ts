// KIT D'UN RENDU : ce que tous les blocs partagent pour un rapport — thème résolu (couleurs sûres), liste des
// graphiques et leur numérotation (ch0, ch1… dans l'ordre des blocs), accès aux chiffres, marque de fiabilité,
// détail au clic, tuiles de chiffres. Code déplacé tel quel depuis renderDashboard (dashboardRender.ts).

import { contrast, iconFor, iconSvg, resolveTheme } from "./dashboardTheme.ts";
import { assess } from "./benchmarks.ts";
import { FRAGILE_TAGS, rangeText, type FragileFigure } from "./reliability.ts";
import { FALLBACK_PAL, changeHtml, esc, fmt, fmtPlain, safeColor, safeFontFamily, vSize } from "./renderKit.ts";
import type { DashPlan, RenderCtx, Widget } from "./renderTypes.ts";

export function makeKit(ctx: RenderCtx, plan: DashPlan) {
  const th = resolveTheme(ctx.brand, ctx.theme ?? plan.theme ?? {});
  const primary = safeColor(th.primary, "#4f46e5");
  const accent = safeColor(th.accent, "#ec4899");
  const palette = (Array.isArray(th.palette) && th.palette.length ? th.palette : FALLBACK_PAL).map((c, i) => safeColor(c, FALLBACK_PAL[i % FALLBACK_PAL.length]));
  const font = safeFontFamily(th.font);
  const headFont = safeFontFamily(th.headingFont);
  const GOOD = safeColor(th.good, "#16a34a"), BAD = safeColor(th.bad, "#e24b4a");
  const SUBTOT = th.report ? `${th.ink}8C` : accent; // sous-totaux d'une cascade : encre adoucie
  const charts: any[] = [];
  let cid = 0;
  const M = ctx.metrics;
  const has = (id: string) => M[id] && M[id].value != null;
  // FIABILITÉ : un montant estimé, déclaré ou sans pièce porte une marque à côté de son libellé (raison au survol).
  const fragile = new Map((ctx.reliability?.figures ?? []).map((f) => [f.id, f]));
  const rangeOf = (f: FragileFigure): string => rangeText(f, (n) => fmtPlain(n, f.unit, ctx.currency));
  const fra = (id?: string): string => { const f = id ? fragile.get(id) : undefined; return f ? ` <span class="fra" title="${esc(f.why + (f.range ? `. ${rangeOf(f)}` : ""))}">${esc(FRAGILE_TAGS[f.proof])}</span>` : ""; };
  const col = (i: number) => palette[i % palette.length];
  // Couleur qui se DISTINGUE d'une autre (ex. courbe sur des barres) : accent si assez contrasté, sinon palette.
  const distinctFrom = (c: string) => contrast(accent, c) >= 2 ? accent : (palette.find((x) => contrast(x, c) >= 2) ?? "#C2410C");
  const chCard = (id: string, title: string, cls = "echart") => `<div class="card chartcard"><div class="card-t">${esc(title)}</div><div class="${cls}" id="${id}"></div></div>`;
  const hist = (id: string) => ctx.history.series[id]; // série temporelle d'une métrique (ou undefined)
  const lab = (id: string) => ctx.history.labels[id] ?? M[id]?.label ?? id;
  const hasTarget = (id: string) => has(id) && ctx.targets?.[id] != null && isFinite(ctx.targets[id]) && (ctx.targets[id] as number) > 0;
  // "Répartition" : lignes depuis un breakdown nommé OU directement depuis une liste de métriques (w.metrics).
  const repRows = (w: Widget, opts?: { positive?: boolean }): { label: string; value: number; unit?: string }[] => {
    if (w.breakdown && ctx.breakdowns?.[w.breakdown]?.rows?.length) return ctx.breakdowns[w.breakdown].rows;
    let rows = (w.metrics ?? []).filter(has).map((id) => ({ label: M[id].label, value: M[id].value as number, unit: M[id].unit }));
    if (opts?.positive) rows = rows.filter((r) => r.value > 0);
    return rows;
  };
  const repLabel = (w: Widget, def: string) => (w.breakdown ? ctx.breakdowns?.[w.breakdown]?.label : undefined) ?? w.title ?? def;

  // Drill-down : pour un KPI donné, quels breakdowns du client sont pertinents (triés par affinité).
  // Générique (aucune hypothèse client) : score par mots-clés id-métrique ↔ clé-breakdown.
  const bkAll = Object.keys(ctx.breakdowns ?? {});
  const drillKeys = (id: string): string[] => {
    if (!bkAll.length) return [];
    const k = id.toLowerCase();
    const money = /\bca\b|sale|revenue|resultat|marge|ebitda|aov|ads|cash|gross|honorair/.test(k);
    const traffic = /session|visit|conversion|cart|traffic|panier/.test(k);
    const orders = /order|commande|units|article/.test(k);
    const score = (key: string) => {
      const kk = key.toLowerCase(); let s = 0;
      if (/daily|jour|day|date/.test(kk)) s += 2;                       // le détail temporel est presque toujours utile
      if (traffic && /session|visit|traffic/.test(kk)) s += 4;
      if (money && /sale|ca|revenue|encaiss|amount|montant/.test(kk)) s += 3;
      if ((money || orders) && /product|produit|item|sku/.test(kk)) s += 3;
      if (/country|pays|geo|region|ville|city/.test(kk)) s += (money || traffic ? 2 : 1);
      return s;
    };
    return bkAll.slice().sort((a, b) => score(b) - score(a));
  };

  // Tuile « rapport » : hauteur fixe, grand chiffre (police des titres), variation + verdict sur une ligne,
  // mini-courbe fine en pied (couleur d'encre, pas d'aplat) — lisible d'un coup d'œil, identique partout.
  const reportTile = (id: string): string => {
    const m = M[id];
    const dCls = drillKeys(id).length ? " kpi-drill" : "";
    const dAttr = dCls ? ` data-drill="${esc(id)}" role="button" tabindex="0"` : "";
    let spHtml = "";
    if (ctx.history.series[id] && ctx.history.months.length > 2) { const spId = `ch${cid++}`; charts.push({ id: spId, kind: "spark", color: th.ink, data: ctx.history.series[id] }); spHtml = `<div class="rk-spark echart" id="${spId}"></div>`; }
    let vb = assess(id, m.value, ctx.activity, ctx.benchmarks);
    if (id === "mer" && has("breakeven_roas")) {
      const head = M.ads_headroom?.value, v = head != null ? assess("ads_headroom", head, ctx.activity, ctx.benchmarks) : null;
      vb = { level: v?.level ?? "warn", note: `point mort ${fmtPlain(M.breakeven_roas.value, "x")}${head != null ? ` · sécurité ${head >= 0 ? "+" : ""}${Math.round(head)} %` : ""}` };
    }
    // Restaurant : la fréquentation se juge contre le point mort de l'établissement, jamais contre une norme.
    if (id === "covers_per_day" && has("breakeven_covers_day")) {
      const sm = M.safety_margin?.value, v = sm != null ? assess("safety_margin", sm, ctx.activity, ctx.benchmarks) : null;
      vb = { level: v?.level ?? ((m.value as number) >= (M.breakeven_covers_day.value as number) ? "warn" : "bad"),
        note: `point mort ${Math.ceil(M.breakeven_covers_day.value as number)} couverts/j${sm != null ? ` · sécurité ${sm >= 0 ? "+" : ""}${Math.round(sm)} %` : ""}` };
    }
    if (id === "cash_end" && ctx.cashForecast?.low) {
      const f = ctx.cashForecast, d = f.low.date;
      vb = { level: f.below_zero ? "bad" : f.low.balance < f.start.balance * 0.5 ? "warn" : "good", note: `point bas ${fmtPlain(f.low.balance, ctx.currency, ctx.currency)} le ${d.slice(8, 10)}/${d.slice(5, 7)}` };
    }
    return `<div class="rkpi${dCls}"${dAttr}><div class="rkpi-l">${esc(m.label)}${fra(id)}</div><div class="rkpi-v${vSize(fmtPlain(m.value, m.unit, ctx.currency))}">${esc(fmt(m.value, m.unit, ctx.currency))}</div>` +
      `<div class="rkpi-f">${changeHtml(m.change_pct, id) || '<span class="chg flat">—</span>'}<span class="rkpi-vs">vs M-1</span></div>` +
      (vb ? `<div class="rkpi-b b-${vb.level}" title="${esc(vb.note)}">${esc(vb.note)}</div>` : "") + spHtml + `</div>`;
  };
  const kpiTile = (id: string, i: number): string => {
    if (th.report) return reportTile(id);
    const m = M[id]; const c = col(i);
    const dCls = drillKeys(id).length ? " kpi-drill" : "";                 // KPI cliquable si un détail existe
    const dAttr = dCls ? ` data-drill="${esc(id)}" role="button" tabindex="0"` : "";
    const sp = ctx.history.series[id] && ctx.history.months.length > 1;
    let spHtml = "";
    if (sp) { const spId = `ch${cid++}`; charts.push({ id: spId, kind: "spark", color: c, data: ctx.history.series[id] }); spHtml = `<div class="spark echart" id="${spId}"></div>`; }
    const foot = `<div class="kpi-foot">${changeHtml(m.change_pct, id) || '<span class="chg flat">—</span>'}${spHtml}</div>`;
    const vb = assess(id, m.value, ctx.activity, ctx.benchmarks); // verdict (repères secteur + surcharges client)
    const benchHtml = vb ? `<div class="kpi-bench b-${vb.level}">${esc(vb.note)}</div>` : "";
    const main = `<div class="kpi-main"><div class="kpi-l" data-l="${esc(m.label)}">${esc(m.label)}${fra(id)}</div><div class="kpi-v">${esc(fmt(m.value, m.unit, ctx.currency))}</div>${foot}${benchHtml}</div>`;
    if (th.kpi === "icon" || th.kpi === "glass") return `<div class="kpi k-icon${dCls}"${dAttr}><div class="kpi-ic" style="background:${c}1f;color:${c}">${iconSvg(iconFor(id, th.icons[id]), c)}</div>${main}</div>`;
    if (th.kpi === "gradient") return `<div class="kpi k-grad${dCls}" style="background:linear-gradient(135deg, ${c}14, transparent)"${dAttr}><div class="kpi-bar" style="background:${c}"></div>${main}</div>`;
    if (th.kpi === "plain") return `<div class="kpi k-plain${dCls}"${dAttr}>${main}</div>`;
    return `<div class="kpi k-accent${dCls}"${dAttr}><div class="kpi-bar" style="background:${c}"></div>${main}</div>`;
  };

  // PRÉVISIONNEL — tuile hors catalogue (écart, atterrissage, point bas), au gabarit des tuiles de chiffres.
  const fcTile = (label: string, value: string, plain: string, sub: string, level?: "good" | "bad" | null): string => th.report
    ? `<div class="rkpi"><div class="rkpi-l">${esc(label)}</div><div class="rkpi-v${vSize(plain)}">${esc(value)}</div>${sub ? `<div class="rkpi-b ${level ? `b-${level}` : "fc-sub"}">${esc(sub)}</div>` : ""}</div>`
    : `<div class="kpi k-plain"><div class="kpi-main"><div class="kpi-l">${esc(label)}</div><div class="kpi-v">${esc(value)}</div>${sub ? `<div class="kpi-bench ${level ? `b-${level}` : "fc-sub"}">${esc(sub)}</div>` : ""}</div></div>`;
  const fcSign = (x: number) => (x > 0 ? "+ " : x < 0 ? "− " : "");
  const chartId = () => `ch${cid++}`;
  return { ctx, th, primary, accent, palette, font, headFont, GOOD, BAD, SUBTOT, charts, chartId, M, has, rangeOf, fra, col, distinctFrom,
    chCard, hist, lab, hasTarget, repRows, repLabel, drillKeys, kpiTile, fcTile, fcSign };
}
export type RenderKit = ReturnType<typeof makeKit>;
/** Un bloc du rapport : widget du plan + kit du rendu → HTML ("" = rien à montrer). */
export type Block = (w: Widget, k: RenderKit) => string;
