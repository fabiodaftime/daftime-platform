// BLOCS DU RAPPORT — TRÉSORERIE (« est-ce que je tiens ? ») : 13 semaines, échéances, couverture, argent avancé.
// Un bloc = une fonction (widget du plan, kit du rendu) → HTML ; "" quand ses chiffres manquent (le bloc ne s'affiche pas).
// Code déplacé tel quel depuis dashboardRender.ts (audit de production P9b, lot 5) : même HTML, mêmes graphiques, même ordre.

import { rhythmLabel } from "./cashEvents.ts";
import { esc, fmt, fmtPlain, upcomingNoted } from "./renderKit.ts";
import type { Widget } from "./renderTypes.ts";
import type { Block, RenderKit } from "./renderContext.ts";

function cashForecast(w: Widget, k: RenderKit): string {
  const { ctx, primary, GOOD, charts, chartId, distinctFrom } = k;
  // TRÉSORERIE À 13 SEMAINES : solde projeté fin de semaine + point bas daté. Tirée des relevés bancaires (rythme
  // constant) ou, sans relevés, estimée depuis la comptabilité — la source est toujours dite au lecteur.
  const f = ctx.cashForecast;
  if (!f || !f.weeks?.length) return "";
  const books = f.source === "books";
  const d = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const id = chartId();
  const series = [{ name: books ? "Trésorerie estimée" : f.plan || ctx.paymentLevers?.scenario ? "Au rythme actuel" : "Trésorerie projetée", data: [f.start.balance, ...f.weeks.map((x) => x.balance)], color: f.below_zero ? "#e24b4a" : primary }];
  if (f.plan?.weeks?.length) series.push({ name: `Selon ton ${f.plan.label}`, data: [f.start.balance, ...f.plan.weeks.map((x) => x.balance)], color: distinctFrom(primary) });
  const lvs = ctx.paymentLevers?.scenario;
  if (lvs?.weeks?.length === f.weeks.length) series.push({ name: "Avec 30 j de délai négociés", data: [f.start.balance, ...lvs.weeks.map((x) => x.balance)], color: GOOD });
  charts.push({ id, kind: "line", labels: [d(f.start.date), ...f.weeks.map((x) => d(x.week_start))], series });
  const m = (x: number) => fmt(x, ctx.currency, ctx.currency);
  const lowOf = (s: { low: { date: string; balance: number }; below_zero?: string }) => s.below_zero
    ? `passage sous zéro le ${d(s.below_zero)} · point bas ${m(s.low.balance)} le ${d(s.low.date)}` : `point bas ${m(s.low.balance)} le ${d(s.low.date)}`;
  const lowTxt = (f.plan ? `Au rythme actuel : ${lowOf(f)} — selon ton ${f.plan.label} : ${lowOf(f.plan)}` : lowOf(f).replace(/^./, (c) => c.toUpperCase()))
    + (lvs ? (lvs.low.date === f.start.date ? " — avec les délais négociés : plus de baisse sous le niveau actuel" : ` — avec les délais négociés : ${lowOf(lvs)}`) : "");
  const sgn = (x: number) => `${x < 0 ? "−" : "+"}${m(Math.abs(x))}`;
  const notedTxt = f.events?.length ? `Échéances notées à ton dossier, comptées à leur date : ${f.events.slice(0, 4).map((o) => `${o.label} ${sgn(o.amount)} le ${d(o.date)}`).join(", ")}${f.events.length > 4 ? ` et ${f.events.length - 4} autre(s)` : ""}.` : "";
  const notes = [f.hypotheses?.[0] ?? "", books ? f.hypotheses?.[1] ?? "" : "", notedTxt, ...(f.oneoffs?.length ? [`Sorties ponctuelles non reconduites : ${f.oneoffs.slice(0, 3).map((o) => `${o.counterparty} ${m(o.amount)}`).join(", ")}.`] : []),
    ...(f.neutralized ? [`Virements entre tes comptes neutralisés (${m(f.neutralized)}).`] : [])].filter(Boolean);
  return `<div class="card chartcard"><div class="card-t">${esc(w.title ?? (books ? "Trésorerie à 13 semaines (estimée depuis la comptabilité)" : "Trésorerie à 13 semaines"))}</div>` +
    `<div class="co-t" style="margin:2px 0 6px;color:${f.below_zero ? "#dc2626" : "inherit"}">${esc(lowTxt)}</div><div class="echart" id="${id}"></div>` +
    `<div style="font-size:11.5px;opacity:.7;margin-top:6px">${books ? "" : "Projection (hypothèse) : "}${esc(notes.join(" "))}</div></div>`;
}

