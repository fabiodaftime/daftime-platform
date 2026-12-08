// LIVRABLE RESTAURATION — module PUR (aucun accès base, aucune IA). Pendant du trio e-commerce
// marginBridge / monthPoints / reportPlan, pour un restaurant. Doctrine : docs/Doctrine_Pilotage_Restauration_Daftime.md.
//
//   Cascade   : CA net → marge après matières → marge après personnel → résultat avant loyer → résultat d'exploitation.
//   Pont      : pourquoi le résultat a bougé — fréquentation, ticket moyen, livraison, ratio matières, personnel,
//               frais d'exploitation, loyer. Les effets s'additionnent EXACTEMENT à la variation.
//   3 points  : (1) le restaurant gagne-t-il de l'argent, et où part le CA ? (2) le remplissage couvre-t-il les
//               charges (point mort en couverts par jour) ? (3) LE point à regarder (trésorerie en tension d'abord,
//               sinon la dérive la plus coûteuse). L'IA peut reformuler ; elle ne produit aucun chiffre.
//   Plan      : structure FIXE du rapport (Le mois · Salle & ventes · Coûts & marges · Trésorerie · Les chiffres).

import { BRIDGE_LABELS, type Bridge, type BridgeKey } from "./marginBridge.ts";
import type { MonthPoint } from "./monthPoints.ts";
import type { Breakdown, DashPlan, Widget } from "./dashboardRender.ts";
import type { ReportData } from "./reportData.ts";
import type { CashOutlook } from "./cashOutlook.ts";
import { outlookLead } from "./cashEvents.ts";
import { effectiveBench, type BenchOverride } from "./benchmarks.ts";
import { pointThreshold } from "./materiality.ts";

type V = Record<string, number | null | undefined>;
const num = (x: unknown): number | null => (typeof x === "number" && isFinite(x) ? x : null);
const r2 = (x: number) => Math.round(x * 100) / 100;

// Frais d'exploitation entre la marge après personnel et le résultat avant loyer (un poste absent compte pour zéro,
// comme dans le catalogue : le pont retombe ainsi exactement sur les paliers affichés).
const EXPLOIT: [string, string][] = [["delivery_fees", "commissions de livraison"], ["payment_fees", "frais de paiement"],
  ["energy", "énergie"], ["marketing", "marketing"], ["other_opex", "autres charges"]];
export const RESTO_BRIDGE_KEYS = ["ca", "food_cost", "covers", "delivery_sales", "payroll", "rent", ...EXPLOIT.map(([k]) => k)];

const LEVELS = {
  ebitda: { label: "résultat d'exploitation", short: "Résultat" },
  marge_avant_loyer: { label: "résultat avant loyer", short: "Avant loyer" },
  marge_brute: { label: "marge après matières", short: "Après matières" },
} as const;

