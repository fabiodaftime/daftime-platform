// Synchro de nuit des sources connectées (chantier connecteurs, lot 7).
// Chaque nuit, pg_cron appelle (par pg_net) la fonction de synchro de chaque source active d'un dossier, avec la clé
// publique du projet (la passerelle exige un JWT) et l'en-tête `x-nightly-token`. Ce jeton est comparé ici à son
// empreinte SHA-256 (integration_tokens, name = 'connectors-nightly') ; le jeton en clair ne vit que dans le coffre
// (vault, secret 'connectors_nightly_token'), lu par la tâche planifiée (fonction SQL connectors_nightly_run).
// Sans cet en-tête, la fonction suit son chemin habituel (équipe ou client connecté).
// La synchro de nuit LIT les sources ; elle ne relance jamais la lecture d'un mois (le mois affiche « sources
// modifiées depuis la dernière lecture »).

import type { SupabaseClient, User } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { serviceClient } from "./supabaseClients.ts";

export const NIGHTLY_HEADER = "x-nightly-token";
export const NIGHTLY_TOKEN_NAME = "connectors-nightly";

export type NightlyGuard = { ok: true; nightly: true; admin: SupabaseClient; staff: true; user: User };
type Refusal = { ok: false; error: string; status: number };

async function sha256(t: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Forme admise d'un jeton de nuit (avant toute lecture en base). */
export const nightlyTokenShape = (t: string) => /^[A-Za-z0-9_-]{32,128}$/.test(t);

/**
 * Appel de nuit ? null : pas d'en-tête, la fonction suit son chemin habituel ; refus (401) : en-tête présent mais
 * jeton faux ; sinon la garde de nuit (client service, comme l'équipe, sans utilisateur réel).
 */
export async function nightlyGuard(req: Request): Promise<NightlyGuard | Refusal | null> {
  const token = req.headers.get(NIGHTLY_HEADER);
  if (token === null) return null;
  const refuse: Refusal = { ok: false, error: "Non autorisé.", status: 401 };
  if (!nightlyTokenShape(token)) return refuse;
  const admin = serviceClient();
  const { data } = await admin.from("integration_tokens").select("token_sha256").eq("name", NIGHTLY_TOKEN_NAME).maybeSingle();
  if (!data?.token_sha256 || data.token_sha256 !== (await sha256(token))) return refuse;
  return { ok: true, nightly: true, admin, staff: true, user: { id: "synchro-de-nuit" } as unknown as User };
}

/** Vrai pour la garde d'un appel de nuit (le périmètre d'un collaborateur ne s'applique pas). */
export const isNightly = (g: unknown): g is NightlyGuard => !!g && (g as { nightly?: unknown }).nightly === true;
