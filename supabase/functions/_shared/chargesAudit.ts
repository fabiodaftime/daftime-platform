// CYCLE CHARGES FIXES ET FRAIS GÉNÉRAUX (restauration) : les tests d'un auditeur sur le loyer, l'énergie, les frais
// généraux, les immobilisations et les prélèvements fixes. Module PUR.
//   1. Loyer : l'avis se décompose, il concorde avec le loyer connu au dossier, il est payé en banque.
//   2. Énergie : les factures du mois précédent sont payées en banque, celles du mois restent dues.
//   3. Frais généraux : le grand livre donne les charges retenues ; les fournisseurs habituels sont tous là.
//   4. Immobilisations : un équipement durable n'est pas une charge du mois.
//   5. Prélèvements fixes (emprunt, assurances, abonnements) : aucun ne manque d'un mois sur l'autre.
// Chaque test ne tourne que si ses pièces sont là ; sinon il est listé « non couvert » avec la pièce qui manque.
// Rien n'est imposé sur le rythme de paiement : loyer au mois ou au trimestre, factures payées le mois même ou le suivant.

import type { Control } from "./controls.ts";
import type { BankMove } from "./parsers.ts";
import type { PieceFacts } from "./pieceFacts.ts";
import type { CatalogLine } from "./templates.ts";
import type { DocKind } from "./docKinds.ts";
import type { FileExtract } from "./reconcile.ts";
import { convert } from "./fx.ts";
import { labelWords, ledgerRows, supplierKey } from "./purchasesAudit.ts";
import { FLOOR, roundingTol } from "./materiality.ts"; // arrondi : une unité de la devise du dossier (C35)
import { carryFor, dayText, detailText, gapFields, pctText, plain, sum2, type AuditCarry, type NotCovered, type Thresholds } from "./auditPlan.ts";

// Composantes d'un avis de loyer (souvent un PDF) : repères lus par l'IA en plus des postes (identifiants « _… »),
// retirés des pièces avant l'arbitrage.
const aux = (id: string, label: string, hint: string): CatalogLine => ({ id, label, section: "aux", hint });
const RENT_HINT = "repère de contrôle : seulement si l'avis de loyer ou le bail détaille ce montant pour le mois ; sinon null";
const RENT_AUX = [
  aux("_rent_base", "Loyer de BASE du mois (hors charges locatives, hors taxes refacturées, hors part variable)", RENT_HINT),
  aux("_rent_charges", "CHARGES locatives du mois (charges de l'immeuble, frais de gestion, climatisation commune)", RENT_HINT),
  aux("_rent_taxes", "TAXES refacturées par le bailleur pour le mois (taxe foncière, government rates)", RENT_HINT),
  aux("_rent_variable", "Part VARIABLE du loyer du mois (loyer calculé sur le chiffre d'affaires)", RENT_HINT),
];
const RENT_IDS = new Set(RENT_AUX.map((l) => l.id));
/** Repères à demander en plus des postes, selon la nature du document (nature inconnue : demandés, gardés seulement
 *  si le document est finalement reconnu comme un avis de loyer ou un bail). */
export function chargesAuxLines(kind: DocKind | null | undefined): CatalogLine[] {
  return !kind || kind === "other" || kind === "rent" ? RENT_AUX : [];
}
export type RentParts = { base?: number; charges?: number; taxes?: number; variable?: number; file: string };
/** Retire les repères du loyer des pièces et garde ceux de l'avis le plus détaillé. */
export function splitChargesAux(extracts: FileExtract[], factor: Record<string, number>): { docs: FileExtract[]; rentParts: RentParts | null } {
  let best: RentParts | null = null, bestN = 0;
  const docs = extracts.map((e) => {
    if (!Object.keys(e.values ?? {}).some((k) => RENT_IDS.has(k))) return e;
    const keep: Record<string, number> = {}, keepSrc: Record<string, string> = {};
    for (const [k, x] of Object.entries(e.values)) if (!RENT_IDS.has(k)) { keep[k] = x; if (e.sources?.[k]) keepSrc[k] = e.sources[k]; }
    if (e.kind === "rent") {
      const g = (id: string) => { const x = e.values[id]; return typeof x === "number" && isFinite(x) && x > 0 ? Math.round(convert(x, e.currency, factor) * 100) / 100 : undefined; };
      const p: RentParts = { base: g("_rent_base"), charges: g("_rent_charges"), taxes: g("_rent_taxes"), variable: g("_rent_variable"), file: e.file };
      const n = [p.base, p.charges, p.taxes, p.variable].filter((x) => x != null).length;
      if (n > bestN) { best = p; bestN = n; }
    }
    return { ...e, values: keep, sources: keepSrc };
  });
  return { docs, rentParts: best };
}