// ───────────────────────── PONT D'ÉCARTS ─────────────────────────
// Notation : N couverts, A ticket moyen sur place = (CA − livraison) / N, D ventes en livraison, f ratio matières.
//   CA = N·A + D ; marge après matières MB = CA·(1 − f).
//   ΔMB = ΔN·A₀·(1 − f₀) + N₁·ΔA·(1 − f₀) + ΔD·(1 − f₀) − CA₁·Δf   (identité exacte)
//   puis − Δpersonnel − Δfrais d'exploitation − Δloyer.
// Niveau : résultat d'exploitation si personnel ET loyer connus des deux côtés ; résultat avant loyer si le loyer
// manque ; marge après matières si le personnel manque (dit explicitement dans `missing`).
export function restaurantBridge(cur: V, base: V, baseLabel: string): Bridge | null {
  if (["ca", "food_cost"].some((k) => num(cur[k]) == null || num(base[k]) == null) || !(num(cur.ca)! > 0) || !(num(base.ca)! > 0)) return null;
  const both = (k: string) => num(cur[k]) != null && num(base[k]) != null;
  const level: keyof typeof LEVELS = both("payroll") ? (both("rent") ? "ebitda" : "marge_avant_loyer") : "marge_brute";
  const hasCovers = both("covers") && num(cur.covers)! > 0 && num(base.covers)! > 0;
  const hasDelivery = both("delivery_sales") && (num(cur.delivery_sales)! !== 0 || num(base.delivery_sales)! !== 0);

  const side = (v: V) => {
    const ca = num(v.ca)!, D = hasDelivery ? num(v.delivery_sales)! : 0, N = hasCovers ? num(v.covers)! : 0;
    return { ca, f: num(v.food_cost)! / ca, N, D, A: hasCovers ? (ca - D) / N : 0,
      payroll: level === "marge_brute" ? 0 : num(v.payroll)!,
      exploit: level === "marge_brute" ? 0 : EXPLOIT.reduce((s, [k]) => s + (num(v[k]) ?? 0), 0),
      rent: level === "ebitda" ? num(v.rent)! : 0 };
  };
  const b = side(base), c = side(cur);
  const margin = (s: typeof b) => s.ca * (1 - s.f) - s.payroll - s.exploit - s.rent;

  const eff: Partial<Record<BridgeKey, number>> = {};
  if (hasCovers) {
    eff.couverts = (c.N - b.N) * b.A * (1 - b.f);
    eff.ticket = c.N * (c.A - b.A) * (1 - b.f);
    if (hasDelivery) eff.livraison = (c.D - b.D) * (1 - b.f);
  } else eff.activite = (c.ca - b.ca) * (1 - b.f);
  eff.matieres = -c.ca * (c.f - b.f);
  if (level !== "marge_brute") { eff.personnel = -(c.payroll - b.payroll); eff.exploitation = -(c.exploit - b.exploit); }
  if (level === "ebitda") eff.loyer = -(c.rent - b.rent);

  // Un poste de frais lu sur un seul des deux mois gonfle l'écart : on le dit plutôt que de le masquer.
  const oneSided = level === "marge_brute" ? [] : EXPLOIT.filter(([k]) => (num(cur[k]) != null) !== (num(base[k]) != null)).map(([, l]) => l);
  const missing = [
    level === "marge_brute" ? "personnel inconnu sur l'un des deux mois : pont limité à la marge après matières"
      : level === "marge_avant_loyer" ? "loyer inconnu sur l'un des deux mois : pont limité au résultat avant loyer" : "",
    !hasCovers ? "couverts inconnus sur l'un des deux mois : fréquentation et ticket moyen non séparés" : "",
    oneSided.length ? `${oneSided.join(", ")} : lu sur un seul des deux mois, compté pour zéro sur l'autre` : "",
  ].filter(Boolean).join(" ; ");

  const from = margin(b), to = margin(c);
  const effects = (Object.entries(eff) as [BridgeKey, number][])
    .filter(([k, v]) => Math.abs(v) >= 0.005 || k === "couverts" || k === "activite")
    .map(([key, v]) => ({ key, label: BRIDGE_LABELS[key], value: r2(v), pts: r2((v / c.ca) * 100) }))
    .sort((x, y) => Math.abs(y.value) - Math.abs(x.value));
  return { level, levelLabel: LEVELS[level].label, levelShort: LEVELS[level].short, base: baseLabel,
    from: r2(from), to: r2(to), delta: r2(to - from), effects, ...(missing ? { missing } : {}) };
}

// ───────────────────────── LES 3 POINTS DU MOIS ─────────────────────────
type Fc = Pick<CashOutlook, "start" | "low" | "below_zero" | "plan" | "scheduled" | "source" | "events">;
/** pct : seuil du dossier (% du CA) ; benchmarks : repères ajustés du dossier (prime cost). Audit C35. */
export interface RestaurantPointsExtra { prev?: V | null; pct?: number; benchmarks?: Record<string, BenchOverride> }

