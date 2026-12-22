// enablebanking-sync — lecture des banques du PORTUGAL reliées par ENABLE BANKING → registre (src_bank_transactions
// « enablebanking_api », soldes de référence). Équipe ou client du dossier.
// Les banques n'acceptent que quelques lectures par jour sans le client : une lecture de nuit suffit.
//
// Body : { client_id, connection_id? } → { ok, transactions, accounts, months, banks: [{ bank, ok, revoked, error }], warnings }

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { nightlyGuard } from "../_shared/nightly.ts"; // appel de la synchro de nuit (pg_cron)
import { EnableBankingError, enableBankingConfigured, NOT_CONFIGURED, readBank, type EbConn } from "../_shared/enableBankingApi.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const body = await req.json().catch(() => ({}));
  const guard = (await nightlyGuard(req)) ?? await requireDossierAccess(req, body.client_id);
  if (!guard.ok) return json({ error: guard.error }, guard.status);
  if (!enableBankingConfigured()) return json({ error: NOT_CONFIGURED }, 409);
  const { admin } = guard;
  try {
    let q = admin.from("src_connections").select("id, client_id, external_account_id, meta, status").eq("client_id", body.client_id).eq("provider", "enablebanking");
    if (body.connection_id) q = q.eq("id", String(body.connection_id));
    const { data: conns, error } = await q;
    if (error) throw error;
    if (!conns?.length) return json({ error: "Aucune banque portugaise reliée à ce dossier." }, 404);
    const banks: Record<string, unknown>[] = [], months = new Set<string>(), accounts: string[] = [], warnings: string[] = [];
    let transactions = 0;
    for (const c of conns as EbConn[]) {
      const bank = c.meta?.bank_name ?? "Banque";
      if (c.status === "revoked") { banks.push({ bank, ok: false, revoked: true }); continue; }
      try {
        const r = await readBank(admin, c);
        transactions += r.transactions; r.months.forEach((m) => months.add(m)); accounts.push(...r.accounts); warnings.push(...r.warnings);
        banks.push({ bank, ok: true });
      } catch (e) {
        if (e instanceof EnableBankingError && e.status === 401) { banks.push({ bank, ok: false, revoked: true }); continue; } // statut déjà passé à « revoked »
        const msg = e instanceof Error ? e.message : String(e);
        console.error("enablebanking-sync:", msg);
        await admin.from("src_connections").update({ last_error: msg.slice(0, 400) }).eq("id", c.id);
        banks.push({ bank, ok: false, error: msg });
      }
    }
    return json({ ok: banks.some((b) => b.ok), transactions, accounts, months: [...months].sort(), banks, warnings });
  } catch (e) {
    console.error("enablebanking-sync:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
