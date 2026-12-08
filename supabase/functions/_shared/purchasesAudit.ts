// CYCLE ACHATS, FOURNISSEURS ET STOCK (restauration) : les tests d'un auditeur, de la facture à la banque. Module PUR.
//   1. Grand livre d'achats : les lignes s'additionnent, pas de facture en double, pas de facture d'un autre mois.
//   2. Fournisseurs : les factures notées payées se retrouvent en banque, rien n'est payé sans facture ; dettes de fin de mois.
//   3. Inventaire : chaque ligne se recalcule (quantité × coût), le total tombe, le stock de début est celui de la fin
//      du mois précédent, les coûts unitaires ne sautent pas.
//   4. Coût matières par famille : cuisine et boissons, chacune rapportée à ses ventes.
// Chaque test ne tourne que si ses pièces sont là ; sinon il est listé « non couvert » avec la pièce qui manque.

import type { Control } from "./controls.ts";
import type { BankMove } from "./parsers.ts";
import type { InvoiceLedger, InvoiceRow, PieceFacts } from "./pieceFacts.ts";
import type { MaterialMeasures } from "./materialsCross.ts";
import { PLAUSIBLE, effectiveBench, plausibleText } from "./benchmarks.ts";
/** Repère de jugement du métier (« repère cuisine 28-32 % »), celui du rapport. */
const refOf = (id: string) => effectiveBench(id, "restaurant")?.ref ?? "";
import { FLOOR, roundingTol } from "./materiality.ts"; // arrondi : une unité de la devise du dossier (C35)
import { agrees, carryFor, dayText, detailText, gapFields, pctText, plain, sum2, type AuditCarry, type NotCovered, type Thresholds } from "./auditPlan.ts";

type V = Record<string, number | undefined>;
export type PurchasesAuditInput = {
  v: V; prev?: V | null; period: string;
  pieces: { file: string; facts: PieceFacts }[];
  materials?: MaterialMeasures | null;
  moves: BankMove[]; hasBank: boolean;
  carry?: AuditCarry | null;
  money: (x: number) => string; t?: Thresholds | null;
};

const FOOD_BEV = /food|beverage|boisson|nourriture|aliment|viande|poisson|legume|fruit|epicerie|\bbar\b|\bvins?\b|wine|biere|beer|drink|dairy|cremerie|boulang|meat|seafood|produce|grocery|solide|liquide|matiere|marchandise|f&b|spirit|alcool/;
const PURCHASE_TITLE = /achat|purchase|matiere|food|beverage|marchandise|f&b/, OVERHEAD_TITLE = /overhead|frais gen|charges? (externes|fixes|generales)|opex|expenses/;
const STOP = new Set(["ltd", "limited", "co", "company", "inc", "llc", "sarl", "sas", "sa", "eurl", "hk", "the", "and", "et", "de", "du", "la", "le", "les", "des", "cie", "corp", "pte", "fze", "fzco", "gmbh", "fps", "to"]);
const words = (s: string) => plain(s).replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length >= 2 && !STOP.has(w));
/** Clé d'un fournisseur : ses trois premiers mots utiles (« Cave & Terroir Wines (HK) Ltd » → « cave terroir wines »). */
export const supplierKey = (name: string) => words(name.replace(/\([^)]*\)/g, " ")).slice(0, 3).join(" ");
/** Libellé bancaire ramené à ses mots utiles, pour y chercher la clé d'un fournisseur. */
export const labelWords = (label: string) => ` ${words(label.replace(/\([^)]*\)/g, " ")).join(" ")} `;
const cut = (xs: string[], max = 3) => `${xs.slice(0, max).join(" ; ")}${xs.length > max ? ` ; et ${xs.length - max} autre${xs.length - max > 1 ? "s" : ""}` : ""}`;

/** Factures de tous les grands livres, chacune rangée en matières (true) ou en frais généraux (false) d'après sa
 *  famille, sinon d'après le titre de sa feuille ; null quand rien ne le dit. */
