// PRÉSENTATION DE LA VALORISATION — module PUR (aucun accès base). Rend une page HTML de diapositives 16:9, aux
// couleurs du dossier (clients.brand : couleurs, polices, logo ; sans charte, l'habillage Daftime), à projeter, à
// télécharger ou à imprimer en PDF (une diapositive par page). Méthode : docs/Doctrine_Valorisation_Daftime.md.
//
// La page ne contient AUCUN script : tout ce qui vient du dossier (nom, libellés, charte) est échappé, les couleurs
// et les polices passent par les filtres du rapport. Les tailles sont en « cqw » (centièmes de la largeur de la
// diapositive) : la même page tient dans un aperçu étroit, sur un grand écran et sur la page imprimée.
//
// Le ton est celui du client (tutoiement, pas de sigle) : les alertes de l'écran, écrites pour le conseiller, sont
// redites ici à partir des chiffres (deckLimits), jamais recopiées.

import { contrast, resolveTheme } from "./dashboardTheme.ts";
import { esc, periodLabel, safeColor, safeFontFamily } from "./renderKit.ts";
import type { Range, Valuation, ValuationInputs } from "./valuation.ts";

export interface DeckInput {
  name: string; currency: string; v: Valuation; inputs?: ValuationInputs;
  /** Charte du dossier (clients.brand) et logo de la fiche (clients.logo_url). */
  brand?: Record<string, unknown> | null; logoUrl?: string | null;
  benchDate?: string;      // date du relevé des repères sectoriels
  preparedOn?: string;     // date de la présentation, déjà écrite (« 30 décembre 2026 »)
  preparedBy?: string;
}

const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const pct = (n: number, d = 0) => `${(n * 100).toFixed(d).replace(".", ",")} %`;
/** Le libellé d'une méthode, sans son sigle (les sigles restent côté cabinet). */
const plain = (label: string) => label.replace(/\s*\((DCF|EBITDA|SDE)\)/g, "");
/** Un logo n'est repris que d'une adresse https ou d'une image embarquée : jamais un autre schéma. */
export const safeLogo = (u: unknown): string | null => {
  const s = String(u ?? "").trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(s) || /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(s) ? s : null;
};

