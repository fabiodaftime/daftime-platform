// Appels à l'API InvoiceXpress v3 avec la clé du client (rangée dans Supabase Vault). InvoiceXpress n'accepte la clé
// que dans l'adresse de l'appel : elle ne doit donc jamais apparaître dans un message d'erreur ni dans un journal.
import { exportStep, INVOICEXPRESS_API } from "./invoicexpress.ts";
import { openSaft } from "./saftFile.ts";
import type { MonthFile } from "./saftSync.ts";
import { fetchRetry } from "./httpRetry.ts";

export class InvoiceXpressError extends Error { constructor(public status: number, msg: string) { super(msg); } }
const WAIT_MS = 4_000;

async function ask(key: string, period: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const [y, m] = period.split("-").map(Number);
  const url = new URL(`${INVOICEXPRESS_API}/api/v3/saft/export.json`);
  for (const [k, v] of Object.entries({ api_key: key, period: "month", year: String(y), month: String(m) })) url.searchParams.set(k, v);
  let r: Response;
  try { r = await fetchRetry(url, { headers: { Accept: "application/json" } }, { wait: 10 }); }
  catch { throw new InvoiceXpressError(502, "InvoiceXpress est injoignable. Réessaie dans un instant."); } // l'erreur d'origine contient l'adresse, donc la clé
  const text = await r.text();
  let body: Record<string, unknown> = {}; try { body = text ? JSON.parse(text) : {}; } catch { /* page d'erreur */ }
  if (r.status === 401) throw new InvoiceXpressError(401, "InvoiceXpress refuse la clé (supprimée ou mal copiée) : recopie-la depuis ton compte.");
  if (r.status === 403) throw new InvoiceXpressError(403, "Cette clé InvoiceXpress n'a pas accès à l'export SAF-T.");
  if (r.status === 409) throw new InvoiceXpressError(409, "InvoiceXpress ne peut pas préparer le SAF-T : il manque des informations dans la fiche de l'entreprise. Complète-la dans InvoiceXpress, puis relance.");
  if (r.status === 429 || r.status >= 500) throw new InvoiceXpressError(r.status, `InvoiceXpress ${r.status} : réessaie dans quelques minutes.`);
  return { status: r.status, body };
}

/** Clé valable ? Lance la préparation d'un mois : 200 et 202 disent que la clé est bonne. */
export async function checkKey(key: string, period: string): Promise<void> { await ask(key, period); }

/** SAF-T d'un mois : demandé, attendu jusqu'à `until`, puis téléchargé. « attente » s'il n'est pas prêt à temps. */
export async function invoicexpressMonth(key: string, period: string, until: number): Promise<MonthFile> {
  for (;;) {
    const { status, body } = await ask(key, period), step = exportStep(status, body);
    if (step === "vide") return "vide";
    if (step === "attente") {
      if (Date.now() + WAIT_MS > until) return "attente";
      await new Promise((ok) => setTimeout(ok, WAIT_MS));
      continue;
    }
    if ("erreur" in step) return { refus: `InvoiceXpress : ${step.erreur}` };
    const f = await fetch(step.url); // adresse signée du fichier : la clé n'y est pas envoyée
    if (!f.ok) throw new InvoiceXpressError(502, `InvoiceXpress : fichier SAF-T non téléchargé (${f.status}).`);
    const file = await openSaft(new Uint8Array(await f.arrayBuffer()));
    if ("recu" in file) throw new InvoiceXpressError(502, `InvoiceXpress : le fichier de ${period.slice(0, 7)} n'est pas un SAF-T (PT) lisible (reçu : ${file.recu}).`);
    return file;
  }
}
