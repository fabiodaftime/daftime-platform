// ⑦ bank-rules — revue des CONTREPARTIES bancaires d'un dossier (panneau « Contreparties »).
// Valide / corrige / écarte les propositions de l'IA et gère les règles (contrepartie → catégorie),
// valables pour tous les mois. Nouvelle version du contexte à chaque modification (historique conservé), calculée sur
// la fiche relue juste avant d'écrire : seules les trois clés des règles changent (contextWrite.ts).
// Dictionnaire COMMUN (acteur dont la nature est la même partout, std_counterparties) — audit de production C18 :
//  « share » : la règle du dossier devient commune, validée d'emblée (c'est un humain qui la pousse) ;
//  « validate_shared » / « refuse_shared » : une entrée proposée par l'IA est validée (appliquée à tous les dossiers)
//  ou écartée (jamais reproposée). Chaque décision est signée (validated_by, validated_at).
//
// Body: { client_id, ops: [{ op: "accept"|"set"|"reject"|"delete"|"share"|"validate_shared"|"refuse_shared", match, category?, label? }] }

import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { setKeys, writeContext } from "../_shared/contextWrite.ts";
import { applyRuleOps, isSharedOp, sharedWrite, type RuleOp, type RuleState, type SharedOp } from "../_shared/counterparties.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin, user } = guard;

    const body = await req.json().catch(() => ({}));
    const client_id: string | undefined = body.client_id;
    const ops: (RuleOp | SharedOp)[] = Array.isArray(body.ops) ? body.ops.slice(0, 100) : [];
    if (!client_id || !ops.length) return json({ error: "client_id et ops requis" }, 400);
    const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden;

    const local = ops.filter((o): o is RuleOp => !isSharedOp(o));
    const at = new Date().toISOString();
    const shared = ops.filter(isSharedOp).map((o) => ({ op: o.op, w: sharedWrite(o, user.id, at) })).filter((x) => x.w);
    if (local.length) await writeContext(admin, client_id, (fresh) => setKeys(applyRuleOps(fresh as RuleState, local)), { createdBy: user.id });
    let sharedDone = 0, sharedApplied = 0;
    for (const { op, w } of shared) {
      const q = w!.upsert
        ? admin.from("std_counterparties").upsert(w!.row, { onConflict: "match" }).select("id")
        : admin.from("std_counterparties").update(w!.row).eq("match", w!.match).eq("status", w!.onlyIf!).select("id");
      const { data, error } = await q;
      if (error) throw new Error(`dictionnaire commun : ${error.message}`);
      if ((data ?? []).length) { sharedDone++; if (op !== "refuse_shared") sharedApplied++; }
    }
    return json({ ok: true, applied: local.length, shared: sharedDone,
      rerun: local.some((o) => o.op !== "reject") || sharedApplied > 0 });
  } catch (e) {
    console.error("bank-rules:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