type V = Record<string, number | undefined>;
export type ChargesAuditInput = {
  v: V; prev?: V | null; period: string;
  pieces: { file: string; facts: PieceFacts }[];
  moves: BankMove[]; hasBank: boolean;
  carry?: AuditCarry | null;
  money: (x: number) => string; t?: Thresholds | null;
  /** Composantes du loyer lues sur l'avis. ai : lues par l'IA, le croisement le dit (repère à confirmer). */
  rentParts?: (RentParts & { ai?: boolean }) | null;
  /** Loyer connu au dossier (paramètres de l'établissement), et s'il a servi de valeur du mois faute d'avis. */
  establishment?: { rent?: number } | null; rentFromDossier?: boolean;
};

const RENT_LBL = /\brent\b|\bloyers?\b|\blease\b|\bbail\b|landlord|bailleur|tenancy/, NOT_RENT = /terminal|merchant|equipment|vehicle|\bcar\b|leasing|credit.?bail/;
const UTIL_LBL = /\bpower\b|electric|\bclp\b|towngas|\bgas\b|\bgaz\b|\bwater\b|\beaux?\b|\bedf\b|engie|veolia|suez|\bdewa\b|\bsewa\b|\baddc\b|\bfewa\b|utilit|energie|energy|totalenergies|\bsaur\b/;
const FIXED_LBL = /\bloan\b|emprunt|\bpret\b|leasing|credit.?bail|insurance|assurance|subscription|abonnement|autopay|standing order|direct debit|\bprlv\b|prelevement|\bsepa\b|echeance|instal?ment|mensualite/;
const STAFF_LBL = /payroll|salar|\bpaie\b|wages|\bmpf\b|pension|trustee|urssaf|cotis|retraite|\bcnss\b|\bgosi\b/;
const OWN_LBL = /transfer to (savings|a\/?c|own)|virement interne|compte epargne|own account|sweep|between accounts/;
const MKT = /marketing|publicit|advertis|communication|\bpr\b|promotion/;
const CAPEX = /equipment|equipement|materiel|machine|\boven\b|\bfours?\b|fridge|refriger|freezer|congelat|furniture|mobilier|renovation|travaux|fit.?out|amenagement|installation|vehicle|vehicule|computer|ordinateur|dishwasher|lave.vaisselle|\bhood\b|\bhotte\b|air.?con|purchase of|acquisition|fixed asset|immobilis/;
const NOT_CAPEX = /maintenance|repair|reparation|entretien|rental|\blocation\b|\bhire\b|subscription|abonnement|licen|consumable|consommable|cleaning|nettoyage|servic/;
const MONTH_WORD = /^(jan|janv|january|janvier|feb|fev|february|fevrier|mar|march|mars|apr|avr|april|avril|may|mai|jun|june|juin|jul|july|juil|juillet|aug|august|aout|sep|sept|september|septembre|oct|october|octobre|nov|november|novembre|dec|december|decembre)$/;
/** Nature d'une sortie de banque d'après son libellé (déjà mis en minuscules sans accents), quand il la dit. */
export function debitNature(label: string): "loyer" | "energie" | "personnel" | "interne" | "fixe" | null {
  return OWN_LBL.test(label) ? "interne" : STAFF_LBL.test(label) ? "personnel" : RENT_LBL.test(label) && !NOT_RENT.test(label) ? "loyer" : UTIL_LBL.test(label) ? "energie" : FIXED_LBL.test(label) ? "fixe" : null;
}
const cut = (xs: string[], max = 3) => `${xs.slice(0, max).join(" ; ")}${xs.length > max ? ` ; et ${xs.length - max} autre${xs.length - max > 1 ? "s" : ""}` : ""}`;
/** Clé d'un prélèvement récurrent : ses quatre premiers mots, sans chiffres ni mois (« LOAN REPAYMENT TL-0098231 » d'un mois sur l'autre). */
export const debitKey = (label: string) => plain(label).split(/[^a-z0-9]+/).filter((w) => w.length >= 2 && !/\d/.test(w) && !MONTH_WORD.test(w)).slice(0, 4).join(" ");
const title = (k: string) => k.replace(/\b[a-z]/g, (c) => c.toUpperCase());
const num = (x: unknown): x is number => typeof x === "number" && isFinite(x);

