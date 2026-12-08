// BLOCS DU RAPPORT — RÉSULTAT ET MARGE : cascade, pont d'écarts, compte de résultat, tableau, flux, variations vs M-1.
// Un bloc = une fonction (widget du plan, kit du rendu) → HTML ; "" quand ses chiffres manquent (le bloc ne s'affiche pas).
// Code déplacé tel quel depuis dashboardRender.ts (audit de production P9b, lot 5) : même HTML, mêmes graphiques, même ordre.

import { esc, fmt, changeHtml, LOWER_IS_BETTER } from "./renderKit.ts";
import type { Widget } from "./renderTypes.ts";
import type { Block, RenderKit } from "./renderContext.ts";

function waterfall(w: Widget, k: RenderKit): string {
  const { th, primary, GOOD, BAD, SUBTOT, charts, chartId, M, has, chCard } = k;
  // Cascade P&L lisible : on ANCRE les sous-totaux (CA, marge brute, EBITDA, résultat net) à leur vraie
  // valeur (barre 0→valeur) et, entre deux, une barre FLOTTANTE matérialise la variation (coût/charge).
  const ids = (w.metrics ?? []).filter(has);
  if (ids.length < 2) return "";
  const labels: string[] = []; const base: number[] = []; const delta: number[] = []; const colors: string[] = []; const real: number[] = [];
  const push = (l: string, b: number, d: number, c: string, r: number) => { labels.push(l); base.push(b); delta.push(d); colors.push(c); real.push(r); };
  // Doctrine : cascade CA → CM1 → CM2 → CM3 quand elle existe ; sinon l'ancienne chaîne P&L.
  const cmChain = ["ca", "cm1", "cm2", "cm3"].filter(has);
  // Chaîne demandée explicitement (ex. jusqu'à l'EBITDA) si elle ne contient que des paliers de la cascade.
  // Restaurant : CA → après matières → après personnel → avant loyer → résultat d'exploitation.
  const RESTO_CHAIN = ["ca", "marge_brute", "marge_personnel", "marge_avant_loyer", "ebitda"];
  const restoChain = ids.some((x) => x === "marge_personnel" || x === "marge_avant_loyer") && ids.every((x) => RESTO_CHAIN.includes(x));
  const asked = ids[0] === "ca" && ids.length >= 3 && (restoChain || ids.every((x) => ["ca", "cm1", "cm2", "cm3", "ebitda"].includes(x))) ? ids : null;
  const chain = asked ?? (cmChain.length >= 3 ? cmChain : ["ca", "marge_brute", "ebitda", "resultat_net"].filter(has));
  const dl: Record<string, string> = { "ca>marge_brute": M["cogs"]?.label ?? "Coût des ventes", "marge_brute>ebitda": M["total_opex"]?.label ?? "Charges", "ebitda>resultat_net": "Impôts & autres",
    "ca>cm1": "Coût des marchandises", "cm1>cm2": "Logistique & paiement", "cm2>cm3": "Publicité", "cm1>cm3": "Opérations & pub", "cm3>ebitda": "Charges fixes",
    ...(restoChain ? { "ca>marge_brute": "Matières", "marge_brute>marge_personnel": "Personnel", "marge_personnel>marge_avant_loyer": "Frais d'exploitation",
      "marge_avant_loyer>ebitda": "Loyer", "marge_personnel>ebitda": "Frais & loyer" } : {}) };
  if (ids[0] === "gross_sales" && ids.length >= 2) {
    // Du CA BRUT au CA NET : brut, puis chaque déduction (remises, retours) en barre flottante, puis le net.
    const SH: Record<string, string> = { gross_sales: "CA brut", discounts: "Remises", refunds: "Retours", ca: "CA net" };
    let run = M[ids[0]].value as number;
    push(SH[ids[0]], 0, run, primary, run);
    for (const mid of ids.slice(1, -1)) { const v = Math.abs(M[mid].value as number); run -= v; push(th.report ? (SH[mid] ?? M[mid].label) : M[mid].label, run, v, BAD, -v); }
    const last = ids[ids.length - 1], lv = M[last].value as number;
    if (Math.abs(run - lv) > Math.abs(lv) * 0.005) push("Autres écarts", Math.min(run, lv), Math.abs(run - lv), run > lv ? BAD : GOOD, lv - run);
    push(SH[last] ?? M[last].label, 0, lv, primary, lv);
  } else if (chain.length >= 2 && chain[0] === "ca") {
    for (let i = 0; i < chain.length; i++) {
      const v = M[chain[i]].value as number;
      if (i > 0) {
        const prevV = M[chain[i - 1]].value as number; const change = v - prevV;
        const label = dl[`${chain[i - 1]}>${chain[i]}`] ?? "Variation";
        if (change >= 0) push(label, prevV, change, GOOD, change);
        else push(label, v, -change, BAD, change);
      }
      const SHORT: Record<string, string> = { ca: "CA net", cm1: "CM1", cm2: "CM2", cm3: "CM3", marge_brute: "Marge brute", ebitda: "EBITDA", resultat_net: "Résultat net",
        ...(restoChain ? { marge_brute: "Après matières", marge_personnel: "Après personnel", marge_avant_loyer: "Avant loyer", ebitda: "Résultat" } : {}) };
      push(th.report ? (SHORT[chain[i]] ?? M[chain[i]].label) : M[chain[i]].label, 0, v, i === 0 || i === chain.length - 1 ? primary : SUBTOT, v);
    }
  } else {
    let prev = 0;
    ids.forEach((mid, i) => {
      const v = M[mid].value as number;
      if (i === 0) push(M[mid].label, 0, v, primary, v);
      else if (v >= prev) push(M[mid].label, prev, v - prev, "#16a34a", v);
      else push(M[mid].label, v, prev - v, "#e24b4a", v);
      prev = v;
    });
  }
  const id = chartId();
  charts.push({ id, kind: "waterfall", labels, base, delta, colors, real });
  return chCard(id, w.title ?? "Du chiffre d'affaires au résultat");
}

