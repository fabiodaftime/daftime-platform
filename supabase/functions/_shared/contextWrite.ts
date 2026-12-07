// FICHE DE CONTEXTE : chaque écriture ne réécrit que sa clé (audit de production du 7 déc. 2026, P2, C24).
// L'écrivain dit ce qu'il change (chemin → valeur, suppression, ajout à une liste) à partir de la fiche relue juste
// avant ; la base (fonction context_write) relit la fiche dans la transaction, applique seulement ces opérations et crée
// la version suivante. Si une autre écriture est passée entre la relecture et l'écriture, la base refuse (PT409) :
// on relit et on recalcule (cinq essais). Deux écritures proches ne s'effacent donc plus.

import { STALE_VERSION_CODE, StaleVersionError } from "./versioning.ts";

export type Ctx = Record<string, unknown>;
export type ContextOp =
  | { path: string[]; value: unknown }
  | { path: string[]; delete: true }
  /** Ajout à une liste : drop retire d'abord les éléments qui contiennent cet objet ; keep garde les N derniers. */
  | { path: string[]; append: unknown; drop?: Record<string, unknown>; keep?: number };

/** Une clé de premier niveau → sa nouvelle valeur. */
export const setKeys = (values: Ctx): ContextOp[] => Object.entries(values).map(([k, v]) => ({ path: [k], value: v ?? null }));

/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = { from: (t: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };
/* eslint-enable @typescript-eslint/no-explicit-any */
type RpcResult = { data: unknown; error: { message: string; code?: string; details?: string | null } | null };

const MAX_TRIES = 5;

/** Écrit dans la fiche de contexte d'un dossier. `build` reçoit la fiche courante, relue juste avant, et rend les
 *  opérations à appliquer (aucune : rien n'est écrit). Rend la version enregistrée (ou la courante si rien n'a changé). */
export async function writeContext(
  db: Db,
  client_id: string,
  build: (fresh: Ctx) => ContextOp[] | null | undefined,
  opts: { createdBy?: string | null; sourceFileId?: string | null } = {},
): Promise<Ctx | null> {
  for (let attempt = 1; ; attempt++) {
    const { data: cur, error: readErr } = await db.from("contexts").select("id, data").eq("client_id", client_id).eq("is_current", true).maybeSingle();
    if (readErr) throw new Error(`fiche de contexte illisible : ${readErr.message}`);
    const fresh = ((cur as { data?: unknown } | null)?.data ?? {}) as Ctx;
    const ops = build(typeof fresh === "object" && fresh && !Array.isArray(fresh) ? fresh : {});
    if (!ops?.length) return null;
    const { data, error } = (await db.rpc("context_write", {
      _client_id: client_id, _ops: ops, _created_by: opts.createdBy ?? null, _source_file_id: opts.sourceFileId ?? null,
      _expected_current: (cur as { id?: string } | null)?.id ?? null, _check_current: true,
    })) as RpcResult;
    if (!error) return (data ?? null) as Ctx | null;
    if (error.code === STALE_VERSION_CODE) {
      if (attempt < MAX_TRIES) continue;
      const d = error.details;
      throw new StaleVersionError(error.message, d && d !== "aucune" ? d : null);
    }
    throw new Error(`fiche de contexte : ${error.message}`);
  }
}
