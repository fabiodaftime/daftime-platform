// stripe-advisory-webhook — paiements du compte Stripe DAFTIME ADVISORY (phase 60 ; à ne pas confondre avec le hub
// Daftime Portugal, qui a son propre compte et sa propre base). verify_jwt = false : la signature Stripe-Signature fait
// foi (secret STRIPE_ADVISORY_WEBHOOK_SECRET, tolérance 5 min). Idempotent : chaque event.id est journalisé dans
// stripe_advisory_events et n'est retraité que s'il avait échoué. Rien n'est écrit dans Stripe.
//
// checkout.session.completed (ou async_payment_succeeded) payée, marquée du numéro de dossier (client_reference_id) :
//   1. paiement noté dans client_payments (offre retrouvée par son lien de paiement) ;
//   2. prospect(s) du dossier → « gagné » ; le trigger de la phase 58 fait passer le dossier essai en production ;
//   3. accès client créé (invitation 7 jours) et e-mail de bienvenue mis en file (client_welcome_mails), envoyé par le
//      scénario Make qui appelle doc-reminders.
// Sans numéro de dossier, on tente l'e-mail du payeur (prospect lié à un seul dossier) ; sinon le paiement attend
// d'être rattaché à la main. Les ventes du compte qui ne passent pas par une offre de la plateforme sont ignorées.

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { InviteError, inviteClient } from "../_shared/clientInvite.ts";
import { formatAmount, paymentFromSession, verifySignature, type PaymentRow } from "../_shared/payments.ts";

const WEBHOOK_SECRET = Deno.env.get("STRIPE_ADVISORY_WEBHOOK_SECRET") ?? "";
const SITE = Deno.env.get("PUBLIC_SITE_URL") ?? "https://www.daftime-advisory-platform.com";
const EVENTS = ["checkout.session.completed", "checkout.session.async_payment_succeeded"];
type Obj = Record<string, unknown>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Dossier du paiement : numéro porté par le lien, sinon l'e-mail du payeur s'il désigne un seul dossier. */
async function resolveClient(db: SupabaseClient, p: PaymentRow): Promise<string | null> {
  if (p.client_id) {
    const { data } = await db.from("clients").select("id").eq("id", p.client_id).maybeSingle();
    if (data) return p.client_id;
  }
  if (!p.email) return null;
  const [{ data: a }, { data: b }] = await Promise.all([
    db.from("leads").select("client_id").not("client_id", "is", null).eq("email", p.email),
    db.from("leads").select("client_id").not("client_id", "is", null).contains("alt_emails", [p.email]),
  ]);
  const ids = [...new Set([...(a ?? []), ...(b ?? [])].map((l) => String((l as Obj).client_id)))];
  return ids.length === 1 ? ids[0] : null;
}

