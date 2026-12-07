// DÉCISIONS DU MOIS — table month_decisions (audit de production du 7 déc. 2026, P2, C24 et C26).
// Une ligne par décision, jamais réécrite : « trancher » un chiffre, revue d'un poste (« chiffre justifié » ou réserve),
// écart d'un recoupement expliqué, ratio hors repère expliqué, seuil de signification, avis sur le mois. La plus
// récente pour (mois, portée, cible) fait foi ; une ligne « retrait » l'annule.
// Chaque décision garde la valeur qu'elle jugeait : si le chiffre change ensuite (nouvelle pièce, relecture), la
// décision redevient « à revoir » et ne lève plus la marque de fragilité.
// Module PUR pour l'essentiel (cockpit, moteur, tests) ; les deux accès base prennent un client Supabase quelconque.

import type { AuditReview, Opinion } from "./audit.ts";

export type DecisionScope = "value" | "post" | "check" | "analytic" | "materiality" | "conclusion";
export type DecisionKind = "trancher" | "chiffre_justifie" | "reserve" | "ecart_explique" | "ratio_explique" | "seuil" | "avis" | "retrait";
export const MONTH_TARGET = "_mois";

export interface MonthDecision {
  id?: string; seq?: number; client_id?: string;
  /** « AAAA-MM-01 ». */
  period: string;
  scope: DecisionScope; target: string; kind: DecisionKind;
  /** Valeur jugée. */
  value?: number | string | null;
  /** Trancher : la valeur que le moteur retenait seul au moment de la décision. */
  seen_value?: number | string | null;
  status?: string | null; note?: string | null;
  author_id?: string | null; author_name?: string | null;
  origin?: "ecran" | "assistant" | "reprise";
  created_at?: string;
}

/** Nombre (la base renvoie les numeric en chaîne). */
export const num = (v: unknown): number | null => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && isFinite(n) ? n : null;
};
/** Même chiffre, aux arrondis près. */
export const sameFigure = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.005, Math.abs(b) * 1e-6);
/** La valeur jugée tient-elle encore face au chiffre d'aujourd'hui ? Sans valeur jugée (décisions reprises d'avant le
 *  8 déc. 2026, ou note sans chiffre), la décision reste valable comme avant. Un chiffre jugé qui a disparu ne l'est plus. */
export function stillJudged(judged: unknown, now: unknown): boolean {
  const j = num(judged);
  if (j == null) return true;
  const n = num(now);
  return n != null && sameFigure(j, n);
}
export const monthOf = (period: string) => `${String(period).slice(0, 7)}-01`;

/** Les décisions en vigueur : la plus récente par (mois, portée, cible), retraits ôtés. */
export function currentDecisions(rows: MonthDecision[]): MonthDecision[] {
  const last = new Map<string, MonthDecision>();
  const order = (d: MonthDecision) => (typeof d.seq === "number" ? d.seq : Date.parse(d.created_at ?? "") || 0);
  for (const d of rows) {
    const k = `${monthOf(d.period)}|${d.scope}|${d.target}`;
    const cur = last.get(k);
    if (!cur || order(d) >= order(cur)) last.set(k, d);
  }
  return [...last.values()].filter((d) => d.kind !== "retrait");
}

/** Chiffres tranchés, au format que le moteur applique (completeMerged) : { mois: { poste: { value, source, … } } }. */
export type Override = { value: number; source: string; by?: string; at?: string; seen?: number | null };
export function overridesFrom(decisions: MonthDecision[]): Record<string, Record<string, Override>> {
  const out: Record<string, Record<string, Override>> = {};
  for (const d of currentDecisions(decisions)) {
    const v = num(d.value);
    if (d.scope !== "value" || v == null) continue;
    (out[monthOf(d.period)] ??= {})[d.target] = { value: v, source: d.note || "choix du conseiller",
      ...(d.author_name ? { by: d.author_name } : {}), ...(d.created_at ? { at: d.created_at } : {}), seen: num(d.seen_value) };
  }
  return out;
}

/** Notes d'audit d'un mois, au format que lisent l'audit approfondi, le Contrôle qualité et le rapport. Chaque note
 *  porte la valeur qu'elle jugeait (`value`) : la validité se juge au moment de lire, face au chiffre du moment. */