function bridge(w: Widget, k: RenderKit): string {
  const { ctx, th, primary, GOOD, BAD, charts, chartId, chCard } = k;
  // PONT D'ÉCARTS : marge de la base → effets (volume, panier, retours, marge produit, logistique,
  // paiement, pub) → marge du mois. Calcul déterministe (marginBridge) ; somme des effets = variation.
  const b = ctx.bridge;
  if (!b || !b.effects.length) return "";
  const lv = b.levelShort ?? b.level.toUpperCase();
  const labels: string[] = []; const base: number[] = []; const delta: number[] = []; const colors: string[] = []; const real: number[] = [];
  const push = (l: string, bs: number, d: number, c: string, r: number) => { labels.push(l); base.push(bs); delta.push(d); colors.push(c); real.push(r); };
  push(`${lv} ${b.base}`, Math.min(0, b.from), Math.abs(b.from), primary, b.from);
  let run = b.from;
  for (const e of [...b.effects].sort((x, y) => y.value - x.value)) {
    const next = run + e.value;
    const SH: Record<string, string> = { volume: "Volume", panier: "Panier", retours: "Retours", marge_produit: "Marge produit", logistique: "Logistique", paiement: "Paiement", pub: "Pub",
      couverts: "Couverts", ticket: "Ticket moyen", livraison: "Livraison", activite: "Activité", matieres: "Matières", personnel: "Personnel", exploitation: "Frais", loyer: "Loyer" };
    push(th.report ? (SH[e.key] ?? e.label) : e.label.replace(/ \(.*\)$/, ""), Math.min(run, next), Math.abs(e.value), e.value >= 0 ? GOOD : BAD, e.value);
    run = next;
  }
  push(`${lv} ce mois`, Math.min(0, b.to), Math.abs(b.to), primary, b.to);
  const id = chartId();
  charts.push({ id, kind: "waterfall", labels, base, delta, colors, real });
  return chCard(id, w.title ?? (b.levelLabel ? `Pourquoi ton ${b.levelLabel} a bougé (vs ${b.base})`.replace("ton marge", "ta marge") : `Pourquoi la marge a bougé (${lv}, vs ${b.base})`));
}