/** Ce qu'il faut garder en tête, dit au client à partir des chiffres (l'écran le dit au conseiller). */
export function deckLimits(v: Valuation, inputs: ValuationInputs = {}): string[] {
  const out: string[] = [], b = v.base;
  if (b.annualised) out.push(`${b.months} mois d'activité seulement : les chiffres sont ramenés à 12 mois, sans tenir compte de la saisonnalité.`);
  if (b.trend && b.trend.earlier > 0 && b.trend.recent < b.trend.earlier * 0.75) out.push(`La marge baisse : ${pct(b.trend.recent, 1)} sur les 3 derniers mois, contre ${pct(b.trend.earlier, 1)} avant. La valeur suppose que la marge de la période tient.`);
  if (b.validated < b.months) out.push(`${b.months - b.validated} mois sur ${b.months} n'ont pas encore été relus : ces chiffres peuvent bouger.`);
  if (b.missingCosts.length) out.push(`Le résultat ne compte jamais ${b.missingCosts.map((c) => (/^[aeiouyhéèêàâîô]/i.test(c) ? `d'${c}` : `de ${c}`)).join(", ni ")} sur la période : il est peut-être trop beau.`);
  if (!(num(inputs.owner_pay) ?? 0) && !(num(inputs.owner_market_pay) ?? 0)) out.push("La rémunération des dirigeants n'est pas retraitée : si elle n'est pas dans les charges, le résultat est surévalué de ce que coûterait leur remplacement.");
  if (num(inputs.balance?.financial_debt) == null) out.push("Les dettes ne sont pas connues : la valeur de tes parts suppose qu'il n'y en a pas.");
  if (v.spread != null && v.spread > 0.5) out.push(`Les trois méthodes donnent des valeurs éloignées (${pct(v.spread)} d'écart) : la valeur centrale est un repère, pas un prix.`);
  const d = v.methods.find((m) => m.id === "dcf");
  if (d?.terminalShare != null && d.terminalShare > 0.75) out.push(`${pct(d.terminalShare)} de la valeur des flux à venir tient à l'après 5 ans : elle repose surtout sur les hypothèses de long terme.`);
  if (v.equity && v.equity.mid < 0) out.push("La dette dépasse la valeur de l'activité : la valeur des parts ressort négative.");
  return out;
}

/** Nom du fichier à télécharger : sans accent ni espace. */
export const deckFileName = (name: string, asOf: string) =>
  `valorisation-${name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "dossier"}-${asOf.slice(0, 7)}.html`;

export function valuationDeck(o: DeckInput): string {
  const { v, currency } = o, inputs = o.inputs ?? {};
  const th = resolveTheme(o.brand ?? {}, {});
  const bg = safeColor(th.bg, "#FAFAF8"), surface = safeColor(th.surface, "#FFFFFF"), ink = safeColor(th.ink, "#171717");
  const muted = safeColor(th.muted, "#6B6B6B"), border = safeColor(th.border, "#E7E5E0");
  const accent = safeColor(th.accent, "#C2410C"), accentInk = safeColor(th.accentInk, ink), primary = safeColor(th.primary, ink);
  const good = safeColor(th.good, "#1E7B4F"), bad = safeColor(th.bad, "#B42318");
  // Couverture : la couleur principale de la marque si le blanc s'y lit, sinon l'encre.
  const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);
  const bc = ((o.brand ?? {}) as { colors?: Record<string, unknown>; primary?: unknown });
  const own = [bc.colors?.primary, bc.primary, primary].map((c) => String(c ?? "").trim()).find((c) => isHex(c) && contrast(c, "#FFFFFF") >= 4.5);
  const cover = own ?? ink;
  const coverRule = isHex(accent) && isHex(cover) && contrast(accent, cover) >= 2 ? accent : "#FFFFFF";
  const fams = (th.googleFonts ?? []).map((f) => f.replace(/[^a-zA-Z0-9 ]/g, "").trim()).filter(Boolean).slice(0, 3);
  const famQ = fams.map((f) => `family=${f.replace(/ /g, "+")}:wght@400;500;600;700`).join("&");
  const logo = safeLogo((o.brand as { logo?: unknown } | null)?.logo) ?? safeLogo((o.brand as { logo_url?: unknown } | null)?.logo_url) ?? safeLogo(o.logoUrl);

  const m = (n: number) => `${Math.round(n).toLocaleString("fr-FR")} ${currency}`;
  const signed = (n: number) => `${n >= 0 ? "+" : "−"} ${m(Math.abs(n))}`;
  const name = o.name, by = o.preparedBy ?? "Daftime Advisory";
  const asOf = periodLabel(v.base.to), from = periodLabel(v.base.from);
  const li = (items: string[], cls = "") => `<ul class="list ${cls}">${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;

  // --- Diapositives (corps seulement : l'en-tête, le titre et le pied sont posés ensuite, avec le numéro) ---
  const slides: { title: string; kicker?: string; body: string }[] = [];

  // 1. La valeur, et les trois méthodes sur une même échelle.
  if (v.equity) {
    const all = [...v.methods.map((x) => x.equity), v.equity];
    const lo = Math.min(...all.map((r) => r.low)), hi = Math.max(...all.map((r) => r.high)), span = hi - lo || 1;
    const at = (x: number) => Math.max(0, Math.min(100, ((x - lo) / span) * 100)).toFixed(2);
    const row = (label: string, sub: string, r: Range, cls = "") => `<div class="row ${cls}"><div class="row-l"><b>${esc(label)}</b><span>${esc(sub)}</span></div>
      <div class="track"><i class="fill" style="left:${at(r.low)}%;width:${(Number(at(r.high)) - Number(at(r.low))).toFixed(2)}%"></i><i class="tick" style="left:${at(r.mid)}%"></i></div>
      <div class="row-v"><b>${esc(m(r.mid))}</b><span>${esc(m(r.low))} à ${esc(m(r.high))}</span></div></div>`;
    slides.push({
      title: "Ce que vaut ta boîte",
      kicker: `Trois méthodes croisées, sur les ${v.base.annualised ? `${v.base.months} mois d'activité` : "12 mois"} jusqu'à ${asOf}.`,
      body: `<div class="cols c-value"><div class="hero">
          <span class="label">Valeur de tes parts</span>
          <p class="big">${esc(m(v.equity.mid))}</p>
          <p class="range">Fourchette : ${esc(m(v.equity.low))} à ${esc(m(v.equity.high))}</p>
          ${v.enterprise ? `<p class="note">Valeur de l'activité, avant dette et trésorerie : <b>${esc(m(v.enterprise.mid))}</b>${v.netDebt ? `<br>Dette nette : ${esc(m(v.netDebt))}` : ""}</p>` : ""}
        </div><div class="rows">
          ${v.methods.map((x) => row(plain(x.label), `${pct(x.weight)} du poids`, x.equity)).join("")}
          ${row("Valeur retenue", "moyenne pondérée", v.equity, "sum")}
        </div></div>`,
    });
  }

  // 2. Les faits : la base, puis le chemin du résultat constaté au résultat qu'un repreneur trouverait.
  const b = v.base, adjustments = (inputs.adjustments ?? []).filter((a) => num(a.amount) != null && a.amount !== 0);
  const ownerPay = num(inputs.owner_pay) ?? 0, marketPay = num(inputs.owner_market_pay) ?? 0;
  const tile = (label: string, value: string, sub: string) => `<div class="tile"><span class="label">${esc(label)}</span><b>${esc(value)}</b><span class="sub">${esc(sub)}</span></div>`;
  const bridge: [string, string, string][] = [];
  if (b.result != null) {
    bridge.push(["Résultat d'exploitation, sur 12 mois", m(b.result), ""]);
    // Cinq lignes au plus : au-delà, les derniers retraitements sont regroupés (la diapositive ne déborde pas).
    const shown = adjustments.length > 5 ? adjustments.slice(0, 4) : adjustments, rest = adjustments.slice(shown.length);
    for (const a of shown) bridge.push([a.label || "Élément exceptionnel", signed(a.amount * b.resultScale), b.resultScale !== 1 ? `${m(Math.abs(a.amount))} sur la période, ramené à 12 mois` : ""]);
    if (rest.length) bridge.push([`${rest.length} autres retraitements`, signed(rest.reduce((t, a) => t + a.amount, 0) * b.resultScale), ""]);
    if (ownerPay) bridge.push(["Rémunération des dirigeants, comptée dans les charges", signed(ownerPay), ""]);
    if (marketPay) bridge.push(["Ce que coûterait leur remplacement", signed(-marketPay), ""]);
  }
  const retreated = v.resultNormalised != null && b.result != null && Math.round(v.resultNormalised) !== Math.round(b.result);
  slides.push({
    title: "D'où partent les chiffres",
    kicker: "Les faits, avant toute hypothèse.",
    body: `<div class="cols c-facts"><div class="tiles">
        ${tile("Chiffre d'affaires net", m(b.revenue), b.annualised ? `${b.months} mois, ramenés à 12` : "sur 12 mois")}
        ${tile("Résultat d'exploitation", b.result != null ? m(b.result) : "Non connu", b.margin != null ? `${pct(b.margin, 1)} du chiffre d'affaires` : "")}
        ${tile("Période", `${b.months} mois`, `de ${from} à ${asOf}`)}
        ${b.growth != null ? tile("Croissance sur un an", `${b.growth >= 0 ? "+" : ""}${pct(b.growth)}`, "contre les mêmes mois un an plus tôt") : tile("Mois relus", `${b.validated} sur ${b.months}`, "chiffres validés par le cabinet")}
      </div><div class="panel">
        <span class="label">Le résultat qu'un repreneur trouverait</span>
        ${b.result == null ? `<p class="note">Le résultat d'exploitation n'est pas connu sur la période.</p>`
          : `<table class="bridge">${bridge.map(([l, val, sub]) => `<tr><td>${esc(l)}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</td><td>${esc(val)}</td></tr>`).join("")}
            <tr class="total"><td>Résultat retraité</td><td>${esc(m(v.resultNormalised ?? b.result))}</td></tr></table>
            ${retreated ? "" : `<p class="note">Aucun retraitement : le résultat est pris tel qu'il est constaté.</p>`}`}
      </div></div>`,
  });

  // 3. Une diapositive par méthode : pourquoi elle, comment le chiffre est obtenu, ce qui est supposé, d'où viennent les repères.
  v.methods.forEach((x, k) => slides.push({
    title: `Méthode ${k + 1} sur ${v.methods.length} : ${plain(x.label).toLowerCase()}`,
    kicker: `Retenue parce que ${x.why}.`,
    body: `<div class="cols c-method"><div class="hero">
        <span class="label">Valeur de tes parts, selon cette méthode</span>
        <p class="big mid">${esc(m(x.equity.mid))}</p>
        <p class="range">De ${esc(m(x.equity.low))} à ${esc(m(x.equity.high))} · ${pct(x.weight)} du poids</p>
        <span class="label gap">Comment on arrive au chiffre</span>
        ${li(x.lines)}
      </div><div class="panel">
        <span class="label">Ce qui est supposé</span>
        ${li(x.hypotheses, "hyp")}
        ${x.sources.length ? `<span class="label gap">Repères du secteur</span>${li(x.sources.map((s) => `${s.source}, ${s.date}`), "src")}` : ""}
      </div></div>`,
  }));

  // 4. Ce qui fait monter ou baisser la valeur : la place dans la fourchette du secteur, et les limites.
  const limits = deckLimits(v, inputs);
  const where = v.position.score > 0.33 ? "plutôt en haut" : v.position.score < -0.33 ? "plutôt en bas" : "au milieu";
  if (v.position.criteria.length || limits.length) slides.push({
    title: "Ce qui fait monter ou baisser la valeur",
    body: `<div class="cols c-two"><div class="panel">
        <span class="label">Ta place dans la fourchette du secteur : ${esc(where)}</span>
        ${v.position.criteria.length ? `<ul class="crit">${v.position.criteria.map((c) => `<li><i class="${c.score > 0 ? "up" : c.score < 0 ? "down" : "flat"}">${c.score > 0 ? "▲" : c.score < 0 ? "▼" : "■"}</i><span><b>${esc(c.label)}</b> ${esc(c.reading)}</span></li>`).join("")}</ul>`
          : `<p class="note">Rien ne distingue le dossier de la moyenne du secteur.</p>`}
      </div><div class="panel">
        <span class="label">À garder en tête</span>
        ${limits.length ? li(limits, "hyp") : `<p class="note">Rien de particulier : les chiffres sont complets et relus.</p>`}
      </div></div>`,
  });

  // 5. Sources et méthode.
  const sources = new Map<string, { source: string; date: string; url: string; scopes: string[] }>();
  for (const s of v.methods.flatMap((x) => x.sources)) {
    const g = sources.get(s.source + s.url) ?? { source: s.source, date: s.date, url: s.url, scopes: [] };
    if (!g.scopes.includes(s.scope)) g.scopes.push(s.scope);
    sources.set(s.source + s.url, g);
  }
  const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const skipped = v.skipped.map((s) => `${plain(s.label)} : ${s.why.split(" : ")[0]}`);
  // Une diapositive ne déborde jamais : les sources se répartissent d'après la longueur de leur texte, la première
  // diapositive à côté de la méthode (demi-largeur), les suivantes sur deux colonnes en pleine largeur.
  type Src = { source: string; date: string; url: string; scopes: string[] };
  const weight = (x: Src) => 70 + x.source.length + x.date.length + x.scopes.reduce((n, t) => n + t.length, 0);
  const pages: Src[][] = [[]];
  let room = 1800;
  for (const x of sources.values()) {
    const w = weight(x);
    if (pages[pages.length - 1].length > 0 && w > room) { pages.push([]); room = 3200; }
    pages[pages.length - 1].push(x); room -= w;
  }
  const srcList = (list: Src[], cls: string) => `<ul class="sources${cls}">${list.map((x) => `<li>${/^https:\/\//i.test(x.url) ? `<a href="${esc(x.url)}"><b>${esc(x.source)}</b></a>` : `<b>${esc(x.source)}</b>`}, ${esc(x.date)}${host(x.url) ? ` <em>${esc(host(x.url))}</em>` : ""}${x.scopes.map((t) => `<span>${esc(t)}</span>`).join("")}</li>`).join("")}</ul>`;
  slides.push({
    title: "Sources et méthode",
    kicker: `Les repères du secteur sont des moyennes de marché publiées${o.benchDate ? `, relevées le ${o.benchDate}` : ""}.`,
    body: `<div class="cols c-src"><div>
        ${srcList(pages[0], sources.size > 4 ? " tight" : "")}
      </div><div class="panel">
        <span class="label">La méthode</span>
        ${li(["Trois méthodes, toujours, choisies selon le secteur et la situation du dossier.", "Chaque chiffre dit ce qu'il est : un fait, une hypothèse ou un repère de marché.", "La valeur retenue est la moyenne des trois, pondérée par ce que chacune apporte ici."], "hyp")}
        ${skipped.length ? `<span class="label gap">Méthodes écartées</span>${li(skipped, "src")}` : ""}
      </div></div>`,
  });
  for (const list of pages.slice(1)) slides.push({ title: "Sources (suite)", kicker: "Les autres publications citées dans cette valorisation.", body: srcList(list, " tight two") });

  const total = slides.length + 1;
  const page = (s: (typeof slides)[number], n: number) => `<section class="slide"><div class="in">
    <header class="top"><span>${esc(name)} · Valorisation</span><span>${n} / ${total}</span></header>
    <h2>${esc(s.title)}</h2>${s.kicker ? `<p class="kicker">${esc(s.kicker)}</p>` : ""}
    <div class="body">${s.body}</div>
    <footer class="foot"><span>${esc(by)}${o.preparedOn ? ` · ${esc(o.preparedOn)}` : ""}</span><span>Une valorisation est une fourchette, pas un prix.</span></footer>
  </div></section>`;

  const css = `
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{background:#E9E9E7;font-family:${safeFontFamily(th.font)};color:${ink};padding:24px 16px}
.slide{position:relative;container-type:inline-size;width:100%;max-width:1280px;aspect-ratio:16/9;margin:0 auto 24px;background:${bg};overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.12),0 8px 24px rgba(0,0,0,.08)}
.in{position:absolute;inset:0;padding:3.6cqw 5.2cqw 2.6cqw 6cqw;display:flex;flex-direction:column;font-size:1.28cqw;line-height:1.45}
.in::before{content:"";position:absolute;left:0;top:0;bottom:0;width:.7cqw;background:${accent}}
.top,.foot{display:flex;justify-content:space-between;gap:2cqw;font-size:.92cqw;color:${muted};letter-spacing:.04em}
.top{text-transform:uppercase}
.foot{margin-top:auto;padding-top:1.2cqw;border-top:1px solid ${border}}
h2{font-family:${safeFontFamily(th.headingFont)};font-size:3.1cqw;line-height:1.12;font-weight:600;margin-top:1.8cqw;letter-spacing:-.01em}
.kicker{font-size:1.38cqw;color:${muted};margin-top:.7cqw;max-width:86cqw}
.body{flex:1;min-height:0;margin-top:2.2cqw;display:flex;flex-direction:column;overflow:hidden}
.cols{display:grid;gap:3.4cqw;flex:1;min-height:0;align-items:start}
.c-value{grid-template-columns:36fr 64fr;align-items:center}.c-facts{grid-template-columns:44fr 56fr}.c-method{grid-template-columns:46fr 54fr}.c-two{grid-template-columns:1fr 1fr}.c-src{grid-template-columns:58fr 42fr}
.label{display:block;font-size:.92cqw;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${accentInk}}
.label.gap{margin-top:1.8cqw}
.big{font-family:${safeFontFamily(th.headingFont)};font-size:4.6cqw;line-height:1.05;font-weight:600;margin-top:.9cqw;letter-spacing:-.02em;font-variant-numeric:tabular-nums;white-space:nowrap}
.big.mid{font-size:3.7cqw}
.range{font-size:1.38cqw;margin-top:.8cqw;font-variant-numeric:tabular-nums}
.note{font-size:1.12cqw;color:${muted};margin-top:1.3cqw}
.note b{color:${ink};font-weight:600}
.panel{background:${surface};border:1px solid ${border};border-radius:${Math.min(16, Math.max(0, Number(th.radius) || 8))}px;padding:1.9cqw 2.1cqw}
.list{list-style:none;margin-top:.8cqw}
.list li{position:relative;padding-left:1.4cqw;margin-top:.55cqw}
.list li::before{content:"";position:absolute;left:0;top:.72cqw;width:.5cqw;height:.5cqw;border-radius:50%;background:${accent}}
.list.hyp li{font-size:1.16cqw}
.list.src li{font-size:1.02cqw;color:${muted}}.list.src li::before{background:${border}}
.rows{display:flex;flex-direction:column;gap:1.5cqw}
.row{display:grid;grid-template-columns:16cqw 1fr 19.5cqw;gap:1.6cqw;align-items:center}
.row b{display:block;font-weight:600;font-size:1.22cqw;line-height:1.25}
.row span{display:block;font-size:.98cqw;color:${muted};font-variant-numeric:tabular-nums}
.row-v{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.track{position:relative;height:1cqw;border-radius:1cqw;background:${border}}
.fill{position:absolute;top:0;bottom:0;border-radius:1cqw;background:${accent};opacity:.45}
.tick{position:absolute;top:-.5cqw;bottom:-.5cqw;width:.36cqw;margin-left:-.18cqw;border-radius:.2cqw;background:${ink}}
.row.sum{border-top:1px solid ${border};padding-top:1.5cqw}
.row.sum .fill{background:${primary};opacity:.85}.row.sum b{font-size:1.34cqw}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:1.4cqw}
.tile{background:${surface};border:1px solid ${border};border-radius:${Math.min(16, Math.max(0, Number(th.radius) || 8))}px;padding:1.5cqw 1.7cqw}
.tile b{display:block;font-family:${safeFontFamily(th.headingFont)};font-size:2.05cqw;font-weight:600;margin-top:.6cqw;font-variant-numeric:tabular-nums;white-space:nowrap}
.sub{display:block;font-size:.98cqw;color:${muted};margin-top:.2cqw}
.bridge{width:100%;border-collapse:collapse;margin-top:1cqw;font-size:1.2cqw}
.bridge td{padding:.6cqw 0;border-bottom:1px solid ${border};vertical-align:top;line-height:1.3}
.bridge td:last-child{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums;padding-left:1.5cqw}
.bridge .total td{border-bottom:0;font-weight:600;font-size:1.4cqw;padding-top:.9cqw;padding-bottom:0}
.crit{list-style:none;margin-top:1cqw}
.crit li{display:flex;gap:1cqw;align-items:baseline;margin-top:.8cqw;font-size:1.2cqw}
.crit i{font-style:normal;font-size:1cqw;width:1.2cqw}.crit .up{color:${good}}.crit .down{color:${bad}}.crit .flat{color:${muted}}
.crit b{font-weight:600}.crit b::after{content:" :"}
.sources{list-style:none}
.sources li{font-size:1.1cqw;line-height:1.35;padding:.8cqw 0;border-bottom:1px solid ${border}}
.sources li:first-child{padding-top:0}.sources li:last-child{border-bottom:0}
.sources span{display:block;font-size:.98cqw;color:${muted};margin-top:.25cqw}
.sources a{color:inherit;text-decoration:none}
.sources em{font-style:normal;font-size:.92cqw;color:${accentInk}}
.sources.two{columns:2;column-gap:3.2cqw}.sources.two li{break-inside:avoid}
.sources.tight li{padding:.55cqw 0;font-size:1.02cqw}.sources.tight span{font-size:.9cqw}
.cover{background:${cover};color:#fff}
.cover .in{padding:5cqw 6cqw 3.4cqw}
.cover .in::before{display:none}
.cover .logo{height:5.6cqw;align-self:flex-start;background:#fff;border-radius:.8cqw;padding:.9cqw 1.2cqw;display:flex;align-items:center}
.cover .logo img{max-height:100%;max-width:22cqw;display:block}
.cover .mark{font-size:1.1cqw;letter-spacing:.14em;text-transform:uppercase;opacity:.75}
.cover .ttl{margin-top:auto}
.cover .rule{width:7cqw;height:.5cqw;background:${coverRule};margin-bottom:2.4cqw}
.cover h1{font-family:${safeFontFamily(th.headingFont)};font-size:6.4cqw;line-height:1.02;font-weight:600;letter-spacing:-.02em}
.cover .who{font-size:2.5cqw;margin-top:1.2cqw;font-weight:500}
.cover .when{font-size:1.5cqw;margin-top:.9cqw;opacity:.8}
.cover .foot{color:rgba(255,255,255,.72);border-top-color:rgba(255,255,255,.25);margin-top:3.4cqw}
@page{size:1280px 720px;margin:0}
@media print{body{background:#fff;padding:0}.slide{width:1280px;max-width:none;height:720px;aspect-ratio:auto;margin:0;box-shadow:none;break-after:page;page-break-after:always}.slide:last-child{break-after:auto;page-break-after:auto}}`;

  const coverSlide = `<section class="slide cover"><div class="in">
    ${logo ? `<div class="logo"><img src="${esc(logo)}" alt=""></div>` : `<span class="mark">${esc(by)}</span>`}
    <div class="ttl"><div class="rule"></div><h1>Valorisation</h1><p class="who">${esc(name)}</p><p class="when">Situation à fin ${esc(asOf)}</p></div>
    <footer class="foot"><span>Préparé par ${esc(by)}${o.preparedOn ? ` · ${esc(o.preparedOn)}` : ""}</span><span>1 / ${total}</span></footer>
  </div></section>`;

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(`Valorisation de ${name}`)}</title>
${famQ ? `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?${famQ}&display=swap">` : ""}
<style>${css}</style></head><body>
${coverSlide}
${slides.map((s, i) => page(s, i + 2)).join("\n")}
</body></html>`;
}
