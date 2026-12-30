// PRÉSENTATION DE LA VALORISATION — module PUR (aucun accès base). Rend une page HTML de diapositives 16:9, aux
// couleurs du dossier (clients.brand : couleurs, polices, logo ; sans charte, l'habillage Daftime), à projeter, à
// télécharger ou à imprimer en PDF (une diapositive par page). Méthode : docs/Doctrine_Valorisation_Daftime.md.
//
// La page ne contient AUCUN script : tout ce qui vient du dossier (nom, libellés, charte) est échappé, les couleurs
// et les polices passent par les filtres du rapport. Les tailles sont en « cqw » (centièmes de la largeur de la
// diapositive) : la même page tient dans un aperçu étroit, sur un grand écran et sur la page imprimée.
// Les chiffres sont demandés « alignés » (lining-nums) : une police de charte à chiffres elzéviriens (Cormorant…)
// rendrait sinon des montants inégaux en hauteur, illisibles dans un titre.
//
// Le ton est celui du client (tutoiement, pas de sigle) : les alertes de l'écran, écrites pour le conseiller, sont
// redites ici à partir des chiffres (deckLimits), jamais recopiées.

import { contrast, resolveTheme } from "./dashboardTheme.ts";
import { esc, periodLabel, safeColor, safeFontFamily } from "./renderKit.ts";
import { baseActuals, weightLabel, type MonthValues, type Range, type Scenario, type Valuation, type ValuationInputs } from "./valuation.ts";
import { benchFor, type SectorBench } from "./valuationBenchmarks.ts";
import { sectorWords, valuationProfile, type Fmt } from "./valuationProfile.ts";

