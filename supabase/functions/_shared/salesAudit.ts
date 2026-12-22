// CYCLE VENTES ET ENCAISSEMENTS (restauration) : les tests d'un auditeur, de la caisse jusqu'à la banque. Module PUR.
//   1. Ventes jour par jour : la somme des jours donne le mois, chaque jour se recalcule, aucun jour ne manque.
//   2. Modes de paiement : ce que la caisse dit avoir encaissé couvre les ventes.
//   3. Cartes : caisse ↔ relevé du terminal ↔ versements en banque, frais recalculés au taux.
//   4. Espèces : ventes en espèces ↔ dépôts en banque.
//   5. Livraison : caisse ↔ relevé des plateformes ↔ versements, commission recalculée.
//   6. Remises, offerts et annulations : niveau du mois et jours inhabituels.
// Chaque test ne tourne que si ses pièces sont là ; sinon il est listé « non couvert » avec la pièce qui manque.

import { ANY_COUNTRY, type CountryLex } from "./countryParams.ts";
import type { Control } from "./controls.ts";
import type { BankMove } from "./parsers.ts";
import type { DayFacts, DeliveryRow, PieceFacts, PspRow } from "./pieceFacts.ts";
import { agrees, detailText, gapFields, type AuditCarry, type NotCovered, type Thresholds } from "./auditPlan.ts";
import type { CatalogLine } from "./templates.ts";
import type { DocKind } from "./docKinds.ts";
import type { FileExtract } from "./reconcile.ts";
import { convert } from "./fx.ts";
import { isOwnTransfer } from "./paymentAccounts.ts";
import { FLOOR, roundingTol } from "./materiality.ts"; // arrondi : une unité de la devise du dossier (C35)

// Modes de paiement d'un rapport de caisse qui n'est pas un tableau (PDF, photo du Z) : repères lus par l'IA en plus
// des postes (identifiants « _… »), retirés des pièces avant l'arbitrage. Le détail par jour, quand il existe, prime.
const aux = (id: string, label: string, hint: string): CatalogLine => ({ id, label, section: "aux", hint });
const TENDER_AUX = [
  aux("_tender_cards", "Total du mois encaissé par CARTE et paiements électroniques (cartes, portefeuilles mobiles, sans contact, QR)", "repère de contrôle : seulement si le rapport détaille les modes de paiement ; sinon null"),
  aux("_tender_cash", "Total du mois encaissé en ESPÈCES", "repère de contrôle : seulement si le rapport détaille les modes de paiement ; sinon null"),
  aux("_tender_other", "Total du mois encaissé par d'AUTRES modes (bons, chèques, virements, compte client)", "repère de contrôle : hors plateformes de livraison ; seulement si le rapport détaille les modes de paiement ; sinon null"),
];
const TENDER_IDS = new Set(TENDER_AUX.map((l) => l.id));
const isTill = (kind: DocKind | null | undefined) => kind === "pos" || kind === "pos_detail";
/** Repères à demander en plus des postes, selon la nature du document (nature inconnue : demandés, gardés seulement
 *  si le document est finalement reconnu comme un rapport de caisse). */
export function salesAuxLines(kind: DocKind | null | undefined): CatalogLine[] {
  return !kind || kind === "other" || isTill(kind) ? TENDER_AUX : [];
}
export type Tenders = { cards?: number; cash?: number; other?: number; file: string };
/** Retire les repères des modes de paiement des pièces et garde ceux du rapport de caisse le plus complet. */
export function splitSalesAux(extracts: FileExtract[], factor: Record<string, number>): { docs: FileExtract[]; tenders: Tenders | null } {
  let best: Tenders | null = null, bestSum = 0;
  const docs = extracts.map((e) => {
    const ids = Object.keys(e.values ?? {}).filter((k) => TENDER_IDS.has(k));
    if (!ids.length) return e;
    const keep: Record<string, number> = {}, keepSrc: Record<string, string> = {};
    for (const [k, x] of Object.entries(e.values)) if (!TENDER_IDS.has(k)) { keep[k] = x; if (e.sources?.[k]) keepSrc[k] = e.sources[k]; }
    if (isTill(e.kind)) {
      const g = (id: string) => { const x = e.values[id]; return typeof x === "number" && isFinite(x) && x >= 0 ? Math.round(convert(x, e.currency, factor) * 100) / 100 : undefined; };
      const t: Tenders = { cards: g("_tender_cards"), cash: g("_tender_cash"), other: g("_tender_other"), file: e.file };
      const total = (t.cards ?? 0) + (t.cash ?? 0) + (t.other ?? 0);
      if ((t.cards != null || t.cash != null) && total > bestSum) { best = t; bestSum = total; }
    }
    return { ...e, values: keep, sources: keepSrc };
  });
  return { docs, tenders: best };
}