function scheduled(w: Widget, k: RenderKit): string {
  const { ctx, th } = k;
  // ÉCHÉANCES À VENIR : ce qui tombe tous les mois (loyer, salaires, fournisseurs récurrents — repéré sur les
  // relevés, ou tiré de la comptabilité sans relevés) ET les échéances notées au dossier (loyer annuel, impôt,
  // matériel…), avec la PROCHAINE date de chacune — « anticiper les frais à venir ».
  const f = ctx.cashForecast;
  const noted = f?.events ?? [], later = f?.later ?? [];
  if (!f || (!f.scheduled?.length && !noted.length && !later.length)) return "";
  const m = (x: number) => esc(fmt(x, ctx.currency, ctx.currency));
  const start = f.start.date;
  const nextDate = (dom: number): string => {
    const [y, mo, d0] = [Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1, Number(start.slice(8, 10))];
    const last = (yy: number, mm: number) => new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    const inMonth = Math.min(dom, last(y, mo));
    const dt = inMonth > d0 ? new Date(Date.UTC(y, mo, inMonth)) : new Date(Date.UTC(y, mo + 1, Math.min(dom, last(y, mo + 1))));
    return dt.toISOString().slice(0, 10);
  };
  const tagOf = (o: { amount: number; every_months: number }) => `${o.every_months > 0 ? rhythmLabel(o.every_months).toLowerCase() : "ponctuel"}${o.amount > 0 ? ", entrée" : ""}`;
  const fixed = (f.scheduled ?? []).flatMap((x) => x.days.map((dom) => ({ cp: x.counterparty, amount: x.amount, date: nextDate(dom), tag: x.days.length > 1 ? `${x.days.length} fois par mois` : "" })));
  const up = upcomingNoted(noted, later);
  const rows = [...fixed, ...up.near.map((o) => ({ cp: o.label, amount: Math.abs(o.amount), date: o.date, tag: tagOf(o) }))]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : b.amount - a.amount));
  const recurring = (f.scheduled?.length ?? 0) + up.monthly.length;
  const monthly = (f.scheduled ?? []).reduce((s, x) => s + x.amount * x.days.length, 0) + up.monthly.reduce((s, o) => s + Math.abs(o.amount), 0);
  const d = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const dy = (iso: string) => `${d(iso)}/${iso.slice(2, 4)}`;
  const shown = rows.slice(0, 14);
  const tr = (date: string, cp: string, tag: string, amount: number) => `<tr><td>${date}</td><td>${esc(cp)}${tag ? ` <span style="opacity:.6">(${esc(tag)})</span>` : ""}</td><td class="num">${m(amount)}</td></tr>`;
  const books = f.source === "books";
  const foot = [
    f.scheduled?.length ? (books
      ? "Personnel et loyer : montants du prévisionnel du dossier ou, à défaut, de la moyenne des derniers mois (pas de relevés bancaires sur la période)."
      : "Échéances mensuelles repérées sur tes relevés : payées 1 à 3 fois par mois, au moins 2 des 3 derniers mois. Montant retenu : le plus élevé entre la médiane et le dernier mois (prudence).") : "",
    noted.length || later.length ? "Les échéances ponctuelles ou non mensuelles (loyer annuel, impôt, matériel…) sont celles notées à ton dossier." : "",
    rows.length > shown.length ? `${rows.length - shown.length} autre(s) échéance(s) non affichée(s).` : "",
  ].filter(Boolean).join(" ");
  return `<div class="card"><div class="card-t">${esc(w.title ?? (noted.length || later.length ? "Tes échéances à venir" : "Tes échéances fixes à venir"))}</div>` +
    `<table class="tbl"><thead><tr><th>Prochaine date</th><th>Échéance</th><th class="num">Montant</th></tr></thead><tbody>` +
    shown.map((r) => tr(d(r.date), r.cp, r.tag, r.amount)).join("") +
    (recurring ? `<tr class="tot"><td>Chaque mois</td><td>${recurring} échéance(s) récurrente(s)</td><td class="num">${m(monthly)}</td></tr>` : "") +
    (up.far.length ? `<tr><td colspan="3" style="padding-top:12px;font-size:11.5px;opacity:.7;text-transform:uppercase;letter-spacing:.04em">Au-delà de 13 semaines</td></tr>` +
      up.far.map((o) => tr(dy(o.date), o.label, tagOf(o), Math.abs(o.amount))).join("") : "") +
    `</tbody></table><div style="font-size:11.5px;opacity:.7;margin-top:8px">${foot}</div></div>`;
}