function pnl(w: Widget, k: RenderKit): string {
  const { ctx, th, M, has, fra, hist } = k;
  // COMPTE DE RÉSULTAT du mois, dans l'ordre de la cascade. Les charges sont affichées en négatif, les
  // sous-totaux en gras ; en regard : la part du CA, le mois précédent et l'écart (vert = bonne nouvelle).
  const ids = (w.metrics ?? []).filter(has);
  const totals = new Set(w.totals ?? []), details = new Set(w.details ?? []);
  if (ids.filter((x) => totals.has(x)).length < 2) return "";
  const caVal = has("ca") && (M.ca.value as number) !== 0 ? (M.ca.value as number) : null;
  const n = ctx.history.months.length;
  const prevOf = (x: string): number | null => { const v = n >= 2 ? hist(x)?.[n - 2] : null; return typeof v === "number" ? v : null; };
  const showPrev = ids.some((x) => prevOf(x) != null);
  const lastTotal = [...ids].reverse().find((x) => totals.has(x));
  const body = ids.map((x) => {
    const m = M[x]; const v = m.value as number; const tot = totals.has(x), det = details.has(x), charge = !tot && !det;
    const shown = (val: number) => fmt(charge ? -val : val, m.unit, ctx.currency);
    const pv = prevOf(x); const dlt = pv != null ? v - pv : null;
    const moved = dlt != null && Math.abs(dlt) >= 0.5;
    // Couleur : une charge qui baisse ou un palier qui monte = bonne nouvelle ; une ligne « dont » reste neutre.
    const tone = !moved || det ? "flat" : (charge ? dlt! < 0 : dlt! > 0) ? "up" : "down";
    const pct = caVal != null && !["%", "x", "j"].includes(m.unit) ? `${(Math.round((v / caVal) * 1000) / 10).toLocaleString("fr-FR")} %` : "";
    const prevCells = showPrev ? `<td class="num prev">${pv != null ? esc(shown(pv)) : ""}</td><td class="num">${moved ? `<span class="chg ${tone}">${dlt! > 0 ? "+" : "−"} ${esc(fmt(Math.abs(dlt!), m.unit, ctx.currency))}</span>` : dlt != null ? '<span class="chg flat">=</span>' : ""}</td>` : "";
    return `<tr class="${tot ? `tot${x === lastTotal ? " fin" : ""}` : det ? "det" : "chg-l"}"><td>${esc(m.label)}${fra(x)}</td><td class="num">${esc(shown(v))}</td><td class="num pct">${pct}</td>${prevCells}</tr>`;
  }).join("");
  const head = `<thead><tr><th>Poste</th><th class="num">${esc(n ? ctx.history.months[n - 1] : "Ce mois")}</th><th class="num">% du CA</th>${showPrev ? `<th class="num">${esc(ctx.history.months[n - 2])}</th><th class="num">Écart</th>` : ""}</tr></thead>`;
  return `<div class="card"><div class="card-t">${esc(w.title ?? "Compte de résultat")}</div><div class="pnl-w"><table class="pnl">${head}<tbody>${body}</tbody></table></div>${w.text ? `<div class="pnl-n">${esc(w.text)}</div>` : ""}</div>`;
}

function table(w: Widget, k: RenderKit): string {
  const { ctx, th, M, has, fra } = k;
  const rows = (w.rows ?? (w.metrics ?? []).filter(has).map((id) => ({ id, label: M[id].label, value: M[id].value, unit: M[id].unit, change_pct: M[id].change_pct, type: undefined }))) as (NonNullable<Widget["rows"]>[number] & { id?: string })[];
  if (!rows.length) return "";
  // Compte de résultat annoté : colonne « % du CA » quand un CA existe et que les montants sont monétaires.
  const caVal = has("ca") ? (M["ca"].value as number) : null;
  const isMoney = (r: { unit?: string }) => !["%", "x", "j", "pts"].includes(r.unit ?? "");
  const showPct = !!caVal && caVal !== 0 && rows.filter((r) => typeof r.value === "number" && isMoney(r)).length >= 2;
  const anyChg = rows.some((r) => r.change_pct != null);
  const head = `<thead><tr><th>Poste</th><th class="num">Montant</th>${showPct ? '<th class="num">% CA</th>' : ""}${anyChg ? '<th class="num">vs M-1</th>' : ""}</tr></thead>`;
  const body = rows.map((r) => {
    const pctCell = showPct ? `<td class="num pct">${typeof r.value === "number" && isMoney(r) ? `${Math.round((r.value / (caVal as number)) * 1000) / 10} %` : ""}</td>` : "";
    const chgCell = anyChg ? `<td class="num">${changeHtml(r.change_pct)}</td>` : "";
    return `<tr class="${r.type === "total" ? "tot" : ""}"><td>${esc(r.label)}${fra(r.id)}</td><td class="num">${esc(fmt(r.value as number, r.unit, ctx.currency))}</td>${pctCell}${chgCell}</tr>`;
  }).join("");
  return `<div class="card"><div class="card-t">${esc(w.title ?? "Détail")}</div><table class="tbl">${head}<tbody>${body}</tbody></table></div>`;
}