export type { AuditCarry } from "./auditPlan.ts";
type V = Record<string, number | undefined>;
export type SalesAuditInput = {
  v: V; prev?: V | null; period: string;
  pieces: { file: string; facts: PieceFacts }[];
  /** Modes de paiement lus sur un rapport de caisse qui n'est pas un tableau (PDF, photo). ai : lus par l'IA, le
   *  croisement le dit (repère à confirmer). */
  tenders?: (Omit<Tenders, "file"> & { file?: string; ai?: boolean }) | null;
  moves: BankMove[]; hasBank: boolean;
  establishment?: { service_charge_pct?: number } | null;
  carry?: AuditCarry | null;
  money: (x: number) => string; t?: Thresholds | null;
  /** Caisses lues ticket par ticket (Eats365, Loyverse) : le contrôle de lecture des tickets du mois, rangé par la
   *  synchro sur la connexion (src_connections.meta.read_checks). */
  posChecks?: PosTicketCheck[];
  /** Paramètres du pays du dossier (country_params, repli sur le code) ; sans eux, les termes de tous les pays. */
  country?: CountryLex;
};
export type PosTicketCheck = { source: string; lus: number; ecarts: number; sans_lignes: number; exemples: string[] };

const nrm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;
const pct = (x: number, d = 1) => `${(x * 100).toLocaleString("fr-FR", { maximumFractionDigits: d })} %`;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
const list = (dates: string[], max = 4) => `${dates.slice(0, max).map(day).join(", ")}${dates.length > max ? ` et ${dates.length - max} autre${dates.length - max > 1 ? "s" : ""}` : ""}`;
const CASH = /cash|espece|liquide/;
/** Tests des encaissements qui lisent les modes de paiement de la caisse. */
const TENDER_TESTS = new Set(["sales_tenders", "sales_cards", "sales_cash"]);
const CASH_DEPOSIT = /cash dep|depot|versement esp|remise esp|especes|\bcdm\b|cash in\b|atm dep/;
// Règlements de cartes (acquéreurs, portefeuilles) : liste du pays du dossier (countryParams.ts, lot 4 du chantier P7).
const NOT_A_SETTLEMENT = /rental|location|charges|\bfees?\b|frais|payout|refund|rembours/;
const platformKey = (name: string) => nrm(name).split(/[^a-z0-9]+/).find((w) => w.length >= 4) ?? nrm(name).trim();
type Credit = { date: string; amount: number; label: string; raw: string };
/** Versements attendus retrouvés en banque à leur MONTANT quand leur libellé n'est pas reconnu (audit C32) : un versement
 *  par jour de versement (somme des nets du jour), au même montant à 0,2 % près et à 3 jours près. Chaque crédit ne
 *  sert qu'une fois. Rien de retrouvé : le test ne conclut pas (« non couvert »), il n'invente pas un écart du total. */
function byAmount(rows: { day: string; net: number }[], pool: Credit[], used: Set<Credit>): Credit[] {
  const out: Credit[] = [];
  const take = (day: string, net: number) => {
    if (!(net > 0)) return false;
    const c = pool.find((x) => !used.has(x) && Math.abs(x.amount - net) <= roundingTol(net, 0.002) && Math.abs(Date.parse(x.date) - Date.parse(day)) <= 3 * 86400000);
    if (c) { used.add(c); out.push(c); }
    return !!c;
  };
  const perDay = new Map<string, { day: string; net: number }[]>();
  for (const r of rows) if (r.day) perDay.set(r.day, [...(perDay.get(r.day) ?? []), r]);
  // Un versement par jour (somme des nets), sinon un par ligne (un versement par réseau de cartes, par exemple).
  for (const [day, rs] of perDay) if (!take(day, rs.reduce((a, r) => a + r.net, 0)) && rs.length > 1) for (const r of rs) take(day, r.net);
  return out;
}
const quoteLabel = (cs: Credit[]) => `« ${cs[0].raw.trim().slice(0, 60)} »${cs.length > 1 ? ` (${cs.length} versements)` : ""}`;
const ASSERT = { exact: ["exactitude"], full: ["exhaustivite", "exactitude"], real: ["existence", "periode"] } as const;

