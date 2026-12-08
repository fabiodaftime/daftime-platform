// USAGE « TRANCHER » (Données › Vérifier : choix entre les valeurs des pièces, confirmation, ou « Enregistrer mes corrections ») : le conseiller fixe la
// valeur d'un ou plusieurs postes pour ce mois, ou revient au choix automatique (value absente). Une ligne par poste
// dans month_decisions (auteur, date, valeur) ; le front relance ensuite la standardisation, qui garde contrôles,
// traces et origines.

import { json } from "../_shared/cors.ts";
import { inputLines } from "../_shared/templates.ts";
import { engineValue, recordDecisions, rowOf, type MonthDecision } from "../_shared/decisions.ts";
import type { Dossier, MonthFiles, StdRequest } from "./request.ts";

export async function decideMode(r: StdRequest, d: Dossier, m: MonthFiles): Promise<Response> {
  const { admin, user, body, client_id, period } = r;
  const { author, currentMonth } = d;
  const { tpl } = m;
  const raw: { id?: unknown; value?: unknown; source?: unknown }[] = Array.isArray(body.decisions)
    ? body.decisions.slice(0, 200) : [{ id: body.id, value: body.value, source: body.source }];
  const known = new Set(tpl ? inputLines(tpl).map((l) => l.id) : []);
  const bad = raw.map((d) => String(d.id ?? "")).filter((lid) => !known.has(lid));
  if (!raw.length || bad.length) return json({ error: `poste inconnu : ${bad.join(", ") || "aucun"}` }, 400);
  // Une ligne par décision (month_decisions), avec la valeur retenue et celle que le moteur retenait seul à cet instant :
  // si une nouvelle pièce change cette dernière, le chiffre revient « à vérifier ». Sans valeur : retour au choix automatique.
  const base = { period, author_id: user.id, author_name: await author(), origin: "ecran" as const };
  const sdNow = await currentMonth();
  const rows: Omit<MonthDecision, "client_id">[] = raw.map((d) => {
    const lineId = String(d.id);
    return typeof d.value === "number" && isFinite(d.value)
      ? { ...base, scope: "value" as const, target: lineId, kind: "trancher" as const, value: d.value,
          seen_value: engineValue(rowOf(sdNow, lineId)), note: String(d.source ?? "choix du conseiller").slice(0, 240) }
      : { ...base, scope: "value" as const, target: lineId, kind: "retrait" as const };
  });
  await recordDecisions(admin, client_id, rows);
  const first = rows[0];
  return json({ ok: true, decided: first.target, value: first.kind === "trancher" ? first.value : null, count: rows.length });
}
