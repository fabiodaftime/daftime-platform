// CAS DE TEST RÉEL — module PUR. Un mois validé d'un vrai dossier sert de référence : on rejoue sa lecture sans rien
// enregistrer (dry_run) et on compare, chiffre par chiffre, à la version figée. Une évolution du moteur qui ne doit
// rien changer sort « identique » ; sinon l'écart est listé, à lire comme voulu ou comme une régression.

import { PROOF_LABELS, proofOf, type Row } from "./audit.ts";

type Sd = { sections?: { rows?: Row[] }[]; controls?: { id?: string; label?: string; status?: string }[]; reliability?: { score?: number } };

export interface FigureDiff { id: string; label: string; before: number | string | null; after: number | string | null }
export interface ReferenceDiff {
  /** Chiffres de la version de référence. */
  figures: number;
  /** Chiffres retrouvés à l'identique (valeur). */
  same: number;
  changed: FigureDiff[];
  /** Dans la référence, absents (ou vides) de la relecture. */
  removed: FigureDiff[];
  /** Nouveaux dans la relecture. */
  added: FigureDiff[];
  /** Même valeur, niveau de preuve différent (recoupé, une pièce, estimé…). */
  proof: { id: string; label: string; before: string; after: string }[];
  /** Contrôles dont le statut a changé (« absent » quand le contrôle n'existe pas d'un côté). */
  controls: { id: string; label: string; before: string; after: string }[];
  /** Indice de fiabilité du mois. */
  score: { before: number | null; after: number | null };
  /** Chiffres écartés de la comparaison : écarts connus, notés avec le cas de test. */
  ignored: string[];
  identical: boolean;
}

const rowsOf = (d: Sd | null | undefined): Row[] => (d?.sections ?? []).flatMap((s) => s.rows ?? []).filter((r) => r && r.id);
const val = (r: Row | undefined): number | string | null => (r == null || r.value == null || r.value === "" ? null : r.value);
/** Deux valeurs égales : au centime près pour un montant (et à un millionième près pour les grands nombres). */
export function sameValue(a: number | string | null, b: number | string | null): boolean {
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= Math.max(0.01, Math.abs(a) * 1e-6);
  return a === b;
}

/** Écarts entre la version de référence d'un mois et sa relecture. `ignore` : chiffres à ne pas comparer (écarts connus). */
export function referenceDiff(reference: unknown, replay: unknown, ignore?: string[] | null): ReferenceDiff {
  const ref = (reference ?? {}) as Sd, now = (replay ?? {}) as Sd;
  const skip = new Set((ignore ?? []).filter((x) => typeof x === "string"));
  const refRows = rowsOf(ref).filter((r) => !skip.has(r.id)), nowBy = new Map(rowsOf(now).filter((r) => !skip.has(r.id)).map((r) => [r.id, r]));
  const refIds = new Set(refRows.map((r) => r.id));
  const changed: FigureDiff[] = [], removed: FigureDiff[] = [], proof: ReferenceDiff["proof"] = [];
  let same = 0, figures = 0;
  for (const r of refRows) {
    const before = val(r); if (before == null) continue;
    figures++;
    const n = nowBy.get(r.id), after = val(n);
    const label = r.label ?? r.id;
    if (after == null) { removed.push({ id: r.id, label, before, after: null }); continue; }
    if (!sameValue(before, after)) { changed.push({ id: r.id, label, before, after }); continue; }
    same++;
    if (!r.derived) { const pb = proofOf(r), pa = proofOf(n); if (pb !== pa) proof.push({ id: r.id, label, before: PROOF_LABELS[pb], after: PROOF_LABELS[pa] }); }
  }
  const added: FigureDiff[] = [...nowBy.values()]
    .filter((r) => val(r) != null && (!refIds.has(r.id) || val(refRows.find((x) => x.id === r.id)) == null))
    .map((r) => ({ id: r.id, label: r.label ?? r.id, before: null, after: val(r) }));
  const cRef = new Map((ref.controls ?? []).filter((c) => c.id).map((c) => [c.id!, c])), cNow = new Map((now.controls ?? []).filter((c) => c.id).map((c) => [c.id!, c]));
  const controls: ReferenceDiff["controls"] = [...new Set([...cRef.keys(), ...cNow.keys()])]
    .map((id) => ({ id, label: cNow.get(id)?.label ?? cRef.get(id)?.label ?? id, before: cRef.get(id)?.status ?? "absent", after: cNow.get(id)?.status ?? "absent" }))
    .filter((c) => c.before !== c.after);
  const num = (x: unknown): number | null => (typeof x === "number" && isFinite(x) ? x : null);
  const score = { before: num(ref.reliability?.score), after: num(now.reliability?.score) };
  return { figures, same, changed, removed, added, proof, controls, score, ignored: [...skip],
    identical: !changed.length && !removed.length && !added.length && !proof.length && !controls.length && score.before === score.after };
}

/** Résumé en une ligne, pour un journal ou un terminal. */
export function diffSummary(d: ReferenceDiff): string {
  const known = d.ignored.length ? ` (${d.ignored.length} écart(s) connu(s) non comparé(s))` : "";
  if (d.identical) return `identique : ${d.same} chiffres sur ${d.figures}, contrôles et indice de fiabilité inchangés${known}`;
  const parts = [
    `${d.same} chiffres identiques sur ${d.figures}`,
    d.changed.length ? `${d.changed.length} modifié(s)` : "",
    d.removed.length ? `${d.removed.length} disparu(s)` : "",
    d.added.length ? `${d.added.length} nouveau(x)` : "",
    d.proof.length ? `${d.proof.length} niveau(x) de preuve changé(s)` : "",
    d.controls.length ? `${d.controls.length} contrôle(s) changé(s)` : "",
    d.score.before !== d.score.after ? `indice de fiabilité ${d.score.before ?? "?"} → ${d.score.after ?? "?"}` : "",
  ].filter(Boolean);
  return `écarts : ${parts.join(", ")}${known}`;
}
