// USAGE « CONSOLIDER LE MOIS D'UN GROUPE » : le dossier est un groupe (clients.is_group) ; son mois n'est pas lu dans
// des pièces, il est la somme des mois courants de ses dossiers membres (clients.parent_id), convertis dans sa devise.
// Calcul : _shared/consolidation.ts. Aucune IA, aucune pièce. La personne doit avoir accès à chaque dossier membre.

import { json } from "../_shared/cors.ts";
import { canAccessClient } from "../_shared/guard.ts";
import { insertVersion } from "../_shared/versioning.ts";
import { ratesForMonths } from "../_shared/fx.ts";
import { clientCurrency } from "../_shared/clientProfile.ts";
import { consolidate, type MemberMonth } from "../_shared/consolidation.ts";
import type { Catalog } from "../_shared/templates.ts";
import type { Dossier, Loose, StdRequest } from "./request.ts";

export const NO_MEMBERS = "Ce groupe n'a encore aucun dossier membre : ajoute-les dans Données › Pièces, puis relance.";

export async function consolidateMode(r: StdRequest, d: Dossier, profile: { tpl: Catalog; currency: string }, dryRun: boolean): Promise<Response> {
  const { admin, user, client_id, period } = r;
  const { data: rows } = await admin.from("clients").select("id, name, currency").eq("parent_id", client_id).order("name");
  const members = (rows ?? []) as { id: string; name: string; currency: string | null }[];
  if (!members.length) return json({ error: NO_MEMBERS, code: "no_members" }, 409);
  for (const m of members) {
    if (!(await canAccessClient(admin, user.id, m.id))) return json({ error: `Accès refusé au dossier « ${m.name} » du groupe` }, 403);
  }
  const { data: months } = await admin.from("standardized_data").select("client_id, version, data")
    .in("client_id", members.map((m) => m.id)).eq("period", period).eq("is_current", true);
  const byClient = new Map(((months ?? []) as { client_id: string; version: number; data: Loose }[]).map((x) => [x.client_id, x]));
  const fx = (await ratesForMonths([period], profile.currency))[period];
  const list: MemberMonth[] = members.map((m) => {
    const cur = clientCurrency(m) ?? "";
    const rate = !cur ? null : cur === profile.currency ? 1 : typeof fx?.factor?.[cur] === "number" && !/aucun taux/.test(fx.source) ? fx.factor[cur] : null;
    const sd = byClient.get(m.id);
    return { client_id: m.id, name: m.name, currency: cur || "?", data: sd?.data ?? null, version: sd?.version ?? null, rate };
  });
  const out = consolidate(profile.tpl, profile.currency, period, String((d.client as { name?: string }).name ?? ""), list,
    fx ? { source: fx.source, day: fx.day } : undefined);
  if (dryRun) return json({ ok: true, partial: false, dry_run: true, data: out.data, members: out.members });
  const saved = await insertVersion(admin, "standardized_data", { client_id, period }, {
    activity_type_id: (d.client as { activity_type_id?: string | null }).activity_type_id ?? null,
    data: out.data, missing_items: [], created_by: user.id,
  });
  return json({ ok: true, partial: false, standardized_data: saved, consolidated: true, members: out.members });
}
