// calls — actions de l'équipe sur les calls clients (phase 57). Équipe connectée, périmètre par dossier (phase 45).
//
// Body: { action, … }
//   token                                         crée (ou remplace) le jeton personnel d'envoi des transcriptions ;
//                                                 renvoyé UNE fois, avec l'adresse à coller dans Zapier
//   add      { client_id, text, title?, started_at?, kind?, period? }   call ajouté à la main (texte collé, fichier lu)
//   assign   { call_id, client_id?, kind?, period?, ignore? }          rattache / corrige / ignore un call, puis l'analyse
//   analyze  { call_id }                                                relance l'analyse

import { corsHeaders, json } from "../_shared/cors.ts";
import { canAccessClient, forbidClient, requireStaff } from "../_shared/guard.ts";
import { analyzeInBackground, kindFor } from "../_shared/callAnalysis.ts";
import { transcriptText } from "../_shared/calls.ts";

const KINDS = ["onboarding", "mensuel", "autre"];
const sha256 = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const newToken = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
const period = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}/.test(v) ? `${v.slice(0, 7)}-01` : null);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin, user } = guard;
    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");

    if (action === "token") {
      const token = newToken();
      const { error } = await admin.from("staff_intake_tokens").upsert({ user_id: user.id, token_sha256: await sha256(token), created_at: new Date().toISOString() });
      if (error) throw error;
      const url = `${Deno.env.get("SUPABASE_URL")}/functions/v1/call-intake?token=${token}`;
      return json({ ok: true, token, url });
    }

    if (action === "add") {
      const client_id = String(body.client_id ?? "");
      const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden;
      const transcript = transcriptText(body.text ?? "");
      if (transcript.length < 100) return json({ error: "Colle la transcription complète du call (ou joins le fichier)." }, 400);
      const title = typeof body.title === "string" && body.title.trim() ? body.title.trim().slice(0, 300) : null;
      const started = typeof body.started_at === "string" && !Number.isNaN(new Date(body.started_at).getTime()) ? new Date(body.started_at).toISOString() : new Date().toISOString();
      const kind = KINDS.includes(body.kind) ? body.kind : await kindFor(admin, client_id, title ?? "");
      const { data: call, error } = await admin.from("client_calls").insert({
        source: "manuel", recorded_by: user.id, title, started_at: started, transcript, client_id, match_by: "manuel",
        kind, period: kind === "mensuel" ? period(body.period) : null, status: "en_attente",
      }).select("id, status, kind").single();
      if (error) throw error;
      analyzeInBackground(admin, call.id);
      return json({ ok: true, call });
    }

    // Les actions suivantes portent sur un call existant, visible de l'utilisateur.
    const call_id = String(body.call_id ?? "");
    const { data: call } = await admin.from("client_calls").select("id, client_id, lead_id, recorded_by, title, kind, period, status").eq("id", call_id).maybeSingle();
    if (!call) return json({ error: "call introuvable" }, 404);
    const { data: unscoped } = await admin.rpc("is_staff_unscoped", { _user_id: user.id }); // admin, manager, super admin
    if (call.client_id ? !(await canAccessClient(admin, user.id, call.client_id)) : !(call.recorded_by === user.id || unscoped === true)) {
      return json({ error: "Accès refusé à ce call" }, 403);
    }

    if (action === "assign") {
      if (body.ignore === true) {
        await admin.from("client_calls").update({ status: "ignore", updated_at: new Date().toISOString() }).eq("id", call_id);
        return json({ ok: true, status: "ignore" });
      }
      const client_id = body.client_id ? String(body.client_id) : call.client_id;
      if (!client_id) return json({ error: "Choisis le dossier du call." }, 400);
      if (client_id !== call.client_id) { const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden; }
      const kind = KINDS.includes(body.kind) ? body.kind : (call.kind && client_id === call.client_id ? call.kind : await kindFor(admin, client_id, call.title ?? "", call_id));
      const per = kind === "mensuel" ? (period(body.period) ?? call.period ?? null) : null;
      const changed = client_id !== call.client_id || kind !== call.kind || per !== call.period || call.status === "a_classer";
      await admin.from("client_calls").update({
        client_id, kind, period: per, match_by: client_id !== call.client_id ? "manuel" : undefined,
        status: changed ? "en_attente" : call.status, updated_at: new Date().toISOString(),
      }).eq("id", call_id);
      // Le prospect de ce call est ce client : ses calls suivants iront directement dans ce dossier.
      if (call.lead_id) await admin.from("leads").update({ client_id }).eq("id", call.lead_id).is("client_id", null);
      if (changed) analyzeInBackground(admin, call_id);
      return json({ ok: true, status: changed ? "en_attente" : call.status, kind, period: per });
    }

    if (action === "analyze") {
      if (!call.client_id) return json({ error: "Rattache d'abord le call à un dossier." }, 400);
      await admin.from("client_calls").update({ status: "en_attente", error: null, updated_at: new Date().toISOString() }).eq("id", call_id);
      analyzeInBackground(admin, call_id);
      return json({ ok: true, status: "en_attente" });
    }

    return json({ error: "action inconnue" }, 400);
  } catch (e) {
    console.error("calls:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
