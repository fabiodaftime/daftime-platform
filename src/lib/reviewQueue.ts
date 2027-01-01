// Données › Vérifier : ce que l'équipe vient de décider s'affiche tout de suite, avant que le serveur ait relu le mois.
// Les décisions attendent dans une file : elles partent ensemble, en un seul envoi suivi d'une seule relecture du mois
// (avant, chaque clic relisait le mois et bloquait l'écran). Ici, seulement les règles, sans réseau ni écran.
import { isDecided } from '../../supabase/functions/_shared/dataGuide';

export interface QueuedDecision {
  /** Poste tranché. value null : retour au choix automatique du moteur. */
  id: string; value: number | null; source: string;
  /** Mois et mois des pièces au moment du geste : la décision part pour ce mois-là, même si l'écran a changé de mois. */
  period: string; filesPeriod: string;
  at: string; by?: string;
  /** Déjà reçue par le serveur : il ne reste qu'à relire le mois (on ne la renvoie pas). */
  sent?: boolean;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRow = Record<string, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyData = { sections?: { rows?: AnyRow[] }[] } & Record<string, any>;

export const decisionKey = (d: Pick<QueuedDecision, 'id' | 'at'>) => `${d.id}|${d.at}`;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** Même tolérance que le moteur pour « l'estimation donne toujours le même montant ». */
const same = (a: number | null, b: number | null) => a != null && b != null && Math.abs(a - b) <= Math.max(0.005, Math.abs(b) * 1e-6);

const rowsOf = (data: AnyData | null | undefined): AnyRow[] => (data?.sections ?? []).flatMap((s) => s.rows ?? []);
export const rowById = (data: AnyData | null | undefined, id: string): AnyRow | null => rowsOf(data).find((r) => r.id === id) ?? null;

/** Ajoute une décision à la file. Une décision pas encore envoyée sur le même poste est remplacée ; un retour au choix
 *  automatique sur un poste que le serveur ne connaît pas comme tranché annule simplement ce qui attendait. */
export function enqueueDecision(queue: QueuedDecision[], d: QueuedDecision, saved: AnyRow | null): QueuedDecision[] {
  const waiting = queue.filter((q) => !(q.id === d.id && !q.sent));
  const inFlight = queue.some((q) => q.id === d.id && q.sent);
  if (d.value == null && !inFlight && !(saved && isDecided(saved))) return waiting;
  return [...waiting, d];
}

/** Une ligne telle qu'elle sera après la décision, pour l'afficher sans attendre la relecture. */
export function rowAfterDecision(row: AnyRow, d: Pick<QueuedDecision, 'value' | 'source' | 'at' | 'by'>): AnyRow {
  const { decision_stale: _stale, estimate_confirmed: _ok, ...base } = row;
  const current = num(row.value);
  if (d.value == null) {
    // Retour au choix automatique : la valeur que le moteur retenait seul, si elle est connue ; la fiabilité revient avec la relecture.
    const { confidence: _c, source: _s, ...rest } = base;
    return { ...rest, value: num(row.auto) ?? row.value };
  }
  // Estimation confirmée : elle reste une estimation (avec sa fourchette), elle n'est plus à vérifier.
  if (row.confidence === 'estimated' && same(d.value, current)) {
    return { ...base, estimate_confirmed: { ...(d.by ? { by: d.by } : {}), at: d.at } };
  }
  const auto = isDecided(row) ? row.auto : current;
  return { ...base, value: d.value, confidence: 'manual', source: `correction du conseiller : ${d.source || 'choix du conseiller'}`,
    ...(typeof auto === 'number' ? { auto } : {}) };
}

/** Les chiffres du mois avec les décisions de la file déjà appliquées (dans l'ordre : la plus récente l'emporte). */
export function withDecisions<T extends AnyData>(data: T, queue: QueuedDecision[], period: string): T {
  const mine = queue.filter((d) => d.period === period);
  if (!mine.length || !Array.isArray(data?.sections)) return data;
  const byId = new Map<string, QueuedDecision[]>();
  for (const d of mine) byId.set(d.id, [...(byId.get(d.id) ?? []), d]);
  return { ...data, sections: data.sections!.map((s) => ({ ...s,
    rows: (s.rows ?? []).map((r) => (byId.has(r.id) ? byId.get(r.id)!.reduce((row, d) => rowAfterDecision(row, d), r) : r)) })) };
}

export interface Draft { id: string; label: string; value: number | null; from: number | null }
/** Valeurs tapées dans le tableau et pas encore enregistrées : postes saisis dont la valeur diffère de la version en base. */
export function draftsOf(edit: AnyData | null | undefined, saved: AnyData | null | undefined): Draft[] {
  const savedById = new Map(rowsOf(saved).map((r) => [r.id as string, num(r.value)]));
  const out: Draft[] = [];
  for (const r of rowsOf(edit)) {
    if (r.derived || !savedById.has(r.id)) continue;
    const v = num(r.value), from = savedById.get(r.id) ?? null;
    if (v !== from) out.push({ id: r.id, label: r.label, value: v, from });
  }
  return out;
}

/** Une valeur tapée dans une case : la ligne prend la valeur et devient « manuelle ». */
export function withInput<T extends AnyData>(data: T, id: string, value: number | null): T {
  return { ...data, sections: (data?.sections ?? []).map((s) => ({ ...s,
    rows: (s.rows ?? []).map((r) => (r.id === id ? { ...r, value, confidence: 'manual', source: 'saisie manuelle' } : r)) })) };
}

/** Remet une ligne comme elle est en base (correction annulée, ou partie à l'enregistrement). */
export function withSavedRow<T extends AnyData>(data: T, saved: AnyData | null | undefined, id: string): T {
  const back = rowById(saved, id);
  if (!back) return data;
  return { ...data, sections: (data?.sections ?? []).map((s) => ({ ...s, rows: (s.rows ?? []).map((r) => (r.id === id ? back : r)) })) };
}

/** Les chiffres qui viennent d'être relus, avec les valeurs encore en cours de saisie reposées dessus : une relecture
 *  du mois ne fait pas perdre ce que l'équipe était en train de taper. */
export function carryDrafts<T extends AnyData>(fresh: T, drafts: Draft[]): T {
  const known = new Set(rowsOf(fresh).filter((r) => !r.derived).map((r) => r.id as string));
  return drafts.filter((d) => known.has(d.id)).reduce((data, d) => withInput(data, d.id, d.value), fresh);
}
