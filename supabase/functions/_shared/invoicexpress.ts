// Connecteur INVOICEXPRESS (facturation en ligne certifiée au Portugal : prestataires, boutiques, petites structures)
// — module PUR. Le client copie sa clé API et la colle dans la plateforme ; elle est rangée dans Supabase Vault.
// L'API v3 (doc lue le 22 déc. 2026) prépare le SAF-T d'un mois à la demande : GET /api/v3/saft/export.json répond 202
// tant que le fichier se prépare, puis 200 avec son adresse, ou un message s'il n'y a aucun document.

export const INVOICEXPRESS_SOURCE = "invoicexpress_api";
export const INVOICEXPRESS_API = "https://api-v3.app.invoicexpress.com";

/** Réponse de l'export → ce qu'il faut faire. */
export type ExportStep = { url: string } | "vide" | "attente" | { erreur: string };
export function exportStep(status: number, body: Record<string, unknown>): ExportStep {
  if (status === 202) return "attente";
  const err = Array.isArray(body.errors) ? String((body.errors[0] as { error?: unknown })?.error ?? "") : "";
  if (status === 200) {
    const url = typeof body.url === "string" ? body.url : "";
    if (/^https:\/\//i.test(url)) return { url };
    return url ? { erreur: "adresse de fichier inattendue" } : "vide";
  }
  return { erreur: err || String(body.message ?? "").slice(0, 200) || `réponse ${status}` };
}

/** Compte relié : l'API n'a pas d'appel documenté qui dise à qui est la clé. On garde une empreinte de la clé, jamais la clé. */
export async function keyAccount(key: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`invoicexpress|${key}`)));
  return `cle-${[...d.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