export function salesAudit(inp: SalesAuditInput): { controls: Control[]; notCovered: NotCovered[]; carry: AuditCarry } {
  const CARD_SETTLEMENT = (inp.country ?? ANY_COUNTRY).cards;
  const { v, money, t } = inp;
  const ym = inp.period.slice(0, 7), inMonth = (d: string | undefined) => !!d && d.slice(0, 7) === ym, after = (d: string | undefined) => !!d && d.slice(0, 7) > ym;
  const signed = (x: number) => `${x >= 0 ? "+" : "−"}${money(Math.abs(x))}`;
  const controls: Control[] = [], notCovered: NotCovered[] = [];
  const carry: AuditCarry = { period: inp.period };
  const prevCarry = inp.carry && inp.carry.period < inp.period && inp.carry.period.slice(0, 7) === prevMonth(ym) ? inp.carry : null;
  const miss = (test: string, missing: string) => notCovered.push({ cycle: "ventes", test, missing });
  const emit = (id: string, label: string, assertions: readonly string[], parts: string[], issues: string[], actions: string[], gap?: number | number[], notes: string[] = []) =>
    controls.push({ id, label, cycle: "ventes", assertions: [...assertions] as Control["assertions"], status: issues.length ? "ecart" : "ok",
      detail: detailText(parts, issues, notes),
      ...(issues.length ? { action: [...new Set(actions)].join(" ") } : notes.length && actions.length ? { action: [...new Set(actions)].join(" ") } : {}),
      ...gapFields(issues, gap) });

  // Pièces : le détail par jour le plus complet ; terminaux et plateformes cumulés.
  const days: DayFacts[] = inp.pieces.map((p) => (p.facts.days ?? []).filter((d) => inMonth(d.date))).sort((a, b) => b.length - a.length)[0] ?? [];
  const psp: PspRow[] = inp.pieces.flatMap((p) => p.facts.psp?.rows ?? []).filter((r) => inMonth(r.date));
  const pspOther = sum(inp.pieces.map((p) => p.facts.psp?.otherFees ?? 0));
  const deliv: DeliveryRow[] = inp.pieces.flatMap((p) => p.facts.delivery ?? []).filter((r) => inMonth(r.date));
  const credits: Credit[] = inp.moves.filter((m) => m[1] > 0 && inMonth(m[0]) && !isOwnTransfer(m[2])).map((m) => ({ date: m[0], amount: m[1], label: nrm(m[2]), raw: m[2] }));
  // Crédits déjà rattachés à un versement (carte, plateforme) retrouvé à son montant : ils ne servent qu'une fois.
  const usedCredits = new Set<Credit>();
  const ca = typeof v.ca === "number" ? v.ca : null;
  const dayTotal = (d: DayFacts) => d.total ?? (d.net != null ? d.net + (d.service ?? 0) : undefined);
  const dayDelivery = (d: DayFacts) => sum(Object.values(d.delivery ?? {}));

  // 1) Ventes jour par jour.
  if (!days.length) miss("Ventes jour par jour : somme des jours, recalcul de chaque jour, jours manquants", "un détail des ventes par jour en tableau (export de la caisse)");
  else {
    const parts: string[] = [`${days.length} jours de vente`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    // Un jour faux décroche dans chaque recalcul (net, familles, canaux) : le même montant ne compte qu'une fois.
    const gap: number[] = [], off = (xs: number[]) => { const x = sum(xs); gap.push(x); return ` (écart de ${money(Math.abs(x))})`; };
    if (ca != null && days.every((d) => dayTotal(d) != null)) {
      const s = sum(days.map((d) => dayTotal(d)!));
      // Le CA retenu compte le service charge ou non selon la caisse : la somme des jours est comparée aux deux lectures.
      const sNet = days.every((d) => d.net != null) ? sum(days.map((d) => d.net!)) : null;
      if (agrees(s, ca, 0.005, t) || (sNet != null && agrees(sNet, ca, 0.005, t))) parts.push(`leur somme donne le CA retenu (${money(ca)})`);
      else { gap.push(s - ca); issues.push(`La somme des jours (${money(s)}) ne donne pas le CA retenu (${money(ca)}) : ${signed(s - ca)}`);
        actions.push("Une journée manque ou figure deux fois dans le détail, ou le rapport du mois ne couvre pas la même période : compare les deux pièces dans Données, vue Vérifier."); }
    }
    const foot = days.filter((d) => d.gross != null && d.net != null && (d.discounts != null || d.comps != null));
    const badFoot = foot.filter((d) => Math.abs(d.gross! - (d.discounts ?? 0) - (d.comps ?? 0) - d.net!) > FLOOR);
    if (foot.length) { if (badFoot.length) { issues.push(`Brut − remises − offerts ne donne pas le net le ${list(badFoot.map((d) => d.date))}${off(badFoot.map((d) => d.gross! - (d.discounts ?? 0) - (d.comps ?? 0) - d.net!))}`); actions.push("Une ligne de la caisse (remise, offert, annulation, pourboire) n'est pas dans l'export : demande le rapport de ces jours."); } else parts.push("brut − remises − offerts = net chaque jour"); }
    const fam = days.filter((d) => d.food != null && d.beverage != null && d.net != null), badFam = fam.filter((d) => Math.abs(d.food! + d.beverage! - d.net!) > FLOOR);
    if (fam.length) { if (badFam.length) { issues.push(`Nourriture + boissons ne donne pas le net le ${list(badFam.map((d) => d.date))}${off(badFam.map((d) => d.food! + d.beverage! - d.net!))}`); actions.push("Une famille d'articles (tabac, boutique, divers) n'est classée ni en nourriture ni en boissons."); } else parts.push("nourriture + boissons = net"); }
    const ch = days.filter((d) => d.dinein != null && d.net != null), badCh = ch.filter((d) => Math.abs(d.dinein! + (d.takeaway ?? 0) + dayDelivery(d) - d.net!) > FLOOR);
    if (ch.length) { if (badCh.length) { issues.push(`Sur place + à emporter + livraison ne donne pas le net le ${list(badCh.map((d) => d.date))}${off(badCh.map((d) => d.dinein! + (d.takeaway ?? 0) + dayDelivery(d) - d.net!))}`); actions.push("Un canal de vente manque dans l'export de la caisse."); } else parts.push("sur place + à emporter + livraison = net"); }
    // Service charge : taux réel du mois (sur les ventes en salle), face au taux de l'établissement.
    const sc = days.filter((d) => d.service != null && (d.dinein ?? d.net) != null);
    if (sc.length) {
      const base = sum(sc.map((d) => (d.dinein ?? d.net)!)), rate = base > 0 ? sum(sc.map((d) => d.service!)) / base : null;
      const want = inp.establishment?.service_charge_pct;
      if (rate != null && rate > 0) {
        parts.push(`service charge ${pct(rate)} des ventes ${sc[0].dinein != null ? "en salle" : "nettes"}`);
        if (typeof want === "number" && want > 0 && Math.abs(rate * 100 - want) > 0.5) { issues.push(`Le service charge ressort à ${pct(rate)} pour ${want} % prévus par l'établissement`); actions.push("Service charge offert sur certaines tables, ou non appliqué à un canal : fais confirmer la règle par le restaurant."); }
      }
    }
    // Jours manquants : un jour de la semaine d'habitude ouvert, sans vente. Souvent une fermeture, parfois un export coupé.
    const seen = new Set(days.map((d) => d.date)), byWd = new Map<number, number>();
    for (const d of seen) { const w = new Date(`${d}T00:00:00Z`).getUTCDay(); byWd.set(w, (byWd.get(w) ?? 0) + 1); }
    const [y, m] = ym.split("-").map(Number), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), missing: string[] = [];
    for (let i = 1; i <= n; i++) { const d = `${ym}-${String(i).padStart(2, "0")}`; if (!seen.has(d) && (byWd.get(new Date(`${d}T00:00:00Z`).getUTCDay()) ?? 0) >= 2) missing.push(d); }
    if (missing.length) { notes.push(`Aucune vente le ${list(missing)}, un jour d'habitude ouvert`); actions.push("Fais confirmer la fermeture de ces jours ; sinon une journée manque dans l'export de la caisse."); }
    const dup = days.map((d) => d.date).filter((d, i, a) => a.indexOf(d) !== i);
    if (dup.length) { issues.push(`Le ${list([...new Set(dup)])} figure deux fois dans le détail`); actions.push("Retire la ligne en double de l'export, ou vérifie qu'il ne s'agit pas de deux caisses."); }
    emit("sales_daily", "Ventes jour par jour", ASSERT.full, parts, issues, actions, gap, notes);
  }

  // 2) Modes de paiement : ce qui est encaissé sur place couvre les ventes hors livraison (payées par les plateformes).
  const withT = days.filter((d) => d.tenders && dayTotal(d) != null);
  const cashOf = (d: DayFacts) => sum(Object.entries(d.tenders ?? {}).filter(([k]) => CASH.test(nrm(k))).map(([, x]) => x));
  const elecOf = (d: DayFacts) => sum(Object.entries(d.tenders ?? {}).filter(([k]) => !CASH.test(nrm(k))).map(([, x]) => x));
  const posCash = withT.length ? sum(withT.map(cashOf)) : inp.tenders?.cash ?? null;
  const posElec = withT.length ? sum(withT.map(elecOf)) : inp.tenders?.cards ?? null;
  if (withT.length || (inp.tenders && ca != null && (inp.tenders.cards != null || inp.tenders.cash != null))) {
    const T = withT.length ? sum(withT.map((d) => cashOf(d) + elecOf(d))) : (inp.tenders!.cards ?? 0) + (inp.tenders!.cash ?? 0) + (inp.tenders!.other ?? 0);
    const D = withT.length ? sum(withT.map(dayDelivery)) : v.delivery_sales ?? 0;
    const E = withT.length ? sum(withT.map((d) => dayTotal(d)! - dayDelivery(d))) : ca! - D;
    const parts = [`Modes de paiement ${money(T)}${posElec != null ? ` (cartes et paiements électroniques ${money(posElec)}` : " ("}${posCash != null ? `${posElec != null ? ", " : ""}espèces ${money(posCash)})` : ")"}`,
      `ventes encaissées sur place ${money(E)}${D > 0 ? ` (hors livraison ${money(D)}, payée par les plateformes)` : ""}`];
    const issues: string[] = [], actions: string[] = [];
    // Jour par jour aussi : deux erreurs de sens contraire s'annulent sur le mois, pas sur la journée.
    const off = withT.map((d) => ({ date: d.date, g: Math.round((cashOf(d) + elecOf(d) - (dayTotal(d)! - dayDelivery(d))) * 100) / 100, base: dayTotal(d)! }))
      .filter((x) => Math.abs(x.g) > roundingTol(x.base, 0.005)).sort((x, y) => Math.abs(y.g) - Math.abs(x.g));
    const offAbs = sum(off.map((x) => Math.abs(x.g)));
    const short = "Un mode de paiement manque dans le rapport (bons, virements, compte client, acomptes), ou des ventes restent impayées.";
    const over = "Des encaissements ne correspondent à aucune vente : acomptes, bons cadeaux vendus, pourboires passés par la caisse.";
    if (!agrees(T, E, 0.005, t)) {
      issues.push(`Les modes de paiement ${T < E ? "ne couvrent pas" : "dépassent"} les ventes : ${signed(T - E)}${off.length ? `, surtout le ${list(off.map((x) => x.date), 3)}` : ""}`);
      actions.push(T < E ? short : over);
    } else if (off.length && offAbs > (t?.trivial ?? E * 0.001)) {
      issues.push(`Sur le mois les modes de paiement couvrent les ventes, mais pas le ${off.slice(0, 3).map((x) => `${day(x.date)} (${signed(x.g)})`).join(", ")}${off.length > 3 ? ` ni ${off.length - 3} autre${off.length - 3 > 1 ? "s" : ""} jour${off.length - 3 > 1 ? "s" : ""}` : ""}`);
      actions.push(off[0].g < 0 ? short : over);
    }
    emit("sales_tenders", "Modes de paiement vs ventes", ASSERT.full, parts, issues, actions, T - E);
  } else miss("Modes de paiement vs ventes", "un rapport de caisse qui détaille les modes de paiement");

  // 3) Cartes : caisse ↔ terminal ↔ banque.
  const sold = psp.filter((r) => r.gross > 0);
  if (!sold.length) miss("Cartes : caisse, terminal de paiement, versements en banque", "le relevé du terminal de paiement (ventes, frais, versements)");
  else {
    const G = sum(sold.map((r) => r.gross)), F = sum(sold.map((r) => r.fee)) + pspOther, issues: string[] = [], actions: string[] = [];
    const parts = [`Terminal : ${money(G)} encaissés, frais ${money(F)} (${pct(F / G, 2)})`];
    let gap = 0;
    if (posElec != null) {
      if (agrees(posElec, G, 0.005, t)) parts.push(`la caisse compte la même chose (${money(posElec)})`);
      else {
        const byDay = new Map<string, number>(); for (const r of sold) byDay.set(r.date, (byDay.get(r.date) ?? 0) + r.gross);
        const bad = withT.filter((d) => Math.abs(elecOf(d) - (byDay.get(d.date) ?? 0)) > roundingTol(elecOf(d), 0.005)).map((d) => d.date);
        gap += posElec - G;
        issues.push(`La caisse compte ${money(posElec)} de paiements par carte, le terminal ${money(G)} (${signed(posElec - G)})${bad.length ? `, surtout le ${list(bad, 3)}` : ""}`);
        actions.push("Paiement saisi en caisse sous le mauvais mode, encaissement passé sur le terminal sans passer par la caisse, ou second terminal absent des pièces.");
      }
    } else miss("Paiements par carte de la caisse vs terminal", "un rapport de caisse qui détaille les modes de paiement");
    const rated = sold.filter((r) => r.rate != null);
    if (rated.length) {
      const calc = sum(rated.map((r) => r.gross * r.rate!)), taken = sum(rated.map((r) => r.fee));
      if (agrees(calc, taken, 0.01, t)) parts.push("frais conformes aux taux affichés");
      else { issues.push(`Les frais recalculés aux taux affichés donnent ${money(calc)}, le terminal en prélève ${money(taken)}`); actions.push("Vérifie le contrat du terminal : un taux ou des frais fixes ne correspondent pas à ce qui est prélevé."); }
    }
    if (typeof v.payment_fees === "number" && !agrees(v.payment_fees, F, 0.01, t)) {
      issues.push(`Frais de paiement retenus ${money(v.payment_fees)}, relevé du terminal ${money(F)}`); actions.push("Retiens les frais du relevé du terminal dans Données, vue Vérifier.");
    }
    const dated = sold.some((r) => r.settle);
    const due = sum(sold.filter((r) => inMonth(r.settle ?? r.date)).map((r) => r.net)), transit = sum(sold.filter((r) => after(r.settle)).map((r) => r.net));
    if (dated) carry.pspTransit = transit;
    const notes: string[] = [];
    if (!inp.hasBank) miss("Versements du terminal retrouvés en banque", "les relevés bancaires du mois");
    else {
      const names = new Set(deliv.map((r) => platformKey(r.platform)));
      let B = sum(credits.filter((c) => CARD_SETTLEMENT.test(c.label) && !NOT_A_SETTLEMENT.test(c.label) && !CASH_DEPOSIT.test(c.label) && ![...names].some((k) => c.label.includes(k))).map((c) => c.amount));
      const tail = transit > 0 ? `, ${money(transit)} en transit à la fin du mois` : "";
      // Aucun libellé de terminal reconnu (C32) : les versements se cherchent à leur montant ; sinon le test ne conclut pas.
      const expected = due + (prevCarry?.pspTransit ?? 0);
      if (B === 0 && expected > 0) {
        const hits = byAmount(sold.filter((r) => inMonth(r.settle ?? r.date)).map((r) => ({ day: r.settle ?? r.date, net: r.net })),
          credits.filter((c) => !CASH_DEPOSIT.test(c.label) && ![...names].some((k) => c.label.includes(k))), usedCredits);
        B = sum(hits.map((c) => c.amount));
        if (hits.length) parts.push(`versements retrouvés à leur montant, sous un libellé que le moteur ne reconnaît pas (${quoteLabel(hits)})`);
      }
      if (B === 0 && expected > 0) {
        miss("Versements du terminal retrouvés en banque", "le relevé du compte qui reçoit les versements du terminal de paiement");
        notes.push(`Aucun versement du terminal retrouvé sur les relevés, ni par son libellé ni par son montant (${money(expected)} attendus) : le compte qui les reçoit manque aux pièces, ou ils sont regroupés autrement. Ce test ne conclut pas`);
        actions.push("Dépose le relevé du compte qui reçoit les versements du terminal, ou fais confirmer comment ils arrivent en banque.");
      }
      else if (B === 0) { /* rien d'attendu ce mois-ci, rien en banque */ }
      else if (prevCarry?.pspTransit != null) {
        const want = due + prevCarry.pspTransit;
        if (agrees(B, want, 0.005, t)) parts.push(`versements en banque ${money(B)} = ${money(due)} du mois + ${money(prevCarry.pspTransit)} du mois précédent${tail}`);
        else { gap += B - want; issues.push(`Versements du terminal en banque ${money(B)} pour ${money(want)} attendus (${money(due)} du mois + ${money(prevCarry.pspTransit)} du mois précédent) : ${signed(B - want)}`);
          actions.push(B < want ? "Un versement du terminal manque en banque : retenue de l'acquéreur, litige, ou compte de réception absent des relevés." : "Versement en trop : remboursement d'un litige, autre terminal, ou encaissement classé à tort comme versement du terminal."); }
      } else {
        const extra = B - due, room = Math.max(transit * 3, (G / Math.max(new Set(sold.map((r) => r.date)).size, 1)) * 5);
        if (extra >= -roundingTol(due, 0.005) && extra <= room) parts.push(`versements en banque ${money(B)}${extra > FLOOR ? `, dont ${money(extra)} de ventes du mois précédent (à confirmer avec le relevé du terminal du mois précédent)` : ""}${tail}`);
        else { gap += extra; issues.push(`Versements du terminal en banque ${money(B)} pour ${money(due)} attendus sur les ventes du mois : ${signed(extra)}`);
          actions.push(extra < 0 ? "Un versement du terminal manque en banque : retenue de l'acquéreur, litige, ou compte de réception absent des relevés." : "Versements bien au-dessus des ventes du mois : autre terminal, ou encaissement classé à tort comme versement du terminal."); }
      }
    }
    emit("sales_cards", "Cartes : caisse, terminal, banque", ASSERT.real, parts, issues, actions, gap, notes);
  }

  // 4) Espèces : ce qui est vendu en espèces doit finir en banque.
  if (posCash == null) miss("Espèces : ventes vs dépôts en banque", "un rapport de caisse qui détaille les modes de paiement");
  else if (!inp.hasBank) miss("Espèces : ventes vs dépôts en banque", "les relevés bancaires du mois");
  else if (posCash > 0) {
    // Les dépôts suivent les ventes avec quelques jours de décalage : le test suit les espèces en main d'un mois sur
    // l'autre (ventes − dépôts, cumulés), et tolère une semaine de ventes dans un sens comme dans l'autre.
    const dep = sum(credits.filter((c) => CASH_DEPOSIT.test(c.label)).map((c) => c.amount));
    const open = prevCarry?.cashOnHand ?? null, onHand = Math.round(((open ?? 0) + posCash - dep) * 100) / 100;
    const nDays = new Set(withT.map((d) => d.date)).size, week = posCash * (nDays ? Math.min(1, 7 / nDays) : 7 / 30);
    carry.cashOnHand = onHand;
    const parts = [`Ventes en espèces ${money(posCash)}`, `dépôts d'espèces en banque ${money(dep)}`], issues: string[] = [], actions: string[] = [];
    if (open != null && Math.abs(open) >= FLOOR) parts.push(open > 0 ? `${money(open)} d'espèces du mois précédent restaient à déposer` : `${money(-open)} déjà déposés en avance le mois précédent`);
    if (onHand > Math.max(week * 1.5, t?.trivial ?? 0)) {
      issues.push(`${money(onHand)} d'espèces vendues ne sont pas déposées en banque à la fin du mois, soit plus d'une semaine de ventes en espèces`);
      actions.push("Fonds de caisse qui grossit, dépenses payées en espèces (à justifier une par une), ou dépôts en retard : demande le journal de caisse.");
    } else if (onHand < -Math.max(week, t?.trivial ?? 0)) {
      issues.push(`Les dépôts d'espèces dépassent de ${money(-onHand)} les espèces vendues`);
      actions.push("Apport de l'exploitant, espèces d'une autre activité, ou ventes en espèces non saisies en caisse : fais justifier l'origine des dépôts.");
    } else parts.push(onHand >= FLOOR ? `${money(onHand)} restent à déposer à la fin du mois` : onHand <= -FLOOR ? `${money(-onHand)} déposés en plus des ventes (fonds de caisse du début de période)` : "tout est déposé");
    emit("sales_cash", "Espèces : ventes vs dépôts en banque", ASSERT.real, parts, issues, actions, onHand);
  }

  // 5) Livraison : caisse ↔ plateformes ↔ banque.
  if (!deliv.length) { if ((v.delivery_sales ?? 0) > 0) miss("Livraison : caisse, plateformes, versements en banque", "le relevé des plateformes de livraison (ventes, commission, versements)"); }
  else {
    const keys = [...new Set(deliv.map((r) => platformKey(r.platform)))], issues: string[] = [], actions: string[] = [], parts: string[] = [];
    let gap = 0; const transitOut: Record<string, number> = {}; const notes: string[] = [], unseen: string[] = [];
    const F = sum(deliv.map((r) => r.fee));
    for (const k of keys) {
      const rows = deliv.filter((r) => platformKey(r.platform) === k), name = rows[0].platform, g = sum(rows.map((r) => r.gross)), f = sum(rows.map((r) => r.fee));
      parts.push(`${name} ${money(g)}, commission ${money(f)} (${pct(f / g, 0)})`);
      const pos = days.some((d) => d.delivery) ? sum(days.map((d) => sum(Object.entries(d.delivery ?? {}).filter(([n]) => platformKey(n) === k || nrm(n).includes(k) || k.includes(platformKey(n))).map(([, x]) => x)))) : null;
      if (pos != null && pos > 0 && !agrees(pos, g, 0.01, t)) { gap += pos - g; issues.push(`${name} : la caisse compte ${money(pos)}, la plateforme ${money(g)} (${signed(pos - g)})`);
        actions.push("Commandes livrées non saisies en caisse, ou annulées et remboursées côté plateforme."); }
      const rated = rows.filter((r) => r.rate != null);
      if (rated.length && !agrees(sum(rated.map((r) => r.gross * r.rate!)), sum(rated.map((r) => r.fee)), 0.01, t)) {
        issues.push(`${name} : la commission recalculée au taux affiché donne ${money(sum(rated.map((r) => r.gross * r.rate!)))}, la plateforme prélève ${money(sum(rated.map((r) => r.fee)))}`);
        actions.push("Frais en plus de la commission (publicité, remises financées, pénalités) : demande le détail à la plateforme.");
      }
      if (rows.some((r) => r.payout)) {
        const due = sum(rows.filter((r) => inMonth(r.payout)).map((r) => r.net)), transit = sum(rows.filter((r) => after(r.payout)).map((r) => r.net));
        transitOut[k] = transit;
        if (inp.hasBank) {
          let B = sum(credits.filter((c) => c.label.includes(k)).map((c) => c.amount));
          const cin = prevCarry?.deliveryTransit?.[k];
          // Libellé de la plateforme absent des relevés (C32) : ses versements se cherchent à leur montant ; sinon, non couvert.
          const expected = due + (cin ?? 0);
          if (B === 0 && expected > 0) {
            const hits = byAmount(rows.filter((r) => inMonth(r.payout)).map((r) => ({ day: r.payout!, net: r.net })),
              credits.filter((c) => !CASH_DEPOSIT.test(c.label) && !(CARD_SETTLEMENT.test(c.label) && !NOT_A_SETTLEMENT.test(c.label)) && !keys.some((o) => o !== k && c.label.includes(o))), usedCredits);
            B = sum(hits.map((c) => c.amount));
            if (hits.length) parts.push(`${name} : versements retrouvés à leur montant, sous un libellé que le moteur ne reconnaît pas (${quoteLabel(hits)})`);
          }
          if (B === 0 && expected > 0) {
            unseen.push(name);
            miss(`Versements de ${name} retrouvés en banque`, `le relevé du compte qui reçoit les versements de ${name}`);
            notes.push(`${name} : aucun versement retrouvé sur les relevés, ni par son nom ni par son montant (${money(expected)} attendus). Ce test ne conclut pas`);
            actions.push(`Dépose le relevé du compte qui reçoit les versements de ${name}, ou fais confirmer comment ils arrivent en banque.`);
          }
          else if (cin != null) { if (!agrees(B, due + cin, 0.005, t)) { gap += B - due - cin; issues.push(`${name} : versements en banque ${money(B)} pour ${money(due + cin)} attendus (${signed(B - due - cin)})`); actions.push("Versement retenu ou ajusté par la plateforme : rapproche le relevé de versement de la banque."); } }
          else { const extra = B - due; if (extra < -Math.max(due * 0.005, 1) || extra > Math.max(transit * 3, g / 2)) { gap += extra; issues.push(`${name} : versements en banque ${money(B)} pour ${money(due)} attendus sur les commandes du mois (${signed(extra)})`); actions.push("Versement retenu ou ajusté par la plateforme : rapproche le relevé de versement de la banque."); } }
        }
      }
    }
    if (days.length && !days.some((d) => d.delivery) && typeof v.delivery_sales === "number") {
      const g = sum(deliv.map((r) => r.gross));
      if (!agrees(v.delivery_sales, g, 0.01, t)) { gap += v.delivery_sales - g; issues.push(`Ventes en livraison retenues ${money(v.delivery_sales)}, plateformes ${money(g)}`); actions.push("Commandes livrées non saisies en caisse, ou annulées et remboursées côté plateforme."); }
    }
    if (typeof v.delivery_fees === "number" && !agrees(v.delivery_fees, F, 0.01, t)) { issues.push(`Commissions de livraison retenues ${money(v.delivery_fees)}, relevés des plateformes ${money(F)}`); actions.push("Retiens les commissions des relevés des plateformes dans Données, vue Vérifier."); }
    if (Object.keys(transitOut).length) carry.deliveryTransit = transitOut;
    const tr = sum(Object.values(transitOut));
    if (inp.hasBank && Object.keys(transitOut).length > unseen.length && !issues.length) parts.push(`${unseen.length ? "autres versements" : "versements"} retrouvés en banque${tr > 0 ? `, ${money(tr)} en transit à la fin du mois` : ""}`);
    if (!inp.hasBank) miss("Versements des plateformes retrouvés en banque", "les relevés bancaires du mois");
    emit("sales_delivery", "Livraison : caisse, plateformes, banque", ASSERT.real, parts, issues, actions, gap, notes);
  }

  // 6) Remises, offerts et annulations : niveau du mois, et jours qui sortent de l'habitude.
  const gross = v.gross_sales ?? (days.length && days.every((d) => d.gross != null) ? sum(days.map((d) => d.gross!)) : undefined);
  const red = v.discounts != null || v.comps != null ? (v.discounts ?? 0) + (v.comps ?? 0) : days.some((d) => d.discounts != null || d.comps != null) ? sum(days.map((d) => (d.discounts ?? 0) + (d.comps ?? 0))) : null;
  if (gross && gross > 0 && red != null) {
    const rate = red / gross, p = inp.prev, pr = p && p.gross_sales && (p.discounts != null || p.comps != null) ? ((p.discounts ?? 0) + (p.comps ?? 0)) / p.gross_sales : null;
    const parts = [`Remises et offerts ${money(red)}, soit ${pct(rate)} des ventes brutes${pr != null ? ` (${pct(pr)} le mois précédent)` : ""}`], issues: string[] = [], actions: string[] = [];
    if (pr != null && rate - pr > 0.01) { issues.push(`Le taux de remises et d'offerts monte de ${((rate - pr) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} point${(rate - pr) * 100 >= 2 ? "s" : ""}`); actions.push("Fais expliquer la hausse : opération commerciale, nouvelle politique d'offerts, ou dérive à surveiller."); }
    const rd = days.filter((d) => d.gross && d.gross > 0 && d.comps != null).map((d) => ({ date: d.date, r: d.comps! / d.gross! })), sorted = rd.map((x) => x.r).sort((a, b) => a - b), med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    const odd = rd.filter((x) => x.r > Math.max(med * 3, med + 0.02));
    if (odd.length) { issues.push(`Offerts et annulations inhabituels le ${odd.slice(0, 3).map((x) => `${day(x.date)} (${pct(x.r)})`).join(", ")}, contre ${pct(med)} un jour normal`);
      actions.push("Fais justifier les offerts et annulations de ces jours (qui les a passés, pour quelle table) : c'est le premier signal d'une fraude en caisse."); }
    emit("sales_reductions", "Remises, offerts et annulations", ASSERT.exact, parts, issues, actions);
  }
  // 7) Caisse lue ticket par ticket (Eats365, Loyverse) : chaque ticket se recoupe-t-il avec ses lignes (ventes nettes +
  //    taxes, arrondi, pourboires) ? Calculé à la synchro, il entre dans les tests du mois au lieu d'être jeté (C10).
  //    Cohérence d'une pièce : sans montant, un ticket qui ne se recoupe pas s'explique (règle de calcul de la caisse
  //    à confirmer, remise ou pourboire rendu autrement).
  const tickets = (inp.posChecks ?? []).filter((p) => p.lus > 0);
  if (tickets.length) {
    const s = (n: number) => (n > 1 ? "s" : "");
    const parts: string[] = [], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    for (const p of tickets) {
      parts.push(`${p.source} : ${p.lus} ticket${s(p.lus)} lu${s(p.lus)} un par un${p.ecarts ? "" : p.sans_lignes ? `, ${p.lus - p.sans_lignes} se recoupent avec leurs lignes` : ", chaque total se recoupe avec ses lignes (ventes nettes + taxes)"}`);
      if (p.ecarts) issues.push(`${p.source} : ${p.ecarts} ticket${s(p.ecarts)} sur ${p.lus} dont le total ne se recoupe pas avec ses lignes${p.exemples.length ? ` (par exemple ${p.exemples.slice(0, 3).join(", ")})` : ""}`);
      if (p.sans_lignes) notes.push(`${p.source} : ${p.sans_lignes} ticket${s(p.sans_lignes)} sans lignes d'articles, total repris tel quel`);
    }
    if (issues.length) actions.push("Ouvre ces tickets dans la caisse : remise, pourboire ou arrondi rendu autrement. Si l'écart revient sur la plupart des tickets, c'est la règle de calcul du CA de la caisse qui est à confirmer.");
    emit("pos_tickets", "Tickets de la caisse : chaque total se recoupe", ASSERT.exact, parts, issues, actions, undefined, notes);
    const c = controls[controls.length - 1];
    c.soft = true; c.nature = "interne";
    c.sources = tickets.map((p) => ({ file: `Caisse ${p.source} (connecteur)`, kind: "pos" }));
  }
  // Sans modes de paiement jour par jour, les tests des encaissements s'appuient sur ceux lus par l'IA dans le rapport de
  // caisse (PDF, photo) : chaque croisement qui s'en sert le dit, le repère est à confirmer (C33).
  if (!withT.length && inp.tenders?.ai && inp.tenders.file)
    for (const c of controls) if (TENDER_TESTS.has(c.id) && c.status !== "non_controlable") c.ai_read = [inp.tenders.file];
  return { controls, notCovered, carry };
}

function prevMonth(ym: string): string { const [y, m] = ym.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; }
