// RÈGLE (b) — « un contrôle dit ce qu'il prouve » (audit de production C31). Module PUR, partagé par le moteur et l'écran.
//
// Chaque contrôle du mois porte, rangé par le moteur avec le mois :
//  - sa nature : entre sources, cohérence d'une source, face aux mois précédents, vraisemblance (NATURE_LABELS) ;
//  - les pièces du mois qu'il lit, avec leur type, et les chiffres du mois qu'il met en jeu (à ouvrir pour agir) ;
//  - le geste attendu s'il n'est pas juste : demander la pièce, trancher entre deux sources, ou expliquer.
// Le Contrôle qualité et l'audit approfondi lisent la même chose. Un mois lu avant le 8 déc. 2026 n'a rien de rangé :
// la même fonction le calcule à l'ouverture, depuis ses chiffres et ses pièces.
import { CONTROL_ORIGIN, ENGINE_VARIATIONS, type CheckNature, type CheckSource, type Gesture } from "./auditPlan.ts";
import { ROW_CHECK_ORIGIN } from "./rowChecks.ts";
import { sourcesOf, type Row } from "./proof.ts";
import { isDocKind, type DocKind } from "./docKinds.ts";
import type { Control } from "./controls.ts";

export type Origin = { nature?: CheckNature; sources?: CheckSource[]; rows?: { id: string; label: string }[] };
/** rows : les chiffres du mois (avec leurs pièces). documents : les pièces du mois et leur type (lues par le moteur,
 *  relevés bancaires compris). */
export interface OriginContext { rows: Row[]; documents: { file: string; kind?: string | null }[] }

const PREV: CheckSource = { file: "Lecture du mois précédent", kind: "historique" };
const DOSSIER: CheckSource = { file: "Échéance notée au dossier", kind: "dossier" };
const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
/** Le nom de la pièce, sans l'onglet ou le compte qu'un lecteur ajoute (« relevé.xlsx · Compte courant »). */
export const pieceName = (file: string) => String(file).split(" · ")[0];

/** L'origine d'un contrôle, d'après son identifiant : table des contrôles du moteur (CONTROL_ORIGIN) et des
 *  recoupements des chiffres (ROW_CHECK_ORIGIN). Un contrôle inconnu n'a pas d'origine (rien n'est inventé). */
