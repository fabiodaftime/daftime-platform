// TABLEAU À COLONNES MENSUELLES (compte de résultat annuel : postes en lignes, un mois par colonne) — module PUR.
//
// Un tel document se dépose une seule fois et sert à lire chacun des mois qu'il couvre. Deux usages :
//  - au dépôt : dire quels mois le document couvre (bouton « Lire l'année », pièces prêtées aux autres mois) ;
//  - à la lecture d'un mois : ne donner à l'IA que la colonne de CE mois. Les autres mois et les colonnes de total
//    sont retirés avant l'envoi : l'IA ne peut plus prendre le cumul annuel ni la colonne voisine, et un grand
//    classeur ne dépasse plus la taille lue.
// Règle de prudence : sans année certaine (en-têtes « Jan », « Feb »… et aucune année unique dans le nom du fichier
// ni au-dessus des en-têtes), rien n'est découpé et le document est lu comme avant.

import { MONTH_NAMES, monthOfCell } from "./forecast.ts";
import { parseCsv } from "./parsers.ts";

export interface MonthSheet {
  name: string | null;                 // nom de la feuille (classeur à plusieurs feuilles), sinon null
  rows: string[][];
  header: number;                      // ligne des en-têtes de mois, -1 si la feuille n'a pas de colonnes mensuelles
  cols: { i: number; p: string }[];    // colonnes de mois : index, mois (AAAA-MM-01)
}

const SHEET_MARK = /^# Feuille: (.*)$/;
const pad = (n: number) => String(n).padStart(2, "0");