export interface DeckInput {
  name: string; currency: string; v: Valuation; inputs?: ValuationInputs;
  /** Charte du dossier (clients.brand) et logo de la fiche (clients.logo_url). */
  brand?: Record<string, unknown> | null; logoUrl?: string | null;
  benchDate?: string;      // date du relevé des repères sectoriels
  preparedOn?: string;     // date de la présentation, déjà écrite (« 30 décembre 2026 »)
  preparedBy?: string;
  /** Les mois du dossier : l'activité mois par mois, où part le chiffre d'affaires, les chiffres du métier.
   *  Sans eux, la présentation s'en tient à la valeur et aux méthodes. */
  months?: MonthValues[];
  /** Groupe : ses dossiers, dans la devise du groupe. Implantation en clair (« Dubaï »). */
  members?: { name: string; months: MonthValues[] }[]; place?: string | null;
  /** Ce qui ferait bouger la valeur (valuationScenarios). Repères du secteur, si ce ne sont pas ceux par défaut. */
  scenarios?: Scenario[]; bench?: SectorBench;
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

const fr = (n: number, d = 0) => n.toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Un montant en abrégé pour un graphique (« 2,49 M », « 147 k ») : la devise est dite dans la légende. */
const compact = (n: number) => { const a = Math.abs(n); return a >= 1e7 ? `${fr(n / 1e6, 1)} M` : a >= 1e6 ? `${fr(n / 1e6, 2)} M` : a >= 1e4 ? `${fr(n / 1e3)} k` : fr(n); };
const times = (n: number) => `${fr(n, 2)}x`;
const monthShort = (p: string) => new Date(`${p.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "short", timeZone: "UTC" });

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

  // Le portrait du dossier : son secteur, ses mois, ses dossiers s'il s'agit d'un groupe.
  const words = sectorWords(v.sector), bench = o.bench ?? benchFor(v.sector);
  const fmt: Fmt = { cur: currency, money: m, pct, num: fr };
  const profile = valuationProfile({ months: o.months ?? [], v, inputs, bench, fmt, members: o.members });
  const isGroup = (o.members?.length ?? 0) > 1;
  const span = `de ${from} à ${asOf}`;

  // --- Diapositives (corps seulement : l'en-tête, le titre et le pied sont posés ensuite, avec le numéro) ---
  const slides: { tag: string; title: string; kicker?: string; body: string }[] = [];

  // 1. La valeur, et les trois méthodes sur une même échelle.
  if (v.equity) {
    const all = [...v.methods.map((x) => x.equity), v.equity];
    const lo = Math.min(...all.map((r) => r.low)), hi = Math.max(...all.map((r) => r.high)), width = hi - lo || 1;
    const at = (x: number) => Math.max(0, Math.min(100, ((x - lo) / width) * 100)).toFixed(2);
    const row = (label: string, sub: string, r: Range, cls = "") => `<div class="row ${cls}"><div class="row-l"><b>${esc(label)}</b><span>${esc(sub)}</span></div>
      <div class="track"><i class="fill" style="left:${at(r.low)}%;width:${(Number(at(r.high)) - Number(at(r.low))).toFixed(2)}%"></i><i class="tick" style="left:${at(r.mid)}%"></i></div>
      <div class="row-v"><b>${esc(m(r.mid))}</b><span>${esc(m(r.low))} à ${esc(m(r.high))}</span></div></div>`;
    const implied = v.enterprise && v.resultNormalised != null && v.resultNormalised > 0 && v.base.revenue > 0
      ? `Soit ${times(v.enterprise.mid / v.resultNormalised)} ton résultat retraité et ${times(v.enterprise.mid / v.base.revenue)} ton chiffre d'affaires${v.base.annualised ? ", tous deux ramenés à 12 mois" : " de 12 mois"}.` : "";
    slides.push({
      tag: "L'essentiel", title: `Ce que vaut ${name}`,
      kicker: `Trois méthodes croisées, sur les ${v.base.annualised ? `${v.base.months} mois d'activité jusqu'à ${asOf}, ramenés à 12 mois` : `12 mois jusqu'à ${asOf}`}.`,
      body: `<div class="cols c-value"><div class="hero">
          <span class="label">Valeur de tes parts</span>
          <p class="big">${esc(m(v.equity.mid))}</p>
          <p class="range">Fourchette : ${esc(m(v.equity.low))} à ${esc(m(v.equity.high))}</p>
          ${v.enterprise ? `<p class="note">Valeur de l'activité, avant dette et trésorerie : <b>${esc(m(v.enterprise.mid))}</b>${v.netDebt ? `<br>Dette nette : ${esc(m(v.netDebt))}` : ""}</p>` : ""}
          ${implied ? `<p class="note">${esc(implied)}</p>` : ""}
        </div><div class="rows">
          ${v.methods.map((x) => row(plain(x.label), `${weightLabel(x.weight)} du poids`, x.equity)).join("")}
          ${row("Valeur retenue", "moyenne pondérée", v.equity, "sum")}
        </div></div>`,
    });
  }

  // 2. L'activité : les mois du dossier, et les chiffres que son métier regarde.
  const b = v.base, adjustments = (inputs.adjustments ?? []).filter((a) => num(a.amount) != null && a.amount !== 0);
  const ownerPay = num(inputs.owner_pay) ?? 0, marketPay = num(inputs.owner_market_pay) ?? 0;
  const tile = (label: string, value: string, sub: string) => `<div class="tile"><span class="label">${esc(label)}</span><b>${esc(value)}</b><span class="sub">${esc(sub)}</span></div>`;
  // Sur moins de 12 mois : le CONSTATÉ d'abord (le chiffre que le client retrouve dans ses comptes), le ramené à 12
  // mois ensuite. La valorisation, elle, part toujours du chiffre ramené à 12 mois.
  const act = baseActuals(b);
  const tRevenue = act.revenue != null ? tile("Chiffre d'affaires net", m(act.revenue), `sur ${b.months} mois, soit ${m(b.revenue)} ramené à 12 mois`)
    : tile("Chiffre d'affaires net", m(b.revenue), "sur 12 mois");
  const tResult = b.result != null && act.result != null
    ? tile("Résultat d'exploitation", m(act.result), `${act.resultMonths === b.months ? (b.margin != null ? `${pct(b.margin, 1)} du CA` : `sur ${b.months} mois`) : `sur les ${act.resultMonths} mois où il est connu`}, soit ${m(b.result)} ramené à 12 mois`)
    : tile("Résultat d'exploitation", b.result != null ? m(b.result) : "Non connu", b.margin != null ? `${pct(b.margin, 1)} du chiffre d'affaires` : "");
  const tPeriod = tile("Période", `${b.months} mois`, span);
  const tGrowth = b.growth != null ? tile("Croissance sur un an", `${b.growth >= 0 ? "+" : ""}${pct(b.growth)}`, "contre les mêmes mois un an plus tôt") : tile("Mois relus", `${b.validated} sur ${b.months}`, "chiffres validés par le cabinet");
  const hasSeries = profile.series.length >= 2;
  if (hasSeries) {
    const top = Math.max(...profile.series.map((p) => p.revenue), 1);
    const years = new Set(profile.series.map((p) => p.period.slice(0, 4))).size > 1;
    const bars = profile.series.map((p, k) => {
      const h = Math.max(0, (p.revenue / top) * 86), r = p.result != null && p.revenue > 0 ? p.result / p.revenue : null;
      const label = `${monthShort(p.period)}${years && (k === 0 || p.period.slice(5, 7) === "01") ? ` ${p.period.slice(2, 4)}` : ""}`;
      return `<div class="bar"><div class="plot"><span class="bv" style="bottom:${h.toFixed(2)}%">${esc(compact(p.revenue))}</span><i class="col" style="height:${h.toFixed(2)}%">${r != null && r > 0 ? `<i class="res" style="height:${Math.min(100, r * 100).toFixed(2)}%"></i>` : ""}</i></div>
        <span class="bm">${esc(label)}</span><span class="bp${r != null && r < 0 ? " neg" : ""}">${r != null ? esc(pct(r, 1)) : "&nbsp;"}</span></div>`;
    }).join("");
    const extra = [...profile.kpis.map((k) => tile(k.label, k.value, k.sub)), tGrowth, tPeriod].slice(0, 2);
    const where = [words.label, o.place, isGroup ? `groupe de ${o.members!.length} ${words.members}` : ""].filter(Boolean).join(" · ");
    slides.push({
      tag: "Ton activité", title: `${name} en chiffres`,
      kicker: `${where ? `${where}. ` : ""}${b.months} mois d'activité, ${span}${b.validated === b.months ? ", tous relus par le cabinet" : ""}.`,
      body: `<div class="act"><div class="tiles four">${tRevenue}${tResult}${extra.join("")}</div><div class="chart">
          <p class="legend"><b>Chiffre d'affaires net par mois, en ${esc(currency)}</b><i class="k k1"></i>Chiffre d'affaires net<i class="k k2"></i>dont résultat d'exploitation<span>Sous chaque mois : ce qu'il reste du chiffre d'affaires</span></p>
          <div class="bars">${bars}</div>
        </div></div>`,
    });
  }

  // 2 bis. Un groupe : ce que pèse chacun de ses dossiers, et quand chacun a pesé.
  if (profile.members.length) {
    const shown = profile.members.length > 7 ? profile.members.slice(0, 6) : profile.members, rest = profile.members.slice(shown.length);
    const hues = [primary, accent, ...((th.palette ?? []) as string[]).map((c) => safeColor(c, "")).filter((c) => c && c !== primary && c !== accent), muted];
    const hue = (k: number) => hues[Math.min(k, hues.length - 1)];
    const line = (k: number, label: string, revenue: number, share: number, result: number | null, margin: number | null) => `<tr><td><i class="dot" style="background:${hue(k)}"></i><b>${esc(label)}</b></td>
      <td><div class="share"><i style="width:${Math.max(0, Math.min(100, share * 100)).toFixed(2)}%;background:${hue(k)}"></i></div></td><td>${esc(pct(share, 1))}</td>
      <td>${esc(m(revenue))}</td><td>${result != null ? esc(m(result)) : "Non connu"}</td><td>${margin != null ? esc(pct(margin, 1)) : ""}</td></tr>`;
    const restRev = rest.reduce((t, r) => t + r.revenue, 0), restKnown = rest.filter((r) => r.result != null);
    // Mois par mois, la part de chacun (quatre dossiers au plus : au-delà, le tableau prend la place).
    const totals = profile.series.map((_, j) => profile.members.reduce((t, r) => t + (r.byMonth[j] ?? 0), 0)), peak = Math.max(...totals, 1);
    const years = new Set(profile.series.map((p) => p.period.slice(0, 4))).size > 1;
    const stack = hasSeries && shown.length <= 4 && !rest.length ? `<div class="chart">
        <p class="legend"><b>Chiffre d'affaires net par mois, en ${esc(currency)}</b>${shown.map((r, k) => `<i class="k" style="background:${hue(k)}${k ? ";margin-left:1.2cqw" : ""}"></i>${esc(r.name)}`).join("")}</p>
        <div class="bars">${profile.series.map((p, j) => `<div class="bar"><div class="plot"><span class="bv" style="bottom:${((totals[j] / peak) * 84).toFixed(2)}%">${esc(compact(totals[j]))}</span>
          <i class="col stk" style="height:${((totals[j] / peak) * 84).toFixed(2)}%">${shown.map((r, k) => (r.byMonth[j] > 0 ? `<i style="flex:${r.byMonth[j].toFixed(2)};background:${hue(k)}"></i>` : "")).reverse().join("")}</i></div>
          <span class="bm">${esc(`${monthShort(p.period)}${years && (j === 0 || p.period.slice(5, 7) === "01") ? ` ${p.period.slice(2, 4)}` : ""}`)}</span></div>`).join("")}</div></div>` : "";
    slides.push({
      tag: "Ton activité", title: `Les ${profile.members.length} ${words.members} du groupe`,
      kicker: `Ce que pèse chacun, ${span}. La valeur porte sur l'ensemble.`,
      body: `<div class="act"><table class="members"><thead><tr><th>${esc(words.member.charAt(0).toUpperCase() + words.member.slice(1))}</th><th colspan="2">Part du chiffre d'affaires</th><th>Chiffre d'affaires net</th><th>Résultat d'exploitation</th><th>Marge</th></tr></thead><tbody>
        ${shown.map((r, k) => line(k, r.name, r.revenue, r.share, r.result, r.margin)).join("")}
        ${rest.length ? line(hues.length - 1, `${rest.length} autres`, restRev, rest.reduce((t, r) => t + r.share, 0), restKnown.length ? restKnown.reduce((t, r) => t + r.result!, 0) : null, null) : ""}
      </tbody></table>${stack}</div>`,
    });
  }

  // 3. Les faits : où part le chiffre d'affaires, puis le chemin du résultat constaté au résultat qu'un repreneur trouverait.
  const bridge: [string, string, string][] = [];
  if (b.result != null) {
    if (act.result != null) bridge.push([`Résultat d'exploitation, ${act.resultMonths === b.months ? span : `sur les ${act.resultMonths} mois où il est connu`}`, m(act.result), ""], ["Ramené à 12 mois", m(b.result), ""]);
    else bridge.push(["Résultat d'exploitation, sur 12 mois", m(b.result), ""]);
    // Huit lignes au plus avant le total, dont cinq retraitements au plus : au-delà, les derniers sont regroupés (la
    // diapositive ne déborde pas, même sur une période ramenée à 12 mois avec la rémunération des dirigeants).
    const room = Math.min(5, 8 - bridge.length - (ownerPay ? 1 : 0) - (marketPay ? 1 : 0));
    const shown = adjustments.length > room ? adjustments.slice(0, room - 1) : adjustments, rest = adjustments.slice(shown.length);
    for (const a of shown) bridge.push([a.label || "Élément exceptionnel", signed(a.amount * b.resultScale), b.resultScale !== 1 ? `${m(Math.abs(a.amount))} sur la période, ramené à 12 mois` : ""]);
    if (rest.length) bridge.push([`${rest.length} autres retraitements`, signed(rest.reduce((t, a) => t + a.amount, 0) * b.resultScale), ""]);
    if (ownerPay) bridge.push(["Rémunération des dirigeants, comptée dans les charges", signed(ownerPay), ""]);
    if (marketPay) bridge.push(["Ce que coûterait leur remplacement", signed(-marketPay), ""]);
  }
  const retreated = v.resultNormalised != null && b.result != null && Math.round(v.resultNormalised) !== Math.round(b.result);
  const bridgePanel = `<div class="panel">
        <span class="label">Le résultat qu'un repreneur trouverait</span>
        ${b.result == null ? `<p class="note">Le résultat d'exploitation n'est pas connu sur la période.</p>`
          : `<table class="bridge${bridge.length >= 6 ? " dense" : ""}">${bridge.map(([l, val, sub]) => `<tr><td>${esc(l)}${sub ? `<span class="sub">${esc(sub)}</span>` : ""}</td><td>${esc(val)}</td></tr>`).join("")}
            <tr class="total"><td>Résultat retraité</td><td>${esc(m(v.resultNormalised ?? b.result))}</td></tr></table>
            ${retreated ? "" : `<p class="note">Aucun retraitement : le résultat est pris tel qu'il est constaté.</p>`}`}
      </div>`;
  if (profile.cascade) {
    const widest = Math.max(...profile.cascade.map((r) => Math.abs(r.share)), 0.01);
    slides.push({
      tag: "Ton activité", title: "Où part ton chiffre d'affaires",
      kicker: "Les faits, avant toute hypothèse.",
      body: `<div class="cols c-facts"><div>
          <span class="label">Sur 100 ${esc(currency)} de chiffre d'affaires, ${esc(span)}</span>
          <div class="casc">${profile.cascade.map((r) => `<div class="cr${r.kind === "result" ? " last" : ""}${r.share < 0 ? " neg" : ""}"><span>${esc(r.label)}</span>
            <div class="ct"><i style="width:${((Math.abs(r.share) / widest) * 100).toFixed(2)}%"></i></div><b>${esc(fr(r.share * 100, 1))}</b><em>${esc(compact(r.amount))}</em></div>`).join("")}</div>
        </div>${bridgePanel}</div>`,
    });
  } else {
    slides.push({
      tag: "Ton activité", title: "D'où partent les chiffres",
      kicker: "Les faits, avant toute hypothèse.",
      body: `<div class="cols c-facts"><div class="tiles">${hasSeries ? `${tPeriod}${tGrowth}` : `${tRevenue}${tResult}${tPeriod}${tGrowth}`}</div>${bridgePanel}</div>`,
    });
  }

  // 4. Le secteur : les prix du marché que les méthodes appliquent, et ce qu'un repreneur y regarde, lu sur le dossier.
  const limits = deckLimits(v, inputs);
  const where = v.position.score > 0.33 ? "plutôt en haut" : v.position.score < -0.33 ? "plutôt en bas" : "au milieu";
  const market = v.methods.filter((x) => x.multiple && x.sources.length).map((x) => {
    const show = x.id === "par_chambre" ? compact : times;
    const lows = [...x.sources.map((s) => s.low), x.multiple!.mid], highs = [...x.sources.map((s) => s.high), x.multiple!.mid];
    const lo = Math.min(...lows), hi = Math.max(...highs), w = hi - lo || 1;
    const at = (n: number) => (((n - lo) / w) * 100).toFixed(2);
    return `<span class="label${x === v.methods.find((y) => y.multiple && y.sources.length) ? "" : " gap"}">${esc(plain(x.label))} : les prix publiés</span>
      <div class="mk">${x.sources.map((s) => `<div class="mr"><span>${esc(s.source.split(",")[0])}</span>
        <div class="track"><i class="fill" style="left:${at(s.low)}%;width:${(Number(at(s.high)) - Number(at(s.low))).toFixed(2)}%"></i><i class="tick" style="left:${at(s.mid)}%"></i></div>
        <b>${esc(show(s.low))} à ${esc(show(s.high))}</b></div>`).join("")}
        <div class="mr you"><span>Retenu pour ${esc(name)}</span><div class="track"><i class="tick" style="left:${at(x.multiple!.mid)}%"></i></div><b>${esc(show(x.multiple!.mid))}</b></div></div>`;
  }).join("");
  const mark = (s: -1 | 0 | 1 | null) => `<i class="${s == null ? "flat" : s > 0 ? "up" : s < 0 ? "down" : "flat"}">${s == null ? "•" : s > 0 ? "▲" : s < 0 ? "▼" : "■"}</i>`;
  if (market || profile.lens.points.length) slides.push({
    tag: "Ton secteur", title: profile.lens.title,
    kicker: `Ce que le marché paie, ce qu'un repreneur regarde, et où tu en es : ${where} de la fourchette du secteur.`,
    body: `<div class="cols c-two"><div class="panel">
        ${market || `<span class="label">Les prix du marché</span><p class="note">Aucune des trois méthodes retenues ne s'appuie sur un multiple de marché : la valeur vient ici des flux à venir et du bilan.</p>`}
      </div><div class="panel">
        <span class="label">Ce qu'un repreneur regarde</span>
        ${profile.lens.points.length ? `<ul class="lens">${profile.lens.points.map((p) => `<li>${mark(p.score)}<div><b>${esc(p.label)}</b><span>${esc(p.market)}</span>${p.you ? `<em>Chez toi : ${esc(p.you)}.</em>` : ""}</div></li>`).join("")}</ul>`
          : `<p class="note">Rien ne distingue le dossier de la moyenne du secteur.</p>`}
      </div></div>`,
  });

  // 5. Une diapositive par méthode : pourquoi elle, comment le chiffre est obtenu, ce qui est supposé, d'où viennent les repères.
  v.methods.forEach((x, k) => {
    const flows = x.flows && x.flows.length ? x.flows : null, peak = flows ? Math.max(...flows.map((f) => Math.abs(f)), 1) : 1;
    const lines = flows ? x.lines.filter((l) => !/^Flux des 5/.test(l)) : x.lines;
    slides.push({
      tag: "Les méthodes", title: `Méthode ${k + 1} sur ${v.methods.length} : ${plain(x.label).toLowerCase()}`,
      kicker: `Retenue parce que ${x.why}.`,
      body: `<div class="cols c-method"><div class="hero">
        <span class="label">Valeur de tes parts, selon cette méthode</span>
        <p class="big mid">${esc(m(x.equity.mid))}</p>
        <p class="range">De ${esc(m(x.equity.low))} à ${esc(m(x.equity.high))} · ${weightLabel(x.weight)} du poids</p>
        <span class="label gap">Comment on arrive au chiffre</span>
        ${flows ? `<div class="flows">${flows.map((f, j) => `<div class="bar"><div class="plot"><span class="bv${f < 0 ? " neg" : ""}" style="bottom:${(Math.max(0, f) / peak * 78).toFixed(2)}%">${esc(compact(f))}</span><i class="col" style="height:${(Math.max(0, f) / peak * 78).toFixed(2)}%"></i></div><span class="bm">An ${j + 1}</span></div>`).join("")}</div>
          <p class="cap">Trésorerie dégagée chaque année, en ${esc(currency)}</p>` : ""}
        ${li(lines)}
      </div><div class="panel">
        <span class="label">Ce qui est supposé</span>
        ${li(x.hypotheses, "hyp")}
        ${x.sources.length ? `<span class="label gap">Repères du secteur</span>${li(x.sources.map((s) => `${s.source}, ${s.date}`), "src")}` : ""}
      </div></div>`,
    });
  });

  // 6. Ce qui ferait bouger la valeur : le même calcul avec une hypothèse changée, et les limites.
  const scenarios = (o.scenarios ?? []).filter(() => !!v.equity);
  const limitsPanel = `<div class="panel">
        <span class="label">À garder en tête</span>
        ${limits.length ? li(limits, limits.length > 5 ? "hyp tight" : "hyp") : `<p class="note">Rien de particulier : les chiffres sont complets et relus.</p>`}
      </div>`;
  if (scenarios.length) slides.push({
    tag: "Pour aller plus loin", title: "Ce qui ferait bouger la valeur",
    kicker: "Le même calcul, refait avec une seule hypothèse changée.",
    body: `<div class="cols c-two"><div class="panel">
        <span class="label">Et si</span>
        <div class="scn">${scenarios.map((s) => { const d = s.equity.mid - v.equity!.mid; return `<div class="sc"><div><b>${esc(s.label)}</b><span>${esc(s.detail)}</span></div>
          <div class="sv"><b>${esc(m(s.equity.mid))}</b><span class="${d >= 0 ? "up" : "down"}">${esc(signed(d))}</span></div></div>`; }).join("")}
          <div class="sc now"><div><b>Aujourd'hui</b><span>valeur retenue de tes parts</span></div><div class="sv"><b>${esc(m(v.equity!.mid))}</b></div></div></div>
      </div>${limitsPanel}</div>`,
  });
  else if (v.position.criteria.length || limits.length) slides.push({
    tag: "Pour aller plus loin", title: "Ce qui fait monter ou baisser la valeur",
    body: `<div class="cols c-two"><div class="panel">
        <span class="label">Ta place dans la fourchette du secteur : ${esc(where)}</span>
        ${v.position.criteria.length ? `<ul class="crit">${v.position.criteria.map((c) => `<li>${mark(c.score)}<span><b>${esc(c.label)}</b> ${esc(c.reading)}</span></li>`).join("")}</ul>`
          : `<p class="note">Rien ne distingue le dossier de la moyenne du secteur.</p>`}
      </div>${limitsPanel}</div>`,
  });

  // 7. Sources et méthode.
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
    tag: "Sources", title: "Sources et méthode",
    kicker: `Les repères du secteur sont des moyennes de marché publiées${o.benchDate ? `, relevées le ${o.benchDate}` : ""}.`,
    body: `<div class="cols c-src"><div>
        ${srcList(pages[0], sources.size > 4 ? " tight" : "")}
      </div><div class="panel">
        <span class="label">La méthode</span>
        ${li(["Trois méthodes, toujours, choisies selon le secteur et la situation du dossier.", "Chaque chiffre dit ce qu'il est : un fait, une hypothèse ou un repère de marché.", "La valeur retenue est la moyenne des trois, pondérée par ce que chacune apporte ici."], "hyp")}
        ${skipped.length ? `<span class="label gap">Méthodes écartées</span>${li(skipped, "src")}` : ""}
      </div></div>`,
  });
  for (const list of pages.slice(1)) slides.push({ tag: "Sources", title: "Sources (suite)", kicker: "Les autres publications citées dans cette valorisation.", body: srcList(list, " tight two") });

  const total = slides.length + 1;
  const page = (s: (typeof slides)[number], n: number) => `<section class="slide"><div class="in">
    <header class="top"><span>${esc(name)} · Valorisation</span><span>${n} / ${total}</span></header>
    <span class="tag">${esc(s.tag)}</span>
    <h2>${esc(s.title)}</h2>${s.kicker ? `<p class="kicker">${esc(s.kicker)}</p>` : ""}
    <div class="body">${s.body}</div>
    <footer class="foot"><span>${esc(by)}${o.preparedOn ? ` · ${esc(o.preparedOn)}` : ""}</span><span>Une valorisation est une fourchette, pas un prix.</span></footer>
  </div></section>`;

  const radius = Math.min(16, Math.max(0, Number(th.radius) || 8));
  const css = `
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{background:#E9E9E7;font-family:${safeFontFamily(th.font)};color:${ink};padding:24px 16px;font-variant-numeric:lining-nums}
.slide{position:relative;container-type:inline-size;width:100%;max-width:1280px;aspect-ratio:16/9;margin:0 auto 24px;background:${bg};overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.12),0 8px 24px rgba(0,0,0,.08)}
.in{position:absolute;inset:0;padding:3.4cqw 5.2cqw 2.5cqw 6cqw;display:flex;flex-direction:column;font-size:1.28cqw;line-height:1.45}
.in::before{content:"";position:absolute;left:0;top:0;bottom:0;width:.7cqw;background:${accent}}
.top,.foot{display:flex;justify-content:space-between;gap:2cqw;font-size:.92cqw;color:${muted};letter-spacing:.04em}
.top{text-transform:uppercase}
.foot{margin-top:auto;padding-top:1.1cqw;border-top:1px solid ${border}}
.tag{display:flex;align-items:center;gap:.7cqw;margin-top:1.5cqw;font-size:.92cqw;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:${accentInk}}
.tag::before{content:"";width:.62cqw;height:.62cqw;background:${accent}}
h2{font-family:${safeFontFamily(th.headingFont)};font-size:2.95cqw;line-height:1.12;font-weight:600;margin-top:.5cqw;letter-spacing:-.01em}
.kicker{font-size:1.32cqw;color:${muted};margin-top:.6cqw;max-width:86cqw}
.body{flex:1;min-height:0;margin-top:1.9cqw;display:flex;flex-direction:column;overflow:hidden}
.cols{display:grid;gap:3.2cqw;flex:1;min-height:0;align-items:start}
.c-value{grid-template-columns:36fr 64fr;align-items:center}.c-facts{grid-template-columns:47fr 53fr}.c-method{grid-template-columns:46fr 54fr}.c-two{grid-template-columns:1fr 1fr}.c-src{grid-template-columns:58fr 42fr}
.label{display:block;font-size:.92cqw;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${accentInk}}
.label.gap{margin-top:1.6cqw}
.big{font-family:${safeFontFamily(th.headingFont)};font-size:4.6cqw;line-height:1.05;font-weight:600;margin-top:.9cqw;letter-spacing:-.02em;font-variant-numeric:lining-nums tabular-nums;white-space:nowrap}
.big.mid{font-size:3.5cqw}
.range{font-size:1.38cqw;margin-top:.8cqw;font-variant-numeric:lining-nums tabular-nums}
.note{font-size:1.12cqw;color:${muted};margin-top:1.2cqw}
.note b{color:${ink};font-weight:600}
.cap{font-size:.92cqw;color:${muted};margin-top:.3cqw}
.panel{background:${surface};border:1px solid ${border};border-radius:${radius}px;padding:1.8cqw 2.1cqw}
.list{list-style:none;margin-top:.8cqw}
.list li{position:relative;padding-left:1.4cqw;margin-top:.55cqw}
.list li::before{content:"";position:absolute;left:0;top:.72cqw;width:.5cqw;height:.5cqw;border-radius:50%;background:${accent}}
.list.hyp li{font-size:1.16cqw}
.list.hyp.tight li{font-size:1.06cqw;margin-top:.42cqw}
.list.src li{font-size:1.02cqw;color:${muted}}.list.src li::before{background:${border}}
.rows{display:flex;flex-direction:column;gap:1.5cqw}
.row{display:grid;grid-template-columns:16cqw 1fr 19.5cqw;gap:1.6cqw;align-items:center}
.row b{display:block;font-weight:600;font-size:1.22cqw;line-height:1.25}
.row span{display:block;font-size:.98cqw;color:${muted};font-variant-numeric:lining-nums tabular-nums}
.row-v{text-align:right;font-variant-numeric:lining-nums tabular-nums;white-space:nowrap}
.track{position:relative;height:1cqw;border-radius:1cqw;background:${border}}
.fill{position:absolute;top:0;bottom:0;border-radius:1cqw;background:${accent};opacity:.45}
.tick{position:absolute;top:-.5cqw;bottom:-.5cqw;width:.36cqw;margin-left:-.18cqw;border-radius:.2cqw;background:${ink}}
.row.sum{border-top:1px solid ${border};padding-top:1.5cqw}
.row.sum .fill{background:${primary};opacity:.85}.row.sum b{font-size:1.34cqw}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:1.3cqw;align-content:start}
.tile{background:${surface};border:1px solid ${border};border-radius:${radius}px;padding:1.4cqw 1.6cqw;min-width:0}
.tile b{display:block;font-family:${safeFontFamily(th.headingFont)};font-size:1.9cqw;font-weight:600;margin-top:.6cqw;font-variant-numeric:lining-nums tabular-nums;white-space:nowrap}
.act{flex:1;min-height:0;display:flex;flex-direction:column;gap:1.6cqw}
.tiles.four{grid-template-columns:repeat(4,1fr)}
.tiles.four .tile{padding:1.1cqw 1.5cqw}.tiles.four .tile b{font-size:1.85cqw;margin-top:.35cqw}
.sub{display:block;font-size:.98cqw;color:${muted};margin-top:.2cqw}
.chart{flex:1;min-height:0;display:flex;flex-direction:column}
.bars,.flows{display:flex;gap:.9cqw;align-items:stretch}
.bars{flex:1;min-height:0;margin-top:.4cqw}
.flows{height:9.5cqw;margin-top:.8cqw;max-width:30cqw}
.bar{flex:1;min-width:0;display:flex;flex-direction:column;text-align:center}
.plot{flex:1;min-height:0;position:relative;border-bottom:1px solid ${border}}
.col{position:absolute;left:14%;right:14%;bottom:0;background:color-mix(in srgb,${accent} 55%,${bg});border-radius:.35cqw .35cqw 0 0;overflow:hidden}
.flows .col{background:color-mix(in srgb,${accent} 80%,${bg})}
.res{position:absolute;left:0;right:0;bottom:0;background:${primary}}
.bv{position:absolute;left:0;right:0;padding-bottom:.25cqw;font-size:.92cqw;font-weight:600;font-variant-numeric:lining-nums tabular-nums;white-space:nowrap}
.bv.neg,.bp.neg{color:${bad}}
.bm{font-size:.92cqw;color:${muted};margin-top:.35cqw}
.bp{font-size:.92cqw;font-weight:600;font-variant-numeric:lining-nums tabular-nums}
.legend{display:flex;align-items:center;gap:.6cqw;font-size:.92cqw;color:${muted}}
.legend b{font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${accentInk};margin-right:1.4cqw}
.legend .k{width:.9cqw;height:.9cqw;border-radius:.15cqw}.legend .k1{background:color-mix(in srgb,${accent} 55%,${bg})}.legend .k2{background:${primary};margin-left:1.2cqw}
.legend span{margin-left:auto}
.casc{margin-top:1cqw}
.cr{display:grid;grid-template-columns:17cqw 1fr 3.6cqw 4.6cqw;gap:1cqw;align-items:center;padding:.62cqw 0;border-bottom:1px solid ${border};font-size:1.14cqw;line-height:1.25}
.cr b{text-align:right;font-weight:600;font-variant-numeric:lining-nums tabular-nums}
.cr em{font-style:normal;text-align:right;font-size:.95cqw;color:${muted};font-variant-numeric:lining-nums tabular-nums;white-space:nowrap}
.ct{height:.9cqw}.ct i{display:block;height:100%;background:${accent};opacity:.5;border-radius:.2cqw}
.cr.last{border-bottom:0;font-weight:600;font-size:1.22cqw;padding-top:.85cqw}
.cr.last .ct i{background:${primary};opacity:1}
.cr.neg b,.cr.neg span{color:${bad}}.cr.neg .ct i{background:${bad}}
.bridge{width:100%;border-collapse:collapse;margin-top:1cqw;font-size:1.16cqw}
.bridge td{padding:.55cqw 0;border-bottom:1px solid ${border};vertical-align:top;line-height:1.3}
.bridge td:last-child{text-align:right;white-space:nowrap;font-variant-numeric:lining-nums tabular-nums;padding-left:1.5cqw}
.bridge .total td{border-bottom:0;font-weight:600;font-size:1.36cqw;padding-top:.85cqw;padding-bottom:0}
.bridge.dense{font-size:1.1cqw;margin-top:.7cqw}.bridge.dense td{padding:.36cqw 0;line-height:1.25}.bridge.dense .sub{margin-top:.05cqw}.bridge.dense .total td{font-size:1.3cqw;padding-top:.6cqw}
.members{width:100%;border-collapse:collapse;font-size:1.24cqw}
.members th{text-align:right;font-size:.92cqw;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${accentInk};padding:0 0 .9cqw 1.6cqw}
.members th:first-child,.members th:nth-child(2){text-align:left;padding-left:0}
.members td{padding:.85cqw 0 .85cqw 1.6cqw;border-top:1px solid ${border};text-align:right;font-variant-numeric:lining-nums tabular-nums;white-space:nowrap}
.members td:first-child{text-align:left;padding-left:0;white-space:normal;font-size:1.34cqw}
.members td:nth-child(2){width:26cqw;padding-left:0}
.share{height:1cqw;border-radius:1cqw;background:${border}}.share i{display:block;height:100%;border-radius:1cqw;background:${primary}}
.dot{display:inline-block;width:.8cqw;height:.8cqw;border-radius:.15cqw;margin-right:.8cqw}
.members td:first-child b{font-weight:600}
.col.stk{display:flex;flex-direction:column;background:transparent}.col.stk i{display:block;min-height:1px}
.mk{margin-top:.9cqw}
.mr{display:grid;grid-template-columns:11.5cqw 1fr 9.6cqw;gap:1.2cqw;align-items:center;padding:.62cqw 0;font-size:1.08cqw;line-height:1.2}
.mr b{text-align:right;font-weight:500;font-variant-numeric:lining-nums tabular-nums;white-space:nowrap}
.mr .track{height:.8cqw}
.mr.you{border-top:1px solid ${border};margin-top:.3cqw;padding-top:.85cqw;font-weight:600}
.mr.you .track{background:transparent;border-top:1px dashed ${border};height:0;margin-top:.1cqw}
.mr.you .tick{top:-.75cqw;bottom:-.75cqw;width:.46cqw;margin-left:-.23cqw;background:${primary}}
.mr.you b{font-weight:600;font-size:1.22cqw}
.lens,.crit{list-style:none;margin-top:.6cqw}
.lens li{display:flex;gap:.9cqw;align-items:baseline;padding:.5cqw 0;border-bottom:1px solid ${border};font-size:1.03cqw;line-height:1.33}
.lens li:last-child{border-bottom:0;padding-bottom:0}
.lens b{display:block;font-weight:600;font-size:1.14cqw}
.lens span{display:block;color:${muted}}
.lens em{display:block;font-style:normal;font-weight:500;margin-top:.15cqw}
.lens i,.crit i{font-style:normal;font-size:1cqw;width:1.2cqw;flex:none}
.up{color:${good}}.down{color:${bad}}.flat{color:${muted}}
.crit li{display:flex;gap:1cqw;align-items:baseline;margin-top:.8cqw;font-size:1.2cqw}
.crit b{font-weight:600}.crit b::after{content:" :"}
.scn{margin-top:.6cqw}
.sc{display:flex;justify-content:space-between;align-items:center;gap:2cqw;padding:1.1cqw 0;border-bottom:1px solid ${border}}
.sc b{display:block;font-weight:600;font-size:1.24cqw;line-height:1.25}
.sc span{display:block;font-size:1.02cqw;color:${muted};margin-top:.15cqw}
.sv{text-align:right;white-space:nowrap;font-variant-numeric:lining-nums tabular-nums}
.sv b{font-family:${safeFontFamily(th.headingFont)};font-size:1.7cqw}
.sv span.up{color:${good};font-weight:600}.sv span.down{color:${bad};font-weight:600}
.sc.now{border-bottom:0;padding-bottom:0}.sc.now .sv b{font-size:1.4cqw;color:${muted}}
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
.cover .kind{font-size:1.1cqw;letter-spacing:.14em;text-transform:uppercase;opacity:.8;margin-bottom:1.1cqw}
.cover h1{font-family:${safeFontFamily(th.headingFont)};font-size:6.4cqw;line-height:1.02;font-weight:600;letter-spacing:-.02em}
.cover .who{font-size:2.5cqw;margin-top:1.2cqw;font-weight:500}
.cover .when{font-size:1.5cqw;margin-top:.9cqw;opacity:.8}
.cover .foot{color:rgba(255,255,255,.72);border-top-color:rgba(255,255,255,.25);margin-top:3.4cqw}
@page{size:1280px 720px;margin:0}
@media print{body{background:#fff;padding:0}.slide{width:1280px;max-width:none;height:720px;aspect-ratio:auto;margin:0;box-shadow:none;break-after:page;page-break-after:always}.slide:last-child{break-after:auto;page-break-after:auto}}`;

  const kind = [words.label, o.place, isGroup ? `Groupe de ${o.members!.length} ${words.members}` : ""].filter(Boolean).join(" · ");
  const coverSlide = `<section class="slide cover"><div class="in">
    ${logo ? `<div class="logo"><img src="${esc(logo)}" alt=""></div>` : `<span class="mark">${esc(by)}</span>`}
    <div class="ttl"><div class="rule"></div>${kind ? `<p class="kind">${esc(kind)}</p>` : ""}<h1>Valorisation</h1><p class="who">${esc(name)}</p><p class="when">Situation à fin ${esc(asOf)}</p></div>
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