function flow(w: Widget, k: RenderKit): string {
  const { charts, chartId, M, has, col } = k;
  const v = (id: string) => (has(id) ? (M[id].value as number) : null);
  const ca = v("ca"), cogs = v("cogs"), marge = v("marge_brute"), opex = v("total_opex"), ebitda = v("ebitda");
  const nodes: { name: string; itemStyle?: { color: string } }[] = []; const links: { source: string; target: string; value: number }[] = [];
  const addN = (n: string) => { if (!nodes.find((x) => x.name === n)) nodes.push({ name: n }); };
  const link = (s: string, t: string, val: number | null) => { if (val && val > 0) { addN(s); addN(t); links.push({ source: s, target: t, value: Math.round(val) }); } };
  if (ca && marge != null) { link("Chiffre d'affaires", "Marge brute", marge); link("Chiffre d'affaires", "Coût des ventes", cogs); }
  if (marge && ebitda != null) { link("Marge brute", "EBITDA", ebitda); link("Marge brute", "Charges", opex); }
  if (links.length < 2) return "";
  nodes.forEach((n, i) => (n.itemStyle = { color: col(i) }));
  const id = chartId();
  charts.push({ id, kind: "sankey", nodes, links });
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? "Du chiffre d'affaires au résultat")}</div><div class="echart echart-map" id="${id}"></div></div>`;
}

function diverging(w: Widget, k: RenderKit): string {
  const { charts, chartId, M, has, chCard } = k;
  const ids = (w.metrics ?? []).filter((id) => has(id) && M[id].change_pct != null).slice(0, 10);
  if (ids.length < 2) return "";
  const id = chartId();
  // Couleur = bonne ou mauvaise nouvelle, pas le signe : une charge qui monte est en rouge.
  charts.push({ id, kind: "diverging", labels: ids.map((mid) => M[mid].label), data: ids.map((mid) => Math.round((M[mid].change_pct as number) * 10) / 10),
    good: ids.map((mid) => (LOWER_IS_BETTER.test(mid) ? (M[mid].change_pct as number) <= 0 : (M[mid].change_pct as number) >= 0)) });
  return chCard(id, w.title ?? "Variation vs M-1");
}

function comparison(w: Widget, k: RenderKit): string {
  const { primary, accent, charts, chartId, M, has, chCard } = k;
  const ids = (w.metrics ?? []).filter((id) => has(id) && M[id].change_pct != null && M[id].change_pct !== -100).slice(0, 6);
  if (!ids.length) return "";
  const id = chartId();
  charts.push({ id, kind: "group", labels: ids.map((mid) => M[mid].label), series: [
    { name: "M-1", color: accent, data: ids.map((mid) => Math.round((M[mid].value as number) / (1 + (M[mid].change_pct as number) / 100))) },
    { name: "Ce mois", color: primary, data: ids.map((mid) => M[mid].value) },
  ] });
  return chCard(id, w.title ?? "Ce mois vs M-1");
}

function slope(w: Widget, k: RenderKit): string {
  const { charts, chartId, M, has, col, chCard } = k;
  const ids = (w.metrics ?? []).filter((id) => has(id) && M[id].change_pct != null && M[id].change_pct !== -100);
  if (ids.length < 2) return "";
  const id = chartId();
  charts.push({ id, kind: "slope", labels: ["M-1", "Ce mois"], series: ids.slice(0, 6).map((mid, i) => ({ name: M[mid].label, color: col(i), data: [100, Math.round(100 * (1 + (M[mid].change_pct as number) / 100))] })) });
  return chCard(id, w.title ?? "Performance indexée (base 100 = M-1)");
}

export const RESULT_BLOCKS: Record<string, Block> = {
  waterfall, bridge, pnl, table, flow, diverging, comparison, slope,
};
