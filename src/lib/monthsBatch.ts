// Lecture et validation de PLUSIEURS MOIS d'un coup (pièces annuelles déposées une seule fois) — règles pures.
// Même porte de confiance que la validation d'un mois : un point bloquant interdit de valider, un contrôle en écart
// demande une confirmation. Ici la confirmation est demandée une fois, avec le détail mois par mois.

export interface MonthVersion {
  id: string; period: string; version: number;
  meta?: { validated?: boolean; validated_by_name?: string; validation?: { ok?: boolean; blocking?: string[] } } | null;
  controls?: { label: string; status: string }[] | null;
}
export type MonthState = 'non_lu' | 'bloque' | 'a_valider' | 'valide';
export interface MonthLine {
  period: string; state: MonthState; id: string | null;
  blocking: string[];   // points qui interdisent la validation
  gaps: string[];       // contrôles en écart (à expliquer ou corriger)
  validatedBy: string;
}

const same = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7);

/** Une ligne par mois couvert, dans l'ordre, avec ce qui reste à faire. */
export function monthLines(months: string[], versions: MonthVersion[]): MonthLine[] {
  return months.map((period) => {
    const v = versions.find((x) => same(x.period, period));
    if (!v) return { period, state: 'non_lu', id: null, blocking: [], gaps: [], validatedBy: '' };
    const blocking = v.meta?.validation?.ok === false ? (v.meta.validation.blocking ?? []) : [];
    const gaps = (v.controls ?? []).filter((c) => c.status === 'ecart').map((c) => c.label);
    const state: MonthState = v.meta?.validated ? 'valide' : v.meta?.validation?.ok === false ? 'bloque' : 'a_valider';
    return { period, state, id: v.id, blocking, gaps, validatedBy: v.meta?.validated ? String(v.meta.validated_by_name ?? '') : '' };
  });
}

/** Mois qu'une validation groupée peut valider : lus, pas encore validés, sans point bloquant. */
export const readyToValidate = (lines: MonthLine[]): MonthLine[] => lines.filter((l) => l.state === 'a_valider' && l.id);

export interface BatchCount { read: number; validated: number; blocked: number; ready: number; total: number }
export function batchCount(lines: MonthLine[]): BatchCount {
  return {
    total: lines.length,
    read: lines.filter((l) => l.state !== 'non_lu').length,
    validated: lines.filter((l) => l.state === 'valide').length,
    blocked: lines.filter((l) => l.state === 'bloque').length,
    ready: readyToValidate(lines).length,
  };
}
