// Garde de sécurité commune : exige un utilisateur connecté ayant un rôle "staff".
// Accepte les nouveaux rôles (admin/manager/collaborateur) ET le legacy super_admin
// le temps de la coexistence.

import type { SupabaseClient, User } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { serviceClient, userClient } from "./supabaseClients.ts";
import { json } from "./cors.ts";

const STAFF_ROLES = ["admin", "manager", "collaborateur", "super_admin"];

export type GuardResult =
  | { ok: false; error: string; status: number }
  | { ok: true; user: User; admin: SupabaseClient };

export async function requireStaff(req: Request): Promise<GuardResult> {
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader) return { ok: false, error: "Not authenticated", status: 401 };

  const { data: userData, error } = await userClient(authHeader).auth.getUser();
  if (error || !userData?.user) return { ok: false, error: "Not authenticated", status: 401 };

  const admin = serviceClient();
  const { data: roles } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userData.user.id);

  const isStaff = (roles ?? []).some((r: { role: string }) => STAFF_ROLES.includes(r.role));
  if (!isStaff) return { ok: false, error: "Staff role required", status: 403 };

  return { ok: true, user: userData.user, admin };
}

// ---- Périmètre par dossier (phase 45) -----------------------------------------------------------
// admin / manager / super_admin : tous les dossiers. collaborateur : seulement les clients rattachés à un
// conseiller dont le compte est le sien (advisors.user_id). La décision vient de la fonction SQL
// `staff_can_access`, la même que les politiques RLS : un seul endroit à faire évoluer.
export async function canAccessClient(admin: SupabaseClient, userId: string, clientId: string): Promise<boolean> {
  const { data, error } = await admin.rpc("staff_can_access", { _user_id: userId, _client_id: clientId });
  if (error) { console.error("staff_can_access :", error.message); return false; }
  return data === true;
}

/** 403 prêt à renvoyer si l'utilisateur n'a pas ce dossier dans son périmètre, sinon null. */
export async function forbidClient(guard: { admin: SupabaseClient; user: User }, clientId: string | null | undefined): Promise<Response | null> {
  if (!clientId) return json({ error: "client_id requis" }, 400);
  return (await canAccessClient(guard.admin, guard.user.id, clientId)) ? null : json({ error: "Accès refusé à ce dossier" }, 403);
}

// ---- Accès au dossier par l'équipe OU par le client lui-même ------------------------------------
// Pour les actions que le client peut faire sur SON dossier (ex. brancher son logiciel comptable).
// La décision vient de la fonction SQL `has_client_access` (équipe dans son périmètre, ou utilisateur rattaché
// au dossier dans user_roles), la même que les politiques RLS de lecture.
export type DossierGuard =
  | { ok: false; error: string; status: number }
  | { ok: true; user: User; admin: SupabaseClient; staff: boolean };

export async function requireDossierAccess(req: Request, clientId: string | null | undefined): Promise<DossierGuard> {
  if (!clientId) return { ok: false, error: "client_id requis", status: 400 };
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader) return { ok: false, error: "Not authenticated", status: 401 };
  const { data: userData, error } = await userClient(authHeader).auth.getUser();
  if (error || !userData?.user) return { ok: false, error: "Not authenticated", status: 401 };
  const admin = serviceClient();
  const { data: roles } = await admin.from("user_roles").select("role").eq("user_id", userData.user.id);
  const staff = (roles ?? []).some((r: { role: string }) => STAFF_ROLES.includes(r.role));
  const { data: allowed, error: rpcErr } = await admin.rpc("has_client_access", { _user_id: userData.user.id, _client_id: clientId });
  if (rpcErr) { console.error("has_client_access :", rpcErr.message); return { ok: false, error: "Accès refusé à ce dossier", status: 403 }; }
  if (allowed !== true) return { ok: false, error: "Accès refusé à ce dossier", status: 403 };
  return { ok: true, user: userData.user, admin, staff };
}