export function originsOf(ctx: OriginContext): (id: string) => Origin {
  const by = new Map(ctx.rows.map((r) => [r.id, r]));
  const known = new Map<string, DocKind | null>();
  for (const d of ctx.documents) { const f = d.file && pieceName(d.file); if (f && !known.get(f)) known.set(f, isDocKind(d.kind) ? d.kind : null); }
  const pieceKind = (file: string) => known.get(file) ?? null;
  const filesOf = (r: Row) => [...new Set((r.refs?.length ? r.refs.map((x) => x.file ?? "") : sourcesOf(r).map((x) => x.file)).filter(Boolean).map(pieceName))];
  // Deux pièces ne sont indépendantes que si elles ne sortent pas du même système (le détail de la caisse et son rapport n'en font qu'un).
  const systemOf = (s: CheckSource) => (s.kind === "pos_detail" ? "pos" : s.kind || s.file);
  // Recoupement des chiffres : les chiffres mis en jeu, les pièces qui les portent, et ce que la comparaison prouve.
  // Sans nature imposée : « entre sources » dès que deux pièces différentes portent les chiffres, sinon « cohérence d'une source ».
  const fromRows = (ids: string[], nature?: CheckNature, extra: CheckSource[] = [], keepEmpty = false): Origin => {
    const used = ids.map((id) => by.get(id)).filter((r): r is Row => !!r && (keepEmpty || num(r.value) != null));
    const sources: CheckSource[] = [];
    for (const r of used) for (const file of filesOf(r)) if (!sources.some((s) => s.file === file)) sources.push({ file, kind: pieceKind(file), rowId: r.id });
    const independent = new Set(sources.map(systemOf)).size >= 2;
    return { nature: nature ?? (independent ? "croise" : "interne"), sources: [...sources, ...extra], rows: used.map((r) => ({ id: r.id, label: r.label })) };
  };
  return (id: string): Origin => {
    const ro = ROW_CHECK_ORIGIN[id];
    if (ro) return fromRows(ro.rows, ro.nature, ro.extra === "prev" ? [PREV] : ro.extra === "dossier" ? [DOSSIER] : []);
    const o = CONTROL_ORIGIN[id];
    if (!o) return {};
    const own = fromRows(o.rows, o.nature, [], true);
    const carried = new Map((own.sources ?? []).map((s) => [s.file, s.rowId]));
    // Les pièces du mois des familles que le contrôle lit, puis celles qui portent ses chiffres quand leur type n'est
    // pas connu (dossier ancien). Une pièce d'une autre famille n'est pas citée : le contrôle ne la lit pas.
    const byKind: CheckSource[] = [...known].filter(([, kind]) => !!kind && o.kinds.includes(kind))
      .map(([file, kind]) => ({ file, kind, ...(carried.get(file) ? { rowId: carried.get(file) } : {}) }));
    const untyped = (own.sources ?? []).filter((s) => !isDocKind(s.kind));
    // Un calcul « dans une même pièce » dont un chiffre est saisi à la main (trésorerie déclarée face au relevé) compare
    // en réalité deux sources : la saisie et la pièce.
    const hand = o.nature === "interne" && byKind.length
      ? o.rows.map((x) => by.get(x)).find((r) => !!r && num(r.value) != null && r.confidence === "manual" && !filesOf(r).length) : undefined;
    const sources = [...byKind, ...untyped, ...(hand ? [{ file: "Chiffre saisi à la main", kind: "dossier", rowId: hand.id }] : []), ...(o.nature === "historique" ? [PREV] : [])];
    return { nature: hand ? "croise" : o.nature, sources, rows: own.rows };
  };
}

/** Le geste attendu sur un contrôle : rien s'il est juste ; la pièce qui manque s'il n'a pas pu tourner (sauf une
 *  comparaison aux mois précédents qui attend simplement un mois déjà lu : aucune pièce du mois n'y fera rien) ; une
 *  explication pour une variation ou une vraisemblance ; trancher (ouvrir le chiffre à côté de sa pièce) pour deux
 *  sources qui ne disent pas la même chose, quand le contrôle met un chiffre du mois en jeu. */
export function gestureOf(c: Pick<Control, "id" | "status" | "soft" | "rows" | "row" | "nature">): Gesture | undefined {
  if (c.status === "ok") return undefined;
  if (c.status === "non_controlable") return c.nature === "historique" ? undefined : "piece";
  if (c.soft || ENGINE_VARIATIONS.has(c.id)) return "expliquer";
  return c.rows?.length || c.row ? "trancher" : "expliquer";
}

/** Complète chaque contrôle de son origine et de son geste. Ce que le contrôle porte déjà (rangé par le moteur, ou
 *  posé par son cycle d'audit) n'est pas remplacé. */
export function describeControls(controls: Control[], ctx: OriginContext): Control[] {
  const originOf = originsOf(ctx);
  return controls.map((c) => {
    const d: Control = c.nature ? c : { ...originOf(c.id), ...c };
    const g = d.gesture ?? gestureOf(d);
    return g && g !== d.gesture ? { ...d, gesture: g } : d;
  });
}

/** Les pièces du mois et leur type, côté moteur : celles lues (tableaux, PDF, photos) et les relevés bancaires et
 *  sources comptables lus à part. */
export function monthDocuments(llmExtracts: { file: string; kind?: string | null }[], kept: { file?: string; parser?: string; source_type?: string; aux?: Record<string, unknown> }[]): { file: string; kind: string | null }[] {
  const out: { file: string; kind: string | null }[] = llmExtracts.map((e) => ({ file: pieceName(e.file), kind: e.kind ?? null }));
  for (const e of kept) {
    if (!e.file) continue;
    const kind = e.source_type === "bank_statement" ? "bank" : e.aux?.accounting ? "accounting" : null;
    if (kind) out.push({ file: pieceName(e.file), kind });
  }
  return out;
}
