// Insère une nouvelle version "courante" dans une table versionnée
// (contexts / standardized_data / dashboards), en basculant l'ancienne is_current=false
// et en incrémentant le numéro de version, pour une clé logique donnée.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

type KeyCols = Record<string, string | null>;

function applyKey<T>(query: T, key: KeyCols): T {
  let q = query as unknown as {
    eq: (k: string, v: unknown) => unknown;
    is: (k: string, v: null) => unknown;
  };
  for (const [k, v] of Object.entries(key)) {
    q = (v === null ? q.is(k, null) : q.eq(k, v)) as typeof q;
  }
  return q as unknown as T;
}

export async function insertVersion(
  admin: SupabaseClient,
  table: string,
  key: KeyCols,
  row: Record<string, unknown>,
  opts?: {
    // Garde-fou anti-régression : si la nouvelle version est PLUS PAUVRE que la courante,
    // on l'enregistre quand même (traçabilité) mais SANS la rendre courante — l'ancienne reste en place.
    demoteIfPoorer?: (candidate: Record<string, unknown>, current: Record<string, unknown>) => boolean;
  },
): Promise<Record<string, unknown> & { _demoted?: boolean }> {
  // 0) éventuel garde-fou : on lit la version courante et on compare la richesse.
  let demote = false;
  if (opts?.demoteIfPoorer) {
    const { data: cur } = await applyKey(
      admin.from(table).select("*").eq("is_current", true).limit(1),
      key,
    ).maybeSingle();
    if (cur) demote = opts.demoteIfPoorer(row, cur as Record<string, unknown>);
  }

  // 1) l'ancienne version courante ne l'est plus — SAUF si la nouvelle est démote (plus pauvre).
  if (!demote) await applyKey(admin.from(table).update({ is_current: false }), key).eq("is_current", true);

  // 2) prochaine version
  const { data: last } = await applyKey(
    admin.from(table).select("version").order("version", { ascending: false }).limit(1),
    key,
  ).maybeSingle();
  const version = ((last as { version?: number } | null)?.version ?? 0) + 1;

  // 3) insertion (courante seulement si non démote)
  const { data, error } = await admin
    .from(table)
    .insert({ ...row, ...key, version, is_current: !demote })
    .select()
    .single();
  if (error) throw error;
  return { ...(data as Record<string, unknown>), _demoted: demote };
}

// Richesse d'une ligne standardized_data : « plus pauvre » = perd des breakdowns (même période/docs
// → régression) ou perd toutes ses sections. Sert de garde-fou anti-écrasement.
export function poorerStandardized(cand: Record<string, unknown>, cur: Record<string, unknown>): boolean {
  const nb = (r: Record<string, unknown>) => Object.keys(((r?.data as { breakdowns?: object })?.breakdowns) ?? {}).length;
  const ns = (r: Record<string, unknown>) => (((r?.data as { sections?: unknown[] })?.sections) ?? []).length;
  if (nb(cand) < nb(cur)) return true;                 // perd des breakdowns
  if (nb(cur) > 0 && nb(cand) === 0) return true;      // en avait, plus aucun
  if (ns(cur) > 0 && ns(cand) === 0) return true;      // perd toutes les sections
  return false;
}

// ---- Éditions d'un dashboard (chat conseiller, 3 points manuels) -------------------------------
// Une version créée par une ÉDITION n'hérite jamais d'un statut déjà validé : ce qui était « valide »,
// « supervision » ou « publie » repasse en « revue ». Sinon la modification (texte IA compris) serait en
// ligne côté client sans nouvelle validation. Avant validation, le statut est conservé.
// La version publiée avant l'édition reste celle que voit le client (voir publishedReport.ts).
export const VALIDATED_STATUSES = ["valide", "supervision", "publie"] as const;
export const EDIT_REVIEW_STATUS = "revue";

export function statusAfterEdit(current: string | null | undefined): { status: string; revalidate: boolean } {
  const cur = current && current.trim() ? current : "draft_ia";
  return (VALIDATED_STATUSES as readonly string[]).includes(cur)
    ? { status: EDIT_REVIEW_STATUS, revalidate: true }
    : { status: cur, revalidate: false };
}

/** Phrase ajoutée au résumé renvoyé au conseiller quand l'édition a fait reculer le statut. */
export function revalidationNotice(previous: string | null | undefined, revalidate: boolean): string {
  if (!revalidate) return "";
  return previous === "publie"
    ? " Le rapport repasse en revue : le client garde la version publiée jusqu'ici, la nouvelle est à revalider et à republier."
    : " Le rapport repasse en revue : il est à revalider.";
}

export interface EditableDashboard { id: string; client_id: string; period: string; standardized_data_id?: string | null; status?: string | null }

/** Nouvelle version d'un dashboard issue d'une édition : statut recalculé, historique de statut tracé. */
export async function saveEditedDashboard(
  admin: SupabaseClient,
  dash: EditableDashboard,
  patch: { html: string; data_json: Record<string, unknown> },
  userId: string,
  note: string,
): Promise<{ saved: Record<string, unknown> & { id: string }; status: string; revalidate: boolean; notice: string }> {
  const { status, revalidate } = statusAfterEdit(dash.status);
  const saved = await insertVersion(admin, "dashboards", { client_id: dash.client_id, period: dash.period }, {
    standardized_data_id: dash.standardized_data_id ?? null, html: patch.html, data_json: patch.data_json, status, created_by: userId,
  }) as Record<string, unknown> & { id: string };
  const { error } = await admin.from("dashboard_status_history").insert({
    dashboard_id: saved.id, from_status: dash.status ?? null, to_status: status, changed_by: userId,
    note: revalidate ? `${note} — repasse en revue (était « ${dash.status} »)` : note,
  });
  if (error) console.warn("dashboard_status_history :", error.message);
  return { saved, status, revalidate, notice: revalidationNotice(dash.status, revalidate) };
}
