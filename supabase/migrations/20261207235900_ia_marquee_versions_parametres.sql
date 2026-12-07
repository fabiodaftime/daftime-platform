-- Chantier P5 « Ce qui vient de l'IA est marqué et confirmé », lot 4 (audit de production du 7 déc. 2026, C19).
-- Les paramètres du dossier (clients.cost_params : soldes bancaires de référence, tarifs des prestataires de paiement,
-- paramètres de l'établissement…) étaient réécrits sans garder l'état d'avant ni l'auteur. Désormais chaque changement
-- laisse une version : l'état d'avant, l'état d'après, les clés touchées, l'auteur et l'origine (écran, assistant,
-- connecteur ou fonction du serveur). Migration ADDITIVE : une table, un déclencheur, une fonction.

create table if not exists public.client_cost_params_versions (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  previous jsonb,
  cost_params jsonb,
  changed_keys text[] not null default '{}',
  author_id uuid,
  author_name text,
  origin text not null default 'service',
  created_at timestamptz not null default now()
);
create index if not exists client_cost_params_versions_client_idx on public.client_cost_params_versions (client_id, created_at desc);

alter table public.client_cost_params_versions enable row level security;
drop policy if exists "cost params versions read by staff" on public.client_cost_params_versions;
create policy "cost params versions read by staff" on public.client_cost_params_versions for select to authenticated
  using (public.staff_can_access(auth.uid(), client_id));
revoke all on public.client_cost_params_versions from anon;
revoke insert, update, delete, truncate on public.client_cost_params_versions from authenticated;

-- Une version à chaque changement de cost_params. L'auteur et l'origine viennent des réglages de la transaction posés
-- par la fonction qui écrit (app.author_id, app.author_name, app.change_origin), sinon de la session (écran).
-- Un échec ici ne bloque JAMAIS l'écriture des paramètres (connecteurs de nuit compris) : simple avertissement.
create or replace function public.version_cost_params()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when jsonb_typeof(OLD.cost_params) = 'object' then OLD.cost_params else '{}'::jsonb end;
  n jsonb := case when jsonb_typeof(NEW.cost_params) = 'object' then NEW.cost_params else '{}'::jsonb end;
  keys text[];
  uid uuid;
begin
  if OLD.cost_params is not distinct from NEW.cost_params then return NEW; end if;
  begin
    select coalesce(array_agg(k order by k), '{}') into keys
      from (select jsonb_object_keys(n) as k union select jsonb_object_keys(o)) s
      where (n -> s.k) is distinct from (o -> s.k);
    uid := coalesce(nullif(current_setting('app.author_id', true), '')::uuid, auth.uid());
    insert into public.client_cost_params_versions (client_id, previous, cost_params, changed_keys, author_id, author_name, origin)
    values (NEW.id, OLD.cost_params, NEW.cost_params, keys, uid,
      nullif(current_setting('app.author_name', true), ''),
      coalesce(nullif(current_setting('app.change_origin', true), ''), case when auth.uid() is not null then 'ecran' else 'service' end));
  exception when others then
    raise warning 'version des paramètres du dossier non enregistrée : %', sqlerrm;
  end;
  return NEW;
end $$;
revoke all on function public.version_cost_params() from public, anon, authenticated;

drop trigger if exists clients_cost_params_versions on public.clients;
create trigger clients_cost_params_versions after update of cost_params on public.clients
  for each row execute function public.version_cost_params();

-- Soldes de référence et tarifs confirmés par le conseiller depuis l'assistant de standardisation : écrits avec les
-- fusions existantes, dans une seule transaction, signés (auteur, origine « assistant »).
create or replace function public.assistant_apply_cost_params(_client_id uuid, _anchors jsonb, _psp_rates jsonb, _author_id uuid, _author_name text)
returns jsonb language plpgsql set search_path = '' as $$
begin
  perform set_config('app.author_id', coalesce(_author_id::text, ''), true);
  perform set_config('app.author_name', coalesce(_author_name, ''), true);
  perform set_config('app.change_origin', 'assistant', true);
  if jsonb_typeof(_anchors) = 'array' and jsonb_array_length(_anchors) > 0 then
    perform public.merge_bank_anchors(_client_id, _anchors, '{}'::text[], null, true);
  end if;
  if jsonb_typeof(_psp_rates) = 'object' and _psp_rates <> '{}'::jsonb then
    perform public.merge_cost_param(_client_id, 'psp_rates', _psp_rates);
  end if;
  return (select c.cost_params from public.clients c where c.id = _client_id);
end $$;
revoke all on function public.assistant_apply_cost_params(uuid, jsonb, jsonb, uuid, text) from public, anon, authenticated;
grant execute on function public.assistant_apply_cost_params(uuid, jsonb, jsonb, uuid, text) to service_role;