export function selectRestaurantPoints(v: V, bridge: Bridge | null, currency = "EUR", forecast?: Fc | null, extra: RestaurantPointsExtra = {}): MonthPoint[] {
  const cur = (x: number) => { try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(x); } catch { return `${Math.round(x).toLocaleString("fr-FR")} ${currency}`; } };
  const dec = (x: number, d = 1) => x.toLocaleString("fr-FR", { maximumFractionDigits: d });
  const pct = (x: number) => `${dec(x)} %`;
  const signed = (x: number) => `${x >= 0 ? "+" : "−"}${cur(Math.abs(x))}`;
  const n = (k: string) => num(v[k]);
  const p = (k: string) => num(extra.prev?.[k]);
  const dfr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const out: MonthPoint[] = [];
  const ca = n("ca");

  // (1) Le restaurant gagne-t-il de l'argent, pourquoi ça a bougé, et où part le CA ?
  const lvl = (["ebitda", "marge_avant_loyer", "marge_brute"] as const).find((k) => n(k) != null);
  const pc = n("prime_cost_rate");
  // Repère prime cost : celui du rapport (benchmarks.ts, ajustable par dossier), jamais recopié ici (C35).
  const pcB = effectiveBench("prime_cost_rate", "restaurant", extra.benchmarks);
  const pcGood = pcB?.good ?? 60, pcWarn = pcB?.warn ?? 65;
  if (lvl && ca && ca > 0) {
    const m = n(lvl)!, rate = (m / ca) * 100, L = LEVELS[lvl].label;
    const top = bridge && bridge.level === lvl ? bridge.effects.find((e) => Math.abs(e.value) >= 1) : undefined;
    const why = bridge && bridge.level === lvl && Math.abs(bridge.delta) >= 1
      ? ` ${bridge.delta >= 0 ? "En hausse" : "En baisse"} de ${cur(Math.abs(bridge.delta))} vs ${bridge.base}${top ? `, d'abord à cause de : ${top.label.toLowerCase()} (${signed(top.value)})` : ""}.` : "";
    const fc = n("food_cost_rate"), pr = n("payroll_rate"), rr = n("rent_rate");
    const parts = [fc != null && `${dec(fc)} partent en matières`, pr != null && `${dec(pr)} en personnel${pc != null ? ` (prime cost : ${pct(pc)})` : ""}`, rr != null && lvl === "ebitda" && `${dec(rr)} en loyer`].filter(Boolean) as string[];
    const split = parts.length >= 2 ? ` Sur 100 de CA, ${parts.slice(0, -1).join(", ")} et ${parts[parts.length - 1]}.` : "";
    const caveat = lvl === "marge_brute" ? " Personnel inconnu : on ne sait pas encore ce qu'il te reste après ton équipe."
      : lvl === "marge_avant_loyer" ? " Loyer inconnu : ce n'est pas encore ton résultat."
      : n("energy") == null && n("other_opex") == null ? " Énergie et autres charges non lues : ce résultat est surévalué." : "";
    const head = m >= 0 ? `Ton restaurant dégage ${cur(m)} de ${L} (${pct(rate)} du CA).`
      : lvl === "ebitda" ? `Ton restaurant perd ${cur(-m)} ce mois (${L} : ${pct(rate)} du CA).` : `Ta ${L} est négative : ${cur(m)} (${pct(rate)} du CA).`;
    out.push({ key: "gagne", tone: m < 0 || (lvl === "ebitda" && rate < 5) || (pc != null && pc > pcWarn) ? "warn" : lvl === "ebitda" && rate >= 10 ? "good" : "info",
      text: `${head}${why}${split}${caveat}` });
  }

  // (2) Le remplissage couvre-t-il les charges ? Point mort en couverts par jour (jamais une norme externe).
  const be = n("breakeven_covers_day"), cpd = n("covers_per_day"), beCa = n("breakeven_ca"), sm = n("safety_margin");
  if (be != null && cpd != null && ca != null && beCa != null && sm != null) {
    const need = Math.ceil(be), have = Math.round(cpd);
    if (sm >= 0) {
      out.push({ key: "point_mort", tone: sm >= 20 ? "good" : sm >= 10 ? "info" : "warn",
        text: `Il te faut ${need} couverts par jour pour couvrir tes charges ; tu en fais ${have} : marge de sécurité de ${pct(sm)}${sm < 10 ? ", trop mince pour absorber un mois creux" : ""}.` });
    } else {
      const covers = n("covers");
      const perCover = covers && covers > 0 ? (beCa - ca) / covers : null;
      out.push({ key: "point_mort", tone: "warn",
        text: `Tu es sous ton point mort : ${have} couverts par jour, alors qu'il en faut ${need} pour couvrir tes charges (${cur(beCa)} de CA par mois). Il manque ${Math.max(1, need - have)} couverts par jour${perCover != null ? `, ou ${cur(perCover)} de plus par couvert` : ""}.` });
    }
  } else if (beCa != null && ca != null && sm != null) {
    out.push({ key: "point_mort", tone: sm >= 20 ? "good" : sm >= 10 ? "info" : "warn",
      text: sm >= 0 ? `Ton point mort est à ${cur(beCa)} de CA par mois ; tu en fais ${cur(ca)} : marge de sécurité de ${pct(sm)}.`
        : `Tu es sous ton point mort : ${cur(ca)} de CA ce mois, alors qu'il en faut ${cur(beCa)} pour couvrir tes charges.` });
  } else if (pc != null) {
    out.push({ key: "prime_cost", tone: pc > pcWarn ? "warn" : pc <= pcGood ? "good" : "info",
      text: `Matières et personnel (prime cost) absorbent ${pct(pc)} de ton CA${pc > pcWarn ? ` : au-delà de ${pcWarn} %, il ne reste presque rien pour le loyer et ton résultat` : pc <= pcGood ? ` : c'est tenu (repère : ${pcGood} à ${pcWarn} % au plus)` : ` : dans le haut du repère (${pcGood} à ${pcWarn} % au plus)`}. Loyer inconnu : ton point mort ne peut pas encore être calculé.` });
  } else if (n("food_cost_rate") != null) {
    out.push({ key: "matieres", tone: "info",
      text: `Tes matières pèsent ${pct(n("food_cost_rate")!)} de ton CA. Personnel et loyer inconnus : impossible de dire encore si ton remplissage couvre tes charges.` });
  }

  // (3) LE point à regarder : trésorerie en tension (projection) > dérive la plus coûteuse > trésorerie sereine.
  const fixedDue = forecast?.scheduled?.length ? (() => {
    const s = [...forecast.scheduled!].sort((a, b) => b.amount * b.days.length - a.amount * a.days.length);
    return { total: s.reduce((t, x) => t + x.amount * x.days.length, 0), names: s.slice(0, 3).map((x) => x.counterparty) };
  })() : null;
  // Échéance notée au dossier la plus lourde dans la fenêtre (loyer annuel, impôt, matériel) : elle explique souvent le point bas.
  const noted = [...(forecast?.events ?? [])].filter((o) => o.amount < 0).sort((a, b) => a.amount - b.amount)[0];
  const dueTxt = (fixedDue && fixedDue.total > 0 ? ` Échéances fixes ${forecast?.source === "books" ? "retenues" : "repérées"} : ${cur(fixedDue.total)} par mois (${fixedDue.names.join(", ")}).` : "")
    + (noted ? ` Échéance notée : ${noted.label}, ${cur(-noted.amount)} le ${dfr(noted.date)}.` : "");
  const cashEnd = n("cash_end");
  const cashVar = n("cash_variation") ?? (cashEnd != null && n("cash_start") != null ? cashEnd - n("cash_start")! : null);
  const tension = forecast && (forecast.below_zero || forecast.low.balance < forecast.start.balance * 0.5);
  if (tension) {
    out.push({ key: "tresorerie", tone: "warn",
      text: (forecast!.below_zero
        ? `${outlookLead(forecast)}, ta trésorerie passe sous zéro le ${dfr(forecast!.below_zero)} (point bas ${cur(forecast!.low.balance)} le ${dfr(forecast!.low.date)}, sur 13 semaines).`
        : `${outlookLead(forecast)}, ta trésorerie descend à ${cur(forecast!.low.balance)} le ${dfr(forecast!.low.date)} (point bas sur 13 semaines, contre ${cur(forecast!.start.balance)} aujourd'hui).`) + dueTxt });
    return out.slice(0, 3);
  }
  if (!forecast && cashVar != null && cashEnd != null && cashVar < 0 && (cashEnd <= 0 || -cashVar > Math.abs(cashEnd) * 0.1)) {
    const months = cashEnd > 0 ? Math.floor(cashEnd / -cashVar) : 0;
    out.push({ key: "tresorerie", tone: "warn",
      text: `Ta trésorerie a baissé de ${cur(-cashVar)} ce mois (${cur(cashEnd)} en fin de mois)${cashEnd > 0 ? ` : à ce rythme, ${months >= 1 ? `environ ${months} mois` : "moins d'un mois"} devant toi` : ""}.` });
    return out.slice(0, 3);
  }

  const cand: { impact: number; point: MonthPoint }[] = [];
  // Ratio matières qui dérape : chaque point de CA en plus de matières est un point de marge en moins.
  const fcr = n("food_cost_rate"), pfcr = p("food_cost_rate");
  if (ca && fcr != null && pfcr != null && fcr - pfcr >= 1.5) {
    const lost = ((fcr - pfcr) / 100) * ca;
    cand.push({ impact: lost, point: { key: "matieres", tone: "warn",
      text: `Ton ratio matières est passé de ${pct(pfcr)} à ${pct(fcr)} du CA : ${cur(lost)} de marge en moins ce mois. À vérifier : prix d'achat, portions, pertes et offerts.` } });
  }
  // Personnel : distinguer une équipe qui grossit d'un planning qui n'a pas suivi la baisse d'activité.
  const prr = n("payroll_rate"), pprr = p("payroll_rate"), pay = n("payroll"), ppay = p("payroll"), pca = p("ca");
  if (ca && prr != null && pprr != null && prr - pprr >= 2) {
    const lost = ((prr - pprr) / 100) * ca;
    const flat = pay != null && ppay != null && ppay > 0 && Math.abs(pay / ppay - 1) <= 0.03 && pca != null && ca < pca;
    cand.push({ impact: lost, point: { key: "personnel", tone: "warn",
      text: `Ton personnel pèse ${pct(prr)} du CA contre ${pct(pprr)} le mois dernier : ${cur(lost)} de plus qu'à ratio égal. ` +
        (flat ? "Ta masse salariale n'a pas bougé, c'est le CA qui a baissé : le planning n'a pas suivi l'activité." : "À vérifier : heures supplémentaires, extras, embauches.") } });
  }
  // Livraison : commission des plateformes qui monte, ou part de la livraison qui grossit (ventes à plus faible marge).
  const dfr8 = n("delivery_fee_rate"), pdfr = p("delivery_fee_rate"), ds = n("delivery_sales"), dsh = n("delivery_share"), pdsh = p("delivery_share");
  if (ds && dfr8 != null && pdfr != null && dfr8 - pdfr >= 2) {
    const lost = ((dfr8 - pdfr) / 100) * ds;
    cand.push({ impact: lost, point: { key: "livraison", tone: "warn",
      text: `Les plateformes de livraison te prennent ${pct(dfr8)} de tes ventes livrées contre ${pct(pdfr)} le mois dernier : ${cur(lost)} de commissions en plus ce mois.` } });
  } else if (ca && ds && dfr8 != null && dsh != null && pdsh != null && dsh - pdsh >= 5 && dfr8 >= 15) {
    const lost = ((dsh - pdsh) / 100) * ca * (dfr8 / 100);
    cand.push({ impact: lost, point: { key: "livraison", tone: "info",
      text: `La livraison est passée de ${pct(pdsh)} à ${pct(dsh)} de ton CA, et les plateformes en gardent ${pct(dfr8)} : ce CA-là rapporte moins que la salle (${cur(lost)} de commissions sur le CA déplacé).` } });
  }
  // Remises et offerts qui gonflent.
  const dr = n("discount_rate"), pdr = p("discount_rate"), gross = n("gross_sales");
  if (gross && dr != null && pdr != null && dr - pdr >= 1.5) {
    const lost = ((dr - pdr) / 100) * gross;
    cand.push({ impact: lost, point: { key: "remises", tone: "warn",
      text: `Remises et offerts représentent ${pct(dr)} de tes ventes brutes contre ${pct(pdr)} le mois dernier : ${cur(lost)} de CA en moins ce mois.` } });
  }
  // Dérive la plus coûteuse du pont d'écarts (hors fréquentation), si elle n'est pas déjà citée.
  const cited = new Set(cand.map((c) => c.point.key));
  const KEY_OF: Partial<Record<BridgeKey, string>> = { matieres: "matieres", personnel: "personnel", livraison: "livraison" };
  const drift = bridge?.effects.filter((e) => e.value < 0 && e.key !== "couverts" && e.key !== "activite" && !cited.has((KEY_OF[e.key] ?? "") as MonthPoint["key"])
    && !(out[0]?.text.includes(e.label.toLowerCase()))).sort((a, b) => a.value - b.value)[0];
  if (drift && Math.abs(drift.value) >= pointThreshold(ca, extra.pct)) // moitié du seuil du dossier (C35)
    cand.push({ impact: -drift.value, point: { key: "derive", tone: "warn", text: `À regarder : ${drift.label.toLowerCase()} te coûte ${cur(-drift.value)} de résultat vs ${bridge!.base}.` } });

  const pick = cand.sort((a, b) => b.impact - a.impact)[0];
  if (pick) out.push(pick.point);
  else if (forecast) {
    const drop = cashVar != null && cashVar < 0;
    out.push({ key: "tresorerie", tone: "good",
      text: `${drop ? `Ta trésorerie a baissé de ${cur(-cashVar!)} ce mois, mais ta` : "Ta"} projection à 13 semaines${forecast.source === "books" ? ", estimée depuis ta comptabilité," : ""} reste solide : point bas ${cur(forecast.low.balance)} le ${dfr(forecast.low.date)}.${dueTxt}` });
  } else {
    const cov = n("covers"), pcov = p("covers"), tk = n("ticket_moyen"), ptk = p("ticket_moyen");
    if (cov != null && pcov != null && pcov > 0 && tk != null && ptk != null && ptk > 0) {
      const dc = (cov / pcov - 1) * 100, dt = (tk / ptk - 1) * 100;
      out.push({ key: "activite", tone: dc >= 0 && dt >= 0 ? "good" : "info",
        text: `Activité : ${Math.round(cov).toLocaleString("fr-FR")} couverts (${dc >= 0 ? "+" : "−"}${pct(Math.abs(dc))} vs le mois dernier) pour un ticket moyen de ${cur(tk)} (${dt >= 0 ? "+" : "−"}${pct(Math.abs(dt))}).` });
    }
  }
  return out.slice(0, 3);
}

// ───────────────────────── RÉPARTITION « OÙ PART LE CA » ─────────────────────────
// Chaque poste de la cascade + ce qu'il reste : la somme fait exactement le CA (résultat positif uniquement).
export function caSplit(v: V): Breakdown | null {
  const ca = num(v.ca), eb = num(v.ebitda);
  if (ca == null || ca <= 0 || eb == null) return null;
  const rows = ([["food_cost", "Matières"], ["payroll", "Personnel"], ["rent", "Loyer & charges d'occupation"], ["delivery_fees", "Commissions de livraison"],
    ["payment_fees", "Frais de paiement"], ["energy", "Énergie"], ["marketing", "Marketing"], ["other_opex", "Autres charges"]] as [string, string][])
    .map(([k, label]) => ({ label, value: num(v[k]) ?? 0 })).filter((r) => r.value > 0);
  if (eb > 0) rows.push({ label: "Ce qu'il te reste (résultat d'exploitation)", value: eb });
  return rows.length >= 3 ? { label: eb > 0 ? "Où part chaque 100 de CA" : "Où part ton CA (charges supérieures au CA ce mois)", rows } : null;
}

// ───────────────────────── PLAN DU RAPPORT ─────────────────────────
export const RESTAURANT_PAGES = ["Le mois", "Compte de résultat", "Salle & ventes", "Coûts & marges", "Trésorerie", "Les chiffres"] as const;
// Compte de résultat, dans l'ordre de la cascade. `totals` = paliers (en gras) ; `details` = lignes « dont » ;
// tout le reste est une charge. Un poste absent du mois n'apparaît pas (et il est signalé sous le tableau).
export const RESTAURANT_PNL = {
  metrics: ["ca", "food_sales", "beverage_sales", "service_charge", "food_cost", "beverage_cost", "marge_brute", "payroll", "marge_personnel",
    "delivery_fees", "payment_fees", "energy", "marketing", "other_opex", "marge_avant_loyer", "rent", "ebitda",
    "da", "resultat_exploitation", "taxes", "resultat_net"],
  totals: ["ca", "marge_brute", "marge_personnel", "marge_avant_loyer", "ebitda", "resultat_exploitation", "resultat_net"],
  details: ["food_sales", "beverage_sales", "service_charge", "beverage_cost"],
};
const PNL_EXPECTED: [string, string][] = [["payroll", "le personnel"], ["rent", "le loyer"], ["energy", "l'énergie"], ["payment_fees", "les frais de paiement"]];
const COST_IDS = ["food_cost", "payroll", "rent", "delivery_fees", "payment_fees", "energy", "marketing", "other_opex"];
export const RESTAURANT_HEAD_KPIS = ["ebitda", "marge_ebitda", "prime_cost_rate", "covers_per_day", "ca", "cash_end"];
export const RESTAURANT_CHAIN = ["ca", "marge_brute", "marge_personnel", "marge_avant_loyer", "ebitda"];

/** Le livrable restauration s'applique dès que le CA et les matières sont connus (premier palier de la cascade). */
export const isRestaurantReport = (d: ReportData) => d.sector === "restaurant" && ["ca", "marge_brute"].every((k) => d.metrics[k]?.value != null);

export function buildRestaurantPlan(d: ReportData, forced: Widget[] = [], tailor: { kpis?: string[] } = {}): DashPlan {
  const has = (id: string) => d.metrics[id]?.value != null;
  const pick = (...ids: string[]) => ids.filter(has);
  const months = d.history.months.length;
  // Une évolution se montre dès deux mois connus (le mois et le précédent) : pas besoin d'attendre un trimestre.
  const trend = (id: string) => months >= 2 && (d.history.series[id] ?? []).filter((x) => x != null).length >= 2;
  const span = `${months} derniers mois`;
  const changed = (id: string) => d.metrics[id]?.value != null && d.metrics[id]?.change_pct != null;
  const bk = (...keys: string[]) => keys.find((k) => d.breakdowns?.[k]?.rows?.length);
  const kpis = (title: string | undefined, ...ids: string[]): Widget | null => { const m = pick(...ids).slice(0, 5); return m.length >= 2 ? { type: "kpi_row", ...(title ? { title } : {}), items: m.map((metric) => ({ metric })) } : null; };
  const W = (w: Widget | null | false | undefined | "" | 0) => (w ? [w] : []);
  const pages: DashPlan["pages"] = [];

  // 1. LE MOIS — le résultat d'abord ; le palier de tête retombe sur ce qui est connu (loyer ou personnel absent).
  const topLevel = pick("ebitda", "marge_avant_loyer", "marge_personnel", "marge_brute")[0];
  const head = [...new Set([...(tailor.kpis ?? []), ...(topLevel && topLevel !== "ebitda" ? [topLevel] : []), ...RESTAURANT_HEAD_KPIS, "food_cost_rate", "payroll_rate"])].filter(has).slice(0, 6);
  const chain = pick(...RESTAURANT_CHAIN);
  const rateOfTop = has("marge_ebitda") ? "marge_ebitda" : has("prime_cost_rate") ? "prime_cost_rate" : "food_cost_rate";
  const costs = pick(...COST_IDS).filter((k) => (d.metrics[k].value as number) > 0).sort((a, b) => (d.metrics[b].value as number) - (d.metrics[a].value as number));
  pages.push({ key: "mois", title: RESTAURANT_PAGES[0], widgets: [
    { type: "points", title: "Les 3 points du mois" },
    ...W(head.length && { type: "kpi_row", items: head.map((metric) => ({ metric })) }),
    ...W(chain.length >= 3 && { type: "waterfall", title: has("ebitda") ? "Du CA net à ton résultat d'exploitation" : "Du CA net à ce qu'il te reste", metrics: chain }),
    ...W(d.mainBridge && { type: "bridge" }),
    ...W(bk("ca_split") && { type: "share", breakdown: "ca_split" }),
    // Résultat d'exploitation inconnu (loyer manquant) : la répartition des charges connues reste montrée.
    ...W(!bk("ca_split") && costs.length >= 3 && { type: "share", title: "Tes charges du mois : qui pèse combien", metrics: costs }),
    ...W(trend("ca") && trend(rateOfTop) && { type: "combo", title: `CA et ${(d.metrics[rateOfTop]?.label ?? "").toLowerCase()} — ${span}`, metrics: ["ca"], line: rateOfTop }),
    ...W(trend("ca") && !trend(rateOfTop) && { type: "line", title: `CA — ${span}`, metrics: ["ca"] }),
    ...W(topLevel && trend(topLevel) && { type: "line", title: `${d.metrics[topLevel]?.label ?? "Résultat"} — ${span}`, metrics: [topLevel] }),
  ] });

  // 2. COMPTE DE RÉSULTAT — le tableau complet du mois (montant, part du CA, mois précédent, écart), puis ce qui a bougé.
  const pnlIds = pick(...RESTAURANT_PNL.metrics);
  const missing = PNL_EXPECTED.filter(([k]) => !has(k)).map(([, l]) => l);
  const pnlNote = [
    missing.length ? `Postes non lus ce mois : ${missing.join(", ")}. Le résultat affiché ne les compte pas.` : "",
    !has("ebitda") && !has("rent") ? "Sans le loyer, le résultat d'exploitation n'est pas calculé : le tableau s'arrête au résultat avant loyer." : "",
  ].filter(Boolean).join(" ");
  const costTrend = costs.filter(trend).slice(0, 5); // les cinq plus lourdes : au-delà, l'empilement ne se lit plus
  const compare = ["ca", "food_cost", "payroll", "rent", "energy"].filter(changed);
  const moved = ["ca", ...costs].filter(changed);
  const resultat: Widget[] = [
    ...W(pnlIds.filter((x) => RESTAURANT_PNL.totals.includes(x)).length >= 2 && { type: "pnl", title: "Compte de résultat du mois", metrics: pnlIds,
      totals: RESTAURANT_PNL.totals, details: RESTAURANT_PNL.details, ...(pnlNote ? { text: pnlNote } : {}) }),
    ...W(compare.length >= 3 && { type: "comparison", title: "Ce mois face au mois précédent", metrics: compare }),
    ...W(costs.length >= 3 && { type: "ranking", title: "Tes charges, de la plus lourde à la plus légère", metrics: costs }),
    ...W(costTrend.length >= 2 && { type: "stacked", title: `Tes charges mois par mois — ${span}`, metrics: costTrend }),
    ...W(moved.length >= 3 && { type: "diverging", title: "Ce qui a le plus bougé depuis le mois précédent (%)", metrics: moved }),
  ];
  if (resultat.some((w) => w.type === "pnl")) pages.push({ key: "resultat", title: RESTAURANT_PAGES[1], widgets: resultat });

  // 3. SALLE & VENTES — fréquentation, ticket, mix de la carte, canaux.
  const catBk = bk("category_performance", "sales_by_category");
  const chanBk = bk("channel_performance", "sales_by_channel");
  const salle: Widget[] = [
    ...W(kpis(undefined, "covers", "ticket_moyen", "ca_par_jour", "seat_turnover", "revpash")),
    ...W(bk("daily_sales") && { type: "calendar", title: "Ventes par jour", breakdown: "daily_sales" }),
    ...W(bk("sales_by_service") && { type: "ranking", title: "Ventes par service", breakdown: "sales_by_service" }),
    ...W(catBk && (d.breakdowns?.[catBk]?.columns?.length
      ? { type: "matrix_table", title: "Ventes par famille de la carte", breakdown: catBk, highlight: "both", total_row: true }
      : { type: "ranking", title: "Ventes par famille de la carte", breakdown: catBk })),
    ...W(bk("top_products") && { type: "ranking", title: "Meilleures ventes de la carte", breakdown: "top_products" }),
    ...W(pick("food_sales", "beverage_sales").length === 2 && { type: "donut", title: "Nourriture et boissons", metrics: ["food_sales", "beverage_sales"] }),
    ...W(chanBk && (d.breakdowns?.[chanBk]?.columns?.length
      ? { type: "matrix_table", title: "Sur place, à emporter, livraison", breakdown: chanBk, highlight: "both", total_row: true }
      : { type: "share", title: "Sur place, à emporter, livraison", breakdown: chanBk })),
    ...W(kpis("Mix et remises", "beverage_share", "delivery_share", "discount_rate", "gross_sales")),
    ...W(trend("covers") && trend("ticket_moyen") && { type: "combo", title: `Couverts et ticket moyen — ${span}`, metrics: ["covers"], line: "ticket_moyen" }),
    ...W(trend("ca_par_jour") && { type: "line", title: `CA moyen par jour — ${span}`, metrics: ["ca_par_jour"] }),
    ...W(bk("payments_by_method") && { type: "share", title: "Encaissements par moyen de paiement", breakdown: "payments_by_method" }),
  ];
  if (salle.length >= 2) pages.push({ key: "salle", title: RESTAURANT_PAGES[2], widgets: salle });

  // 4. COÛTS & MARGES — les ratios que le restaurateur pilote, par couvert, le point mort, la livraison.
  const ratioTrend = ["food_cost_rate", "payroll_rate", "rent_rate"].filter(trend);
  const couts: Widget[] = [
    ...W(kpis(undefined, "food_cost_rate", "payroll_rate", "prime_cost_rate", "rent_rate", "marge_ebitda")),
    ...W(ratioTrend.length >= 2 && { type: "line", title: `Matières, personnel, loyer : part du CA — ${span}`, metrics: ratioTrend }),
    ...W(kpis("Ton point mort", "breakeven_covers_day", "covers_per_day", "safety_margin", "breakeven_ca", "fixed_costs")),
    ...W(pick("covers_per_day", "breakeven_covers_day").length === 2 && { type: "bar", title: "Couverts par jour : ta moyenne face à ton point mort", metrics: ["covers_per_day", "breakeven_covers_day"] }),
    ...W(pick("ca", "breakeven_ca").length === 2 && { type: "bar", title: "Ton CA face au CA à atteindre pour couvrir tes charges", metrics: ["ca", "breakeven_ca"] }),
    ...W(kpis("Par couvert", "ticket_moyen", "food_cost_per_cover", "payroll_per_cover", "marge_par_couvert")),
    ...W(pick("ticket_moyen", "food_cost_per_cover", "payroll_per_cover", "marge_par_couvert").length >= 3 && { type: "bar", title: "Ce que rapporte et ce que coûte un couvert",
      metrics: pick("ticket_moyen", "food_cost_per_cover", "payroll_per_cover", "marge_par_couvert") }),
    ...W(has("delivery_sales") && kpis("Livraison", "delivery_sales", "delivery_fees", "delivery_fee_rate", "delivery_margin", "delivery_share")),
    ...W(kpis("Cuisine, bar et productivité", "kitchen_cost_rate", "beverage_cost_rate", "ca_par_heure", "ca_par_employe")),
    ...W(bk("purchases_by_supplier") && { type: "ranking", title: "Achats par fournisseur", breakdown: "purchases_by_supplier" }),
  ];
  if (couts.length >= 2) pages.push({ key: "couts", title: RESTAURANT_PAGES[3], widgets: couts });

  // 5. TRÉSORERIE — « je tiens ? » : 13 semaines, puis les échéances fixes qui arrivent.
  const cash: Widget[] = [
    ...W(kpis(undefined, "cash_end", "cash_variation", "cash_start")),
    ...W(has("cash_end") && has("fixed_costs") && { type: "cash_cover" }),
    ...W(d.cashForecast && { type: "cash_forecast" }),
    ...W((d.cashForecast?.scheduled?.length || d.cashForecast?.events?.length || d.cashForecast?.later?.length) && { type: "scheduled" }),
    ...W(d.paymentLevers?.items?.length && { type: "payment_levers" }),
    ...W(trend("cash_end") && { type: "line", title: `Trésorerie de fin de mois — ${span}`, metrics: ["cash_end"] }),
    ...W(pick("cash_start", "cash_end").length === 2 && { type: "bar", title: "Trésorerie : début et fin de mois", metrics: ["cash_start", "cash_end"] }),
    ...W(pick("ebitda", "cash_variation").length === 2 && { type: "bar", title: "Ce que tu as gagné et ce qui est resté en caisse ce mois-ci", metrics: ["ebitda", "cash_variation"] }),
    ...W(trend("ebitda") && trend("cash_variation") && { type: "line", title: `Résultat d'exploitation et variation de trésorerie — ${span}`, metrics: ["ebitda", "cash_variation"] }),
  ];
  if (cash.length >= 2 || d.cashForecast) pages.push({ key: "tresorerie", title: RESTAURANT_PAGES[4], widgets: cash });

  // 6. LES CHIFFRES — une table par section (vérification, export).
  const tables: Widget[] = d.sections.filter((s) => s.rows.some((r) => typeof r.value === "number"))
    .map((s) => ({ type: "table", title: s.label, metrics: s.rows.map((r) => r.id!).filter(Boolean) }));
  if (tables.length) pages.push({ key: "chiffres", title: RESTAURANT_PAGES[5], widgets: tables });

  // Graphiques OBLIGATOIRES du client : ajoutés à la page qui leur correspond, sans doublon ni graphe vide.
  const sig = (x: Widget) => `${x.type}:${(x.metrics ?? []).join(",")}:${x.breakdown ?? ""}`;
  for (const w of forced) {
    const ids = [...(w.items?.map((i) => i.metric) ?? []), ...(w.metrics ?? [])];
    if (w.breakdown ? !d.breakdowns?.[w.breakdown]?.rows?.length : !ids.some(has)) continue;
    if (pages.some((pg) => pg.widgets.some((x) => sig(x) === sig(w)))) continue;
    const hint = `${ids.join(" ")} ${w.breakdown ?? ""}`;
    const dest = w.type === "pnl" ? pages.find((pg) => pg.key === "resultat")
      : /cash|treso/i.test(hint) ? pages.find((pg) => pg.key === "tresorerie")
      : /cost|rate|payroll|rent|breakeven|supplier/i.test(hint) ? pages.find((pg) => pg.key === "couts")
      : /cover|ticket|sales|product|channel|service/i.test(hint) ? pages.find((pg) => pg.key === "salle") : undefined;
    (dest ?? pages[0]).widgets.push(w);
  }
  return { pages };
}
