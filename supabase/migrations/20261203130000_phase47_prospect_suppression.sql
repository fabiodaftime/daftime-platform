-- Phase 47 — Suppression d'un envoi prospect depuis /admin/prospects (demande + fichiers).
--
-- La landing /restauration promet qu'un prospect peut demander la suppression de ses documents.
-- Jusqu'ici l'écran admin savait lire et télécharger, pas supprimer : il fallait passer par le
-- tableau de bord Supabase. On ouvre la suppression aux super_admin, et à eux seuls.
--
-- Additif. Les fichiers se suppriment par l'API Storage (jamais par SQL : Supabase l'interdit pour
-- ne pas laisser d'objets orphelins) ; elle exige une politique DELETE en plus de la politique SELECT
-- déjà posée en phase 46.

grant delete on public.prospect_submissions to authenticated;

drop policy if exists "Super admins suppriment les envois prospects" on public.prospect_submissions;
create policy "Super admins suppriment les envois prospects"
  on public.prospect_submissions for delete to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Super admins suppriment les fichiers prospects" on storage.objects;
create policy "Super admins suppriment les fichiers prospects"
  on storage.objects for delete to authenticated
  using (bucket_id = 'prospect-uploads' and public.has_role(auth.uid(), 'super_admin'));
