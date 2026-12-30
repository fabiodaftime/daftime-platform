// TABLEAU À MOIS, CLASSÉ UNE FOIS (compte de résultat ou suivi mensuel tenu par le client) — module PUR.
//
// Avant : un tel document était relu par l'IA à chaque mois, et chaque lecture classait ses colonnes à sa façon
// (« Ventes » en CA net un mois, en CA brut le suivant, rien du tout un troisième). Vu le 30 déc. 2026 sur un
// compte de résultat à un mois par ligne, relu treize fois.
// Maintenant : l'IA dit UNE fois quelle série du document alimente quel poste du modèle ; ce classement est gardé
// pour le dossier, et le code relève ensuite la valeur de chaque mois dans les cellules. Les montants ne passent
// plus par l'IA, et le classement est le même pour tous les mois.
//
// Deux formes reconnues, feuille par feuille :
//  - un mois par COLONNE (postes en lignes) : voir monthColumns.ts ;
//  - un mois par LIGNE (postes en colonnes) : une des trois premières colonnes porte des mois qui se suivent.
// Une feuille qui n'a ni l'une ni l'autre forme n'est pas lue ici.

import { bareMonth, monthCell, monthSheets, yearsIn } from "./monthColumns.ts";
import { toNum } from "./parsers.ts";
import type { CatalogLine } from "./templates.ts";

export interface MonthSeries {
  id: string;                        // repère dans le document : « T1.S3 »
  label: string;                     // libellé de la ligne ou de la colonne
  note?: string;                     // remarque écrite dans le fichier sous la colonne (« contient les frais de… »)
  values: Record<string, number>;    // AAAA-MM → valeur de la cellule
}
export interface MonthTable {
  id: string;                        // « T1 »
  sheet: string | null;
  by: "row" | "col";                 // un mois par ligne, ou un mois par colonne
  corner: string;                    // texte au coin du tableau (« EN USD ») : souvent la devise ou l'unité
  months: string[];                  // AAAA-MM, dans l'ordre du document
  monthLabels: Record<string, string>;
  series: MonthSeries[];
}

type RawTable = Omit<MonthTable, "id" | "series"> & { series: Omit<MonthSeries, "id">[] };

const pad = (n: number) => String(n).padStart(2, "0");
const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const r2 = (x: number) => Math.round(x * 100) / 100;
const MAX_SERIES = 240;              // au-delà, le document n'est plus un tableau de suivi : les séries en trop sont laissées

/** Mois d'une colonne « un mois par ligne ». Les mois nommés sans année (« Janvier ») prennent l'année du mois daté
 *  qui les précède, sinon celle du nom de la feuille, sinon celle du nom du fichier ; sans année certaine, rien. */
function monthRows(rows: string[][], j: number, sheet: string | null, fileName: string): { r: number; ym: string }[] | null {
  const inSheet = new Set(yearsIn(sheet ?? "")), inName = new Set(yearsIn(fileName));
  const fallback = inSheet.size === 1 ? [...inSheet][0] : inName.size === 1 ? [...inName][0] : null;
  const out: { r: number; ym: string }[] = [];
  let y: number | null = null, m = 0;
  for (let r = 0; r < rows.length; r++) {
    const c = clean(rows[r]?.[j]);
    if (!c) continue;
    const dated = monthCell(c);
    if (dated) { y = +dated.slice(0, 4); m = +dated.slice(5, 7); out.push({ r, ym: dated.slice(0, 7) }); continue; }
    const bare = bareMonth(c);
    if (bare == null) continue;
    if (y == null) { if (fallback == null) return null; y = fallback; }
    else if (bare <= m) y += 1;
    m = bare;
    out.push({ r, ym: `${y}-${pad(m)}` });
  }
  // Trois mois au moins, tous différents et qui se suivent : une liste datée (un export jour par jour, un relevé)
  // répète ses mois et n'est pas un tableau à mois.
  if (out.length < 3 || out.some((x, k) => k > 0 && x.ym <= out[k - 1].ym)) return null;
  return out;
}

