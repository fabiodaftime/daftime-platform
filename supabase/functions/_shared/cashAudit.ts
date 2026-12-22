// CYCLE TRÉSORERIE (restauration) : les tests d'un auditeur sur les comptes bancaires. Module PUR.
//   1. Relevés : solde de début + mouvements = solde de fin, le solde suit chaque ligne, le début reprend la fin du
//      mois précédent, la trésorerie retenue est la somme des comptes.
//   2. Virements entre comptes : chaque sortie d'un compte est une entrée dans l'autre (neutres pour la trésorerie).
//   3. Encaissements par nature : cartes, plateformes, espèces ; ce qui n'a pas d'origine identifiée est montré.
//   4. Sorties : aucune sortie importante sans pièce, aucun paiement en double, retraits d'espèces, découvert.
// Chaque test ne tourne que si ses pièces sont là ; sinon il est listé « non couvert » avec la pièce qui manque.

import { ANY_COUNTRY, type CountryLex } from "./countryParams.ts";
import type { Control } from "./controls.ts";
import type { BankMove, StatementFacts } from "./parsers.ts";
import type { PieceFacts } from "./pieceFacts.ts";
import { debitNature } from "./chargesAudit.ts";
import { labelWords, supplierKey } from "./purchasesAudit.ts";
import { isOwnTransfer } from "./paymentAccounts.ts";
import { FLOOR, roundingTol } from "./materiality.ts"; // arrondi : une unité de la devise du dossier (C35)
import { agrees, carryFor, dayText, detailText, gapFields, pctText, plain, sum2, type AuditCarry, type NotCovered, type Thresholds } from "./auditPlan.ts";

type V = Record<string, number | undefined>;
export type CashAuditInput = {
  v: V; period: string;
  pieces: { file: string; facts: PieceFacts }[];
  moves: BankMove[]; hasBank: boolean;
  /** Soldes par compte, quand les relevés déposés les portent (une banque connectée ne donne que les mouvements). */
  statements?: StatementFacts[] | null;
  carry?: AuditCarry | null;
  money: (x: number) => string; t?: Thresholds | null;
  /** Paramètres du pays du dossier (country_params, repli sur le code) ; sans eux, les termes de tous les pays. */
  country?: CountryLex;
};

const INTERNAL = /transfer (from|to)\b.*\b(a\/?c|account|savings|current)\b|internal transfer|own account|virement (interne|entre comptes|de compte a compte)|compte epargne|\bsweep\b/;
// Règlements de cartes et administrations fiscales : listes du pays du dossier (countryParams.ts, lot 4 du chantier P7).
const NOT_CARDS = /rental|location|charges|\bfees?\b|frais|refund|rembours/;
const CASH_IN = /cash dep|depot|versement esp|remise esp|especes|\bcdm\b|cash in\b|atm dep/;
const PLATFORMS = /foodpanda|keeta|deliveroo|uber ?eats|talabat|careem|just ?eat|\bgrab\b|doordash|glovo|\bnoon\b|zomato|swiggy|openrice/;
const FUNDING = /\bloan\b|\bpret\b|emprunt|drawdown|capital|shareholder|director|associe|apport|compte courant d|owner/;
const INTEREST = /interest|interet/;
const REFUND = /refund|rembours|reversal|annulation|avoir|chargeback/;
const CASH_OUT = /\batm\b|cash withdrawal|retrait|cash w\/d|\bdab\b/;
const FEES = /\bfees?\b|frais|charges|commission|interest|interet|agios|terminal|cotisation carte/;
const CASUAL = /casual|extras?\b|part.?time|interim/;
const LOAN = /\bloan\b|emprunt|\bpret\b|mortgage|hypothe|term loan|financing|remboursement de credit/;
const OWNERS = /dividend|dividende|drawings|owner draw|shareholder|actionnaire|associe|director'?s? (loan|fee)|remuneration (du |de la )?geran|compte courant d/;
const accKey = (a: string) => plain(a).replace(/[^a-z0-9]+/g, "") || "compte";
const cut = (xs: string[], max = 3) => `${xs.slice(0, max).join(" ; ")}${xs.length > max ? ` ; et ${xs.length - max} autre${xs.length - max > 1 ? "s" : ""}` : ""}`;
const short = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 48);

