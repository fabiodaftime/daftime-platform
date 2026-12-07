// DÉTAIL DES VENTES PAR ARTICLE : coût théorique des articles vendus, additionné ligne à ligne. Module PUR.
// Sert au contrôle « Matières : caisse, inventaire, achats » (materialsCross.ts).

import { parseCsv, toNum } from "./parsers.ts";

// ── Lecture exacte d'un détail des ventes par article (CSV ou tableur) ────────────────────────────────────────────
// L'IA additionne mal quarante lignes : quand le tableau donne un coût par article, la somme est faite ici.
const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[_\s]+/g, " ").trim();
const NOT_AN_AMOUNT = /%|pct|percent|pourcent|ratio|marge|margin|profit/;
const QTY = /^(qty|qte|quantity|quantite|units?|nb|nombre|sold|vendus?|ventes? \(?(qte|nb|unites?)\)?)( (sold|vendue?s?|vendu))?( \(.*\))?$|quantity sold|quantite vendue|qte vendue|units sold|nb vendus?|items sold/;
const TOTAL_COST = /total cost|cost total|cout total|total cout|cogs|cost of (goods|sales)|cout des ventes|theoretical cost|cout theorique|extended cost|cout matiere total|total cout matiere|total food cost/;
const UNIT_COST = /unit cost|cost per|cout unitaire|cout (de )?revient|prix de revient|recipe cost|cout recette|cout (par )?portion|portion cost|item cost|cost price|cout matiere|food cost|plate cost/;
const BARE_COST = /^(cost|cout)( \(.*\))?$/;
const SALES = /net sales|ventes nettes|sales|ventes|revenue|chiffre d'affaires|^ca( |$)|montant|amount/;
const TOTAL_ROW = /^(grand )?(sous[- ]?)?(sub ?)?total\b|^totaux\b|\b(total|totaux)$/; // « Total », « Sous-total Plats », « Plats total »

export type ItemCosts = { cost: number; sales: number | null; items: number; how: string };

function readBlock(rows: string[][]): ItemCosts | null {
  const h = rows.slice(0, 15).findIndex((r) => r.some((c) => QTY.test(norm(c))) && r.some((c) => { const x = norm(c); return !NOT_AN_AMOUNT.test(x) && (TOTAL_COST.test(x) || UNIT_COST.test(x) || BARE_COST.test(x)); }));
  if (h < 0) return null;
  const head = rows[h].map(norm);
  const col = (re: RegExp, skip: number[] = []) => head.findIndex((x, i) => !skip.includes(i) && !NOT_AN_AMOUNT.test(x) && re.test(x));
  const qty = head.findIndex((x) => QTY.test(x));
  const total = col(TOTAL_COST);
  const unit = col(UNIT_COST, [total]);
  const bare = total < 0 && unit < 0 ? col(BARE_COST) : -1;
  const sales = col(SALES, [qty, total, unit, bare]);
  let viaTotal = 0, viaUnit = 0, viaBare = 0, viaBareQty = 0, sold = 0, items = 0, salesSeen = false;
  for (const r of rows.slice(h + 1)) {
    const first = norm(r.find((c) => c.trim()) ?? "");
    if (!first || TOTAL_ROW.test(first)) continue;
    const q = toNum(r[qty]);
    const t = total >= 0 ? toNum(r[total]) : null, u = unit >= 0 ? toNum(r[unit]) : null, b = bare >= 0 ? toNum(r[bare]) : null;
    if (t == null && (u == null || q == null) && b == null) continue;
    items++;
    if (t != null) viaTotal += t;
    if (u != null && q != null) viaUnit += u * q;
    if (b != null) { viaBare += b; if (q != null) viaBareQty += b * q; }
    const s = sales >= 0 ? toNum(r[sales]) : null;
    if (s != null) { sold += s; salesSeen = true; }
  }
  if (items < 2) return null;
  const label = (i: number) => `« ${rows[h][i].trim()} »`;
  let cost: number, how: string;
  if (total >= 0 && viaTotal > 0) { cost = viaTotal; how = `somme de la colonne ${label(total)}`; }
  else if (unit >= 0 && viaUnit > 0) { cost = viaUnit; how = `${label(qty)} × ${label(unit)}`; }
  // « Coût » sans précision : coût unitaire ou coût total ? Tranché par les ventes de la même pièce, sinon rien.
  else if (bare >= 0 && salesSeen && sold > 0) {
    if (viaBareQty > 0 && viaBareQty < sold) { cost = viaBareQty; how = `${label(qty)} × ${label(bare)}`; }
    else if (viaBare > 0 && viaBare < sold) { cost = viaBare; how = `somme de la colonne ${label(bare)}`; }
    else return null;
  } else return null;
  // Un coût théorique au-dessus des ventes de la même pièce est une colonne mal comprise : on ne s'en sert pas.
  if (salesSeen && sold > 0 && cost >= sold) return null;
  return { cost: Math.round(cost * 100) / 100, sales: salesSeen && sold > 0 ? Math.round(sold * 100) / 100 : null, items, how: `${how}, ${items} articles` };
}

/** Coût théorique des articles vendus, calculé ligne à ligne depuis un détail des ventes en texte (CSV, ou tableur
 *  converti : une feuille par bloc « # Feuille: … »). null si le tableau ne donne pas de coût par article. */
export function itemCostsFromTable(text: string): ItemCosts | null {
  const blocks = /^# Feuille: /m.test(text) ? text.split(/^# Feuille: .*$/m) : [text];
  let best: ItemCosts | null = null;
  for (const b of blocks) {
    const r = b.trim() ? readBlock(parseCsv(b)) : null;
    if (r && (!best || r.items > best.items)) best = r;
  }
  return best;
}