function rowTable(rows: string[][], sheet: string | null, fileName: string): RawTable | null {
  for (let j = 0; j < 3; j++) {
    const mr = monthRows(rows, j, sheet, fileName);
    if (!mr) continue;
    // En-têtes : la ligne la plus proche au-dessus du premier mois qui nomme au moins une colonne.
    let h = -1;
    for (let r = mr[0].r - 1; r >= 0; r--) if ((rows[r] ?? []).some((c, k) => k > j && clean(c) && toNum(c) == null)) { h = r; break; }
    if (h < 0) continue;
    const isMonthRow = new Set(mr.map((x) => x.r));
    const series: Omit<MonthSeries, "id">[] = [];
    for (let k = j + 1; k < (rows[h] ?? []).length; k++) {
      const label = clean(rows[h][k]);
      if (!label) continue;
      const values: Record<string, number> = {};
      for (const { r, ym } of mr) { const n = toNum(rows[r]?.[k]); if (n != null && clean(rows[r]?.[k]) !== "") values[ym] = n; }
      if (!Object.keys(values).length) continue;
      // Remarques écrites hors des lignes de mois, dans la même colonne (souvent sous le total).
      const notes = rows.map((row, r) => (r > h && !isMonthRow.has(r) ? clean(row?.[k]) : "")).filter((c) => c && toNum(c) == null);
      series.push({ label, values, ...(notes.length ? { note: notes.slice(0, 3).join(" · ").slice(0, 240) } : {}) });
    }
    if (!series.length) continue;
    return { sheet, by: "row", corner: clean(rows[h][j]), months: mr.map((x) => x.ym),
      monthLabels: Object.fromEntries(mr.map((x) => [x.ym, clean(rows[x.r][j])])), series };
  }
  return null;
}

function colTable(s: { name: string | null; rows: string[][]; header: number; cols: { i: number; p: string }[] }): RawTable | null {
  const first = s.cols[0].i;
  const series: Omit<MonthSeries, "id">[] = [];
  for (let r = s.header + 1; r < s.rows.length; r++) {
    const row = s.rows[r] ?? [];
    // Libellé : le dernier texte avant la première colonne de mois (un code de compte peut le précéder).
    const label = row.slice(0, first).map(clean).filter((c) => c && toNum(c) == null).pop() ?? "";
    if (!label) continue;
    const values: Record<string, number> = {};
    for (const c of s.cols) { const n = toNum(row[c.i]); if (n != null && clean(row[c.i]) !== "") values[c.p.slice(0, 7)] = n; }
    if (Object.keys(values).length) series.push({ label, values });
  }
  if (!series.length) return null;
  const head = s.rows[s.header] ?? [];
  return { sheet: s.name, by: "col", corner: head.slice(0, first).map(clean).filter(Boolean).join(" "), months: s.cols.map((c) => c.p.slice(0, 7)),
    monthLabels: Object.fromEntries(s.cols.map((c) => [c.p.slice(0, 7), clean(head[c.i])])), series };
}

/** Tableaux à mois du document (un par feuille au plus). Vide : le document n'en est pas un, il est lu comme avant. */
export function monthTables(fileName: string, text: string): MonthTable[] {
  const out: MonthTable[] = [];
  let left = MAX_SERIES;
  for (const s of monthSheets(fileName, text)) {
    const t = s.header >= 0 ? colTable(s) : rowTable(s.rows, s.name, fileName);
    if (!t || left <= 0) continue;
    const id = `T${out.length + 1}`;
    const series = t.series.slice(0, left).map((x, k) => ({ id: `${id}.S${k + 1}`, ...x }));
    left -= series.length;
    out.push({ ...t, id, series });
  }
  return out;
}

// ---- Classement (fait une fois par l'IA, gardé pour le dossier) ---------------------------------------------------

export const MONTH_MAP_TYPES = ["sales_export", "ads_dashboard", "bank_statement", "invoice", "payroll", "pnl", "other"] as const;
export interface MonthMapField { id: string; series: string[]; labels: string[] }
export interface MonthMap { source_type: (typeof MONTH_MAP_TYPES)[number]; currency: string | null; fields: MonthMapField[] }

