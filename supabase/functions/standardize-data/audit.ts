// USAGE « AUDIT » (Contrôle qualité › Audit approfondi) : ce que l'équipe note pour le mois : seuil de signification,
// revue de chaque poste, explication des ratios hors repère et des écarts, avis. Une ligne par décision dans
// month_decisions, avec la valeur jugée (decisions.ts) ; une valeur null retire la note. Rien n'est relu : l'audit ne
// change aucun chiffre et ne bloque pas l'envoi. Placé avant la lecture des fichiers : il n'en a pas besoin.

import { json } from "../_shared/cors.ts";
import { parsePct } from "../_shared/materiality.ts";
import { mergeCostParam } from "../_shared/connectorWrites.ts";
import { MONTH_TARGET, loadDecisions, num, recordDecisions, reviewFrom, rowOf, type MonthDecision } from "../_shared/decisions.ts";
import type { Dossier, StdRequest } from "./request.ts";

export async function auditMode(r: StdRequest, d: Dossier): Promise<Response> {
  const { admin, user, body, client_id, period } = r;
  const { author, currentMonth } = d;
  const patch = (body.patch ?? {}) as Record<string, unknown>;
  const base = { period, author_id: user.id, author_name: await author(), origin: "ecran" as const };
  const txt = (x: unknown) => String(x ?? "").trim().slice(0, 1000);
  const key = (x: string) => /^[a-z0-9_]{1,64}$/.test(x);
  const rows: Omit<MonthDecision, "client_id">[] = [];
  // Seuil de signification : un seul par dossier (C29, choix n° 5 du 8 déc. 2026), en % du CA, rangé dans
  // cost_params.materiality sans réécrire le reste des paramètres (merge_cost_param). null : retour au 1 % par défaut.
  let materiality: Record<string, unknown> | undefined;
  if ("materiality_pct" in patch) {
    const pct = patch.materiality_pct == null ? null : parsePct(patch.materiality_pct);
    if (patch.materiality_pct != null && pct == null) return json({ error: "seuil de signification : un pourcentage du CA entre 0,1 et 5" }, 400);
    materiality = await mergeCostParam(admin, client_id, "materiality", { pct, by: base.author_name, at: new Date().toISOString() });
  }
  let sdNow: unknown;
  for (const part of ["posts", "analytics", "checks"] as const) {
    const p = patch[part];
    if (!p || typeof p !== "object") continue;
    const scope = part === "posts" ? "post" as const : part === "analytics" ? "analytic" as const : "check" as const;
    for (const [id, val] of Object.entries(p as Record<string, unknown>)) {
      if (!key(id)) continue;
      if (val == null) { rows.push({ ...base, scope, target: id, kind: "retrait" }); continue; }
      const o = val as Record<string, unknown>;
      if (part === "posts") {
        if (o.status !== "ok" && o.status !== "reserve") return json({ error: "revue de poste : statut ok ou reserve" }, 400);
        if (num(o.value) == null && sdNow === undefined) sdNow = await currentMonth();
        rows.push({ ...base, scope, target: id, kind: o.status === "ok" ? "chiffre_justifie" : "reserve", status: o.status,
          value: num(o.value) ?? num(rowOf(sdNow, id)?.value), note: txt(o.note) || null });
      } else if (!txt(o.note)) rows.push({ ...base, scope, target: id, kind: "retrait" });
      else rows.push({ ...base, scope, target: id, kind: part === "analytics" ? "ratio_explique" : "ecart_explique", value: num(o.value), note: txt(o.note) });
    }
  }
  if ("conclusion" in patch) {
    const c = patch.conclusion as Record<string, unknown> | null;
    if (!c) rows.push({ ...base, scope: "conclusion", target: MONTH_TARGET, kind: "retrait" });
    else {
      if (!["sans_reserve", "avec_reserves", "defavorable", "impossible"].includes(String(c.opinion))) return json({ error: "avis inconnu" }, 400);
      rows.push({ ...base, scope: "conclusion", target: MONTH_TARGET, kind: "avis", status: String(c.opinion), note: txt(c.note) || null });
    }
  }
  await recordDecisions(admin, client_id, rows);
  const review = reviewFrom(await loadDecisions(admin, client_id, [period]), period);
  return json({ ok: true, review: review ?? {}, recorded: rows.length, ...(materiality ? { materiality } : {}) });
}