/** Flux de banque du mois qui ne sont pas de l'exploitation : la revue d'ensemble s'en sert pour passer du résultat
 *  à la variation de trésorerie. Montants positifs ; internal = solde net des virements entre comptes (0 quand chaque
 *  sortie a son entrée sur un compte du dossier). */
export type BankFlows = { funding: number; interest: number; loans: number; owners: number; tax: number; internal: number };

export function cashAudit(inp: CashAuditInput): { controls: Control[]; notCovered: NotCovered[]; carry: Partial<AuditCarry>; flows?: BankFlows } {
  const { cards: CARDS, tax: TAX } = inp.country ?? ANY_COUNTRY;
  const { v, money, t } = inp;
  const ym = inp.period.slice(0, 7), inMonth = (d: string | undefined) => !!d && d.slice(0, 7) === ym;
  const signed = (x: number) => `${x >= 0 ? "+" : "−"}${money(Math.abs(x))}`;
  const controls: Control[] = [], notCovered: NotCovered[] = [], carry: Partial<AuditCarry> = {};
  const prevCarry = carryFor(inp.period, inp.carry);
  const miss = (test: string, missing: string) => notCovered.push({ cycle: "tresorerie", test, missing });
  const emit = (id: string, label: string, assertions: Control["assertions"], parts: string[], issues: string[], actions: string[], gap: number | number[] = 0, notes: string[] = [], same = true) =>
    controls.push({ id, label, cycle: "tresorerie", assertions, status: issues.length ? "ecart" : "ok",
      detail: detailText(parts, issues, notes),
      ...(actions.length ? { action: [...new Set(actions)].join(" ") } : {}), ...gapFields(issues, gap, same) });
  const moves = inp.moves.filter((m) => inMonth(m[0])).map((m) => ({ date: m[0], amount: m[1], label: plain(m[2]), words: labelWords(m[2]), raw: m[2], acc: accKey(m[3] ?? "") }));
  const trivial = t?.trivial ?? 1;

  // 1) Relevés : soldes et continuité.
  const sts = (inp.statements ?? []).filter((s) => s.end != null || s.start != null);
  if (!sts.length) {
    if (inp.hasBank) {
      miss("Relevés : solde de début + mouvements = solde de fin, continuité d'un mois sur l'autre", "un relevé bancaire qui porte les soldes (seuls les mouvements sont connus)");
      // Sans soldes sur les relevés, la trésorerie retenue (déclarée, ou lue ailleurs) se recoupe au moins avec les
      // mouvements du mois. C'était l'ancien contrôle « Trésorerie vs flux bancaire » : il vit désormais ici (C34).
      if (typeof v.cash_end === "number" && typeof v.cash_start === "number") {
        const net = sum2(moves.map((m) => m.amount)), variation = sum2([v.cash_end, -v.cash_start]), d = sum2([variation, -net]);
        const ok = agrees(variation, net, 0.005, t);
        emit("cash", "Trésorerie vs flux bancaire", ["exactitude", "exhaustivite"],
          [`Variation de la trésorerie retenue ${money(variation)} (fin − début)${ok ? ` = mouvements du mois sur les relevés (${money(net)})` : ""}`],
          ok ? [] : [`Mouvements du mois sur les relevés ${money(net)} (${signed(-d)})`],
          ok ? [] : ["Un compte manque aux relevés (terminal de paiement, plateformes de livraison, caisse espèces) ou un compte des relevés n'est pas dans la trésorerie retenue."], d);
      }
    }
    else if (typeof v.cash_end === "number") miss("Relevés : solde de début + mouvements = solde de fin, continuité d'un mois sur l'autre", "les relevés bancaires du mois");
  } else {
    const total = sum2(sts.map((s) => s.end ?? 0));
    const parts = [`${sts.length} compte${sts.length > 1 ? "s" : ""}, ${money(total)} en fin de mois`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    // Un solde de début faux fait décrocher le compte et la jonction avec le mois précédent : un seul montant.
    const gap: number[] = []; let rolled = 0, chained = 0;
    const bankClose: Record<string, number> = {};
    for (const s of sts) {
      const k = accKey(s.account), name = s.account;
      if (s.end != null) bankClose[k] = s.end;
      if (s.start != null && s.end != null) {
        const d = sum2([s.start, s.inflow, -s.outflow, -s.end]);
        if (Math.abs(d) > FLOOR) { gap.push(d); issues.push(`Compte ${name} : début ${money(s.start)} + entrées ${money(s.inflow)} − sorties ${money(s.outflow)} ne donne pas la fin ${money(s.end)} (${signed(-d)})`); actions.push("Des lignes manquent au relevé ou y ont été retirées : redemande l'export complet à la banque."); }
        else rolled++;
      }
      if (s.breaks > 0) { issues.push(`Compte ${name} : le solde ne suit plus les mouvements ${s.breaks > 1 ? `à ${s.breaks} endroits, d'abord` : ""} le ${dayText(s.breakAt ?? inp.period)}`.replace(/\s+/g, " ")); actions.push("Une ligne a été retirée, ajoutée ou modifiée dans le relevé : compare avec l'original de la banque."); }
      if (s.closing != null && s.end != null && Math.abs(s.closing - s.end) > FLOOR) { gap.push(s.end - s.closing); issues.push(`Compte ${name} : solde de clôture affiché ${money(s.closing)}, dernier solde des lignes ${money(s.end)}`); actions.push("Le relevé est tronqué : des mouvements de fin de mois manquent."); }
      const before = prevCarry?.bankClose?.[k];
      if (before != null && s.start != null) {
        if (Math.abs(before - s.start) > FLOOR) { gap.push(s.start - before); issues.push(`Compte ${name} : le mois démarre à ${money(s.start)} alors que le mois précédent finissait à ${money(before)} (${signed(s.start - before)})`); actions.push("Des jours manquent entre les deux relevés, ou ce n'est pas le même compte : demande le relevé qui fait la jonction."); }
        else chained++;
      }
    }
    if (prevCarry?.bankClose == null && sts.some((s) => s.start != null)) miss("Solde de début de chaque compte = solde de fin du mois précédent", "les relevés du mois précédent");
    if (rolled) parts.push(rolled === sts.length ? "début + mouvements = fin sur chaque compte" : `début + mouvements = fin sur ${rolled} compte${rolled > 1 ? "s" : ""}`);
    if (!sts.some((s) => s.breaks > 0) && sts.some((s) => s.n > 0)) parts.push("le solde suit chaque ligne");
    if (chained) parts.push(chained === sts.length ? "chaque compte reprend le solde de fin du mois précédent" : `${chained} compte${chained > 1 ? "s reprennent" : " reprend"} le solde de fin du mois précédent`);
    for (const [k, x] of Object.entries(prevCarry?.bankClose ?? {})) if (!(k in bankClose) && Math.abs(x) > trivial) miss(`Relevé du compte ${k} (${money(x)} à la fin du mois précédent)`, "le relevé de ce compte pour le mois");
    // Trésorerie retenue : la somme des comptes, ou d'une partie d'entre eux quand certains sont hors trésorerie.
    if (typeof v.cash_end === "number") {
      const ends = sts.map((s) => s.end ?? 0), tol = roundingTol(total, 0.001);
      const subset = ends.length <= 8 && Array.from({ length: (1 << ends.length) - 1 }, (_, m) => m + 1).some((m) => Math.abs(sum2(ends.filter((_, i) => m & (1 << i))) - v.cash_end!) <= tol);
      if (Math.abs(v.cash_end - total) <= tol) parts.push(sts.length > 1 ? `la trésorerie retenue est la somme des ${sts.length} comptes` : "c'est la trésorerie retenue");
      else if (subset) notes.push(`La trésorerie retenue (${money(v.cash_end)}) reprend une partie des comptes : les autres sont tenus hors trésorerie`);
      else { gap.push(v.cash_end - total); issues.push(`Trésorerie retenue ${money(v.cash_end)}, somme des comptes ${money(total)} (${signed(v.cash_end - total)})`); actions.push("Un compte manque ou est compté deux fois dans la trésorerie : vérifie le périmètre des comptes dans Données, vue Vérifier."); }
    }
    const low = sts.filter((s) => s.low != null && s.low < 0);
    if (low.length) notes.push(`Découvert : ${cut(low.map((s) => `${s.account} à ${money(s.low!)} le ${dayText(s.lowAt ?? inp.period)}`))}`);
    carry.bankClose = bankClose;
    emit("bank_roll", "Relevés bancaires : soldes et continuité", ["exactitude", "exhaustivite"], parts, issues, actions, gap, notes);
  }
  if (!inp.hasBank) return { controls, notCovered, carry };

  // 2) Virements entre comptes : une sortie d'un compte, une entrée dans l'autre.
  const internal = moves.filter((m) => INTERNAL.test(m.label));
  const accounts = new Set([...moves.map((m) => m.acc), ...sts.map((s) => accKey(s.account))]);
  if (internal.length) {
    const outs = internal.filter((m) => m.amount < 0), ins = internal.filter((m) => m.amount > 0).map((m) => ({ ...m, used: false }));
    const lone: typeof internal = [];
    for (const o of outs) { const hit = ins.find((i) => !i.used && i.acc !== o.acc && Math.abs(i.amount + o.amount) < FLOOR && Math.abs(Date.parse(i.date) - Date.parse(o.date)) <= 3 * 86400000); if (hit) hit.used = true; else if (!isOwnTransfer(o.raw)) lone.push(o); }
    // Virement d'un compte de paiement : déjà retrouvé des deux côtés, même quand l'arrivée tombe le mois suivant.
    lone.push(...ins.filter((i) => !i.used && !isOwnTransfer(i.raw)));
    const paired = outs.length - lone.filter((m) => m.amount < 0).length;
    const parts = [`${internal.length} mouvement${internal.length > 1 ? "s" : ""} entre comptes, ${money(sum2(outs.map((m) => -m.amount)))} sortis d'un compte`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0;
    if (paired) parts.push(lone.length ? `${paired} retrouvé${paired > 1 ? "s" : ""} en entrée sur l'autre compte` : "chaque sortie retrouvée en entrée sur l'autre compte, sans effet sur la trésorerie");
    if (lone.length) {
      const big = lone.filter((m) => Math.abs(m.amount) > trivial), list = cut(lone.map((m) => `${money(Math.abs(m.amount))} le ${dayText(m.date)} (${m.amount < 0 ? "sortie" : "entrée"})`));
      if (accounts.size >= 2 && big.length) { gap += sum2(big.map((m) => m.amount)); issues.push(`Virement interne sans contrepartie sur les comptes du dossier : ${list}`);
        actions.push("L'argent part vers un compte dont le relevé n'est pas au dossier, ou en vient : demande ce relevé, sinon la trésorerie est incomplète."); }
      else { notes.push(`Virement interne dont l'autre compte n'est pas au dossier : ${list}`); miss("Virements entre comptes : contrepartie retrouvée", "le relevé de l'autre compte (épargne, second compte)"); }
    }
    emit("bank_transfers", "Virements entre comptes", ["exactitude", "exhaustivite"], parts, issues, actions, gap, notes);
  }

  // Fournisseurs connus des pièces (grands livres, immobilisations) et plateformes de livraison du dossier.
  const suppliers = [...new Set([...inp.pieces.flatMap((p) => (p.facts.ledgers ?? []).flatMap((l) => l.rows.map((r) => r.supplier))), ...inp.pieces.flatMap((p) => (p.facts.assets ?? []).map((a) => a.supplier))].map(supplierKey).filter((k) => k.length >= 5))];
  const platformKeys = [...new Set(inp.pieces.flatMap((p) => (p.facts.delivery ?? []).map((r) => plain(r.platform).split(/[^a-z0-9]+/).find((w) => w.length >= 4) ?? "")).filter(Boolean))];
  const isPlatform = (l: string) => PLATFORMS.test(l) || platformKeys.some((k) => l.includes(k));
  const toSupplier = (w: string) => suppliers.some((k) => w.includes(` ${k} `));

  // 3) Encaissements par nature.
  const credits = moves.filter((m) => m.amount > 0 && !INTERNAL.test(m.label));
  const nature = (c: { label: string; words: string }) => { const l = c.label; return isPlatform(l) ? "plateformes" : CASH_IN.test(l) ? "espèces" : CARDS.test(l) && !NOT_CARDS.test(l) ? "cartes" : toSupplier(c.words) || REFUND.test(l) ? "remboursements" : INTEREST.test(l) ? "intérêts" : FUNDING.test(l) ? "apports et emprunts" : "autres"; };
  if (credits.length) {
    const by = new Map<string, number>(); for (const c of credits) by.set(nature(c), sum2([by.get(nature(c)) ?? 0, c.amount]));
    const total = sum2(credits.map((c) => c.amount)), order = ["cartes", "plateformes", "espèces", "remboursements", "intérêts", "apports et emprunts", "autres"];
    const parts = [`Encaissements ${money(total)} hors virements internes : ${order.filter((n) => by.has(n)).map((n) => `${n} ${money(by.get(n)!)}`).join(", ")}`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0;
    const others = credits.filter((c) => nature(c) === "autres").sort((a, b) => b.amount - a.amount), oSum = sum2(others.map((c) => c.amount));
    if (oSum > trivial) {
      const list = cut(others.map((c) => `${short(c.raw)} (${money(c.amount)} le ${dayText(c.date)})`));
      if (t && oSum >= t.overall) { gap += oSum; issues.push(`Encaissements sans origine identifiée, ${money(oSum)} : ${list}`);
        actions.push("Vente hors caisse, apport, prêt ou remboursement : fais préciser l'origine avec la pièce. Un encaissement sans pièce n'est pas du chiffre d'affaires par défaut."); }
      else notes.push(`Encaissements sans origine identifiée, ${money(oSum)} : ${list}`);
    } else parts.push("chaque encaissement a une origine identifiée");
    const fund = by.get("apports et emprunts");
    if (fund) notes.push(`${money(fund)} d'apports ou d'emprunts reçus : hors chiffre d'affaires, à suivre en dette ou en capital`);
    // Ordre de grandeur : les encaissements d'exploitation face aux ventes du mois, nettes des commissions retenues à la source.
    const sales = sum2([by.get("cartes") ?? 0, by.get("plateformes") ?? 0, by.get("espèces") ?? 0]);
    if (typeof v.ca === "number" && v.ca > 0 && sales > 0) {
      const expected = sum2([v.ca, v.service_charge ?? 0, -(v.delivery_fees ?? 0), -(v.payment_fees ?? 0)]), r = sales / expected;
      if (r < 0.8 || r > 1.2) notes.push(`Les encaissements de ventes (${money(sales)}) représentent ${pctText(r, 0)} des ventes du mois nettes de commissions (${money(expected)}) : décalage de versement, compte manquant ou ventes encaissées ailleurs`);
      else parts.push(`les encaissements de ventes font ${pctText(r, 0)} des ventes du mois nettes de commissions`);
    }
    emit("bank_receipts", "Encaissements par nature", ["existence", "classement"], parts, issues, actions, gap, notes);
  }

  // 4) Sorties : importantes sans pièce, paiements en double, retraits d'espèces.
  const debits = moves.filter((m) => m.amount < 0 && !INTERNAL.test(m.label)).map((m) => ({ ...m, amount: -m.amount }));
  if (debits.length) {
    const parts = [`${debits.length} sorties, ${money(sum2(debits.map((d) => d.amount)))} hors virements internes`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    // Chaque sortie est une erreur à part : les montants sont gardés un à un, pour qu'un paiement déjà relevé par un
    // autre test (fournisseur payé deux fois) ne soit cumulé qu'une fois dans la conclusion du mois.
    const gap: number[] = [];
    const known = (d: { label: string; words: string }) => debitNature(d.label) != null || CASUAL.test(d.label) || FEES.test(d.label) || TAX.test(d.label) || CASH_OUT.test(d.label) || OWNERS.test(d.label) || toSupplier(d.words);
    if (!suppliers.length) miss("Sorties importantes rattachées à une pièce", "un grand livre des achats et des frais (pour reconnaître les fournisseurs payés)");
    else if (t) {
      const big = debits.filter((d) => d.amount >= t.overall && !known(d)).sort((a, b) => b.amount - a.amount);
      if (big.length) { gap.push(...big.map((d) => -d.amount)); issues.push(`Sortie${big.length > 1 ? "s" : ""} importante${big.length > 1 ? "s" : ""} sans pièce identifiée, ${money(sum2(big.map((d) => d.amount)))} : ${cut(big.map((d) => `${short(d.raw)} (${money(d.amount)} le ${dayText(d.date)})`))}`);
        actions.push("Demande la facture ou le justificatif : achat non saisi, immobilisation, remboursement d'un proche, ou dépense personnelle à sortir des comptes."); }
      else parts.push(`aucune sortie de plus de ${money(t.overall)} sans pièce identifiée`);
    }
    // Paiement en double : même jour, même libellé, même montant.
    const seen = new Map<string, number>(), dup: typeof debits = [];
    for (const d of debits) { const k = `${d.acc}|${d.date}|${d.label}|${d.amount}`; const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); if (n === 2 && d.amount > trivial && !FEES.test(d.label)) dup.push(d); }
    if (dup.length) { gap.push(...dup.map((d) => -d.amount)); issues.push(`Paiement${dup.length > 1 ? "s" : ""} en double possible${dup.length > 1 ? "s" : ""} : ${cut(dup.map((d) => `${short(d.raw)}, deux fois ${money(d.amount)} le ${dayText(d.date)}`))}`);
      actions.push("Vérifie qu'il s'agit bien de deux factures : sinon demande le remboursement au bénéficiaire."); }
    else parts.push("aucun paiement en double");
    const atm = sum2(debits.filter((d) => CASH_OUT.test(d.label)).map((d) => d.amount));
    if (atm > trivial) notes.push(`${money(atm)} retirés en espèces : à justifier par des pièces de caisse (achats au marché, pourboires, avances)`);
    const own = sum2(debits.filter((d) => OWNERS.test(d.label)).map((d) => d.amount));
    if (own > trivial) notes.push(`${money(own)} versés aux associés ou au dirigeant (dividende, prélèvement) : hors charges d'exploitation, à confirmer avec la décision correspondante`);
    const tax = sum2(debits.filter((d) => TAX.test(d.label)).map((d) => d.amount));
    if (tax > trivial) notes.push(`${money(tax)} payés à l'administration fiscale : à rattacher à la bonne période, hors charges d'exploitation du mois`);
    emit("bank_unusual", "Sorties de banque : pièces, doublons, espèces", ["existence"], parts, issues, actions, gap, notes, false);
  }
  const amt = (xs: { amount: number }[]) => sum2(xs.map((x) => x.amount));
  const flows: BankFlows = {
    funding: amt(credits.filter((c) => nature(c) === "apports et emprunts")), interest: amt(credits.filter((c) => nature(c) === "intérêts")),
    owners: amt(debits.filter((d) => OWNERS.test(d.label))), tax: amt(debits.filter((d) => TAX.test(d.label) && !OWNERS.test(d.label))),
    loans: amt(debits.filter((d) => LOAN.test(d.label) && !OWNERS.test(d.label) && !TAX.test(d.label) && !toSupplier(d.words))),
    internal: amt(internal),
  };
  return { controls, notCovered, carry, flows };
}
