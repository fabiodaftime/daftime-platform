// USAGE « RATIOS » (onglet Personnalisation) : les ratios propres au dossier, rangés dans la fiche de contexte (une
// version). Ils sont calculés à la prochaine lecture et à chaque génération du rapport, sans revalider le mois.

import { json } from "../_shared/cors.ts";
import { writeContext } from "../_shared/contextWrite.ts";
import { sanitizeRatios } from "../_shared/customRatios.ts";
import type { StdRequest } from "./request.ts";

export async function ratiosMode(r: StdRequest): Promise<Response> {
  const { admin, user, body, client_id } = r;
  const { ratios, errors } = sanitizeRatios(body.ratios);
  if (errors.length) return json({ error: errors.join(" · ") }, 400);
  await writeContext(admin, client_id, () => [{ path: ["custom_ratios"], value: ratios }], { createdBy: user.id });
  return json({ ok: true, ratios });
}
