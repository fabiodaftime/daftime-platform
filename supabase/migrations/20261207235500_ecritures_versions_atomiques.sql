-- Versions atomiques (audit de production du 7 déc. 2026, P2, constat C23).
-- Créer une version courante se faisait en trois temps depuis le moteur (retirer la marque courante, calculer le
-- numéro, insérer) : si l'insertion échouait, le mois restait sans version courante ; si deux enregistrements se
-- croisaient, il pouvait y en avoir deux. version_insert fait les trois dans une seule transaction, une clé à la fois
-- (verrou de transaction par clé). Additif : une fonction, réservée au moteur (clé de service).
--
-- _table           : standardized_data et dashboards (clé client_id + period), contexts (clé client_id).
-- _key             : la clé logique, ex. {"client_id": "...", "period": "2026-11-01"}.
-- _row             : les colonnes de la nouvelle version (id, version et is_current sont fixés ici).
-- _make_current    : false = version gardée pour la trace sans devenir courante (garde-fou « plus pauvre »).
-- _check_current   : true = refus (SQLSTATE PT409, HTTP 409) si la version courante n'est plus _expected_current
--                    (null = « aucune version courante attendue »).
-- Renvoie la ligne insérée (jsonb).

create or replace function public.version_insert(
  _table text,
  _key jsonb,
  _row jsonb,
  _make_current boolean default true,
  _expected_current uuid default null,
  _check_current boolean default false
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  _where text;
  _cur uuid;
  _next int;
  _full jsonb;
  _cols text;
  _bad text;
  _out jsonb;
begin
  if _table = 'contexts' then
    if coalesce(_key->>'client_id', '') = '' then raise exception 'version_insert : client_id manquant' using errcode = '22023'; end if;
    _where := 'client_id = ($1->>''client_id'')::uuid';
  elsif _table in ('standardized_data', 'dashboards') then
    if coalesce(_key->>'client_id', '') = '' or coalesce(_key->>'period', '') = '' then
      raise exception 'version_insert : client_id et period requis' using errcode = '22023';
    end if;
    _where := 'client_id = ($1->>''client_id'')::uuid and period = ($1->>''period'')::date';
  else
    raise exception 'version_insert : table non versionnée (%)', _table using errcode = '22023';
  end if;

  -- Une seule création de version à la fois pour une même clé : la seconde attend la fin de la première.
  perform pg_advisory_xact_lock(hashtextextended(
    _table || ':' || (_key->>'client_id')::uuid::text || ':' || coalesce((_key->>'period')::date::text, ''), 0));

  execute format('select id from public.%I where %s and is_current order by version desc limit 1', _table, _where)
    using _key into _cur;
  if _check_current and _cur is distinct from _expected_current then
    raise exception 'La version courante a changé depuis le chargement de l''écran : recharge la page avant de recommencer.'
      using errcode = 'PT409', detail = coalesce(_cur::text, 'aucune');
  end if;

  if _make_current then
    execute format('update public.%I set is_current = false where %s and is_current', _table, _where) using _key;
  end if;
  execute format('select coalesce(max(version), 0) + 1 from public.%I where %s', _table, _where) using _key into _next;

  _full := (coalesce(_row, '{}'::jsonb) - 'id' - 'version' - 'is_current')
    || jsonb_build_object('client_id', _key->'client_id')
    || case when _table = 'contexts' then '{}'::jsonb else jsonb_build_object('period', _key->'period') end
    || jsonb_build_object('version', _next, 'is_current', _make_current);

  select string_agg(format('%I', j.k), ', ') filter (where a.attname is not null),
         string_agg(j.k, ', ') filter (where a.attname is null)
    into _cols, _bad
    from jsonb_object_keys(_full) as j(k)
    left join pg_attribute a
      on a.attrelid = format('public.%I', _table)::regclass and a.attname = j.k and a.attnum > 0 and not a.attisdropped;
  if _bad is not null then
    raise exception 'version_insert : colonne inconnue dans % (%)', _table, _bad using errcode = '42703';
  end if;

  execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1) returning to_jsonb(%1$I.*)',
    _table, _cols) using _full into _out;
  return _out;
end $$;

revoke all on function public.version_insert(text, jsonb, jsonb, boolean, uuid, boolean) from public, anon, authenticated;
grant execute on function public.version_insert(text, jsonb, jsonb, boolean, uuid, boolean) to service_role;

comment on function public.version_insert(text, jsonb, jsonb, boolean, uuid, boolean) is
  'Nouvelle version d''une table versionnée (contexts, standardized_data, dashboards) en une transaction : marque courante retirée, numéro suivant, insertion. Refus PT409 si _check_current et que la version courante n''est plus _expected_current.';
