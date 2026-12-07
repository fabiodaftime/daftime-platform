-- Valider et Enregistrer, gestes du serveur (audit de production du 7 déc. 2026, P2, constats C23 et C25).
-- Avant : l'écran recopiait le versioning et validait les chiffres qu'il avait en mémoire. Si le mois avait été relu
-- entre-temps (nouvelle pièce, décision), l'ancienne lecture redevenait la version courante et validée, sans le nom de
-- la personne qui validait.
-- Maintenant :
--   validate_standardized_month : nouvelle version à partir de la version courante relue en base, avec
--     meta.validated, meta.validated_at, meta.validated_by (et meta.validated_by_name pour l'affichage) ;
--   save_standardized_month : nouvelle version à partir des chiffres saisis dans l'écran (mois sans modèle) ;
--   les deux refusent (SQLSTATE PT409, HTTP 409) si la version courante n'est plus celle que l'écran a chargée.
-- Tout membre de l'équipe qui a accès au dossier peut valider (staff_can_access). Une relecture repasse le mois en
-- « non validé », comme avant. Une saisie à la main aussi : les chiffres validés ne sont plus les mêmes.
-- Puis une seule version courante par clé, garantie par la base (index uniques partiels). Vérifié avant : aucune clé
-- n'a deux versions courantes (7 déc. 2026). Additif : deux fonctions, trois index.

create or replace function public.validate_standardized_month(_client_id uuid, _period date, _seen_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _uid uuid := auth.uid();
  cur public.standardized_data%rowtype;
  _name text;
  _meta jsonb;
  _v jsonb;
begin
  if _uid is null then raise exception 'Connexion requise' using errcode = '28000'; end if;
  if not public.staff_can_access(_uid, _client_id) then raise exception 'Accès refusé à ce dossier' using errcode = '42501'; end if;
  select * into cur from public.standardized_data
    where client_id = _client_id and period = _period and is_current order by version desc limit 1;
  if not found then
    raise exception 'Aucun chiffre lu à valider : lance d''abord la lecture (Données › Lecture).' using errcode = 'P0002';
  end if;
  if cur.id is distinct from _seen_id then
    raise exception 'Les chiffres du mois ont changé depuis l''ouverture de l''écran (relecture, décision ou validation) : relis-les avant de valider.'
      using errcode = 'PT409', detail = cur.id::text;
  end if;
  if (case when jsonb_typeof(cur.data->'sections') = 'array' then jsonb_array_length(cur.data->'sections') = 0 else true end) then
    raise exception 'Aucun chiffre lu à valider : lance d''abord la lecture (Données › Lecture).' using errcode = '22023';
  end if;
  if cur.data->'meta'->'validation'->>'ok' = 'false' then
    raise exception 'Validation impossible, il reste des points bloquants : %',
      coalesce((select string_agg(x, ' · ') from jsonb_array_elements_text(
        case when jsonb_typeof(cur.data->'meta'->'validation'->'blocking') = 'array' then cur.data->'meta'->'validation'->'blocking' else '[]'::jsonb end) x), '')
      using errcode = '22023';
  end if;
  -- Déjà validé : rien à refaire.
  if cur.data->'meta'->>'validated' = 'true' then
    return jsonb_build_object('id', cur.id, 'version', cur.version, 'already', true);
  end if;

  select nullif(left(coalesce(nullif(p.full_name, ''), split_part(coalesce(p.email, ''), '@', 1)), 80), '')
    into _name from public.profiles p where p.id = _uid;
  _meta := (case when jsonb_typeof(cur.data->'meta') = 'object' then cur.data->'meta' else '{}'::jsonb end)
    || jsonb_build_object('validated', true, 'validated_at', now(), 'validated_by', _uid)
    || case when _name is null then '{}'::jsonb else jsonb_build_object('validated_by_name', _name) end;

  _v := public.version_insert('standardized_data', jsonb_build_object('client_id', _client_id, 'period', _period),
    jsonb_build_object(
      'activity_type_id', coalesce(cur.activity_type_id, (select c.activity_type_id from public.clients c where c.id = _client_id)),
      'data', jsonb_set(cur.data, '{meta}', _meta, true),
      'missing_items', cur.missing_items, 'source', 'manual', 'created_by', _uid),
    true, _seen_id, true);
  return jsonb_build_object('id', _v->'id', 'version', _v->'version', 'validated_at', _meta->'validated_at', 'validated_by_name', _name);
end $$;

create or replace function public.save_standardized_month(_client_id uuid, _period date, _seen_id uuid, _data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  _uid uuid := auth.uid();
  cur public.standardized_data%rowtype;
  _meta jsonb;
  _v jsonb;
begin
  if _uid is null then raise exception 'Connexion requise' using errcode = '28000'; end if;
  if not public.staff_can_access(_uid, _client_id) then raise exception 'Accès refusé à ce dossier' using errcode = '42501'; end if;
  if (case when jsonb_typeof(_data->'sections') = 'array' then jsonb_array_length(_data->'sections') = 0 else true end) then
    raise exception 'Aucune donnée à enregistrer.' using errcode = '22023';
  end if;
  select * into cur from public.standardized_data
    where client_id = _client_id and period = _period and is_current order by version desc limit 1;
  if cur.id is distinct from _seen_id then
    raise exception 'Les chiffres du mois ont changé depuis l''ouverture de l''écran (relecture, décision ou validation) : tes modifications ne sont pas enregistrées. Note-les, recharge la page et refais-les sur les nouveaux chiffres.'
      using errcode = 'PT409', detail = coalesce(cur.id::text, 'aucune');
  end if;
  -- Une saisie à la main change les chiffres : la validation précédente ne vaut plus pour eux.
  _meta := (case when jsonb_typeof(_data->'meta') = 'object' then _data->'meta' else '{}'::jsonb end)
    - 'validated' - 'validated_at' - 'validated_by' - 'validated_by_name';
  _v := public.version_insert('standardized_data', jsonb_build_object('client_id', _client_id, 'period', _period),
    jsonb_build_object(
      'activity_type_id', coalesce(cur.activity_type_id, (select c.activity_type_id from public.clients c where c.id = _client_id)),
      'data', jsonb_set(_data, '{meta}', _meta, true),
      'missing_items', coalesce(cur.missing_items, '[]'::jsonb), 'source', 'manual', 'created_by', _uid),
    true, _seen_id, true);
  return jsonb_build_object('id', _v->'id', 'version', _v->'version');
end $$;

revoke all on function public.validate_standardized_month(uuid, date, uuid) from public, anon;
revoke all on function public.save_standardized_month(uuid, date, uuid, jsonb) from public, anon;
grant execute on function public.validate_standardized_month(uuid, date, uuid) to authenticated, service_role;
grant execute on function public.save_standardized_month(uuid, date, uuid, jsonb) to authenticated, service_role;

-- Une seule version courante par clé.
create unique index if not exists standardized_data_one_current on public.standardized_data (client_id, period) where is_current;
create unique index if not exists dashboards_one_current on public.dashboards (client_id, period) where is_current;
create unique index if not exists contexts_one_current on public.contexts (client_id) where is_current;
