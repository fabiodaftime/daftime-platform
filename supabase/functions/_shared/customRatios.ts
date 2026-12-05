// RATIOS DU DOSSIER : indicateurs propres à un client (« coût matière boissons / CA boissons », « CA par m² »…), définis
// par l'équipe sous forme de formule sur les postes du mois. Rangés dans la fiche de contexte (`custom_ratios`, versionnée),
// ajoutés au catalogue de l'activité comme des dérivés : calculés chaque mois (historique compris), disponibles dans le
// rapport, l'éditeur de mise en page et les indicateurs épinglés. Module PUR, partagé par le cockpit et le moteur.
import { evalExpr, parseExpr } from "./expr.ts";
import type { Catalog, CatalogLine } from "./templates.ts";

export interface CustomRatio { id: string; label: string; formula: string; unit?: string; note?: string }

export const CUSTOM_SECTION = { key: "custom", label: "Ratios du dossier" };
export const MAX_RATIOS = 20;
export const RATIO_UNITS: { value: string; label: string }[] = [
  { value: "%", label: "%" }, { value: "x", label: "× (multiple)" }, { value: "CUR", label: "montant (devise)" },
  { value: "", label: "nombre" }, { value: "j", label: "jours" },
];
const FUNCS = new Set(["sum", "abs", "min", "max", "present", "coalesce"]);

/** Identifiant stable d'un ratio, tiré de son nom (préfixe `x_` : jamais en conflit avec un poste du catalogue). */
export function ratioId(label: string, taken: Iterable<string> = []): string {
  const base = "x_" + (label.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "ratio");
  const used = new Set(taken);
  let id = base, n = 2;
  while (used.has(id)) id = `${base}_${n++}`;
  return id;
}

type Node = { k: string; name?: string; args?: Node[]; [x: string]: unknown };
function walk(n: Node, vars: Set<string>, calls: Set<string>) {
  if (!n || typeof n !== "object") return;
  if (n.k === "var" && n.name) vars.add(n.name);
  if (n.k === "call" && n.name) calls.add(n.name);
  for (const v of Object.values(n)) {
    if (Array.isArray(v)) v.forEach((x) => walk(x as Node, vars, calls));
    else if (v && typeof v === "object") walk(v as Node, vars, calls);
  }
}

/** Analyse une formule : postes utilisés, ou l'erreur à montrer à l'équipe. */
export interface FormulaCheck { ok: boolean; ids: string[]; error?: string }
export function inspectFormula(formula: string): FormulaCheck {
  const f = String(formula ?? "").trim();
  if (!f) return { ok: false, ids: [], error: "Formule vide." };
  if (f.length > 300) return { ok: false, ids: [], error: "Formule trop longue (300 caractères au plus)." };
  let ast: Node;
  try { ast = parseExpr(f) as Node; } catch (e) { return { ok: false, ids: [], error: `Formule illisible : ${e instanceof Error ? e.message : String(e)}.` }; }
  const vars = new Set<string>(), calls = new Set<string>();
  walk(ast, vars, calls);
  const badFn = [...calls].filter((c) => !FUNCS.has(c));
  if (badFn.length) return { ok: false, ids: [], error: `Fonction inconnue : ${badFn.join(", ")} (possibles : ${[...FUNCS].join(", ")}).` };
  if (!vars.size) return { ok: false, ids: [], error: "La formule n'utilise aucun poste." };
  return { ok: true, ids: [...vars] };
}

/** Valeur de la formule sur les chiffres d'un mois (null si un poste manque ou division par zéro). */
export function evalRatio(formula: string, values: Record<string, number>): number | null {
  try {
    const r = evalExpr(parseExpr(formula), values);
    return typeof r === "number" && isFinite(r) ? Math.round(r * 100) / 100 : null;
  } catch { return null; }
}

/** Formule guidée : A ÷ B (× 100 pour un %), A − B, A + B, A × B. */
export function buildFormula(a: string, op: "/" | "-" | "+" | "*", b: string, pct = false): string {
  const core = `${a} ${op} ${b}`;
  return pct ? (op === "/" ? `${a} / ${b} * 100` : `(${core}) * 100`) : core;
}

/** Nettoie la liste reçue (fiche de contexte, appel du cockpit) : formules valides, ids uniques, 20 au plus. */
export function sanitizeRatios(raw: unknown): { ratios: CustomRatio[]; errors: string[] } {
  const out: CustomRatio[] = [], errors: string[] = [];
  const ids = new Set<string>();
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, MAX_RATIOS)) {
    const o = (r ?? {}) as Record<string, unknown>;
    const label = String(o.label ?? "").trim().slice(0, 80);
    if (!label) { errors.push("Un ratio n'a pas de nom."); continue; }
    const insp = inspectFormula(String(o.formula ?? ""));
    if (!insp.ok) { errors.push(`${label} : ${insp.error}`); continue; }
    let id = /^x_[a-z0-9_]{1,60}$/.test(String(o.id ?? "")) ? String(o.id) : ratioId(label, ids);
    if (ids.has(id)) id = ratioId(label, ids);
    if (insp.ids.includes(id)) { errors.push(`${label} : la formule ne peut pas utiliser le ratio lui-même.`); continue; }
    ids.add(id);
    const unit = RATIO_UNITS.some((u) => u.value === o.unit) ? String(o.unit) : "";
    const note = String(o.note ?? "").trim().slice(0, 240);
    out.push({ id, label, formula: String(o.formula).trim(), ...(unit ? { unit } : {}), ...(note ? { note } : {}) });
  }
  return { ratios: out, errors };
}

/** Le catalogue de l'activité, augmenté des ratios du dossier (dérivés, dans leur propre section). */
export function withCustomRatios(cat: Catalog | null, raw: unknown): Catalog | null {
  if (!cat) return cat;
  const { ratios } = sanitizeRatios(raw);
  if (!ratios.length) return cat;
  const taken = new Set(cat.lines.map((l) => l.id));
  const lines: CatalogLine[] = ratios.filter((r) => !taken.has(r.id)).map((r) => ({
    id: r.id, label: r.label, section: CUSTOM_SECTION.key, formula: r.formula,
    ...(r.unit ? { unit: r.unit } : {}), ...(r.note ? { note: r.note } : {}),
  }));
  if (!lines.length) return cat;
  const sections = cat.sections.some((s) => s.key === CUSTOM_SECTION.key) ? cat.sections : [...cat.sections, CUSTOM_SECTION];
  return { ...cat, sections, lines: [...cat.lines, ...lines] };
}
