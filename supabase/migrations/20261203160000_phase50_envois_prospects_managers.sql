-- Phase 50 — Les managers lisent et suivent les envois de documents des prospects.
--
-- Demande de Fabio (3 déc. 2026) : Clément, manager, gère une partie du processus commercial et doit voir les
-- documents envoyés depuis la landing /restauration. Jusqu'ici : super_admin seulement (phases 46 et 47).
--
-- Additif : on AJOUTE des politiques pour l'équipe qui voit tous les dossiers (admin, manager, super_admin :
-- is_staff_unscoped, phase 45). Les politiques super_admin existantes restent. Un collaborateur n'y a pas accès.
-- La suppression (demande et fichiers) reste réservée au super_admin (phase 47, inchangée).

drop policy if exists "L'équipe tous dossiers lit les envois prospects" on public.prospect_submissions;
create policy "L'équipe tous dossiers lit les envois prospects"
  on public.prospect_submissions for select to authenticated
  using (public.is_staff_unscoped(auth.uid()));

drop policy if exists "L'équipe tous dossiers suit les envois prospects" on public.prospect_submissions;
create policy "L'équipe tous dossiers suit les envois prospects"
  on public.prospect_submissions for update to authenticated
  using (public.is_staff_unscoped(auth.uid()))
  with check (public.is_staff_unscoped(auth.uid()));

drop policy if exists "L'équipe tous dossiers lit les fichiers prospects" on storage.objects;
create policy "L'équipe tous dossiers lit les fichiers prospects"
  on storage.objects for select to authenticated
  using (bucket_id = 'prospect-uploads' and public.is_staff_unscoped(auth.uid()));