export function reviewFrom(decisions: MonthDecision[], period: string): AuditReview | null {
  const p = monthOf(period);
  const out: AuditReview = {};
  for (const d of currentDecisions(decisions)) {
    if (monthOf(d.period) !== p) continue;
    const stamp = { ...(d.author_name ? { by: d.author_name } : {}), ...(d.created_at ? { at: d.created_at } : {}) };
    const value = num(d.value);
    const judged = value != null ? { value } : {};
    if (d.scope === "post" && (d.status === "ok" || d.status === "reserve"))
      (out.posts ??= {})[d.target] = { status: d.status, ...(d.note ? { note: d.note } : {}), ...judged, ...stamp };
    else if (d.scope === "analytic" && d.note) (out.analytics ??= {})[d.target] = { note: d.note, ...judged, ...stamp };
    else if (d.scope === "check" && d.note) (out.checks ??= {})[d.target] = { note: d.note, ...judged, ...stamp };
    // Seuil « du mois » (scope materiality) : remplacé le 8 déc. 2026 par le seuil unique du dossier (materiality.ts).
    else if (d.scope === "conclusion" && d.status) out.conclusion = { opinion: d.status as Opinion, ...(d.note ? { note: d.note } : {}), ...stamp };
  }
  return Object.keys(out).length ? out : null;
}

// --- Chiffre tranché devenu « à revoir » -------------------------------------------------------------------------
/** Ce qu'une relecture dit d'un chiffre tranché dont le moteur, seul, ne retient plus la même valeur qu'au moment de
 *  la décision (nouvelle pièce, pièce corrigée) : la décision s'applique toujours, mais le chiffre revient « à vérifier ». */
export interface StaleDecision { seen: number; now: number }
type SdRow = { id?: string; value?: unknown; auto?: unknown; confidence?: string; source?: string; decision_stale?: StaleDecision };

/** Marque, dans les chiffres du mois, les postes tranchés dont la valeur du moteur a changé depuis la décision. */
export function markStaleDecisions(data: unknown, overrides: Record<string, Override> | undefined): string[] {
  const d = (data ?? {}) as { sections?: { rows?: SdRow[] }[] };
  const marked: string[] = [];
  for (const s of d.sections ?? []) for (const r of s.rows ?? []) {
    if (!r?.id) continue;
    delete r.decision_stale;
    const o = overrides?.[r.id];
    const seen = num(o?.seen), now = num(r.auto);
    if (!o || seen == null || now == null || sameFigure(now, seen)) continue;
    r.decision_stale = { seen, now };
    marked.push(r.id);
  }
  return marked;
}

/** Valeur que le moteur retient seul pour un poste, telle que l'écran la montre (avant toute décision). */
export function engineValue(row: SdRow | undefined): number | null {
  if (!row) return null;
  const auto = num(row.auto);
  if (auto != null) return auto;
  const decided = row.confidence === "manual" && /^correction du conseiller/.test(String(row.source ?? ""));
  return decided ? null : num(row.value);
}
/** Le chiffre d'un poste dans les données du mois. */
export function rowOf(data: unknown, id: string): SdRow | undefined {
  for (const s of ((data ?? {}) as { sections?: { rows?: SdRow[] }[] }).sections ?? []) {
    const r = (s.rows ?? []).find((x) => x?.id === id);
    if (r) return r;
  }
  return undefined;
}

// --- Accès base -----------------------------------------------------------------------------------------------------
type Db = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Décisions en vigueur d'un dossier pour des mois donnés (« AAAA-MM-01 »). */
export async function loadDecisions(db: Db, client_id: string, periods: string[]): Promise<MonthDecision[]> {
  const { data, error } = await db.from("month_decisions_current").select("*").eq("client_id", client_id).in("period", [...new Set(periods.map(monthOf))]);
  if (error) throw new Error(`décisions du mois : ${error.message}`);
  return (data ?? []) as MonthDecision[];
}

/** Enregistre des décisions (une ligne chacune). */
export async function recordDecisions(db: Db, client_id: string, rows: Omit<MonthDecision, "client_id">[]): Promise<void> {
  if (!rows.length) return;
  const { error } = await db.from("month_decisions").insert(rows.map((r) => ({ ...r, client_id, period: monthOf(r.period) })));
  if (error) throw new Error(`décisions du mois : ${error.message}`);
}
