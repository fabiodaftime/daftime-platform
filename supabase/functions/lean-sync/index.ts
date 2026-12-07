// lean-sync — lecture des banques reliées par LEAN d'un dossier → registre (src_bank_transactions « lean_api »,
// soldes de référence). Équipe ou client du dossier.
//
// Body : { client_id, entity_id?, refresh?: boolean }
//  - lit tout de suite ce que Lean a déjà rassemblé (une banque, ou toutes celles du dossier) ;
//  - refresh : demande en plus une nouvelle lecture à la banque (2 par jour et par banque chez Lean) ; quand elle
//    est finie, Lean prévient lean-webhook, qui relit la banque sans action de l'équipe.
// Réponse : { ok, transactions, accounts, months, banks: [{ bank, ok, pending, reconnect, revoked, refresh }], warnings }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { bankName } from "../_shared/lean.ts";
import { leanConfigured, NOT_CONFIGURED, readEntity, requestRefresh } from "../_shared/leanApi.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const body = await req.json().catch(() => ({}));
  const guard = (await nightlyGuard(req)) ?? await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  if (!leanConfigured()) return json({ error: NOT_CONFIGURED }, 409);
  const { admin } = guard; const clientId: string = body.client_id;
  try {
    let q = admin.from("src_connections").select("id, client_id, external_account_id, meta, status").eq("client_id", clientId).eq("provider", "lean");
    if (body.entity_id) q = q.eq("external_account_id", String(body.entity_id));
    const { data: conns, error } = await q;
    if (error) throw error;
    if (!conns?.length) return json({ error: "Aucune banque reliée par Lean sur ce dossier." }, 404);
    const banks: Record<string, unknown>[] = []; const months = new Set<string>(); const accounts: string[] = []; const warnings: string[] = [];
    let transactions = 0;
    for (const c of conns) {
      const bank = bankName(c.meta?.bank_name, c.meta?.bank_identifier);
      if (c.status === "revoked") { banks.push({ bank, ok: false, revoked: true }); continue; }
      try {
        const r = await readEntity(admin, c);
        transactions += r.transactions; r.months.forEach((m) => months.add(m)); accounts.push(...r.accounts); warnings.push(...r.warnings.map((w) => `${bank} : ${w}`));
        const refresh = body.refresh && !r.revoked && !r.reconnect ? await requestRefresh(admin, c) : null;
        banks.push({ bank, ok: r.ok, pending: !!r.pending, reconnect: !!r.reconnect || refresh === "reconnect", revoked: !!r.revoked || refresh === "revoked", refresh });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await admin.from("src_connections").update({ last_error: msg.slice(0, 400) }).eq("id", c.id);
        banks.push({ bank, ok: false, error: msg });
      }
    }
    return json({ ok: banks.some((b) => b.ok), transactions, accounts, months: [...months].sort(), banks, warnings });
  } catch (e) {
    console.error("lean-sync:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
