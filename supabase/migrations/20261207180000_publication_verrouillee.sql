-- Publication verrouillée et génération qui rend compte (audit de production du 7 déc. 2026, P3, C38, C40, C43).
-- Additif : un index, deux tables/fonctions nouvelles, un déclencheur. Rien n'est supprimé.

-- 1) Doublons de versions publiées : seuls des dossiers de test en avaient (Manify démo 2026-08, Le Pavillon Démo
--    2026-11). Pour ceux-là, on garde la version publiée la plus récente (celle que voit le client) et les plus anciennes
--    repassent en « validé », historique tenu. Un vrai dossier avec des doublons fait échouer la migration : on ne
--    touche jamais aux données d'un client, on s'arrête et on le signale.
with dup as (
  select d.id, d.client_id, d.period, d.version,
         max(d.version) over (partition by d.client_id, d.period) as keep_version
  from public.dashboards d
  join public.clients c on c.id = d.client_id
  where d.status = 'publie' and c.category = 'test'
), down as (
  update public.dashboards x set status = 'valide'
  from dup where x.id = dup.id and dup.version < dup.keep_version
  returning x.id, dup.keep_version
)
insert into public.dashboard_status_history (dashboard_id, from_status, to_status, changed_by, note)
select id, 'publie', 'valide', null, format('Une seule version publiée par mois : remplacée par la version %s', keep_version) from down;

do $$
begin
  if exists (select 1 from public.dashboards where status = 'publie' group by client_id, period having count(*) > 1) then
    raise exception 'Des dossiers clients ont plusieurs versions publiées pour un même mois : à trancher avant de poser l''index.';
  end if;
end $$;

-- 2) Une seule version publiée par dossier et par mois, garantie par la base.
create unique index if not exists dashboards_one_published_per_month
  on public.dashboards (client_id, period) where status = 'publie';

-- 3) Une nouvelle version ne naît jamais publiée : re-rendu compris (C43), elle naît en revue. Publier reste un geste
--    à part (set_dashboard_status). Sans cela, un re-rendu d'un rapport publié se heurterait à l'index ci-dessus.
create or replace function public.dashboards_insert_not_published()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.status = 'publie' then new.status := 'revue'; end if;
  return new;
end $$;
create or replace trigger dashboards_insert_not_published before insert on public.dashboards
  for each row execute function public.dashboards_insert_not_published();

