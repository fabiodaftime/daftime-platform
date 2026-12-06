// lean-connect — banques des Émirats reliées en direct par LEAN (open finance). Équipe ou client du dossier.
//
//  { action: "start", client_id }   → { app_token, customer_id, access_token, sandbox, success_redirect_url,
//                                      fail_redirect_url } : de quoi ouvrir la fenêtre Lean (Link SDK) pour ce dossier.
//  { action: "resume", customer_id } → { client_id, app_token, access_token, sandbox } : retour de la banque sur
//                                      /connect/lean/callback (Lean.captureRedirect), dossier retrouvé par son customer.
//  { action: "banks", client_id }   → { banks: [{ entity_id, bank, status, expires }] } : banques reliées chez Lean,
//                                      rangées comme connexions du dossier (provider « lean », compte = entity_id).
//  { action: "remove", client_id, entity_id } → { ok } : banque déliée chez Lean, ses mouvements et soldes retirés.
// Secrets : LEAN_APP_ID, LEAN_CLIENT_SECRET, LEAN_ENV ; LEAN_REDIRECT_BASE (défaut : la plateforme).

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { serviceClient, userClient } from "../_shared/supabaseClients.ts";
import { LEAN_SOURCE } from "../_shared/lean.ts";
import { customerToken, ensureCustomer, lean, LEAN_APP_ID, LEAN_ENV, LeanError, leanConfigured, NOT_CONFIGURED, syncEntities } from "../_shared/leanApi.ts";

const BASE = (Deno.env.get("LEAN_REDIRECT_BASE") ?? "https://www.daftime-advisory-platform.com").replace(/\/$/, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");

    if (action === "resume") {
      const authHeader = req.headers.get("Authorization") ?? "";
      const { data: u } = authHeader ? await userClient(authHeader).auth.getUser() : { data: { user: null } };
      if (!u?.user) return json({ error: "Connecte-toi à la plateforme pour terminer la connexion de ta banque." }, 401);
      if (!leanConfigured()) return json({ error: NOT_CONFIGURED }, 409);
      const admin = serviceClient();
      const { data: c } = await admin.from("src_lean_customers").select("client_id").eq("customer_id", String(body.customer_id ?? "")).maybeSingle();
      if (!c) return json({ error: "Connexion bancaire inconnue. Relance-la depuis ton dossier." }, 404);
      const { data: allowed } = await admin.rpc("has_client_access", { _user_id: u.user.id, _client_id: c.client_id });
      if (allowed !== true) return json({ error: "Accès refusé à ce dossier" }, 403);
      return json({ client_id: c.client_id, app_token: LEAN_APP_ID, access_token: await customerToken(String(body.customer_id)), sandbox: LEAN_ENV === "sandbox" });
    }

    const guard = await requireDossierAccess(req, body.client_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    if (!leanConfigured()) return json({ error: NOT_CONFIGURED }, 409);
    const { admin } = guard; const clientId: string = body.client_id;

    if (action === "start") {
      const customerId = await ensureCustomer(admin, clientId);
      return json({ app_token: LEAN_APP_ID, customer_id: customerId, access_token: await customerToken(customerId), sandbox: LEAN_ENV === "sandbox",
        success_redirect_url: `${BASE}/connect/lean/callback`, fail_redirect_url: `${BASE}/connect/lean/callback/echec` });
    }

    if (action === "banks") {
      const { data: c } = await admin.from("src_lean_customers").select("customer_id").eq("client_id", clientId).maybeSingle();
      if (!c) return json({ banks: [] });
      return json({ banks: await syncEntities(admin, clientId, String(c.customer_id)) });
    }

    if (action === "remove") {
      const entityId = String(body.entity_id ?? "");
      const { data: conn } = await admin.from("src_connections").select("id, meta").eq("client_id", clientId).eq("provider", "lean").eq("external_account_id", entityId).maybeSingle();
      if (!conn) return json({ error: "Banque inconnue sur ce dossier." }, 404);
      const { data: c } = await admin.from("src_lean_customers").select("customer_id").eq("client_id", clientId).maybeSingle();
      if (c) {
        try { await lean(`/customers/v1/${c.customer_id}/entities/${entityId}`, { method: "DELETE", body: { reason: "USER_REQUESTED" } }); }
        catch (e) { if (!(e instanceof LeanError) || e.status !== 404) throw e; } // déjà supprimée chez Lean
      }
      const accounts = ((conn.meta as { accounts?: { id: string; label: string }[] } | null)?.accounts ?? []);
      for (const a of accounts) {
        const { error } = await admin.from("src_bank_transactions").delete().eq("client_id", clientId).eq("source", LEAN_SOURCE).like("dedup_key", `${clientId}|${LEAN_SOURCE}|${a.id}|%`);
        if (error) throw error;
      }
      if (accounts.length) {
        const { data: cl } = await admin.from("clients").select("cost_params").eq("id", clientId).maybeSingle();
        const cp = { ...(((cl as { cost_params?: Record<string, unknown> } | null)?.cost_params) ?? {}) } as { bank_anchors?: { account: string; source?: string }[] };
        const labels = new Set(accounts.map((a) => a.label));
        if (cp.bank_anchors?.some((x) => labels.has(x.account))) {
          cp.bank_anchors = cp.bank_anchors.filter((x) => !labels.has(x.account));
          await admin.from("clients").update({ cost_params: cp }).eq("id", clientId);
        }
      }
      await admin.from("src_connections").delete().eq("id", conn.id);
      return json({ ok: true });
    }

    return json({ error: "action inconnue (start | resume | banks | remove)" }, 400);
  } catch (e) {
    console.error("lean-connect:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, e instanceof LeanError && e.status === 429 ? 429 : 500);
  }
});