/** Consigne du classement. Elle ne demande AUCUN montant : seulement quelle série alimente quel poste. */
export const MONTH_MAP_SYSTEM = (activity: string, lines: CatalogLine[], ctxText: string) => `Tu classes les séries d'UN document mensuel (compte de résultat, tableau de suivi, export par mois) d'un client "${activity}". Une série est une ligne ou une colonne du document, avec une valeur par mois.

Tu ne recopies AUCUN montant. Tu dis seulement quelle série alimente quel poste. Le programme relèvera ensuite lui-même la valeur de chaque mois dans les cellules : ton classement vaut donc pour TOUS les mois du document, et une erreur se répète sur toute l'année.

RÈGLES
- Un poste reçoit une série, ou plusieurs séries qui s'ADDITIONNENT (ex. deux lignes de publicité distinctes). N'additionne jamais un total et son détail : prends le total s'il existe dans le document, sinon le détail.
- Une série ne sert qu'à UN poste. Si la même grandeur figure dans deux tableaux (un récapitulatif et sa feuille de détail), ne prends que celle du récapitulatif.
- Ne classe une série que si elle mesure exactement ce que le poste mesure. Laisse de côté : les ratios et pourcentages, les marges, résultats et bénéfices calculés, les cumuls, la TVA et les taxes sur les ventes, les rémunérations et parts des associés, les paramètres (taux horaire, heures, taux de partage) et tout ce dont tu n'es pas sûr. Un poste sans série est normal ; un poste mal alimenté fausse l'analyse.
- Les valeurs affichées servent à comprendre la série (ordre de grandeur, signe, vide ou non). Elles ne sont pas à recopier.
- DEVISE : "currency" = code ISO de la devise des montants du document (titre, coin du tableau, nom du fichier, notes). Si rien ne la dit, ne renseigne pas "currency".
- "source_type" : nature du document ("pnl" pour un compte de résultat ou un suivi de gestion, "sales_export" pour un export de ventes, "ads_dashboard" pour un suivi publicitaire…).

${ctxText ? `CONTEXTE DU DOSSIER (rôle des sources, montage financier, à respecter) :\n${ctxText}\n\n` : ""}POSTES POSSIBLES :
${lines.map((l) => `- ${l.id} : ${l.label}${l.hint ? ` (${l.hint})` : ""}`).join("\n")}`;

export const monthMapTool = (ids: string[]) => ({
  name: "emit_month_map",
  description: "Renvoie, pour chaque poste que le document renseigne, la ou les séries qui l'alimentent. N'invente rien : un poste sans série exacte n'est pas renvoyé.",
  input_schema: {
    type: "object",
    properties: {
      source_type: { type: "string", enum: [...MONTH_MAP_TYPES] },
      currency: { type: "string", description: "Code ISO de la devise des montants (EUR, USD, AED, HKD, MXN…), si le document la dit." },
      fields: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: { type: "string", enum: ids.length ? ids : ["_none"] },
            series: { type: "array", items: { type: "string" }, description: "Repères des séries qui s'additionnent pour ce poste (ex. « T1.S3 »)." },
            reason: { type: "string", description: "Pourquoi cette série mesure ce poste, en quelques mots." },
          },
          required: ["id", "series", "reason"],
          additionalProperties: false,
        },
      },
    },
    required: ["fields"],
    additionalProperties: false,
  },
});

const fmt = (n: number) => String(r2(n));
/** Description du document donnée à l'IA : chaque série avec son repère, son libellé et ses valeurs par mois. */
export function describeMonthTables(fileName: string, tables: MonthTable[]): string {
  const parts = [`FICHIER : ${fileName}`];
  for (const t of tables) {
    const lines = [`TABLEAU ${t.id}${t.sheet ? `, feuille « ${t.sheet} »` : ""} : un mois par ${t.by === "row" ? "ligne" : "colonne"}, de ${t.months[0]} à ${t.months[t.months.length - 1]}${t.corner ? `. Coin du tableau : « ${t.corner} »` : ""}`];
    for (const s of t.series) {
      const vals = t.months.filter((m) => s.values[m] != null).slice(0, 14).map((m) => `${m} ${fmt(s.values[m])}`).join(" ; ");
      lines.push(`${s.id} « ${s.label} »${s.note ? ` [note du fichier : ${s.note}]` : ""} : ${vals}`);
    }
    parts.push(lines.join("\n"));
  }
  return parts.join("\n\n").slice(0, 90_000);
}

