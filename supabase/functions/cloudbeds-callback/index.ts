// cloudbeds-callback — adresse de retour (Redirect URI) déclarée dans l'appli Daftime du compte partenaire CLOUDBEDS
// (App Details, livraison automatique des clés API). Après l'accord de l'hôtel, Cloudbeds y renvoie le navigateur avec
// un code (10 minutes, usage unique) et un state.
//  - state créé par la plateforme (cloudbeds-connect « start ») : code échangé ICI contre la clé de l'hôtel (rangée
//    dans Supabase Vault), hôtel enregistré sur le dossier du state ; renvoi vers /connect/cloudbeds/callback?ok=1 ;
//  - state inconnu (branchement lancé depuis la Marketplace Cloudbeds ou le lien direct
//    hotels.cloudbeds.com/connect/<propriété>#/app/<client_id>) : le dossier n'est pas connu ici ; le code est passé à
//    la page /connect/cloudbeds/callback, qui le termine avec le compte connecté et le dossier choisi (cloudbeds-connect
//    « finish »). Le code ne sert à rien sans le secret de l'appli ;
//  - refus ou annulation : renvoi vers la même page avec le message.
// Publique (verify_jwt false : le navigateur arrive sans session). Jamais d'autre destination que la plateforme, et
// la réponse ne dit jamais quel dossier ni quel hôtel (même règle que finverse-callback, audit du 7 déc. 2026, C48).
// Secret facultatif : CLOUDBEDS_APP_URL (adresse de la plateforme).
import { serviceClient } from "../_shared/supabaseClients.ts";
import { readRedirect } from "../_shared/cloudbeds.ts";
import { cloudbedsConfigured, CloudbedsError, finishConnect, knownState, NOT_CONFIGURED, StateError } from "../_shared/cloudbedsApi.ts";

const APP = (Deno.env.get("CLOUDBEDS_APP_URL") || Deno.env.get("PUBLIC_SITE_URL") || "https://www.daftime-advisory-platform.com").replace(/\/$/, "");

Deno.serve(async (req) => {
  const p = new Map<string, string>();
  const take = (src: { get(k: string): unknown }) => {
    const r = readRedirect((k) => src.get(k));
    for (const [k, v] of Object.entries(r)) if (v && !p.has(k)) p.set(k, v);
  };
  take(new URL(req.url).searchParams);
  if (req.method === "POST") {
    try { take(await req.formData()); } catch { /* corps vide ou illisible : on garde ce qu'il y a dans l'adresse */ }
  }
  const code = p.get("code") ?? null, state = p.get("state") ?? null;

  let q: Record<string, string>;
  if (!code) q = { error: p.get("error") || "Connexion annulée : rien n'a été lu." };
  else if (!cloudbedsConfigured()) q = { error: NOT_CONFIGURED };
  else {
    const admin = serviceClient();
    if (await knownState(admin, state)) {
      try { await finishConnect(admin, code, { state: state! }); q = { ok: "1" }; }
      catch (e) {
        console.error("cloudbeds-callback :", e instanceof CloudbedsError ? `${e.status} ${JSON.stringify(e.body).slice(0, 300)}` : e);
        q = { error: e instanceof StateError ? e.message : `Cloudbeds a refusé la connexion${e instanceof CloudbedsError ? ` (${e.status})` : ""}. Relance-la depuis la plateforme.` };
      }
    } else q = { code }; // Marketplace ou lien direct : la page de la plateforme termine avec le dossier choisi
  }
  return new Response(null, { status: 303, headers: { Location: `${APP}/connect/cloudbeds/callback?${new URLSearchParams(q)}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
});
