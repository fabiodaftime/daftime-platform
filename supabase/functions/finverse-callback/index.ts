// finverse-callback — adresse de retour déclarée dans l'appli FINVERSE (redirect_uri). Finverse y renvoie le
// navigateur du client après la connexion de sa banque, avec code et state (en POST de formulaire ou en GET).
// La fonction ne lit ni n'échange rien : elle renvoie le navigateur sur la page de la plateforme
// /connect/finverse/callback, qui termine la connexion avec le compte connecté (finverse-connect « callback »).
// Publique (verify_jwt false : le navigateur arrive sans jeton) ; redirige UNIQUEMENT vers la plateforme.
// Secret facultatif : FINVERSE_APP_URL (défaut PUBLIC_SITE_URL, sinon la plateforme en production).

const APP = (Deno.env.get("FINVERSE_APP_URL") || Deno.env.get("PUBLIC_SITE_URL") || "https://www.daftime-advisory-platform.com").replace(/\/$/, "");
const KEEP = ["code", "state", "error", "error_description"];

Deno.serve(async (req) => {
  const params = new URLSearchParams();
  const take = (src: { get(k: string): unknown }) => {
    for (const k of KEEP) { const v = src.get(k); if (typeof v === "string" && v && !params.has(k)) params.set(k, v.slice(0, 2000)); }
  };
  take(new URL(req.url).searchParams);
  if (req.method === "POST") {
    try { take(await req.formData()); } catch { /* corps vide ou illisible : on garde ce qu'il y a dans l'adresse */ }
  }
  const qs = params.toString();
  return new Response(null, { status: 303, headers: { Location: `${APP}/connect/finverse/callback${qs ? `?${qs}` : ""}`, "Cache-Control": "no-store" } });
});
