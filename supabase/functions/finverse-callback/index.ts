// finverse-callback — adresse de retour déclarée dans l'appli FINVERSE (Callback URL). À la fin de Finverse Link,
// la page Finverse APPELLE cette adresse depuis le navigateur (fetch, précédé d'une vérification OPTIONS), avec
// code, state, login_identity_id et institution_id dans l'adresse ; elle peut aussi y renvoyer le navigateur.
//  - OPTIONS : réponse CORS (seulement pour les pages Finverse), sinon la page Finverse réessaie sans fin ;
//  - appel de la page Finverse : code échangé ICI (state vérifié : créé par un utilisateur ayant accès au dossier,
//    15 minutes, usage unique), banque enregistrée, réponse JSON ;
//  - navigation du navigateur : même échange si ce n'est pas déjà fait, puis renvoi vers la plateforme
//    /connect/finverse/callback (ok, dossier, banque) qui lance la première lecture. Jamais d'autre destination.
// Publique (verify_jwt false : l'appel arrive sans session). Secret facultatif : FINVERSE_APP_URL.
import { serviceClient } from "../_shared/supabaseClients.ts";
import { FinverseError, finishLink, StateError } from "../_shared/finverseApi.ts";

const APP = (Deno.env.get("FINVERSE_APP_URL") || Deno.env.get("PUBLIC_SITE_URL") || "https://www.daftime-advisory-platform.com").replace(/\/$/, "");
const FINVERSE_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*finverse\.(net|com)$/i;

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "";
  if (!FINVERSE_ORIGIN.test(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin, "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": req.headers.get("Access-Control-Request-Headers") ?? "content-type",
    "Access-Control-Max-Age": "600",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });

  const p = new Map<string, string>();
  const take = (src: { get(k: string): unknown }) => {
    for (const k of ["code", "state", "error", "error_description", "login_identity_id"]) {
      const v = src.get(k); if (typeof v === "string" && v && !p.has(k)) p.set(k, v.slice(0, 2000));
    }
  };
  take(new URL(req.url).searchParams);
  if (req.method === "POST") {
    const type = req.headers.get("Content-Type") ?? "";
    try {
      if (type.includes("json")) { const j = await req.json(); take({ get: (k: string) => (j && typeof j === "object" ? (j as Record<string, unknown>)[k] : undefined) }); }
      else take(await req.formData());
    } catch { /* corps vide ou illisible : on garde ce qu'il y a dans l'adresse */ }
  }
  const mode = req.headers.get("Sec-Fetch-Mode");
  const navigate = mode ? mode === "navigate" : (req.headers.get("Accept") ?? "").includes("text/html");

  const admin = serviceClient();
  let result: { ok: true; client_id: string; bank: string; login_identity_id: string } | { ok: false; error: string };
  const code = p.get("code"), state = p.get("state");
  if (!code || !state) result = { ok: false, error: p.get("error_description") || p.get("error") || "Connexion annulée : rien n'a été lu." };
  else {
    try {
      const a = await finishLink(admin, code, state);
      result = { ok: true, client_id: a.client_id, bank: a.bank, login_identity_id: a.login_identity_id };
    } catch (e) {
      // Déjà fait (appel de la page Finverse, puis navigation avec le même retour) : la banque est enregistrée.
      const li = p.get("login_identity_id");
      const { data: done } = e instanceof StateError && li
        ? await admin.from("src_connections").select("client_id, meta").eq("provider", "finverse").eq("external_account_id", li).maybeSingle()
        : { data: null };
      if (done) result = { ok: true, client_id: done.client_id, bank: String((done.meta as Record<string, unknown> | null)?.bank_name ?? "Banque"), login_identity_id: li! };
      else {
        console.error("finverse-callback :", e instanceof FinverseError ? `${e.status} ${JSON.stringify(e.body).slice(0, 300)}` : e);
        result = { ok: false, error: e instanceof StateError ? e.message : `Finverse a refusé la connexion${e instanceof FinverseError ? ` (${e.status})` : ""}. Relance-la depuis la plateforme.` };
      }
    }
  }

  if (!navigate) return new Response(JSON.stringify(result), { status: result.ok ? 200 : 400, headers: { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" } });
  const q = new URLSearchParams(result.ok ? { ok: "1", client_id: result.client_id, bank: result.bank, login_identity_id: result.login_identity_id } : { error: result.error });
  return new Response(null, { status: 303, headers: { Location: `${APP}/connect/finverse/callback?${q}`, "Cache-Control": "no-store" } });
});
