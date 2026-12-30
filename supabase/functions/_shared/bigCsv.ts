// GROS EXPORTS VENTILÉS PAR JOUR OU PAR MOIS — module PUR.
//
// Un rapport Shopify d'une année entière, une ligne par vente (« Cost of goods sold by order »), pèse des dizaines de
// Mo. Chargé d'un bloc puis découpé en cellules, il dépasse la mémoire de la fonction : la lecture du mois tombe, et
// avec elle toutes les autres pièces. Ici le fichier est parcouru au fil de l'eau et seules les lignes du mois lu sont
// gardées (avec l'en-tête) : le lecteur reçoit un fichier de quelques Mo, qui porte exactement les lignes du mois.
//
// Limites voulues :
//  - seuls les rapports à colonne « Month » ou « Day » (rapports Shopify) sont filtrés : leurs lecteurs ne retiennent
//    que les lignes du mois. Un relevé ou une liste de commandes à colonne « Date » n'est PAS filtré : son lecteur a
//    besoin des lignes d'avant (solde d'ouverture, clients déjà vus) ;
//  - une ligne sans date lisible est gardée ;
//  - ce qu'un lecteur tire du reste du fichier (coût observé d'un produit sur ses autres ventes) ne vient plus que des
//    lignes du mois. Les sommes du mois, elles, sont inchangées.

import { isoOf, parseCsv } from "./parsers.ts";

/** Au-delà, un rapport par jour ou par mois est réduit aux lignes du mois lu. En dessous, rien ne change. */
export const BIG_TEXT = 10 * 1024 * 1024;

/** Champ n° k d'un enregistrement CSV (guillemets respectés), sans découper le reste de la ligne. */
export function fieldAt(rec: string, k: number): string {
  const n = rec.length;
  let i = 0;
  for (let f = 0; i <= n; f++) {
    if (rec.charCodeAt(i) === 34) {
      let j = i + 1, out = "";
      for (;;) {
        const q = rec.indexOf('"', j);
        if (q < 0) { out += rec.slice(j); j = n; break; }
        if (rec.charCodeAt(q + 1) === 34) { out += rec.slice(j, q + 1); j = q + 2; continue; }
        out += rec.slice(j, q); j = q + 1; break;
      }
      if (f === k) return out;
      const c = rec.indexOf(",", j);
      if (c < 0) return "";
      i = c + 1;
    } else {
      const c = rec.indexOf(",", i);
      if (f === k) return c < 0 ? rec.slice(i) : rec.slice(i, c);
      if (c < 0) return "";
      i = c + 1;
    }
  }
  return "";
}

/** Colonne « Month » ou « Day » d'un en-tête (nom exact), -1 si le fichier n'en a pas. */
export function periodColumn(header: string): number {
  return (parseCsv(header)[0] ?? []).findIndex((c) => /^(month|day)$/i.test(c.trim()));
}

const quotes = (s: string): number => { let n = 0; for (let i = s.indexOf('"'); i >= 0; i = s.indexOf('"', i + 1)) n++; return n; };

/** Parcourt un CSV morceau par morceau et rend chaque enregistrement entier (retours à la ligne entre guillemets compris). */
export class CsvRecords {
  private carry = "";
  private open: string[] | null = null;
  constructor(private onRecord: (rec: string) => void) {}
  private line(l: string) {
    if (l.charCodeAt(l.length - 1) === 13) l = l.slice(0, -1);
    const odd = l.indexOf('"') >= 0 && quotes(l) % 2 === 1;
    if (this.open) {
      this.open.push(l);
      if (odd) { this.onRecord(this.open.join("\n")); this.open = null; }
      return;
    }
    if (odd) { this.open = [l]; return; }
    if (l) this.onRecord(l);
  }
  push(chunk: string) {
    const data = this.carry ? this.carry + chunk : chunk;
    let pos = 0;
    for (let nl = data.indexOf("\n", pos); nl >= 0; nl = data.indexOf("\n", pos)) { this.line(data.slice(pos, nl)); pos = nl + 1; }
    this.carry = pos < data.length ? data.slice(pos) : "";
  }
  end() {
    if (this.carry) { this.line(this.carry); this.carry = ""; }
    if (this.open) { this.onRecord(this.open.join("\n")); this.open = null; }
  }
}

/** Mois (AAAA-MM) d'une cellule de date, null si elle n'en est pas une. */
export function monthOfDate(d: string): string | null {
  // Date ISO, de loin la plus fréquente : pas d'expression régulière.
  if (d.length >= 7 && d.charCodeAt(4) === 45 && d.charCodeAt(0) >= 48 && d.charCodeAt(0) <= 57) return d.slice(0, 7);
  const iso = isoOf(d);
  return iso ? iso.slice(0, 7) : null;
}

export interface MonthRows { text: string; kept: number; total: number }

/** Garde l'en-tête et les lignes du mois `ym` (AAAA-MM). `filterable` passe à false dès l'en-tête si le fichier n'a
 *  pas de colonne « Month » ou « Day » : l'appelant le lit alors comme avant. */
export class MonthRowsFilter {
  filterable: boolean | null = null;
  private col = -1;
  private out: string[] = [];
  private total = 0;
  private records: CsvRecords;
  constructor(private ym: string) {
    this.records = new CsvRecords((rec) => {
      if (this.filterable === null) {
        if (rec.charCodeAt(0) === 0xfeff) rec = rec.slice(1);
        this.col = periodColumn(rec);
        this.filterable = this.col >= 0;
        this.out.push(rec);
        return;
      }
      if (!this.filterable) return;
      this.total++;
      const m = monthOfDate(fieldAt(rec, this.col).trim());
      if (m === null || m === this.ym) this.out.push(rec);
    });
  }
  push(chunk: string) { if (this.filterable !== false) this.records.push(chunk); }
  end(): MonthRows | null {
    this.records.end();
    return this.filterable ? { text: this.out.join("\n") + "\n", kept: this.out.length - 1, total: this.total } : null;
  }
}

/** Lignes du mois d'un texte déjà en mémoire (tests, navigateur). null si le fichier n'a pas de colonne de période. */
export function monthRowsOfText(text: string, ym: string): MonthRows | null {
  const f = new MonthRowsFilter(ym);
  f.push(text);
  return f.end();
}

/** Lignes du mois d'un fichier lu au fil de l'eau : le texte entier n'est jamais en mémoire. null si le fichier n'a pas
 *  de colonne de période (il est abandonné dès l'en-tête). */
export async function monthRowsOfBlob(blob: Blob, ym: string): Promise<MonthRows | null> {
  const f = new MonthRowsFilter(ym);
  const reader = blob.stream().pipeThrough(new TextDecoderStream()).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      f.push(value);
      if (f.filterable === false) return null;
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return f.end();
}

/** Mois de chaque ligne datée d'un grand CSV (colonne n° col), sans le découper en cellules : nombre de lignes et
 *  première / dernière date par mois. Sert à dire quels mois un gros fichier couvre. */
export function monthsOfColumn(text: string, col: number): Map<string, { n: number; min: string; max: string }> {
  const out = new Map<string, { n: number; min: string; max: string }>();
  let first = true;
  const records = new CsvRecords((rec) => {
    if (first) { first = false; return; }
    const d = isoOf(fieldAt(rec, col).trim());
    if (!d) return;
    const m = d.slice(0, 7), e = out.get(m);
    if (!e) out.set(m, { n: 1, min: d, max: d });
    else { e.n++; if (d < e.min) e.min = d; if (d > e.max) e.max = d; }
  });
  records.push(text);
  records.end();
  return out;
}