async function handle(db: SupabaseClient, event: Obj): Promise<"ok" | "ignored" | "a_rattacher"> {
  const type = String(event.type);
  if (!EVENTS.includes(type)) return "ignored";
  const session = ((event.data as Obj | undefined)?.object ?? {}) as Obj;
  const p = paymentFromSession(session, typeof event.created === "number" ? event.created : undefined);
  if (!p) return "ignored"; // pas encore payée (moyen de paiement différé) : on attendra async_payment_succeeded

  const { data: offer } = p.payment_link_id
    ? await db.from("payment_offers").select("id, label").eq("payment_link_id", p.payment_link_id).maybeSingle()
    : { data: null };
  // Le compte sert aussi à d'autres ventes (packages e-commerce) : sans numéro de dossier ni lien d'une offre de la
  // plateforme, ce paiement ne nous concerne pas.
  if (!p.client_id && !offer) return "ignored";
  const client_id = await resolveClient(db, p);
  const { data: pay, error: payErr } = await db.from("client_payments")
    .upsert({ ...p, client_id, offer_id: (offer as Obj | null)?.id ?? null }, { onConflict: "checkout_session_id" })
    .select("id").single();
  if (payErr) throw payErr;
  if (!client_id) { console.warn("stripe-advisory-webhook: paiement sans dossier", p.checkout_session_id); return "a_rattacher"; }

  const { data: client } = await db.from("clients").select("id, name, category").eq("id", client_id).single();
  const amount = p.amount_total != null && p.currency ? formatAmount(p.amount_total, p.currency) : "";
  const now = new Date().toISOString();

  // Prospect(s) → gagné (le trigger fait passer le dossier en production) ; historique commercial.
  const { data: leads } = await db.from("leads").select("id, stage, name").eq("client_id", client_id);
  for (const l of (leads ?? []) as Obj[]) {
    await db.from("lead_events").insert({ lead_id: l.id, kind: "paiement", detail: `Paiement Stripe reçu${amount ? ` : ${amount}` : ""}${(offer as Obj | null)?.label ? ` (${(offer as Obj).label})` : ""}${p.email ? `, payé par ${p.email}` : ""}` });
    if (l.stage !== "gagne") {
      await db.from("leads").update({ stage: "gagne", last_event_at: now }).eq("id", l.id);
      await db.from("lead_events").insert({ lead_id: l.id, kind: "etape", detail: "Étape : → Gagné (paiement Stripe)" });
    } else {
      await db.from("leads").update({ last_event_at: now }).eq("id", l.id);
    }
  }
  // Sans prospect (ou si le trigger n'a pas joué) : le dossier passe quand même en production.
  if (client && ["essai", "perdu"].includes(String((client as Obj).category))) {
    await db.from("clients").update({ category: "production" }).eq("id", client_id);
  }

  // Accès client + e-mail de bienvenue (une seule fois par paiement).
  if (p.email) {
    const { data: already } = await db.from("client_welcome_mails").select("id").eq("payment_id", (pay as Obj).id).maybeSingle();
    if (!already) {
      try {
        const inv = await inviteClient(db, { client_id, email: p.email, origin: SITE, created_by: null });
        const firstName = p.name ?? ((leads ?? []) as Obj[]).map((l) => l.name as string | null).find(Boolean) ?? null;
        const { error } = await db.from("client_welcome_mails").insert({ client_id, payment_id: (pay as Obj).id, email: inv.email, first_name: firstName, link: inv.link });
        if (error) throw error;
      } catch (e) {
        if (!(e instanceof InviteError)) throw e;
        for (const l of (leads ?? []) as Obj[]) {
          await db.from("lead_events").insert({ lead_id: l.id, kind: "note", detail: `Accès client non créé automatiquement pour ${p.email} : ${e.message}` });
        }
      }
    }
  }
  return "ok";
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!WEBHOOK_SECRET) return json({ error: "webhook_not_configured" }, 503);
  const raw = await req.text();
  if (!(await verifySignature(raw, req.headers.get("stripe-signature"), WEBHOOK_SECRET))) return json({ error: "invalid_signature" }, 400);
  let event: Obj;
  try { event = JSON.parse(raw); } catch { return json({ error: "invalid_json" }, 400); }
  const id = String(event.id ?? ""); if (!id.startsWith("evt_")) return json({ error: "invalid_event" }, 400);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: seen } = await db.from("stripe_advisory_events").select("status").eq("id", id).maybeSingle();
  if (seen && seen.status !== "error") return json({ received: true, duplicate: true });
  await db.from("stripe_advisory_events").upsert({ id, type: String(event.type), livemode: Boolean(event.livemode), status: "processing", error: null }, { onConflict: "id" });
  try {
    const status = await handle(db, event);
    await db.from("stripe_advisory_events").update({ status, processed_at: new Date().toISOString() }).eq("id", id);
    return json({ received: true, status });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String((e as Obj)?.message ?? e);
    console.error("stripe-advisory-webhook:", event.type, id, msg);
    await db.from("stripe_advisory_events").update({ status: "error", error: msg.slice(0, 500), processed_at: new Date().toISOString() }).eq("id", id);
    return json({ received: false, error: msg }, 500); // Stripe réessaie ; l'événement sera retraité.
  }
});