-- 4) Publier, dépublier, changer le statut d'un rapport : un seul geste côté serveur. Vérifie l'accès au dossier,
--    retire l'ancienne version publiée du mois et note chaque changement dans l'historique, dans la même transaction.
create or replace function public.set_dashboard_status(_dashboard_id uuid, _status public.dashboard_status, _note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _uid uuid := auth.uid();
  d public.dashboards%rowtype;
  o record;
  retired jsonb := '[]'::jsonb;
  supervised boolean;
begin
  if _uid is null then raise exception 'Connexion requise' using errcode = '28000'; end if;
  select * into d from public.dashboards where id = _dashboard_id;
  if not found then raise exception 'Rapport introuvable' using errcode = 'P0002'; end if;
  if not public.staff_can_access(_uid, d.client_id) then raise exception 'Accès refusé à ce dossier' using errcode = '42501'; end if;
  if _status = 'publie' then
    select coalesce(c.requires_supervision, false) into supervised from public.clients c where c.id = d.client_id;
    if supervised and not public.is_staff_unscoped(_uid) then
      raise exception 'Dossier sous supervision : la publication revient à un manager' using errcode = '42501';
    end if;
  end if;

  -- Deux gestes sur le même mois passent l'un après l'autre.
  perform pg_advisory_xact_lock(hashtextextended('dashboards:status:' || d.client_id::text || ':' || d.period::text, 0));
  select * into d from public.dashboards where id = _dashboard_id for update;
  perform set_config('daftime.dashboard_status_fn', 'on', true);

  -- Les autres versions publiées du mois repassent en « validé » : en publiant (le client voit la nouvelle) comme en
  -- dépubliant (une ancienne version ne réapparaît pas chez le client).
  if _status = 'publie' or d.status = 'publie' then
    for o in select x.id, x.version from public.dashboards x
             where x.client_id = d.client_id and x.period = d.period and x.status = 'publie' and x.id <> d.id
             for update loop
      update public.dashboards set status = 'valide' where id = o.id;
      insert into public.dashboard_status_history (dashboard_id, from_status, to_status, changed_by, note)
      values (o.id, 'publie', 'valide', _uid,
              case when _status = 'publie' then format('Remplacée par la version %s', d.version)
                   else format('Retirée de l''espace client avec la version %s', d.version) end);
      retired := retired || jsonb_build_object('id', o.id, 'version', o.version);
    end loop;
  end if;

  if d.status is distinct from _status then
    update public.dashboards set status = _status where id = d.id;
    insert into public.dashboard_status_history (dashboard_id, from_status, to_status, changed_by, note)
    values (d.id, d.status, _status, _uid, nullif(btrim(coalesce(_note, '')), ''));
  end if;

  return jsonb_build_object('id', d.id, 'version', d.version, 'from', d.status, 'to', _status, 'retired', retired);
end $$;
revoke all on function public.set_dashboard_status(uuid, public.dashboard_status, text) from public, anon;
grant execute on function public.set_dashboard_status(uuid, public.dashboard_status, text) to authenticated;

-- 5) État des générations de rapport (C38) : en cours, échouée avec sa cause, ou terminée. Écrit par la fonction
--    generate-dashboard (clé de service) ; lu par l'équipe qui a accès au dossier. Le client n'y a pas accès.
create table if not exists public.dashboard_generations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  period date not null,
  status text not null default 'en_cours' check (status in ('en_cours', 'terminee', 'echec')),
  error text,
  dashboard_id uuid references public.dashboards(id) on delete set null,
  standardized_data_id uuid,
  engine_version text,
  models jsonb,
  ai_calls jsonb,
  started_by uuid,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  finished_at timestamptz
);
-- Une seule génération en cours par dossier et par mois.
create unique index if not exists dashboard_generations_one_running
  on public.dashboard_generations (client_id, period) where status = 'en_cours';
create index if not exists dashboard_generations_client_period
  on public.dashboard_generations (client_id, period, started_at desc);
alter table public.dashboard_generations enable row level security;
create policy "dashboard_generations readable by staff" on public.dashboard_generations
  for select to authenticated using (public.staff_can_access(auth.uid(), client_id));

-- Prise du verrou de génération. Une génération restée « en cours » au-delà de son expiration (fonction arrêtée) passe
-- en échec et libère la place. Renvoie {ok:true,id} ou {ok:false,running:{…}} si une génération du mois tourne.
create or replace function public.start_dashboard_generation(
  _client_id uuid, _period date, _user_id uuid,
  _standardized_data_id uuid default null, _engine_version text default null, _models jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r record;
  new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('dashboards:generate:' || _client_id::text || ':' || _period::text, 0));
  update public.dashboard_generations
     set status = 'echec', finished_at = now(),
         error = 'La génération ne s''est pas terminée dans les 10 minutes : elle a été interrompue (fonction arrêtée).'
   where client_id = _client_id and period = _period and status = 'en_cours' and expires_at <= now();
  select id, started_at, started_by, expires_at into r
    from public.dashboard_generations
   where client_id = _client_id and period = _period and status = 'en_cours' limit 1;
  if found then
    return jsonb_build_object('ok', false, 'running', jsonb_build_object('id', r.id, 'started_at', r.started_at, 'started_by', r.started_by, 'expires_at', r.expires_at));
  end if;
  insert into public.dashboard_generations (client_id, period, started_by, standardized_data_id, engine_version, models)
  values (_client_id, _period, _user_id, _standardized_data_id, _engine_version, _models)
  returning id into new_id;
  return jsonb_build_object('ok', true, 'id', new_id);
end $$;
revoke all on function public.start_dashboard_generation(uuid, date, uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.start_dashboard_generation(uuid, date, uuid, uuid, text, jsonb) to service_role;