function cashCover(w: Widget, k: RenderKit): string {
  const { ctx, M, has, fcTile, fcSign } = k;
  // « EST-CE QUE JE TIENS ? » — la trésorerie de fin de mois face aux charges fixes à payer chaque mois, et l'écart
  // entre le résultat et ce qui est resté en caisse. Calculé sur les chiffres du mois, aucune norme.
  const cur = ctx.currency, m = (x: number) => fmt(x, cur, cur), mp = (x: number) => fmtPlain(x, cur, cur);
  const num = (id: string) => (has(id) ? (M[id].value as number) : null);
  const cash = num("cash_end"), fixed = num("fixed_costs"), res = num("ebitda"), varc = num("cash_variation");
  const tiles: string[] = [];
  if (cash != null && fixed != null && fixed > 0) {
    const months = cash / fixed, txt = `${(Math.round(months * 10) / 10).toLocaleString("fr-FR")} mois`;
    tiles.push(fcTile("Charges fixes à payer chaque mois", m(fixed), mp(fixed), "personnel, loyer, énergie et autres charges fixes"));
    tiles.push(fcTile("Ta trésorerie couvre", txt, txt, months < 1 ? "moins d'un mois de charges fixes d'avance" : "de charges fixes d'avance, sans aucune recette", months < 1 ? "bad" : null));
  }
  if (res != null && varc != null) {
    const d = varc - res;
    tiles.push(fcTile("Écart entre ton résultat et ta trésorerie", (d ? fcSign(d) : "") + m(Math.abs(d)), fcSign(d) + mp(Math.abs(d)), `résultat ${m(res)} · variation de trésorerie ${m(varc)}`));
  }
  if (tiles.length < 2) return "";
  return `<div class="kpis-t">${esc(w.title ?? "Ce que couvre ta trésorerie")}</div><div class="kpis k${tiles.length}">${tiles.join("")}</div>` +
    (res != null && varc != null ? `<div class="pnl-n">L'écart entre le résultat et la trésorerie vient des paiements décalés (fournisseurs, plateformes, terminal de paiement), des stocks, des investissements, des remboursements d'emprunt et des impôts.</div>` : "");
}

function paymentLevers(w: Widget, k: RenderKit): string {
  const { ctx, th } = k;
  // ARGENT AVANCÉ CHAQUE MOIS + LEVIERS DE DÉCALAGE : fait (montants payés dans le mois) / hypothèse (gain à +30 j).
  const L = ctx.paymentLevers;
  if (!L?.items?.length) return "";
  const m = (x: number) => esc(fmt(x, ctx.currency, ctx.currency));
  const body = L.items.map((i) => `<tr><td>${esc(i.label)}<div style="font-size:11.5px;opacity:.65">${esc(i.how)}</div></td><td class="num">${m(i.monthly)}</td><td>${esc(i.lever)}</td><td class="num">+${m(i.monthly)}</td></tr>`).join("");
  const sc = L.scenario;
  const d = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  return `<div class="card"><div class="card-t">${esc(w.title ?? "L'argent que tu avances chaque mois — et comment le décaler")}</div>` +
    `<table class="tbl"><thead><tr><th>Poste</th><th class="num">Payé ce mois</th><th>Levier à négocier</th><th class="num">Trésorerie gagnée (+30 j)</th></tr></thead>` +
    `<tbody>${body}<tr class="tot"><td>Total</td><td class="num">${m(L.items.reduce((s, i) => s + i.monthly, 0))}</td><td></td><td class="num">+${m(L.total)}</td></tr></tbody></table>` +
    `<div style="font-size:11.5px;opacity:.7;margin-top:8px">${esc(L.hypothesis)}${sc ? (sc.low.date === ctx.cashForecast?.start.date ? ` Avec ces délais, ta trésorerie ne redescendrait plus sous son niveau d'aujourd'hui sur 13 semaines (courbe verte ci-dessus).` : ` Avec ces délais, le point bas à 13 semaines passerait à ${fmt(sc.low.balance, ctx.currency, ctx.currency)} (le ${d(sc.low.date)}).`) : ""}</div></div>`;
}

export const CASH_BLOCKS: Record<string, Block> = {
  cash_forecast: cashForecast, scheduled, cash_cover: cashCover, payment_levers: paymentLevers,
};
