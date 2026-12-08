// MISE EN PAGE D'UNE PAGE DU RAPPORT : largeur de chaque bloc (pleine, large, partagée) et rangées équilibrées.
// Code déplacé tel quel depuis dashboardRender.ts.

// "full" = toujours pleine largeur (tableaux, bandeaux, tuiles) ; "wide" = graphique qui a besoin de place (2 par rangée
// au plus) ; les autres se partagent les rangées jusqu'à 3 de front sur grand écran (layoutCells).
// callout = bandeau d'analyse → TOUJOURS pleine largeur (bande fine sur toute la largeur, jamais un bloc 1/3 épais).
const fullTypes = new Set(["kpi_row", "map", "flow", "calendar", "matrix", "river", "table", "trend_grid", "sankey", "scorecard", "matrix_table", "callout", "points", "payment_levers", "pnl", "share", "forecast_kpis", "forecast_table", "forecast_plan", "cash_cover"]);
const wideTypes = new Set(["funnel", "waterfall", "combo", "stacked_area", "stacked", "comparison", "histogram", "scatter", "bridge", "cash_forecast", "scheduled", "forecast_chart", "forecast_cash"]);
export const cellCls = (t: string) => (fullTypes.has(t) ? "full" : wideTypes.has(t) ? "wide" : "half");

// Mise en page d'une page. Les cellules pleine largeur coupent la page en séries ; chaque série est répartie
// en rangées. Une cellule seule dans sa série prend toute la largeur. Sur grand écran une rangée compte
// 3 cellules au plus (2 dès qu'elle contient un graphique large : cascade, prévision, comparaison…), et les
// rangées sont équilibrées : 4 cellules → 2 + 2, jamais 3 + 1. Sur écran moyen la feuille de style range
// 2 cellules par rangée et étire celle qui reste seule.
export function rowSizes(run: string[]): number[] {
  const rows: number[] = [];
  for (let i = 0; i < run.length;) {
    let size = 1, wide = run[i] === "wide";
    while (i + size < run.length) {
      const w = wide || run[i + size] === "wide";
      if (size + 1 > (w ? 2 : 3)) break;
      wide = w; size++;
    }
    rows.push(size);
    i += size;
  }
  const last = rows.length - 1;
  if (last > 0 && rows[last] === 1 && rows[last - 1] === 3) { rows[last - 1] = 2; rows[last] = 2; }
  return rows;
}
// Largeur choisie à la main (mise en page du dossier), en sixièmes de la largeur : les blocs qui se suivent
// remplissent une rangée tant qu'ils y tiennent, dans l'ordre ; une rangée incomplète garde sa place vide
// (un bloc « la moitié » seul reste à la moitié). Sous 600 px (téléphone), chaque bloc reprend toute la largeur ;
// au-dessus (aperçu du cockpit, tablette), la ligne est gardée.
export const WIDTH_SIXTHS: Record<string, number> = { half: 3, third: 2, two_thirds: 4 };
export function layoutCells(cells: { html: string; cls: string; width?: string }[]): string {
  const out: string[] = [];
  let run: { html: string; cls: string }[] = [];
  let row: { html: string; w: number }[] = [];
  const flush = () => {
    let i = 0;
    for (const size of rowSizes(run.map((c) => c.cls))) for (let k = 0; k < size; k++) out.push(`<div class="cell r${size}">${run[i++].html}</div>`);
    run = [];
  };
  const close = () => {
    if (!row.length) return;
    const used = row.reduce((n, c) => n + c.w, 0);
    out.push(`<div class="cell-row">${row.map((c) => `<div class="cell fx" style="flex:${c.w} 1 0">${c.html}</div>`).join("")}${used < 6 ? `<div class="cell-sp" style="flex:${6 - used} 1 0"></div>` : ""}</div>`);
    row = [];
  };
  for (const c of cells) {
    if (!c.html.trim()) continue;
    const w = c.width && Object.prototype.hasOwnProperty.call(WIDTH_SIXTHS, c.width) ? WIDTH_SIXTHS[c.width] : undefined;
    if (w) {
      flush();
      if (row.reduce((n, x) => n + x.w, 0) + w > 6) close();
      row.push({ html: c.html, w });
      continue;
    }
    close();
    if (c.cls === "full" || c.width === "full") { flush(); out.push(`<div class="cell full">${c.html}</div>`); }
    else run.push(c);
  }
  close();
  flush();
  return out.join("");
}
