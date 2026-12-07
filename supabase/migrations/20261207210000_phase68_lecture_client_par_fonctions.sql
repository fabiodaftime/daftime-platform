-- Phase 68 — ce que le client peut lire se limite à ce qu'on a validé pour lui (vérification de l'interface client,
-- 7 déc. 2026, constats A3 à A5).
--
-- Jusqu'ici, le client lisait directement les lignes entières de `clients`, `dashboards` et `files` de son dossier.
-- L'écran n'affichait pas tout, mais les outils du navigateur montraient :
--   - sur le dossier : `dashboard_guidance` (consignes tirées des calls), `category`, `cost_params` ;
--   - sur ses pièces : `doc_note` (note de l'équipe sur la pièce) ;
--   - sur le rapport : `points_auto` (les points de l'IA remplacés par le conseiller), le détail des contrôles
--     (`reliability`).
--
-- Cette migration ajoute quatre fonctions de lecture qui ne rendent que la part destinée au client, plus deux contrôles
-- à l'écriture. L'espace client et `client-chat` passent par ces fonctions. La lecture directe des trois tables est
-- refermée aux comptes hors équipe par la migration suivante (phase68b), appliquée après la mise en ligne du front.
-- Additive : quatre fonctions et deux règles restrictives. Rien d'existant n'est modifié.

-- 1. Le dossier vu par le client : nom, devise, logo, type d'activité, conseiller. Rien de plus.
create or replace function public.client_space_dossier(_client_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
           'id', c.id, 'name', c.name, 'currency', c.currency, 'logo_url', c.logo_url,
           'activity_types', (select jsonb_build_object('slug', a.slug, 'config', a.config) from public.activity_types a where a.id = c.activity_type_id),
           'advisor', (select jsonb_build_object('name', v.name, 'email', v.email, 'whatsapp', v.whatsapp, 'photo_url', v.photo_url, 'booking_url', v.booking_url)
                         from public.advisors v where v.id = c.advisor_id))
    from public.clients c
   where c.id = _client_id and public.has_client_access(auth.uid(), _client_id)
$$;

-- 2. Les dossiers ouverts à l'utilisateur (choix du dossier au retour d'une connexion de caisse).
create or replace function public.client_dossiers() returns table (id uuid, name text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name from public.clients c where public.has_client_access(auth.uid(), c.id) order by c.name
$$;

-- 3. Les rapports publiés du dossier, sans les traces internes. Le HTML seulement sur demande (il est lourd).
create or replace function public.client_reports(_client_id uuid, _period date default null, _with_html boolean default false)
returns table (id uuid, period date, version integer, created_at timestamptz, updated_at timestamptz, html text, data_json jsonb)
language sql stable security definer set search_path = public as $$
  select d.id, d.period, d.version, d.created_at, d.updated_at,
         case when _with_html then d.html end,
         coalesce(d.data_json, '{}'::jsonb) - array['points_auto', 'points_manual', 'reliability', 'meta']
    from public.dashboards d
   where public.has_client_access(auth.uid(), _client_id)
     and d.client_id = _client_id and d.status = 'publie'
     and (_period is null or d.period = _period)
   order by d.period desc, d.version desc
$$;

-- 4. Les pièces envoyées pour un mois : nom, chemin, date, et seulement « pas retenue » à la place du classement.
create or replace function public.client_files(_client_id uuid, _period date)
returns table (id uuid, original_name text, storage_path text, created_at timestamptz, ignored boolean)
language sql stable security definer set search_path = public as $$
  select f.id, f.original_name, f.storage_path, f.created_at, coalesce(f.doc_role = 'ignore', false)
    from public.files f
   where public.has_client_access(auth.uid(), _client_id)
     and f.client_id = _client_id and f.period = _period
   order by f.created_at desc
$$;

revoke all on function public.client_space_dossier(uuid) from public, anon;
revoke all on function public.client_dossiers() from public, anon;
revoke all on function public.client_reports(uuid, date, boolean) from public, anon;
revoke all on function public.client_files(uuid, date) from public, anon;
grant execute on function public.client_space_dossier(uuid) to authenticated;
grant execute on function public.client_dossiers() to authenticated;
grant execute on function public.client_reports(uuid, date, boolean) to authenticated;
grant execute on function public.client_files(uuid, date) to authenticated;

-- 5. A4 : une ligne d'activité ne s'écrit que dans un dossier ouvert à son auteur (avant : seul l'auteur était vérifié).
drop policy if exists "activity_log insert within own dossiers" on public.activity_log;
create policy "activity_log insert within own dossiers" on public.activity_log
  as restrictive for insert to authenticated
  with check (case when client_id is null then public.is_staff(auth.uid()) else public.has_client_access(auth.uid(), client_id) end);

-- 6. A5 : hors équipe, une pièce déclarée doit être rangée dans le dossier du client (chemin « <client_id>/… »).
--    Les 326 pièces existantes respectent déjà cette règle (vérifié le 7 déc. 2026).
drop policy if exists "files insert inside the dossier folder" on public.files;
create policy "files insert inside the dossier folder" on public.files
  as restrictive for insert to authenticated
  with check (public.is_staff(auth.uid()) or (storage_path like client_id::text || '/%' and storage_path not like '%..%'));