export type LedgerRow = InvoiceRow & { mat: boolean | null; key: string };
export function ledgerRows(ledgers: InvoiceLedger[]): LedgerRow[] {
  const single = ledgers.length === 1;
  return ledgers.flatMap((l) => {
    const title = plain(l.title), hasCat = l.rows.some((r) => r.cat);
    const sheet = hasCat ? null : OVERHEAD_TITLE.test(title) && !PURCHASE_TITLE.test(title.replace(/excl[^)]*\)?/, "")) ? false : PURCHASE_TITLE.test(title) || single ? true : null;
    const matShare = hasCat ? l.rows.filter((r) => r.cat && FOOD_BEV.test(plain(r.cat))).length / l.rows.length : 0;
    return l.rows.map((r) => ({ ...r, key: supplierKey(r.supplier), mat: hasCat ? (matShare >= 0.3 ? !!r.cat && FOOD_BEV.test(plain(r.cat)) : false) : sheet }));
  });
}

export function purchasesAudit(inp: PurchasesAuditInput): { controls: Control[]; notCovered: NotCovered[]; carry: Partial<AuditCarry> } {
  const { v, money, t } = inp;
  const ym = inp.period.slice(0, 7), inMonth = (d: string | undefined) => !!d && d.slice(0, 7) === ym, after = (d: string | undefined) => !!d && d.slice(0, 7) > ym;
  const [yy, mm] = ym.split("-").map(Number), monthEnd = `${ym}-${String(new Date(Date.UTC(yy, mm, 0)).getUTCDate()).padStart(2, "0")}`;
  const signed = (x: number) => `${x >= 0 ? "+" : "−"}${money(Math.abs(x))}`;
  const controls: Control[] = [], notCovered: NotCovered[] = [], carry: Partial<AuditCarry> = {};
  const prevCarry = carryFor(inp.period, inp.carry);
  const miss = (test: string, missing: string) => notCovered.push({ cycle: "achats", test, missing });
  const emit = (id: string, label: string, assertions: Control["assertions"], parts: string[], issues: string[], actions: string[], gap: number | number[] = 0, notes: string[] = []) =>
    controls.push({ id, label, cycle: "achats", assertions, status: issues.length ? "ecart" : "ok",
      detail: detailText(parts, issues, notes),
      ...(actions.length ? { action: [...new Set(actions)].join(" ") } : {}), ...gapFields(issues, gap) });

  // Factures : chaque ligne rangée en matières ou en frais généraux, d'après sa famille, sinon d'après le titre de sa feuille.
  const ledgers = inp.pieces.flatMap((p) => p.facts.ledgers ?? []);
  type Row = LedgerRow;
  const rows: Row[] = ledgerRows(ledgers);
  const nameOf = new Map<string, string>(); for (const r of rows) if (r.key && !nameOf.has(r.key)) nameOf.set(r.key, r.supplier);
  const name = (k: string) => nameOf.get(k) ?? k.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  const mat = rows.filter((r) => r.mat === true), matTotal = sum2(mat.map((r) => r.amount));

  // 1) Grand livre : additions, doublons, période.
  if (!rows.length) miss("Grand livre d'achats : additions, factures en double, factures d'un autre mois", "un grand livre d'achats en tableau (une ligne par facture)");
  else {
    const total = sum2(rows.map((r) => r.amount));
    const parts = [`${rows.length} factures, ${money(total)}${mat.length && mat.length < rows.length ? ` dont ${money(matTotal)} de matières` : ""}`], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    const gap: number[] = []; let footed = 0;
    for (const l of ledgers) {
      const grand = l.totals.filter((x) => /total/i.test(x.label)).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))[0];
      if (!grand) continue;
      const s = sum2(l.rows.map((r) => r.amount));
      if (Math.abs(s - grand.amount) > roundingTol(grand.amount, 0.001)) { gap.push(s - grand.amount); issues.push(`« ${grand.label} » affiche ${money(grand.amount)} pour ${money(s)} de lignes (${signed(s - grand.amount)})`);
        actions.push("Une facture est comptée dans le total sans figurer dans les lignes, ou l'inverse : demande le grand livre complet."); } else footed++;
    }
    if (footed) parts.push(footed > 1 ? "les lignes redonnent les totaux affichés" : "les lignes redonnent le total affiché");
    const read = inp.materials?.purchases?.value;
    if (typeof read === "number" && mat.length) {
      if (agrees(read, matTotal, 0.005, t)) parts.push("le total des achats de matières lu concorde avec la somme des factures");
      else { gap.push(read - matTotal); issues.push(`Achats de matières lus ${money(read)}, somme des factures de matières ${money(matTotal)} (${signed(read - matTotal)})`);
        actions.push("Vérifie la famille des factures (matières ou frais généraux) et le total repris dans Données, vue Vérifier."); }
    }
    // Doublons : même fournisseur et même numéro ; sans numéro, même fournisseur, même jour, même montant.
    const seen = new Map<string, Row>(), dups: Row[] = [];
    for (const r of rows) { const k = r.ref ? `${r.key}|${plain(r.ref)}` : `${r.key}|${r.date}|${r.amount}`; if (seen.has(k) && (r.ref || r.amount !== 0)) dups.push(r); else seen.set(k, r); }
    if (dups.length) { gap.push(sum2(dups.map((r) => r.amount))); issues.push(`Facture${dups.length > 1 ? "s" : ""} en double : ${cut(dups.map((r) => `${r.supplier}${r.ref ? ` ${r.ref}` : ` du ${dayText(r.date)}`} (${money(r.amount)})`))}`);
      actions.push("Retire la facture comptée deux fois, ou fais confirmer qu'il s'agit bien de deux livraisons."); }
    // Période : une facture de matières datée d'un autre mois n'est pas une réception du mois.
    const off = mat.filter((r) => !inMonth(r.date));
    if (off.length) { gap.push(sum2(off.map((r) => r.amount))); issues.push(`${off.length} facture${off.length > 1 ? "s" : ""} de matières datée${off.length > 1 ? "s" : ""} d'un autre mois, ${money(sum2(off.map((r) => r.amount)))} : ${cut(off.map((r) => `${r.supplier} du ${dayText(r.date)}`))}`);
      actions.push("Rattache ces factures au mois de la livraison : sinon les achats du mois, et le coût matières, sont faux."); }
    const credits = rows.filter((r) => r.amount < 0);
    if (credits.length) notes.push(`${credits.length} avoir${credits.length > 1 ? "s" : ""} déduit${credits.length > 1 ? "s" : ""} (${money(Math.abs(sum2(credits.map((r) => r.amount))))})`);
    emit("purch_ledger", "Grand livre d'achats", ["exactitude", "existence", "periode"], parts, issues, actions, gap, notes);
  }

  // 2) Fournisseurs : factures payées ↔ banque, dettes à la fin du mois.
  const withStatus = rows.filter((r) => r.status);
  if (rows.length && !withStatus.length) miss("Fournisseurs : factures payées retrouvées en banque, dettes de fin de mois", "un grand livre qui dit quelles factures sont payées (statut ou date de paiement)");
  else if (withStatus.length) {
    // Payée dans le mois : statut « payé » (date de paiement dans le mois quand elle est donnée). Le reste est dû.
    const paidNow = (r: Row) => r.status === "paid" && (!r.paidOn || inMonth(r.paidOn));
    const openEnd = (r: Row) => r.status === "open" || (r.status === "paid" && after(r.paidOn));
    const keys = [...new Set([...withStatus.map((r) => r.key), ...Object.keys(prevCarry?.payables ?? {})])].filter(Boolean);
    const open = sum2(withStatus.filter(openEnd).map((r) => r.amount));
    const overdue = withStatus.filter((r) => openEnd(r) && r.due && r.due < monthEnd);
    const parts: string[] = [], issues: string[] = [], actions: string[] = [], notes: string[] = [];
    let gap = 0;
    const payables: Record<string, number> = {};
    for (const k of keys) payables[k] = sum2(withStatus.filter((r) => r.key === k && openEnd(r)).map((r) => r.amount));
    if (!inp.hasBank) miss("Factures payées retrouvées en banque", "les relevés bancaires du mois");
    else {
      // Débits du mois : rattachés au fournisseur dont le nom figure dans le libellé ; sinon, pour un fournisseur
      // introuvable par son nom (chèque, libellé abrégé), au montant exact d'une de ses factures payées.
      const debits = inp.moves.filter((m) => m[1] < 0 && inMonth(m[0])).map((m) => ({ date: m[0], amount: -m[1], label: ` ${words(m[2]).join(" ")} `, to: "" }));
      for (const k of [...keys].sort((a, b) => b.length - a.length)) if (k.length >= 4) for (const d of debits) if (!d.to && d.label.includes(` ${k} `)) d.to = k;
      const paidOf = (k: string) => withStatus.filter((r) => r.key === k && paidNow(r));
      for (const k of keys) {
        if (debits.some((d) => d.to === k)) continue;
        for (const r of paidOf(k).sort((a, b) => b.amount - a.amount)) {
          const d = debits.find((x) => !x.to && Math.abs(x.amount - r.amount) < 0.01 && (!r.paidOn || Math.abs(Date.parse(x.date) - Date.parse(r.paidOn)) <= 3 * 86400000));
          if (d) d.to = k;
        }
      }
      const tol = (x: number) => Math.max(roundingTol(x, 0.01), t?.trivial ?? 0);
      const missing: string[] = [], extra: string[] = [], late: string[] = [], unseen: string[] = [], unseenNames: string[] = [];
      let paidTot = 0, bankTot = 0, earlier = 0, unseenTot = 0;
      for (const k of keys) {
        const paid = sum2(paidOf(k).map((r) => r.amount)), bank = sum2(debits.filter((d) => d.to === k).map((d) => d.amount)), before = prevCarry?.payables?.[k];
        // Rien retrouvé en banque pour ce fournisseur, ni par son nom ni au montant d'une facture (C32) : libellé non
        // reconnu, paiement groupé ou compte absent des relevés. Le test ne conclut pas pour lui ; il ne compte pas d'écart.
        if (bank === 0 && paid > tol(paid)) { unseen.push(`${name(k)} (${money(paid)})`); unseenNames.push(name(k)); unseenTot += paid; continue; }
        paidTot += paid; bankTot += bank;
        if (paid - bank > tol(paid)) { gap -= paid - bank; missing.push(`${name(k)} (${money(paid)} notés payés, ${money(bank)} en banque)`); continue; }
        const forEarlier = Math.max(0, bank - paid);
        if (prevCarry?.payables) {
          const owed = before ?? 0;
          if (forEarlier - owed > tol(bank)) { gap += forEarlier - owed; extra.push(`${name(k)} (${money(bank)} payés pour ${money(paid + owed)} de factures connues)`); }
          else if (owed - forEarlier > tol(owed)) { late.push(`${name(k)} (${money(owed - forEarlier)})`); payables[k] = sum2([payables[k] ?? 0, owed - forEarlier]); }
        } else earlier += forEarlier;
      }
      if (paidTot > 0 || bankTot > 0 || !unseen.length) parts.push(`Factures notées payées ${money(paidTot)}, paiements aux fournisseurs en banque ${money(bankTot)}${unseen.length ? " (fournisseurs retrouvés en banque)" : ""}`);
      if (unseen.length) {
        notes.push(`Paiements non retrouvés en banque, ni par le nom du fournisseur ni au montant d'une facture : ${cut(unseen)}, ${money(sum2([unseenTot]))} en tout. Libellé non reconnu, paiement groupé ou compte absent des relevés : ce test ne conclut pas pour ${unseen.length > 1 ? "eux" : "lui"}`);
        actions.push("Demande les preuves de paiement de ces fournisseurs (ou le relevé du compte qui les paie).");
        miss(`Fournisseurs : paiements retrouvés en banque (${cut(unseenNames)})`, "les preuves de paiement des fournisseurs (ou le relevé du compte qui les paie)");
      }
      if (missing.length) { issues.push(`Factures notées payées non retrouvées en banque : ${cut(missing)}`);
        actions.push("Paiement fait depuis un compte absent des relevés, en espèces, ou facture notée payée à tort : demande la preuve de paiement."); }
      if (extra.length) { issues.push(`Paiements sans facture en face : ${cut(extra)}`);
        actions.push("Demande la facture qui justifie ces paiements : acompte, facture oubliée du grand livre, ou paiement en double."); }
      if (!missing.length && !extra.length && (paidTot > 0 || bankTot > 0 || !unseen.length)) parts.push(prevCarry?.payables ? `chaque fournisseur${unseen.length ? " retrouvé" : ""} est payé pour ses factures du mois et ses dettes du mois précédent`
        : earlier > FLOOR ? `dont ${money(earlier)} pour des factures antérieures (à confirmer avec le grand livre du mois précédent)` : unseen.length ? "chaque facture payée des autres fournisseurs est retrouvée" : "chaque facture payée est retrouvée");
      if (late.length) notes.push(`Dettes du mois précédent toujours impayées : ${cut(late)}`);
    }
    const billed = sum2(withStatus.map((r) => r.amount)), days = billed > 0 ? Math.round(open / (billed / Number(monthEnd.slice(8)))) : null;
    parts.push(`dettes fournisseurs à la fin du mois ${money(open)}${days != null && open > 0 ? ` (environ ${days} jours de factures)` : ""}`);
    if (overdue.length) { notes.push(`${money(sum2(overdue.map((r) => r.amount)))} de factures échues restent impayées à la fin du mois (${overdue.length} facture${overdue.length > 1 ? "s" : ""})`);
      actions.push("Fais confirmer que les factures échues restent dues : litige, avoir attendu, ou paiement non noté."); }
    carry.payables = Object.fromEntries(Object.entries(payables).filter(([, x]) => Math.abs(x) >= 0.01).slice(0, 300));
    emit("purch_bank", "Fournisseurs : factures, paiements, dettes", ["existence", "exhaustivite"], parts, issues, actions, gap, notes);
  }

  // 3) Inventaire : comptage et valorisation.
  const stock = inp.pieces.map((p) => p.facts.stock).filter((s): s is NonNullable<typeof s> => !!s).sort((a, b) => b.items.length - a.items.length)[0];
  const openRead = inp.materials?.stockOpen?.value, closeRead = inp.materials?.stockClose?.value;
  if (!stock) {
    miss("Inventaire : chaque ligne recalculée, total, coûts unitaires", "une fiche d'inventaire en tableau (articles, quantités, coûts)");
    // Le stock de début reste comparable au stock de fin du mois précédent, même sans le détail du comptage.
    if (typeof openRead === "number" && prevCarry?.stockClose != null && !agrees(openRead, prevCarry.stockClose, 0.005, t))
      emit("stock_count", "Inventaire : stock de début", ["exactitude", "periode"], [`Stock de début ${money(openRead)}`],
        [`Le stock de fin du mois précédent était de ${money(prevCarry.stockClose)} (${signed(openRead - prevCarry.stockClose)})`],
        ["Un inventaire a été corrigé après coup, ou les deux comptages n'ont pas le même périmètre : la consommation du mois en dépend directement."], openRead - prevCarry.stockClose);
    if (typeof closeRead === "number") carry.stockClose = closeRead;
  } else {
    const val = (i: (typeof stock.items)[number]) => i.value ?? (i.unitCost != null ? i.qty * i.unitCost : 0);
    const total = sum2(stock.items.map(val));
    const parts = [`${stock.items.length} articles comptés, ${money(total)}`], issues: string[] = [], actions: string[] = [];
    // La valeur d'un article, le total de la fiche et le stock retenu décrochent ensemble : une erreur, un montant.
    const gap: number[] = [];
    const full = stock.items.filter((i) => i.unitCost != null && i.value != null);
    const bad = full.filter((i) => Math.abs(i.qty * i.unitCost! - i.value!) > roundingTol(i.value!, 0.005));
    if (full.length) {
      if (bad.length) { gap.push(sum2(bad.map((i) => i.value! - i.qty * i.unitCost!))); issues.push(`Quantité × coût unitaire ne donne pas la valeur pour ${cut(bad.map((i) => `${i.item} (${money(i.value!)} au lieu de ${money(i.qty * i.unitCost!)})`))}`);
        actions.push("Corrige la fiche d'inventaire : une valeur saisie à la main ne suit plus la quantité ou le coût."); } else parts.push("quantité × coût unitaire = valeur pour chaque article");
    }
    const grand = stock.totals.sort((a, b) => b.amount - a.amount)[0];
    if (grand) { if (Math.abs(total - grand.amount) > Math.max(1, grand.amount * 0.001)) { gap.push(total - grand.amount); issues.push(`« ${grand.label} » affiche ${money(grand.amount)} pour ${money(total)} d'articles (${signed(total - grand.amount)})`);
      actions.push("Un article manque dans le détail du comptage, ou le total a été saisi à la main."); } else parts.push("les articles redonnent le total affiché"); }
    if (typeof closeRead === "number" && !agrees(closeRead, total, 0.005, t)) { gap.push(closeRead - total); issues.push(`Stock de fin retenu ${money(closeRead)}, comptage ${money(total)} (${signed(closeRead - total)})`);
      actions.push("La fiche de mouvement de stock ne reprend pas le comptage : la consommation du mois est à recalculer."); }
    const odd = stock.items.filter((i) => i.qty < 0 || (i.qty > 0 && (i.unitCost === 0 || (i.unitCost == null && !i.value))));
    if (odd.length) { issues.push(`Articles à quantité négative ou sans coût : ${cut(odd.map((i) => i.item))}`); actions.push("Fais recompter ces articles ou renseigner leur coût."); }
    if (typeof openRead === "number") {
      if (prevCarry?.stockClose == null) miss("Stock de début = stock de fin du mois précédent", "l'inventaire du mois précédent");
      else if (agrees(openRead, prevCarry.stockClose, 0.005, t)) parts.push(`le stock de début (${money(openRead)}) est bien celui de la fin du mois précédent`);
      else { gap.push(openRead - prevCarry.stockClose); issues.push(`Stock de début ${money(openRead)}, stock de fin du mois précédent ${money(prevCarry.stockClose)} (${signed(openRead - prevCarry.stockClose)})`);
        actions.push("Un inventaire a été corrigé après coup, ou les deux comptages n'ont pas le même périmètre : la consommation du mois en dépend directement."); }
    }
    // Coûts unitaires : un article dont le coût saute fait bouger la valeur du stock sans que rien n'ait été acheté.
    // Une ligne « lot » ou « divers » porte un montant global, pas un prix : elle n'est pas suivie.
    const costs: Record<string, number> = {};
    const itemKey = (i: (typeof stock.items)[number]) => `${plain(i.cat ?? "")}|${plain(i.item)}`.slice(0, 70);
    const priced = stock.items.filter((i) => i.unitCost != null && i.unitCost > 0 && !/^(lot|forfait|ens|ensemble|divers|misc)\b/.test(plain(i.unit ?? "")) && !/\(lot\)|sundr|divers|misc/.test(plain(i.item)));
    for (const i of priced) costs[itemKey(i)] = i.unitCost!;
    if (prevCarry?.unitCosts) {
      const jumps = priced.map((i) => { const b = prevCarry.unitCosts![itemKey(i)]; return b ? { i, b, impact: i.qty * (i.unitCost! - b), ch: i.unitCost! / b - 1 } : null; })
        .filter((x): x is NonNullable<typeof x> => !!x && Math.abs(x.ch) > 0.25 && Math.abs(x.impact) > Math.max(t?.trivial ?? 0, total * 0.005)).sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
      if (jumps.length) { issues.push(`Coût unitaire qui change de plus de 25 % : ${cut(jumps.map((x) => `${x.i.item} (${money(x.b)} → ${money(x.i.unitCost!)}, ${signed(x.impact)} sur le stock)`))}`);
        actions.push("Fais confirmer le nouveau prix d'achat (facture du fournisseur) ou corrige une erreur d'unité (kilo, carton, bouteille)."); }
      else if (Object.keys(costs).some((k) => prevCarry.unitCosts![k])) parts.push("coûts unitaires stables par rapport au mois précédent");
    }
    carry.stockClose = total; carry.unitCosts = Object.fromEntries(Object.entries(costs).slice(0, 400));
    emit("stock_count", "Inventaire : comptage et valorisation", ["existence", "exactitude"], parts, issues, actions, gap);
  }

  // 4) Coût matières par famille : la cuisine sur les ventes de nourriture, le bar sur les ventes de boissons.
  const rate = (x: V | null | undefined) => {
    if (!x || typeof x.food_cost !== "number" || typeof x.beverage_cost !== "number") return null;
    const k = x.food_sales && x.food_sales > 0 ? (x.food_cost - x.beverage_cost) / x.food_sales : null, b = x.beverage_sales && x.beverage_sales > 0 ? x.beverage_cost / x.beverage_sales : null;
    return k == null && b == null ? null : { k, b };
  };
  const cur = rate(v), was = rate(inp.prev);
  if (!cur) {
    if (typeof v.food_cost === "number") {
      miss("Coût matières par famille (cuisine, boissons)", "les ventes et les matières séparées entre nourriture et boissons (rapport de caisse par famille, inventaire par famille)");
      // Sans le partage nourriture / boissons, le coût matières global face au CA : l'ancien contrôle « Matières vs CA »,
      // désormais dans le cycle (C34). Bornes larges du métier, boissons comprises.
      if (typeof v.ca === "number" && v.ca > 0) {
        const x = v.food_cost / v.ca, issues: string[] = [], actions: string[] = [];
        const pb = PLAUSIBLE.food_cost_rate, lo = pb.lo / 100, hi = pb.hi / 100; // bornes du métier : benchmarks.ts (C35)
        if (x < lo || x > hi) { issues.push(`Matières à ${pctText(x)} du CA : hors des bornes plausibles du métier (${plausibleText("food_cost_rate")} ; ${refOf("food_cost_rate")})`);
          actions.push(x > hi ? "Ratio très élevé : achat groupé pour plusieurs mois, stock constitué, facture en double, ou CA incomplet ?" : "Ratio très bas : des factures fournisseurs manquent probablement, ou des achats sont classés ailleurs."); }
        emit("cost_family", "Coût matières sur le CA", ["classement"], [`Matières ${money(v.food_cost)} pour ${money(v.ca)} de CA (${pctText(x)})`], issues, actions);
      }
    }
  }
  else {
    const parts: string[] = [], issues: string[] = [], actions: string[] = [];
    // Bornes plausibles et repère du métier : benchmarks.ts, un seul endroit (C35).
    const one = (label: string, x: number | null, p: number | null | undefined, id: "kitchen_cost_rate" | "beverage_cost_rate") => {
      if (x == null) return;
      const lo = PLAUSIBLE[id].lo / 100, hi = PLAUSIBLE[id].hi / 100, usual = `${plausibleText(id)} ; ${refOf(id)}`;
      parts.push(`${label} ${pctText(x)} de ses ventes${p != null ? ` (${pctText(p)} le mois précédent)` : ""}`);
      if (x < lo || x > hi) { issues.push(`${label} à ${pctText(x)} : hors des bornes plausibles du métier (${usual})`);
        actions.push(x > hi ? "Vérifie le partage nourriture / boissons des achats et de l'inventaire, puis les prix de vente, les portions et les pertes." : "Coût très bas : vérifie qu'aucun achat ni aucun stock de cette famille ne manque."); }
      else if (p != null && Math.abs(x - p) > 0.03) { issues.push(`${label} ${x > p ? "monte" : "baisse"} de ${Math.abs((x - p) * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} points en un mois`);
        actions.push("Fais expliquer le mouvement : prix d'achat, carte modifiée, pertes, ou inventaire mal réparti entre nourriture et boissons."); }
    };
    one("Cuisine", cur.k, was?.k, "kitchen_cost_rate"); one("Boissons", cur.b, was?.b, "beverage_cost_rate");
    emit("cost_family", "Coût matières par famille", ["classement"], parts, issues, actions);
  }
  return { controls, notCovered, carry };
}
