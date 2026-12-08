// USAGE « COMPARER À UN CAS » (cas de test réel, scripts/replay-reference.mjs) : l'essai à blanc du mois est comparé,
// chiffre par chiffre, à une version figée du même mois ; seule la liste des écarts est renvoyée. `ignore` : chiffres
// à ne pas comparer (écarts connus du cas de test).

import { json } from "../_shared/cors.ts";
import { diffSummary, referenceDiff } from "../_shared/referenceDiff.ts";
import { ENGINE_VERSION } from "./engine.ts";
import type { StdRequest } from "./request.ts";
import type { MonthRead } from "./readMonth.ts";
import { dryNotes, type DryRun } from "./simulate.ts";

export async function compareToCase(r: StdRequest, read: MonthRead, dry: DryRun): Promise<Response> {
  const { admin, body, client_id, period } = r;
  const { dataToSave, usage } = read;
  const { data: ref } = await admin.from("standardized_data").select("version, data, created_at")
    .eq("client_id", client_id).eq("period", period).eq("version", Number(body.compare_version)).maybeSingle();
  if (!ref) return json({ error: `version ${body.compare_version} introuvable pour ce mois` }, 404);
  const diff = referenceDiff(ref.data, dataToSave, Array.isArray(body.ignore) ? body.ignore.slice(0, 200) : null);
  return json({ ok: true, dry_run: true, usage, ...dryNotes(dry), compare: { version: ref.version, saved_at: ref.created_at,
    engine_ref: (ref.data as { meta?: { engine?: string } } | null)?.meta?.engine ?? null, engine_now: ENGINE_VERSION, summary: diffSummary(diff), ...diff } });
}
