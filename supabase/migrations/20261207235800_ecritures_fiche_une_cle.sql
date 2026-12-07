-- Fiche de contexte : chaque écriture ne réécrit que sa clé (audit de production du 7 déc. 2026, P2, constat C24).
-- Avant : chaque écrivain (règles bancaires, lecture du site, document, assistant, qualification IA des débits, ratios,
-- note d'adaptation du rapport) relisait la fiche, la recopiait en entier avec sa modification et l'enregistrait.
-- Deux écritures proches : la seconde effaçait la première (une règle validée pendant une lecture du mois disparaissait).
-- Maintenant : context_write relit la fiche courante dans la transaction, sous le même verrou que version_insert, y
-- applique seulement les opérations demandées (chemin → valeur, suppression, ajout à une liste) et crée la version
-- suivante par version_insert. Rien ne change si les opérations ne changent rien.
-- _check_current : refus PT409 si la version courante n'est plus _expected_current (l'écrivain a calculé sa valeur
-- d'après cette version : il relit et recommence, voir _shared/contextWrite.ts).
-- Additif : une fonction, réservée à la clé de service (les fonctions du moteur).

create or replace function public.context_write(
  _client_id uuid,
  _ops jsonb,
  _created_by uuid default null,
  _source_file_id uuid default null,
  _expected_current uuid default null,
  _check_current boolean default false
) returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  _cur_id uuid;
  _cur_data jsonb;
  _data jsonb;
  _op jsonb;
  _path text[];
  _n int;
  _i int;
  _arr jsonb;
  _keep int;
begin
  if _client_id is null then raise exception 'context_write : client_id manquant' using errcode = '22023'; end if;
  if jsonb_typeof(_ops) is distinct from 'array' then raise exception 'context_write : _ops doit être une liste' using errcode = '22023'; end if;

  -- Même verrou que version_insert pour la fiche de ce dossier : relecture, modification et nouvelle version d'un bloc.
  perform pg_advisory_xact_lock(hashtextextended('contexts:' || _client_id::text || ':', 0));

  select id, data into _cur_id, _cur_data
  from public.contexts where client_id = _client_id and is_current order by version desc limit 1;
  if _check_current and _cur_id is distinct from _expected_current then
    raise exception 'La fiche de contexte a changé pendant le calcul : relis-la et recommence.'
      using errcode = 'PT409', detail = coalesce(_cur_id::text, 'aucune');
  end if;

  _data := case when jsonb_typeof(_cur_data) = 'object' then _cur_data else '{}'::jsonb end;

  for _op in select value from jsonb_array_elements(_ops) loop
    if jsonb_typeof(_op->'path') is distinct from 'array' then raise exception 'context_write : chemin manquant' using errcode = '22023'; end if;
    _path := array(select jsonb_array_elements_text(_op->'path'));
    _n := coalesce(array_length(_path, 1), 0);
    if _n = 0 then raise exception 'context_write : chemin vide' using errcode = '22023'; end if;

    if _op ? 'delete' then
      _data := _data #- _path;
      continue;
    end if;

    -- Objets intermédiaires créés au besoin (ex. dashboard_tailoring → mois).
    for _i in 1 .. _n - 1 loop
      if jsonb_typeof(_data #> _path[1:_i]) is distinct from 'object' then
        _data := jsonb_set(_data, _path[1:_i], '{}'::jsonb, true);
      end if;
    end loop;

    if _op ? 'append' then
      -- Ajout à une liste : drop retire d'abord les éléments qui contiennent cet objet (ex. l'ancienne lecture du site),
      -- keep garde les N derniers.
      _arr := _data #> _path;
      if jsonb_typeof(_arr) is distinct from 'array' then _arr := '[]'::jsonb; end if;
      if jsonb_typeof(_op->'drop') = 'object' then
        _arr := (select coalesce(jsonb_agg(e order by n), '[]'::jsonb)
                 from jsonb_array_elements(_arr) with ordinality t(e, n) where not (e @> (_op->'drop')));
      end if;
      _arr := _arr || jsonb_build_array(_op->'append');
      _keep := case when jsonb_typeof(_op->'keep') = 'number' then (_op->>'keep')::int end;
      if _keep is not null and _keep > 0 and jsonb_array_length(_arr) > _keep then
        _arr := (select coalesce(jsonb_agg(e order by n), '[]'::jsonb)
                 from jsonb_array_elements(_arr) with ordinality t(e, n) where n > jsonb_array_length(_arr) - _keep);
      end if;
      _data := jsonb_set(_data, _path, _arr, true);
    elsif _op ? 'value' then
      _data := jsonb_set(_data, _path, _op->'value', true);
    else
      raise exception 'context_write : opération inconnue (value, delete ou append attendu)' using errcode = '22023';
    end if;
  end loop;

  -- Rien ne change : pas de nouvelle version.
  if _cur_id is not null and _data = _cur_data then
    return (select to_jsonb(c) from public.contexts c where c.id = _cur_id) || jsonb_build_object('unchanged', true);
  end if;

  return public.version_insert('contexts', jsonb_build_object('client_id', _client_id),
    jsonb_build_object('data', _data, 'created_by', _created_by, 'source_file_id', _source_file_id),
    true, _cur_id, true);
end;
$$;

revoke all on function public.context_write(uuid, jsonb, uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.context_write(uuid, jsonb, uuid, uuid, uuid, boolean) to service_role;

comment on function public.context_write(uuid, jsonb, uuid, uuid, uuid, boolean) is
  'Écrit dans la fiche de contexte courante, relue dans la transaction, seulement les clés demandées ({path, value} | {path, delete} | {path, append, drop?, keep?}), puis crée la version suivante (version_insert). Refus PT409 si _check_current et que la version courante n''est plus _expected_current.';