/** Classement rendu par l'IA, nettoyé : postes et séries connus seulement, un poste et une série ne servent qu'une fois. */
export function sanitizeMonthMap(raw: unknown, tables: MonthTable[], ids: string[]): MonthMap {
  const o = (raw ?? {}) as { source_type?: unknown; currency?: unknown; fields?: unknown };
  const labelOf = new Map(tables.flatMap((t) => t.series.map((s) => [s.id, s.label] as const)));
  const known = new Set(ids), usedIds = new Set<string>(), usedSeries = new Set<string>();
  // Empreinte d'une série : ses montants non nuls, mois par mois (vide s'il y en a moins de deux : trop peu pour conclure).
  const print = new Map(tables.flatMap((t) => t.series.map((s) => {
    const nz = Object.entries(s.values).filter(([, v]) => v !== 0).sort(([a], [b]) => a.localeCompare(b));
    return [s.id, nz.length >= 2 ? JSON.stringify(nz) : ""] as const;
  })));
  const fields: MonthMapField[] = [];
  for (const f of Array.isArray(o.fields) ? (o.fields as { id?: unknown; series?: unknown }[]) : []) {
    if (typeof f?.id !== "string" || !known.has(f.id) || usedIds.has(f.id)) continue;
    const asked = [...new Set((Array.isArray(f.series) ? f.series : []).filter((s): s is string => typeof s === "string" && labelOf.has(s) && !usedSeries.has(s)))];
    // La même grandeur prise deux fois (le total d'une feuille de détail et sa reprise dans le récapitulatif) : les
    // mêmes montants sur les mêmes mois ne s'additionnent pas, la première série reste seule.
    const seen = new Set<string>();
    const series = asked.filter((s) => { const p = print.get(s)!; if (p && seen.has(p)) return false; if (p) seen.add(p); return true; });
    if (!series.length) continue;
    usedIds.add(f.id); series.forEach((s) => usedSeries.add(s));
    fields.push({ id: f.id, series, labels: series.map((s) => labelOf.get(s)!) });
  }
  const cur = typeof o.currency === "string" ? o.currency.trim().toUpperCase() : "";
  const type = MONTH_MAP_TYPES.find((t) => t === o.source_type) ?? "other";
  return { source_type: type, currency: /^[A-Z]{3}$/.test(cur) ? cur : null, fields };
}

/** Ce qui fixe un classement, hors structure du document : la consigne, les postes demandés, les règles de lecture du
 *  dossier, la note et le rôle donnés à la pièce. Ne dépend ni du mois lu ni des montants. */
export function monthMapBaseText(o: { activity: string; lines: CatalogLine[]; params: Record<string, unknown>; piece: { role?: string | null; note?: string | null } }): string {
  return JSON.stringify({ v: 1, prompt: MONTH_MAP_SYSTEM(o.activity, o.lines, ""), params: o.params, piece: { role: o.piece.role ?? null, note: o.piece.note ?? null } });
}
/** Structure du document : feuilles, sens et libellés des séries. Deux dépôts du même tableau (un mois de plus rempli)
 *  ont la même structure, donc le même classement. */
export function monthTablesStructure(tables: MonthTable[]): string {
  return JSON.stringify(tables.map((t) => [t.sheet, t.by, t.series.map((s) => s.label)]));
}

// ---- Valeurs d'un mois (relevées par le code) ---------------------------------------------------------------------

export interface MonthValues { covered: boolean; values: Record<string, number>; sources: Record<string, string> }

/** Valeurs d'UN mois selon le classement. Un tableau ne compte pour un mois que si une de ses séries CLASSÉES y porte
 *  un montant non nul : une ligne « Décembre » laissée vide dont les formules affichent 0 n'est pas un mois à zéro,
 *  et un tableau annexe posé à côté des mois (taux horaires, paramètres) ne rend pas le mois « renseigné ». */
export function monthValues(tables: MonthTable[], map: MonthMap, period: string): MonthValues {
  const ym = period.slice(0, 7);
  const classed = new Set(map.fields.flatMap((f) => f.series));
  const active = new Set(tables.filter((t) => t.series.some((s) => classed.has(s.id) && (s.values[ym] ?? 0) !== 0)).map((t) => t.id));
  const at = new Map(tables.flatMap((t) => t.series.map((s) => [s.id, { t, s }] as const)));
  const values: Record<string, number> = {}, sources: Record<string, string> = {};
  for (const f of map.fields) {
    const hits = f.series.map((id) => at.get(id)).filter((x): x is { t: MonthTable; s: MonthSeries } => !!x && active.has(x.t.id) && x.s.values[ym] != null);
    if (!hits.length) continue;
    values[f.id] = r2(hits.reduce((a, x) => a + x.s.values[ym], 0));
    const where = (x: { t: MonthTable; s: MonthSeries }) => {
      const month = x.t.monthLabels[ym] || ym;
      return `${x.t.sheet ? `feuille « ${x.t.sheet} », ` : ""}${x.t.by === "row" ? `ligne « ${month} », colonne « ${x.s.label} »` : `ligne « ${x.s.label} », colonne « ${month} »`}`;
    };
    sources[f.id] = hits.length === 1 ? where(hits[0])
      : `${hits.slice(0, 3).map(where).join(" + ")}${hits.length > 3 ? ` + ${hits.length - 3} autre${hits.length > 4 ? "s" : ""}` : ""} (additionnées)`;
  }
  return { covered: active.size > 0, values, sources };
}
