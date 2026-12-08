// CYCLE PERSONNEL (restauration) : les tests d'un auditeur sur la paie, du registre à la banque. Module PUR.
//   1. Registre de paie : chaque ligne se recalcule (base + heures sup = brut, brut − cotisations = net), les colonnes
//      redonnent les totaux, les cotisations suivent le taux affiché ou le taux habituel du registre.
//   2. Banque : salaires nets, cotisations et extras retrouvés sur les relevés, d'un mois sur l'autre.
//   3. Coût du personnel : le récapitulatif reprend le registre, la valeur retenue reprend le récapitulatif ;
//      entrées, sorties et brut à effectif constant par rapport au mois précédent.
// Aucune règle de pays n'est imposée : le taux et le plafond de cotisation sont déduits du document.
// Chaque test ne tourne que si ses pièces sont là ; sinon il est listé « non couvert » avec la pièce qui manque.

import { ANY_COUNTRY, type CountryLex } from "./countryParams.ts";
import type { Control } from "./controls.ts";
import type { BankMove } from "./parsers.ts";
import type { PieceFacts, StaffRow } from "./pieceFacts.ts";
import { FLOOR, roundingTol } from "./materiality.ts"; // arrondi : une unité de la devise du dossier (C35)
import { agrees, carryFor, dayText, detailText, gapFields, pctText, plain, sum2, type AuditCarry, type NotCovered, type Thresholds } from "./auditPlan.ts";

type V = Record<string, number | undefined>;
export type PersonnelAuditInput = {
  v: V; period: string;
  pieces: { file: string; facts: PieceFacts }[];
  moves: BankMove[]; hasBank: boolean;
  carry?: AuditCarry | null;
  money: (x: number) => string; t?: Thresholds | null;
  /** Paramètres du pays du dossier (country_params, repli sur le code) ; sans eux, les termes de tous les pays. */
  country?: CountryLex;
};

const CASUAL = /casual|extras?\b|part.?time|temps partiel|vacataire|vacation|interim|saisonnier|journalier/;
const SALARY = /payroll|salar|salaire|\bpaie\b|wages|remuneration|\bpaye\b/;
// Organismes sociaux (cotisations) : liste du pays du dossier (countryParams.ts, lot 4 du chantier P7).
const cut = (xs: string[], max = 3) => `${xs.slice(0, max).join(" ; ")}${xs.length > max ? ` ; et ${xs.length - max} autre${xs.length - max > 1 ? "s" : ""}` : ""}`;
const who = (r: StaffRow) => [r.name, r.id, !r.name ? r.role : ""].filter(Boolean).join(" ") || "salarié";

