// mail-unsubscribe — désinscription des séquences de mails Advisory (phase 73). Publique (verify_jwt = false) :
// le lecteur n'a pas de compte. Le jeton du lien (propre à une inscription, tiré au hasard, 48 caractères) est la
// seule preuve demandée ; il ne donne accès à rien d'autre que cette action.
//
// Body { token, action: 'info' }         → { ok, done }           la page sait si c'est déjà fait
// Body { token, action: 'unsubscribe' }  → { ok }                 l'adresse n'est plus jamais écrite
//
// La page /desinscription demande un clic de confirmation : un lien ouvert par un antivirus de messagerie ne
// désinscrit donc personne. La désinscription vaut pour toutes les séquences, présentes et futures.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, json } from "../_shared/cors.ts";
import { SEQUENCES } from "../_shared/mailSequenceContent.ts";
import type { SequenceKey } from "../_shared/mailSequences.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST attendu" }, 405);
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const token = String(body.token ?? "");
    // Lien d'un mail d'essai : rien à faire, la page affiche simplement sa confirmation.
    if (token === "essai") return json({ ok: true, done: false, essai: true });
    if (!/^[0-9a-f]{48}$/.test(token)) return json({ error: "Ce lien ne fonctionne pas." }, 404);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: e } = await db.from("mail_enrollments").select("id, lead_id, sequence_key, leads(email)").eq("token", token).maybeSingle();
    const email = String((e?.leads as { email?: string } | null)?.email ?? "").toLowerCase();
    if (!e || !email) return json({ error: "Ce lien ne fonctionne pas." }, 404);

    const { data: already } = await db.from("mail_optouts").select("email").eq("email", email).maybeSingle();
    if (body.action !== "unsubscribe") return json({ ok: true, done: !!already });
    if (already) return json({ ok: true });

    const { error } = await db.from("mail_optouts").upsert({ email, lead_id: e.lead_id, reason: "desinscrit" }, { onConflict: "email", ignoreDuplicates: true });
    if (error) throw error;
    // Toutes les séquences en cours de cette personne s'arrêtent tout de suite (sans attendre le passage horaire).
    const { data: stopped } = await db.from("mail_enrollments").update({ status: "arretee", stop_reason: "desinscrit", next_send_at: null, ended_at: new Date().toISOString() })
      .eq("lead_id", e.lead_id).eq("status", "active").select("sequence_key");
    const names = (stopped ?? []).map((s: { sequence_key: string }) => SEQUENCES[s.sequence_key as SequenceKey]?.name ?? s.sequence_key);
    await db.from("lead_events").insert({ lead_id: e.lead_id, kind: "sequence", detail: `S’est désinscrit des mails${names.length ? ` (séquence « ${names.join(" », « ")} » arrêtée)` : ""}` });
    return json({ ok: true });
  } catch (err) {
    console.error("mail-unsubscribe :", err instanceof Error ? err.message : err);
    return json({ error: "La désinscription est indisponible pour le moment. Réponds simplement à notre mail, on s’en occupe." }, 500);
  }
});
