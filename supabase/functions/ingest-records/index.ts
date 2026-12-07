// ingest-records — NEUTRALISÉE le 7 déc. 2026 (audit de production, C48 et C54).
//
// Ancien point d'entrée « serveur à serveur » qui rangeait des lots d'enregistrements (commandes Shopify via Nango)
// dans src_orders. Rien ne l'appelle plus : les synchros passent par les fonctions *-sync, et src_orders n'est lu
// nulle part. Elle comparait son secret simplement et laissait l'appelant choisir le dossier.
//
// Le déploiement est gardé (on ne supprime jamais une fonction déployée) : toute requête reçoit 410 « Gone ».
// L'ancien code reste dans l'historique git (avant le commit qui l'a neutralisée).

const GONE = { error: "ingest-records est désactivée : plus aucun envoi n'est accepté ici." };

Deno.serve((req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  return new Response(JSON.stringify(GONE), { status: 410, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
});
