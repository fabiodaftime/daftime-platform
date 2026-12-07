-- Phase 68b — À APPLIQUER APRÈS LA MISE EN LIGNE du front et de client-chat de la phase 68.
--
-- Hors équipe, plus de lecture directe des lignes de `clients`, `dashboards` et `files` : l'espace client et
-- client-chat passent par client_space_dossier, client_reports, client_files et client_dossiers (phase 68), qui ne
-- rendent que la part destinée au client. L'équipe n'est pas concernée (ses règles d'accès par dossier restent).
-- Avant d'appliquer, vérifié le 7 déc. 2026 :
--   - aucune règle d'une autre table, aucune vue et aucune fonction appelée avec les droits de l'appelant ne lit
--     ces trois tables ;
--   - le client écrit dans `files` sans relire la ligne (pas de RETURNING), ce que cette règle ne bloque pas.
-- Additive : trois règles restrictives.

drop policy if exists "clients read by staff only (client: client_space_dossier)" on public.clients;
create policy "clients read by staff only (client: client_space_dossier)" on public.clients
  as restrictive for select to authenticated using (public.is_staff(auth.uid()));

drop policy if exists "dashboards read by staff only (client: client_reports)" on public.dashboards;
create policy "dashboards read by staff only (client: client_reports)" on public.dashboards
  as restrictive for select to authenticated using (public.is_staff(auth.uid()));

drop policy if exists "files read by staff only (client: client_files)" on public.files;
create policy "files read by staff only (client: client_files)" on public.files
  as restrictive for select to authenticated using (public.is_staff(auth.uid()));