export function personnelAudit(inp: PersonnelAuditInput): { controls: Control[]; notCovered: NotCovered[]; carry: Partial<AuditCarry> } {
  const CONTRIB = (inp.country ?? ANY_COUNTRY).social;
  const { v, money, t } = inp;
  const ym = inp.period.slice(0, 7), inMonth = (d: string | undefined) => !!d && d.slice(0, 7) === ym;
  const signed = (x: number) => `${x >= 0 ? "+" : "−"}${money(Math.abs(x))}`;
  const controls: Control[] = [], notCovered: NotCovered[] = [], carry: Partial<AuditCarry> = {};
  const prevCarry = carryFor(inp.period, inp.carry);
  // Un salaire ou une cotisation se paie au montant exact : l'égalité se juge à l'arrondi près, pas au seuil.
  const exact = (a: number, b: number) => Math.abs(a - b) <= roundingTol(b, 0.0005);
  const small = (a: number, b: number) => Math.abs(a - b) <= (t?.trivial ?? Math.abs(b) * 0.002);
  const miss = (test: string, missing: string) => notCovered.push({ cycle: "personnel", test, missing });
  const emit = (id: string, label: string, assertions: Control["assertions"], parts: string[], issues: string[], actions: string[], gap: number | number[] = 0, notes: string[] = []) =>
    controls.push({ id, label, cycle: "personnel", assertions, status: issues.length ? "ecart" : "ok",
      detail: detailText(parts, issues, notes),
      ...(actions.length ? { action: [...new Set(actions)].join(" ") } : {}), ...gapFields(issues, gap) });

  const pay = inp.pieces.map((p) => p.facts.payroll).filter((p): p is NonNullable<typeof p> => !!p).sort((a, b) => b.staff.length - a.staff.length)[0];
  const staff = pay?.staff ?? [];
  if (!staff.length) {
    if (typeof v.payroll === "number" || pay) miss("Registre de paie : lignes recalculées, totaux, cotisations ; salaires retrouvés en banque", "un registre de paie en tableau (une ligne par salarié)");
    if (!pay) return { controls, notCovered, carry };
  }
  const col = (k: "basic" | "overtime" | "gross" | "ee" | "net" | "er" | "hours") => { const xs = staff.map((r) => r[k]).filter((x): x is number => x != null); return xs.length ? sum2(xs) : null; };
  const tot = (k: "basic" | "overtime" | "gross" | "ee" | "net" | "er" | "hours") => pay?.totals?.[k] ?? col(k);
  const gross = tot("gross"), net = tot("net"), ee = tot("ee") ?? 0, er = tot("er") ?? 0;
  const casual = (pay?.casual ?? []).filter((c) => inMonth(c.date)), casualTot = sum2(casual.map((c) => c.amount));

  // 1) Registre : lignes, totaux, cotisations.
  if (staff.length) {
    const parts = [`${staff.length} salarié${staff.length > 1 ? "s" : ""}${gross != null ? `, brut ${money(gross)}` : ""}${net != null ? `, net ${money(net)}` : ""}`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    // Une erreur sur une ligne fait décrocher la ligne et le total : les montants égaux ne comptent qu'une fois.
    const gap: number[] = [];
    const b1 = staff.filter((r) => r.basic != null && r.overtime != null && r.gross != null), bad1 = b1.filter((r) => Math.abs(r.basic! + r.overtime! - r.gross!) > FLOOR);
    if (b1.length) { if (bad1.length) { gap.push(sum2(bad1.map((r) => r.gross! - r.basic! - r.overtime!))); issues.push(`Base + heures supplémentaires ne donne pas le brut pour ${cut(bad1.map(who))}`);
      actions.push("Une prime, une indemnité ou une retenue n'a pas sa colonne dans le registre : demande le détail de ces bulletins."); } else parts.push("base + heures supplémentaires = brut"); }
    const b2 = staff.filter((r) => r.gross != null && r.ee != null && r.net != null), bad2 = b2.filter((r) => Math.abs(r.gross! - r.ee! - r.net!) > FLOOR);
    if (b2.length) { if (bad2.length) { gap.push(sum2(bad2.map((r) => r.gross! - r.ee! - r.net!))); issues.push(`Brut − cotisations ne donne pas le net pour ${cut(bad2.map(who))}`);
      actions.push("Une retenue (avance, saisie, avantage en nature) n'apparaît pas au registre : demande le détail de ces bulletins."); } else parts.push("brut − cotisations = net"); }
    const offTotals = (["gross", "ee", "net", "er"] as const).filter((k) => pay!.totals?.[k] != null && col(k) != null && Math.abs(pay!.totals![k]! - col(k)!) > FLOOR);
    if (pay!.totals) { if (offTotals.length) { gap.push(...offTotals.map((k) => pay!.totals![k]! - col(k)!));
      issues.push(`La ligne de total ne reprend pas la somme des salariés pour ${offTotals.map((k) => ({ gross: "le brut", ee: "les cotisations salariales", net: "le net", er: "les cotisations patronales" })[k]).join(", ")}`);
      actions.push("Un salarié manque dans le détail, ou le total a été saisi à la main."); } else parts.push("les lignes redonnent le total"); }
    // Cotisations : taux affiché dans l'en-tête, sinon le taux le plus fréquent du registre. Une cotisation plus basse
    // est admise à zéro (salaire sous le seuil) ou au plafond : la plus haute cotisation du registre, quand plusieurs
    // salariés la partagent. Un seul salarié à ce montant : le plafond est plausible, il est noté à confirmer.
    const rateTest = (k: "ee" | "er", shown: number | undefined, label: string) => {
      const rows = staff.filter((r) => r[k] != null && r.gross != null && r.gross > 0); if (rows.length < 2) return;
      const freq = new Map<number, number>(); for (const r of rows) { const x = Math.round((r[k]! / r.gross!) * 1000) / 1000; freq.set(x, (freq.get(x) ?? 0) + 1); }
      const ref = shown ?? [...freq.entries()].sort((a, b) => b[1] - a[1])[0][0]; if (!(ref > 0)) return;
      const cap = Math.max(...rows.map((r) => r[k]!)), atCap = (r: StaffRow) => Math.abs(r[k]! - cap) < FLOOR / 2, shared = rows.filter(atCap).length >= 2;
      const off = rows.filter((r) => { const x = r[k]! / r.gross!; return Math.abs(x - ref) > 0.002 && !(x < ref && (r[k] === 0 || atCap(r))); });
      const below = rows.filter((r) => r[k]! / r.gross! < ref - 0.002 && atCap(r)), capped = below.length;
      if (capped && !shared) notes.push(`${who(below[0])} cotise à ${pctText(below[0][k]! / below[0].gross!)} (${label.toLowerCase()}, ${money(cap)}) : plafond de cotisation à confirmer`);
      if (off.length) { issues.push(`${label} hors du taux de ${pctText(ref)} pour ${cut(off.map((r) => `${who(r)} (${pctText(r[k]! / r.gross!)})`))}`);
        actions.push("Fais vérifier le calcul des cotisations de ces salariés : base, plafond, exonération, ou erreur de saisie."); }
      else parts.push(`${label.toLowerCase()} à ${pctText(ref)}${capped && shared ? ` (${capped} au plafond de ${money(cap)})` : ""}`);
    };
    rateTest("ee", pay!.rates?.ee, "Cotisations salariales"); rateTest("er", pay!.rates?.er, "Cotisations patronales");
    const seen = new Set<string>(), dup = staff.filter((r) => { const k = plain(r.id ?? r.name ?? ""); if (!k) return false; if (seen.has(k)) return true; seen.add(k); return false; });
    if (dup.length) { issues.push(`Salarié${dup.length > 1 ? "s" : ""} en double au registre : ${cut(dup.map(who))}`); actions.push("Vérifie qu'il ne s'agit pas du même salarié payé deux fois."); }
    const neg = staff.filter((r) => (r.net ?? 0) < 0);
    if (neg.length) { issues.push(`Net négatif pour ${cut(neg.map(who))}`); actions.push("Un net négatif vient d'une régularisation : fais-la expliquer."); }
    emit("pay_register", "Registre de paie", ["exactitude"], parts, issues, actions, gap, notes);
  }

  // 2) Banque : salaires nets, cotisations, extras.
  const due = sum2([ee, er]);
  if (net != null) carry.netPayDue = 0;
  if (due > 0) carry.contribDue = due;
  if (!inp.hasBank) { if (staff.length || casual.length) miss("Salaires nets, cotisations et extras retrouvés en banque", "les relevés bancaires du mois"); if (net != null) carry.netPayDue = undefined; }
  else if (net != null || casual.length || due > 0) {
    const debits = inp.moves.filter((m) => m[1] < 0 && inMonth(m[0])).map((m) => ({ date: m[0], amount: -m[1], label: plain(m[2]), used: false }));
    const parts: string[] = [], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0;
    // Extras d'abord (leurs libellés portent souvent aussi « wages ») : par libellé, sinon au montant exact près de la date.
    if (casual.length) {
      for (const d of debits) if (CASUAL.test(d.label)) d.used = true;
      let found = sum2(debits.filter((d) => d.used).map((d) => d.amount));
      if (found === 0) for (const c of casual) { const d = debits.find((x) => !x.used && Math.abs(x.amount - c.amount) < FLOOR / 2 && Math.abs(Date.parse(x.date) - Date.parse(c.date)) <= 3 * 86400000); if (d) { d.used = true; found += d.amount; } }
      if (agrees(found, casualTot, 0.01, t)) parts.push(`extras ${money(casualTot)} retrouvés en banque (${casual.length} paiement${casual.length > 1 ? "s" : ""})`);
      // Aucun paiement d'extra retrouvé, ni par son libellé ni par son montant (C32) : payés en espèces ou depuis un autre
      // compte, le test ne conclut pas ; il ne compte pas tout le montant en écart.
      else if (found === 0) { notes.push(`Extras ${money(casualTot)} au registre : aucun paiement retrouvé en banque, ni par son libellé ni par son montant (espèces ou autre compte). Ce test ne conclut pas pour eux`);
        miss("Extras payés retrouvés en banque", "les justificatifs de paiement des extras (reçus signés en espèces, ou relevé du compte qui les paie)"); }
      else { gap += found - casualTot; issues.push(`Extras : ${money(casualTot)} au registre, ${money(found)} en banque (${signed(found - casualTot)})`);
        actions.push(found < casualTot ? "Extras payés en espèces ou depuis un autre compte : demande le justificatif de paiement." : "Des extras sont payés sans figurer au registre : demande les feuilles d'heures."); }
    }
    if (net != null) {
      const sal = debits.filter((d) => !d.used && SALARY.test(d.label) && !CONTRIB.test(d.label));
      let B = sum2(sal.map((d) => d.amount)), n = sal.length;
      if (B === 0) {
        // Libellés muets : un virement du net total, ou un virement par salarié au montant exact de son net.
        const one = debits.find((d) => !d.used && Math.abs(d.amount - net) < FLOOR);
        if (one) { one.used = true; B = one.amount; n = 1; }
        else { const hits = staff.map((r) => (r.net != null ? debits.find((d) => !d.used && Math.abs(d.amount - r.net!) < FLOOR / 2 && (d.used = true)) : undefined)).filter((d) => !!d);
          if (hits.length >= Math.max(1, staff.length * 0.8)) { B = sum2(hits.map((d) => d!.amount)); n = hits.length; } else for (const d of hits) d!.used = false; }
      } else for (const d of sal) d.used = true;
      const before = prevCarry?.netPayDue;
      const expected = sum2([net, before ?? 0]);
      if (exact(B, net)) parts.unshift(`Salaires nets ${money(net)} payés en banque dans le mois (${n} virement${n > 1 ? "s" : ""})`);
      else if (before != null && before > 0 && exact(B, before)) { parts.unshift(`La banque paie ce mois-ci les salaires du mois précédent (${money(B)}) ; ceux du mois (${money(net)}) seront payés le mois suivant`); carry.netPayDue = net; }
      else if (before != null && before > 0 && exact(B, expected)) parts.unshift(`Salaires du mois (${money(net)}) et du mois précédent (${money(before)}) payés en banque`);
      else if (B > 0 && small(B, expected)) parts.unshift(`Salaires nets ${money(expected)} payés en banque à ${money(Math.abs(B - expected))} près (${n} virement${n > 1 ? "s" : ""})`);
      else if (before == null && B > 0 && Math.abs(B - net) <= net * 0.15) { parts.unshift(`Virements de salaires ${money(B)} pour ${money(net)} de net au registre`); carry.netPayDue = net;
        notes.push("Le montant payé ressemble à la paie du mois précédent : à confirmer avec son registre"); }
      // Aucun virement de salaires retrouvé, ni par son libellé ni par son montant (C32) : compte absent des relevés ou
      // paiement groupé. Le test ne conclut pas ; il ne compte pas tout le net en écart, ni une dette de salaires supposée.
      else if (B === 0) { notes.push(`Aucun virement de salaires retrouvé en banque, ni par son libellé ni par son montant (${money(expected)} attendus) : compte qui paie les salaires absent des relevés, ou paiement groupé. Ce test ne conclut pas`);
        actions.push("Demande le relevé du compte qui paie les salaires, ou l'avis de virement groupé de la paie.");
        miss("Salaires nets payés en banque", "le relevé du compte qui paie les salaires (ou l'avis de virement de la paie)"); carry.netPayDue = undefined; }
      else { gap += B - net - (before ?? 0); carry.netPayDue = Math.max(0, sum2([net, before ?? 0, -B]));
        issues.push(`Virements de salaires ${money(B)} pour ${money(net + (before ?? 0))} attendus (${signed(B - net - (before ?? 0))})`);
        actions.push(B < net ? "Salaires payés le mois suivant, en espèces ou depuis un autre compte : demande la preuve de paiement." : "Des salaires sont payés au-delà du registre : avance, prime ou personne absente du registre."); }
      // Virements individuels vers des personnes absentes du registre (seulement si le registre donne les noms).
      const named = staff.filter((r) => r.name), tokens = new Set(named.flatMap((r) => plain(r.name!).split(/[^a-z]+/).filter((w) => w.length >= 3)));
      if (named.length >= staff.length * 0.8 && sal.length >= 3) {
        const strangers = sal.filter((d) => !d.label.split(/[^a-z]+/).some((w) => tokens.has(w)));
        if (strangers.length && strangers.length < sal.length) { issues.push(`Virements de salaire à des personnes absentes du registre : ${cut(strangers.map((d) => `${money(d.amount)} le ${dayText(d.date)}`))}`);
          actions.push("Fais identifier le bénéficiaire : salarié non déclaré au registre, extra, ou erreur de libellé."); }
      }
    }
    if (due > 0) {
      const C = sum2(debits.filter((d) => CONTRIB.test(d.label)).map((d) => d.amount)), before = prevCarry?.contribDue;
      if (before != null && before > 0 && exact(C, before)) parts.push(`cotisations du mois précédent versées (${money(C)}) ; celles du mois (${money(due)}) restent à verser`);
      else if (exact(C, due)) { parts.push(`cotisations du mois versées (${money(C)})`); carry.contribDue = 0; }
      else if (before != null && before > 0 && exact(C, due + before)) { parts.push(`cotisations du mois et du mois précédent versées (${money(C)})`); carry.contribDue = 0; }
      else if (before != null && before > 0 && small(C, before)) parts.push(`cotisations du mois précédent versées à ${money(Math.abs(C - before))} près (${money(C)}) ; celles du mois (${money(due)}) restent à verser`);
      else if (before != null && before > 0) { gap += C - before; carry.contribDue = Math.max(0, sum2([due, before, -C]));
        issues.push(C === 0 ? `Cotisations du mois précédent non versées (${money(before)} attendus)` : `Cotisations versées ${money(C)} pour ${money(before)} dus au titre du mois précédent (${signed(C - before)})`);
        actions.push("Fais confirmer le versement des cotisations : un retard expose à des pénalités."); }
      else if (C > 0) notes.push(`${money(C)} de cotisations versés ce mois-ci, sans doute celles du mois précédent ; celles du mois (${money(due)}) restent à verser`);
      else notes.push(`Aucun versement de cotisations ce mois-ci ; ${money(due)} restent à verser`);
    }
    emit("pay_bank", "Paie : salaires, cotisations et extras en banque", ["existence"], parts, issues, actions, gap, notes);
  }

  // 3) Coût du personnel : registre → récapitulatif → valeur retenue ; mouvement de l'effectif.
  const summary = pay?.summary ?? [];
  const grand = summary.find((x) => /total|masse salariale/i.test(x.label));
  const retained = v.payroll;
  if (staff.length || grand) {
    const parts: string[] = [], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0;
    const computed = gross != null ? sum2([gross, er, casualTot]) : null;
    if (grand) {
      const comps = summary.slice(0, summary.indexOf(grand)), s = sum2(comps.map((x) => x.amount));
      if (comps.length >= 2) { if (Math.abs(s - grand.amount) > 1) { gap += s - grand.amount; issues.push(`Le récapitulatif affiche ${money(grand.amount)} pour ${money(s)} de composantes`); actions.push("Une composante du coût manque au récapitulatif, ou le total a été saisi à la main."); } else parts.push(`récapitulatif ${money(grand.amount)}, ses composantes s'additionnent`); }
      // Chaque composante reconnue est rapprochée du registre.
      const pairs: [RegExp, number | null, string][] = [[/overtime|heures sup/, tot("overtime"), "les heures supplémentaires"], [/basic|base|fixe/, tot("basic"), "les salaires de base"],
        [/casual|extra|part.?time|temps partiel/, casual.length ? casualTot : null, "les extras"], [/employer|patronal/, pay?.totals?.er ?? col("er"), "les cotisations patronales"]];
      const offs = pairs.map(([re, reg, name]) => { const c = comps.find((x) => re.test(plain(x.label))); return c && reg != null && Math.abs(c.amount - reg) > FLOOR ? `${name} (${money(c.amount)} au récapitulatif, ${money(reg)} au registre)` : null; }).filter((x): x is string => !!x);
      if (offs.length) { issues.push(`Le récapitulatif ne reprend pas le registre pour ${cut(offs)}`); actions.push("Rapproche le récapitulatif du registre ligne par ligne."); }
      else if (staff.length && comps.length >= 2) parts.push("il reprend le registre");
      if (typeof retained === "number") { if (agrees(retained, grand.amount, 0.005, t)) parts.push(`le coût retenu (${money(retained)}) est celui du récapitulatif`);
        else { gap += retained - grand.amount; issues.push(`Coût du personnel retenu ${money(retained)}, récapitulatif de paie ${money(grand.amount)} (${signed(retained - grand.amount)})`); actions.push("Retiens le total du récapitulatif de paie dans Données, vue Vérifier, ou fais expliquer la différence."); } }
    } else if (computed != null && typeof retained === "number") {
      parts.push(`Registre : brut + cotisations patronales${casualTot ? " + extras" : ""} = ${money(computed)}`);
      if (retained < computed - Math.max(computed * 0.005, t?.trivial ?? 1)) { gap += retained - computed; issues.push(`Le coût retenu (${money(retained)}) est inférieur à ce que donne le registre (${signed(retained - computed)})`); actions.push("Vérifie que les cotisations patronales et les extras sont bien dans le coût du personnel retenu."); }
      else if (retained > computed * 1.15) { issues.push(`Le coût retenu (${money(retained)}) dépasse de ${pctText(retained / computed - 1, 0)} ce que donne le registre`); actions.push("Fais lister ce qui s'ajoute au registre : avantages, logement, primes, formation."); }
      else parts.push(`coût retenu ${money(retained)}${retained - computed > FLOOR ? ` (dont ${money(retained - computed)} hors registre : avantages, autres charges de personnel)` : ""}`);
    }
    const hours = sum2([tot("hours") ?? 0, ...casual.map((c) => c.hours ?? 0)]), cost = grand?.amount ?? retained ?? computed;
    if (hours > 0 && cost) parts.push(`${Math.round(hours).toLocaleString("fr-FR")} heures, soit ${money(cost / hours)} de l'heure`);
    // Mouvement de l'effectif et brut à effectif constant.
    const ids = staff.map((r) => plain(r.id ?? r.name ?? "")).filter(Boolean);
    if (staff.length && ids.length === staff.length) {
      const before = prevCarry?.staffIds;
      if (before?.length) {
        const joiners = ids.filter((x) => !before.includes(x)).length, leavers = before.filter((x) => !ids.includes(x)).length;
        parts.push(joiners || leavers ? `${joiners} entrée${joiners > 1 ? "s" : ""}, ${leavers} sortie${leavers > 1 ? "s" : ""} depuis le mois précédent` : "même effectif que le mois précédent");
        const g0 = prevCarry?.staffGross;
        if (!joiners && !leavers && g0 && gross != null && Math.abs(gross / g0 - 1) > 0.05) notes.push(`À effectif constant, le brut ${gross > g0 ? "monte" : "baisse"} de ${pctText(Math.abs(gross / g0 - 1))} : primes, heures supplémentaires ou augmentations à faire confirmer`);
      }
      carry.staffIds = ids.slice(0, 150); if (gross != null) carry.staffGross = gross;
    }
    if (parts.length || issues.length) emit("pay_total", "Coût du personnel : registre, récapitulatif, valeur retenue", ["exhaustivite", "exactitude"], parts, issues, actions, gap, notes);
  }
  if (carry.netPayDue === undefined) delete carry.netPayDue;
  return { controls, notCovered, carry };
}
