// ⑩ client-access — accès d'un CLIENT à son espace (/client/:id). Staff uniquement.
//   list   : personnes ayant accès au dossier ;
//   invite : crée le compte si besoin + rôle « client » sur le dossier, et renvoie un LIEN D'ACCÈS que le
//            conseiller envoie lui-même (aucun e-mail automatique). Le lien porte une INVITATION DAFTIME valable
//            7 jours (jeton aléatoire, stocké haché, usage unique — table client_invitations) : au clic, /bienvenue
//            appelle client-invite-accept qui génère le lien de connexion Supabase, consommé aussitôt. La durée des
//            liens Supabase (1 h) est un réglage d'authentification PARTAGÉ avec la prod Lovable : on n'y touche pas.
//   revoke : retire l'accès au dossier (le compte reste).
// Body: { action, client_id, email?, user_id?, origin }

import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { InviteError, inviteClient } from "../_shared/clientInvite.ts";


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin, user: staff } = guard;
    const body = await req.json().catch(() => ({}));
    const { action, client_id } = body as { action?: string; client_id?: string };
    if (!client_id) return json({ error: "client_id requis" }, 400);
    const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden;

    if (action === "list") {
      const { data: roles } = await admin.from("user_roles").select("id, user_id, created_at").eq("client_id", client_id).eq("role", "client");
      const people = [];
      for (const r of (roles ?? []) as { id: string; user_id: string; created_at: string }[]) {
        const { data } = await admin.auth.admin.getUserById(r.user_id);
        people.push({ role_id: r.id, user_id: r.user_id, email: data.user?.email ?? "?", since: r.created_at, last_sign_in_at: data.user?.last_sign_in_at ?? null });
      }
      return json({ people });
    }

    if (action === "revoke") {
      const { user_id } = body as { user_id?: string };
      if (!user_id) return json({ error: "user_id requis" }, 400);
      await admin.from("user_roles").delete().eq("client_id", client_id).eq("user_id", user_id).eq("role", "client");
      // Les invitations encore ouvertes pour cette personne ne doivent plus permettre d'entrer.
      const { data: u } = await admin.auth.admin.getUserById(user_id);
      if (u.user?.email) await admin.from("client_invitations").update({ revoked_at: new Date().toISOString() })
        .eq("client_id", client_id).eq("email", u.user.email.toLowerCase()).is("used_at", null).is("revoked_at", null);
      return json({ ok: true });
    }

    if (action === "invite") {
      try {
        const r = await inviteClient(admin, { client_id, email: String((body as { email?: string }).email ?? ""), origin: String((body as { origin?: string }).origin ?? ""), created_by: staff?.id ?? null });
        return json({ ok: true, ...r });
      } catch (e) {
        if (e instanceof InviteError) return json({ error: e.message }, e.status);
        throw e;
      }
    }
    return json({ error: "action inconnue" }, 400);
  } catch (e) {
    console.error("client-access:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
