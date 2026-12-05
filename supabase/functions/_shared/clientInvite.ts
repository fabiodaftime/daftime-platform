// Invitation d'un CLIENT à son espace : partagée par client-access (bouton de l'équipe) et stripe-advisory-webhook
// (accès donné automatiquement après paiement, phase 60). Crée le compte si besoin, donne le rôle « client » sur le
// dossier et renvoie un lien /bienvenue portant une invitation Daftime de 7 jours (jeton aléatoire stocké haché, usage
// unique, table client_invitations). Aucun e-mail n'est envoyé ici.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

export const INVITE_DAYS = 7;
export const ORIGINS = ["https://daftime-advisory-platform.com", "https://www.daftime-advisory-platform.com", "https://daftime-platform.vercel.app"];
export const isLocalOrigin = (o: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
export const isEmail = (s: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);

export class InviteError extends Error { constructor(message: string, public status = 400) { super(message); } }

export async function inviteClient(admin: SupabaseClient, input: { client_id: string; email: string; origin: string; created_by: string | null }) {
  const email = input.email.trim().toLowerCase();
  const { client_id, origin } = input;
  if (!isEmail(email)) throw new InviteError("E-mail invalide.");
  if (!ORIGINS.includes(origin) && !isLocalOrigin(origin)) throw new InviteError("Origine non autorisée.");

  // Nouveau compte → lien d'invitation (le client choisira son mot de passe) ; compte existant → lien de connexion.
  let type: "invite" | "magiclink" = "invite";
  let res = await admin.auth.admin.generateLink({ type: "invite", email });
  if (res.error && /already|registered|exists/i.test(res.error.message)) { type = "magiclink"; res = await admin.auth.admin.generateLink({ type: "magiclink", email }); }
  if (res.error || !res.data?.user || !res.data.properties?.hashed_token) throw new InviteError(res.error?.message ?? "Lien impossible à générer.", 500);
  const user = res.data.user;

  // Un compte du staff ne devient jamais « client » (sécurité : pas de mélange des rôles).
  const { data: staffRole } = await admin.from("user_roles").select("id").eq("user_id", user.id).in("role", ["admin", "manager", "collaborateur", "super_admin"]).limit(1);
  if (staffRole?.length) throw new InviteError("Cet e-mail est un compte de l'équipe Daftime.");
  const { data: has } = await admin.from("user_roles").select("id").eq("user_id", user.id).eq("client_id", client_id).eq("role", "client").maybeSingle();
  if (!has) { const { error } = await admin.from("user_roles").insert({ user_id: user.id, role: "client", client_id }); if (error) throw error; }

  // Invitation Daftime 7 jours (la précédente encore ouverte pour ce dossier et cet e-mail est annulée).
  const now = new Date();
  await admin.from("client_invitations").update({ revoked_at: now.toISOString() }).eq("client_id", client_id).eq("email", email).is("used_at", null).is("revoked_at", null);
  const raw = new Uint8Array(32); crypto.getRandomValues(raw);
  const token = btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const token_hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const expires = new Date(now.getTime() + INVITE_DAYS * 86400000);
  const { error: invErr } = await admin.from("client_invitations").insert({ client_id, email, token_hash, created_by: input.created_by, expires_at: expires.toISOString() });
  if (invErr) throw invErr;
  const link = `${origin}/bienvenue?invite=${encodeURIComponent(token)}`;
  return { email, link, type, expires_in_days: INVITE_DAYS, expires_at: expires.toISOString() };
}