/** Feuilles d'un texte produit par workbookToText (blocs « # Feuille: X ») ou d'un CSV simple. */
function sheetsOf(text: string): { name: string | null; text: string }[] {
  if (!/^# Feuille: /m.test(text)) return [{ name: null, text }];
  const out: { name: string | null; text: string }[] = [];
  let cur: { name: string | null; lines: string[] } | null = null;
  for (const line of text.split("\n")) {
    const m = line.match(SHEET_MARK);
    if (m) { if (cur) out.push({ name: cur.name, text: cur.lines.join("\n") }); cur = { name: m[1].trim(), lines: [] }; continue; }
    (cur ??= { name: null, lines: [] }).lines.push(line);
  }
  if (cur) out.push({ name: cur.name, text: cur.lines.join("\n") });
  return out.filter((s) => s.text.trim());
}

/** Mois nommé sans année (« Jan », « janv. », « January ») → 1 à 12. */
export function bareMonth(c: string): number | null {
  const m = c.trim().match(/^([A-Za-zéûÉÛ]{3,9})\.?$/);
  return m ? MONTH_NAMES.find(([re]) => re.test(m[1]))?.[1] ?? null : null;
}
/** En-tête de mois avec année ; une date de tableur suivie d'une heure (« 2025-01-31 00:00 ») compte aussi. */
export const monthCell = (c: string): string | null => monthOfCell(c.trim().replace(/^(\d{4}-\d{2}-\d{2})[ T]\d{2}:\d{2}.*$/, "$1"));
export const yearsIn = (s: string): number[] => [...s.matchAll(/(?:^|[^\d])(20\d{2})(?![\d])/g)].map((m) => +m[1]);

const oneWay = (ps: string[]): boolean => ps.every((p, k) => k === 0 || p > ps[k - 1]) || ps.every((p, k) => k === 0 || p < ps[k - 1]);

/** Colonnes de mois d'une feuille : la ligne (parmi les 40 premières) qui porte le plus d'en-têtes de mois, 3 au moins. */
function monthColumns(rows: string[][], fileName: string): { header: number; cols: { i: number; p: string }[] } {
  let header = -1, cols: { i: number; p: string }[] = [];
  const top = Math.min(rows.length, 40);
  for (let r = 0; r < top; r++) {
    const c = (rows[r] ?? []).map((x, i) => ({ i, p: monthCell(x) })).filter((x): x is { i: number; p: string } => !!x.p);
    // Mois tous différents : des colonnes de jours, ou deux blocs « réel » et « budget » côte à côte, ne se découpent pas.
    // Et rangés dans un seul sens (du plus ancien au plus récent, ou l'inverse) : une ligne de montants dont trois
    // ressemblent à « AAAA.MM » n'est pas une ligne d'en-têtes.
    if (c.length >= 3 && c.length > cols.length && new Set(c.map((x) => x.p)).size === c.length && oneWay(c.map((x) => x.p))) { header = r; cols = c; }
  }
  if (header >= 0) return { header, cols };
  // En-têtes sans année : mois strictement croissants (pas d'exercice à cheval), et une seule année possible.
  for (let r = 0; r < top; r++) {
    const c = (rows[r] ?? []).map((x, i) => ({ i, m: bareMonth(x) })).filter((x): x is { i: number; m: number } => x.m != null);
    if (c.length < 3 || c.length <= cols.length) continue;
    if (c.some((x, k) => k > 0 && x.m <= c[k - 1].m)) continue;
    const above = new Set(rows.slice(0, r + 1).flatMap((row) => row.flatMap(yearsIn)));
    const inName = new Set(yearsIn(fileName));
    const year = above.size === 1 ? [...above][0] : above.size === 0 && inName.size === 1 ? [...inName][0] : null;
    if (year == null) continue;
    header = r; cols = c.map((x) => ({ i: x.i, p: `${year}-${pad(x.m)}-01` }));
  }
  return { header, cols };
}

/** Feuilles du document, avec leurs colonnes de mois quand elles en ont. */
export function monthSheets(fileName: string, text: string): MonthSheet[] {
  return sheetsOf(text).map((s) => {
    const rows = parseCsv(s.text.length > 6_000_000 ? s.text.slice(0, 6_000_000) : s.text);
    return { name: s.name, rows, ...monthColumns(rows, fileName) };
  });
}

/** Mois couverts par un tableau à colonnes mensuelles (premier et dernier), null si le document n'en est pas un. */
export function monthColumnsRange(fileName: string, text: string): { from: string; to: string } | null {
  const months = monthSheets(fileName, text).flatMap((s) => s.cols.map((c) => c.p)).sort();
  if (!months.length) return null;
  const last = months[months.length - 1];
  const [y, m] = last.split("-").map(Number);
  return { from: months[0], to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

const esc = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

export interface MonthSlice {
  covered: boolean;   // le document porte une colonne pour ce mois
  text: string;       // texte à donner à l'IA : la colonne du mois seule (feuilles sans colonnes mensuelles laissées telles quelles)
  months: string[];   // tous les mois que le document couvre
}
/** Réduit un tableau à colonnes mensuelles à la colonne d'UN mois. null si le document n'a pas de colonnes mensuelles
 *  (il est alors lu comme avant). covered = false : aucune feuille ne porte ce mois, et aucune autre feuille à lire. */
export function sliceForMonth(fileName: string, text: string, period: string): MonthSlice | null {
  const sheets = monthSheets(fileName, text);
  if (!sheets.some((s) => s.header >= 0)) return null;
  const ym = period.slice(0, 7);
  const months = [...new Set(sheets.flatMap((s) => s.cols.map((c) => c.p)))].sort();
  const parts: string[] = [];
  let covered = false, others = false;
  for (const s of sheets) {
    const title = s.name ? `# Feuille: ${s.name}\n` : "";
    if (s.header < 0) {
      // Feuille sans colonnes mensuelles (notes, bilan, hypothèses) : gardée telle quelle si elle a du contenu.
      if (s.rows.length >= 2) { others = true; parts.push(title + s.rows.map((r) => r.map(esc).join(",")).join("\n")); }
      continue;
    }
    const k = s.cols.findIndex((c) => c.p.slice(0, 7) === ym);
    if (k < 0) continue;
    covered = true;
    const first = s.cols[0].i, at = s.cols[k].i;
    // Colonnes du mois : la sienne, et celles qui suivent jusqu'au mois suivant (sous-colonnes « réel / budget / % »).
    const step = s.cols.length > 1 ? Math.min(...s.cols.slice(1).map((c, j) => c.i - s.cols[j].i)) : 1;
    const end = k + 1 < s.cols.length ? s.cols[k + 1].i : at + step;
    const lines: string[] = [];
    for (const row of s.rows) {
      const cells = [...row.slice(0, first), ...row.slice(at, end)];
      if (cells.some((x) => (x ?? "").trim() !== "")) lines.push(cells.map((x) => esc(x ?? "")).join(","));
    }
    parts.push(`${title}[Tableau à colonnes mensuelles : seule la colonne de ${ym} est reproduite ci-dessous. Les autres mois et les colonnes de total ont été retirés avant lecture : chaque montant affiché est celui de ${ym}.]\n${lines.join("\n")}`);
  }
  if (!covered && !others) return { covered: false, text: "", months };
  // Feuilles du mois d'abord : si le texte est coupé pour l'IA, ce sont les autres feuilles qui le sont.
  parts.sort((a, b) => Number(b.includes("[Tableau à colonnes mensuelles")) - Number(a.includes("[Tableau à colonnes mensuelles")));
  return { covered, text: parts.join("\n\n"), months };
}
