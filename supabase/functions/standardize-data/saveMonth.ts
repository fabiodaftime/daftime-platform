// USAGE « LIRE LE MOIS », dernière étape : la lecture devient une nouvelle version du mois (insertVersion). Une version
// plus pauvre qu'une version du même moteur est gardée mais pas appliquée (garde-fou anti-régression).

import { json } from "../_shared/cors.ts";
import { insertVersion, poorerStandardized } from "../_shared/versioning.ts";
import { ENGINE_VERSION } from "./engine.ts";
import type { Dossier, StdRequest } from "./request.ts";
import type { MonthRead } from "./readMonth.ts";

export async function saveMonth(r: StdRequest, d: Dossier, read: MonthRead): Promise<Response> {
  const { admin, user, client_id, period } = r;
  const { client } = d;
  const { dataToSave, missing, usage } = read;
  const saved = await insertVersion(admin, "standardized_data", { client_id, period }, {
    activity_type_id: client.activity_type_id,
    data: dataToSave ?? {},
    missing_items: missing ?? [],
    source: "ai",
    created_by: user.id,
  }, {
    // Garde-fou anti-régression seulement À MOTEUR ÉGAL : une version d'un moteur plus récent n'est pas
    // une régression (répartitions erronées supprimées, nouvelles sources) → toujours appliquée.
    demoteIfPoorer: (cand, cur) => ((cur.data as { meta?: { engine?: string } })?.meta?.engine === ENGINE_VERSION) && poorerStandardized(cand, cur),
  });

  const demoted = (saved as { _demoted?: boolean })._demoted === true;
  return json({ ok: true, partial: false, standardized_data: saved, usage, demoted,
    ...(demoted ? { warning: "Version enregistrée mais NON appliquée : elle est plus pauvre (moins de breakdowns) que la version courante. L'ancienne, plus riche, est conservée." } : {}) });
}