export function chargesAudit(inp: ChargesAuditInput): { controls: Control[]; notCovered: NotCovered[]; carry: Partial<AuditCarry> } {
  const { v, money, t } = inp;
  const ym = inp.period.slice(0, 7), inMonth = (d: string | undefined) => !!d && d.slice(0, 7) === ym;
  const signed = (x: number) => `${x >= 0 ? "+" : "−"}${money(Math.abs(x))}`;
  const controls: Control[] = [], notCovered: NotCovered[] = [], carry: Partial<AuditCarry> = {};
  const prevCarry = carryFor(inp.period, inp.carry);
  const miss = (test: string, missing: string) => notCovered.push({ cycle: "charges", test, missing });
  const emit = (id: string, label: string, assertions: Control["assertions"], parts: string[], issues: string[], actions: string[], gap: number | number[] = 0, notes: string[] = []) =>
    controls.push({ id, label, cycle: "charges", assertions, status: issues.length ? "ecart" : "ok",
      detail: detailText(parts, issues, notes),
      ...(actions.length ? { action: [...new Set(actions)].join(" ") } : {}), ...gapFields(issues, gap) });
  // Un loyer ou une facture se paie au montant exact : l'égalité se juge à l'arrondi près, l'écart négligeable au seuil.
  const exact = (a: number, b: number) => Math.abs(a - b) <= roundingTol(b, 0.0005);
  const trivial = (b: number) => t?.trivial ?? Math.abs(b) * 0.002;
  const debits = inp.moves.filter((m) => m[1] < 0 && inMonth(m[0])).map((m) => ({ date: m[0], amount: -m[1], label: plain(m[2]), words: labelWords(m[2]), raw: m[2] }));
  const ca = num(v.ca) && v.ca > 0 ? v.ca : null;

  // 1) Loyer : avis, dossier, banque.
  const rent = num(v.rent) && v.rent > 0 ? v.rent : null;
  if (rent == null) { if ((inp.prev?.rent ?? 0) > 0 || (inp.establishment?.rent ?? 0) > 0) miss("Loyer : avis, loyer connu au dossier, paiement en banque", "l'avis de loyer du mois (ou le bail)"); }
  else {
    const parts = [`Loyer retenu ${money(rent)}${ca ? ` (${pctText(rent / ca)} du CA)` : ""}`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0, tested = false;
    const rp = inp.rentParts, comps = rp ? ([["loyer de base", rp.base], ["charges locatives", rp.charges], ["taxes refacturées", rp.taxes], ["part variable", rp.variable]] as [string, number | undefined][]).filter((c): c is [string, number] => num(c[1]) && c[1] > 0) : [];
    if (comps.length >= 2) {
      tested = true;
      const s = sum2(comps.map((c) => c[1]));
      if (Math.abs(s - rent) <= roundingTol(rent, 0.001)) parts.push(`l'avis se décompose en ${comps.map(([l, x]) => `${l} ${money(x)}`).join(", ")}`);
      else { gap += rent - s; issues.push(`Les composantes de l'avis (${comps.map(([l, x]) => `${l} ${money(x)}`).join(", ")}) font ${money(s)} pour ${money(rent)} retenus (${signed(rent - s)})`);
        actions.push(rent < s ? "Le loyer retenu oublie une composante de l'avis (charges locatives, taxes refacturées) : corrige-le dans Données, vue Vérifier." : "Le loyer retenu dépasse l'avis : fais préciser ce qui s'ajoute (régularisation de charges, rappel, autre local)."); }
      if (rp?.variable && ca) notes.push(`La part variable (${money(rp.variable)}) représente ${pctText(rp.variable / ca)} du CA : à rapprocher de la clause du bail`);
    }
    const known = inp.establishment?.rent;
    if (inp.rentFromDossier) { parts.push("repris du loyer connu au dossier, faute d'avis ce mois-ci"); miss("Avis de loyer du mois rapproché du loyer connu au dossier", "l'avis de loyer du mois"); }
    else if (num(known) && known > 0) {
      tested = true;
      if (Math.abs(rent - known) <= roundingTol(known, 0.005)) parts.push("c'est le loyer connu au dossier");
      else if (rp?.base && Math.abs(rp.base - known) <= roundingTol(known, 0.005)) parts.push(`le dossier connaît le loyer de base (${money(known)})`);
      else { gap += rent - known; issues.push(`Loyer retenu ${money(rent)}, loyer connu au dossier ${money(known)} (${signed(rent - known)})`);
        actions.push("Révision de loyer, régularisation ou avis incomplet : fais confirmer, puis mets à jour le loyer dans les paramètres de l'établissement."); }
    }
    if (!inp.hasBank) miss("Loyer payé retrouvé en banque", "les relevés bancaires du mois");
    else {
      tested = true;
      let hits = debits.filter((d) => RENT_LBL.test(d.label) && !NOT_RENT.test(d.label));
      if (!hits.length) hits = debits.filter((d) => exact(d.amount, rent) && !STAFF_LBL.test(d.label)).slice(0, 1);
      const R = sum2(hits.map((d) => d.amount)), before = prevCarry?.rentBalance ?? null, months = Math.round(R / rent);
      if (exact(R, rent)) parts.push(`payé en banque le ${dayText(hits[0].date)}`);
      else if (R === 0 && before != null && before <= -rent * 0.98) parts.push("couvert par un paiement d'avance des mois précédents");
      else if (R === 0 && before == null) notes.push("Aucun paiement de loyer en banque ce mois-ci : loyer payé au trimestre, d'avance ou en retard, à confirmer");
      else if (R === 0) { gap -= rent; issues.push(`Loyer du mois non payé en banque (${money(rent)})`); actions.push("Fais confirmer le paiement du loyer (autre compte, retard, accord avec le bailleur) : un impayé expose le bail."); }
      else if (months >= 2 && months <= 6 && Math.abs(R - months * rent) <= months * rent * 0.02) parts.push(`${months} mois de loyer payés d'un coup (${money(R)})`);
      else if (before != null && before > 0 && exact(R, rent + before)) parts.push(`loyer du mois et arriéré de ${money(before)} payés en banque`);
      else if (Math.abs(R - rent) <= trivial(rent)) parts.push(`payé en banque à ${money(Math.abs(R - rent))} près`);
      else { gap += R - rent; issues.push(`Loyer payé en banque ${money(R)} pour ${money(rent)} retenus (${signed(R - rent)})`);
        actions.push(R > rent ? "Le paiement dépasse l'avis : dépôt de garantie, régularisation de charges ou rappel à isoler du loyer du mois." : "Le paiement est inférieur à l'avis : paiement partiel, ou une composante de l'avis n'est pas payée."); }
      carry.rentBalance = sum2([before ?? 0, rent, -R]);
    }
    if (tested) {
      emit("rent_notice", "Loyer : avis, dossier et banque", ["exactitude", "existence"], parts, issues, actions, gap, notes);
      // Composantes du loyer lues par l'IA dans l'avis (PDF, photo) : le croisement le dit, le repère est à confirmer (C33).
      if (rp?.ai && comps.length >= 2) controls[controls.length - 1].ai_read = [rp.file];
    }
  }

  // 2) Énergie et fluides : factures ↔ banque, d'un mois sur l'autre.
  const energy = num(v.energy) && v.energy > 0 ? v.energy : null;
  const U = sum2(debits.filter((d) => UTIL_LBL.test(d.label) && !RENT_LBL.test(d.label) && !STAFF_LBL.test(d.label)).map((d) => d.amount));
  if (energy == null) { if ((inp.prev?.energy ?? 0) > 0 || U > 0) miss("Énergie : factures du mois rapprochées de la banque", `les factures d'énergie du mois${U > 0 ? ` (la banque montre ${money(U)} de prélèvements d'énergie)` : ""}`); }
  else if (!inp.hasBank) miss("Factures d'énergie retrouvées en banque", "les relevés bancaires du mois");
  else {
    const parts = [`Énergie retenue ${money(energy)}${ca ? ` (${pctText(energy / ca)} du CA)` : ""}`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0;
    const before = prevCarry?.energyDue ?? null, owed = before != null && before > 0;
    carry.energyDue = energy;
    if (owed && exact(U, before)) parts.push(`factures du mois précédent payées en banque (${money(U)}) ; celles du mois restent à payer`);
    else if (exact(U, energy)) { if (before == null) parts.push(`${money(U)} de factures d'énergie payés en banque ce mois-ci`); else { parts.push(`factures du mois payées en banque (${money(U)})`); carry.energyDue = 0; } }
    else if (owed && exact(U, before + energy)) { parts.push(`factures du mois et du mois précédent payées en banque (${money(U)})`); carry.energyDue = 0; }
    else if (U === 0 && owed) { gap -= before; carry.energyDue = sum2([before, energy]); issues.push(`Factures d'énergie du mois précédent non payées en banque (${money(before)} attendus)`);
      actions.push("Fais confirmer le paiement (autre compte, facture bimestrielle, prélèvement rejeté) : un impayé d'énergie mène à la coupure."); }
    else if (U === 0) notes.push(`Aucun paiement d'énergie en banque ce mois-ci ; ${money(energy)} restent à payer`);
    else {
      const ref = owed ? before : energy, d = U - ref;
      if (owed && Math.abs(d) > Math.max(trivial(ref), ref * 0.15)) { gap += d; issues.push(`Énergie payée en banque ${money(U)} pour ${money(before)} dus au titre du mois précédent (${signed(d)})`);
        actions.push("Régularisation, facture estimée ou facture manquante : demande les factures qui correspondent aux prélèvements."); }
      else if (owed) notes.push(`${money(U)} d'énergie payés en banque ce mois-ci pour ${money(ref)} dus au titre du mois précédent (${signed(d)}) : facture estimée ou régularisation`);
      else notes.push(`${money(U)} d'énergie payés en banque ce mois-ci, sans doute les factures du mois précédent ; celles du mois (${money(energy)}) restent à payer`);
    }
    const pe = inp.prev?.energy;
    if (num(pe) && pe > 0 && Math.abs(energy / pe - 1) > 0.25) notes.push(`L'énergie ${energy > pe ? "monte" : "baisse"} de ${pctText(Math.abs(energy / pe - 1), 0)} par rapport au mois précédent : saison, tarif ou facture estimée`);
    emit("energy_bills", "Énergie : factures et paiements en banque", ["existence", "periode"], parts, issues, actions, gap, notes);
  }

  // Charge habituelle d'un mois sur l'autre : absente (écart si elle revenait depuis deux mois, note sinon), en forte
  // variation, ou nouvelle et importante.
  const follow = (now: Map<string, { amount: number; name: string }>, before: Record<string, [number, number]> | undefined, what: string, issues: string[], actions: string[], notes: string[], parts: string[], jump: number): number => {
    let gap = 0;
    if (!before) return 0;
    const floor = t?.trivial ?? 0;
    const gone = Object.entries(before).filter(([k, [a]]) => !now.has(k) && a >= floor), firm = gone.filter(([, [, n]]) => n >= 2), soft = gone.filter(([, [, n]]) => n < 2);
    if (firm.length) { gap -= sum2(firm.map(([, [a]]) => a)); issues.push(`${what} habituel${firm.length > 1 ? "s" : ""} absent${firm.length > 1 ? "s" : ""} ce mois-ci : ${cut(firm.map(([k, [a]]) => `${title(k)} (${money(a)} les mois précédents)`))}`);
      actions.push("Facture non reçue, non saisie ou prélèvement rejeté : demande la pièce, ou fais confirmer que le contrat est arrêté. Sinon les charges du mois sont sous-évaluées."); }
    if (soft.length) notes.push(`Présent${soft.length > 1 ? "s" : ""} le mois précédent, absent${soft.length > 1 ? "s" : ""} ce mois-ci : ${cut(soft.map(([k, [a]]) => `${title(k)} (${money(a)})`))}`);
    const moved = [...now.entries()].filter(([k, x]) => before[k] && Math.abs(x.amount - before[k][0]) > Math.max(before[k][0] * jump, floor));
    if (moved.length) notes.push(`Montant qui change : ${cut(moved.map(([k, x]) => `${x.name} passe de ${money(before[k][0])} à ${money(x.amount)}`))}`);
    const fresh = [...now.entries()].filter(([k, x]) => !before[k] && t != null && x.amount >= t.overall * 0.5);
    if (fresh.length) notes.push(`Nouveau ce mois-ci : ${cut(fresh.map(([, x]) => `${x.name} (${money(x.amount)})`))}`);
    if (!gone.length && !moved.length && !fresh.length) parts.push("les mêmes que le mois précédent, aux mêmes montants");
    return gap;
  };
  const keep = (now: Map<string, { amount: number; name: string }>, before: Record<string, [number, number]> | undefined): Record<string, [number, number]> =>
    Object.fromEntries([...now.entries()].sort((a, b) => b[1].amount - a[1].amount).slice(0, 60).map(([k, x]) => [k, [x.amount, (before?.[k]?.[1] ?? 0) + 1] as [number, number]]));

  // 3) Frais généraux : grand livre ↔ charges retenues, fournisseurs habituels.
  const rows = ledgerRows(inp.pieces.flatMap((p) => p.facts.ledgers ?? []));
  const oh = rows.filter((r) => r.mat === false);
  if (!oh.length) { if (num(v.other_opex) || num(v.marketing)) miss("Frais généraux : grand livre rapproché des charges retenues, fournisseurs habituels", "un grand livre des frais généraux en tableau (une ligne par facture)"); }
  else {
    const total = sum2(oh.map((r) => r.amount));
    const parts = [`${oh.length} factures de frais généraux, ${money(total)}`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0;
    const kept = [v.marketing, v.other_opex].filter(num);
    if (kept.length) {
      const retained = sum2(kept), tol = Math.max(total * 0.005, t?.trivial ?? 1), agree = Math.abs(retained - total) <= tol;
      if (agree) parts.push(`les charges retenues (marketing et autres charges, ${money(retained)}) sont celles du grand livre`);
      else if (retained < total) { gap += retained - total; issues.push(`Charges retenues ${money(retained)} pour ${money(total)} de factures au grand livre (${signed(retained - total)})`);
        actions.push("Une famille de frais n'est pas reprise dans les charges du mois : vérifie les postes Marketing et Autres charges dans Données, vue Vérifier."); }
      else notes.push(`Les charges retenues (${money(retained)}) dépassent le grand livre de ${money(retained - total)} : frais hors grand livre (frais bancaires, abonnements prélevés) à confirmer`);
      const mk = sum2(oh.filter((r) => r.cat && MKT.test(plain(r.cat))).map((r) => r.amount));
      if (agree && mk > 0 && num(v.marketing) && Math.abs(v.marketing - mk) > tol) notes.push(`Marketing retenu ${money(v.marketing)} pour ${money(mk)} au grand livre : question de classement, sans effet sur le résultat`);
    }
    const now = new Map<string, { amount: number; name: string }>();
    for (const r of oh) { if (!r.key) continue; const x = now.get(r.key); if (x) x.amount = sum2([x.amount, r.amount]); else now.set(r.key, { amount: r.amount, name: r.supplier }); }
    const sub: string[] = [];
    gap += follow(now, prevCarry?.overheads, "Fournisseur", issues, actions, notes, sub, 0.2);
    if (sub.length) parts.push("mêmes fournisseurs que le mois précédent, aux mêmes montants");
    carry.overheads = keep(now, prevCarry?.overheads);
    emit("overheads", "Frais généraux : grand livre, charges retenues, fournisseurs habituels", ["exhaustivite", "exactitude"], parts, issues, actions, gap, notes);
  }

  // 4) Immobilisations : tenues hors charges par le document, ou dépense durable passée en charges.
  const assets = inp.pieces.flatMap((p) => p.facts.assets ?? []).filter((a) => a.amount > 0);
  const floor = t ? t.overall * 0.5 : null;
  // La description de la facture fait foi (un four rangé en « entretien » reste un four) ; sans description, sa famille.
  const suspects = floor == null ? [] : rows.filter((r) => { const x = plain(r.desc || r.cat || ""); return r.mat !== true && r.amount >= floor && CAPEX.test(x) && !NOT_CAPEX.test(x); });
  if (assets.length || suspects.length) {
    const parts: string[] = [], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0;
    if (assets.length) {
      parts.push(`${assets.length} immobilisation${assets.length > 1 ? "s" : ""} du mois, ${money(sum2(assets.map((a) => a.amount)))} (${cut(assets.map((a) => `${(a.label ?? a.supplier).split(/[(,]/)[0].trim()}, ${a.supplier}`), 2)}), tenue${assets.length > 1 ? "s" : ""} hors des charges du mois`);
      const twice = assets.filter((a) => rows.some((r) => r.key === supplierKey(a.supplier) && Math.abs(r.amount - a.amount) < FLOOR));
      if (twice.length) { gap += sum2(twice.map((a) => a.amount)); issues.push(`Immobilisation aussi passée en charges au grand livre : ${cut(twice.map((a) => `${a.supplier} (${money(a.amount)})`))}`); actions.push("Retire la ligne du grand livre des charges : l'équipement ne se compte qu'une fois, en immobilisation."); }
      if (inp.hasBank) {
        const paid = assets.filter((a) => { const k = supplierKey(a.supplier); return debits.some((d) => (k && d.words.includes(` ${k} `) && Math.abs(d.amount - a.amount) <= roundingTol(a.amount, 0.02)) || (exact(d.amount, a.amount) && Math.abs(Date.parse(d.date) - Date.parse(a.paidOn ?? a.date)) <= 5 * 86400000)); });
        if (paid.length === assets.length) parts.push(assets.length > 1 ? "toutes payées en banque" : "payée en banque");
        else notes.push(`${assets.length - paid.length} immobilisation${assets.length - paid.length > 1 ? "s" : ""} non retrouvée${assets.length - paid.length > 1 ? "s" : ""} en banque ce mois-ci : crédit fournisseur, financement ou autre compte`);
      }
    }
    if (suspects.length) { gap += sum2(suspects.map((r) => r.amount)); issues.push(`Dépense${suspects.length > 1 ? "s" : ""} durable${suspects.length > 1 ? "s" : ""} passée${suspects.length > 1 ? "s" : ""} en charges du mois : ${cut(suspects.map((r) => `${r.supplier}, ${r.desc ?? r.cat ?? "sans description"} (${money(r.amount)})`))}`);
      actions.push("Un équipement durable s'amortit sur plusieurs années : sors-le des charges du mois (Données, vue Vérifier) et fais confirmer le traitement par le comptable."); }
    else if (rows.some((r) => r.mat !== true)) parts.push("aucune dépense durable repérée dans les charges");
    emit("capex", "Immobilisations et dépenses durables", ["classement"], parts, issues, actions, gap, notes);
  }

  // 5) Prélèvements fixes hors loyer, énergie et paie : emprunt, assurances, abonnements.
  const supplierKeys = [...new Set(rows.map((r) => r.key).filter((k) => k.length >= 5))];
  if (!inp.hasBank) { if (prevCarry?.fixedDebits && Object.keys(prevCarry.fixedDebits).length) miss("Prélèvements fixes suivis d'un mois sur l'autre (emprunt, assurances, abonnements)", "les relevés bancaires du mois"); }
  else {
    const now = new Map<string, { amount: number; name: string }>();
    for (const d of debits) {
      if (!FIXED_LBL.test(d.label) || RENT_LBL.test(d.label) || UTIL_LBL.test(d.label) || STAFF_LBL.test(d.label) || OWN_LBL.test(d.label) || supplierKeys.some((k) => d.words.includes(` ${k} `))) continue;
      const k = debitKey(d.raw); if (!k) continue;
      const x = now.get(k); if (x) x.amount = sum2([x.amount, d.amount]); else now.set(k, { amount: d.amount, name: d.raw.replace(/\s+/g, " ").trim().slice(0, 48) });
    }
    const before = prevCarry?.fixedDebits;
    if (now.size || (before && Object.keys(before).length)) {
      const parts = [now.size ? `${now.size} prélèvement${now.size > 1 ? "s" : ""} fixe${now.size > 1 ? "s" : ""} hors loyer, énergie et paie, ${money(sum2([...now.values()].map((x) => x.amount)))} : ${cut([...now.values()].sort((a, b) => b.amount - a.amount).map((x) => `${x.name} (${money(x.amount)})`))}` : "Aucun prélèvement fixe ce mois-ci"];
      const issues: string[] = [], actions: string[] = [], notes: string[] = [];
      const gap = follow(now, before, "Prélèvement", issues, actions, notes, parts, 0.05);
      carry.fixedDebits = keep(now, before);
      emit("fixed_debits", "Prélèvements fixes : emprunt, assurances, abonnements", ["exhaustivite"], parts, issues, actions, gap, notes);
    }
  }
  return { controls, notCovered, carry };
}
