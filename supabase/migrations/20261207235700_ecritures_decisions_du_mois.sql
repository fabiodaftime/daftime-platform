-- Décisions du mois sorties de la fiche de contexte (audit de production du 7 déc. 2026, P2, constats C24 et C26).
-- Avant : « trancher », « chiffre justifié », « écart expliqué », les notes d'audit, le seuil et l'avis vivaient dans
-- contexts.data (value_overrides, audit_reviews), réécrits en entier à chaque geste, sans la valeur jugée.
-- Maintenant : une ligne par décision, jamais réécrite. La plus récente pour (dossier, mois, portée, cible) fait foi ;
-- une ligne « retrait » l'annule. Chaque décision garde la valeur qu'elle jugeait (value) : si le chiffre change
-- ensuite, la décision redevient « à revoir » et ne lève plus la marque de fragilité.
-- Écrite par le moteur (clé de service) ; lue par l'équipe qui a accès au dossier. Additif : une table, une vue, et la
-- copie des décisions existantes (laissées en place dans contexts pour pouvoir revenir en arrière).

create table if not exists public.month_decisions (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  client_id uuid not null references public.clients(id) on delete cascade,
  period date not null,
  -- value : chiffre tranché ; post : revue d'un poste ; check : écart d'un recoupement ; analytic : ratio hors repère ;
  -- materiality : seuil de signification du mois ; conclusion : avis sur le mois.
  scope text not null check (scope in ('value', 'post', 'check', 'analytic', 'materiality', 'conclusion')),
  -- Le poste, le recoupement ou le ratio visé ; « _mois » pour le seuil et l'avis.
  target text not null,
  kind text not null check (kind in ('trancher', 'chiffre_justifie', 'reserve', 'ecart_explique', 'ratio_explique', 'seuil', 'avis', 'retrait')),
  -- Valeur jugée : chiffre retenu (trancher), chiffre revu (poste), écart (recoupement), ratio, seuil.
  value numeric,
  -- Trancher : la valeur que le moteur retenait seul au moment de la décision (une nouvelle pièce qui la change rend
  -- la décision « à revoir »).
  seen_value numeric,
  -- ok / reserve (revue d'un poste), avis (conclusion).
  status text,
  note text,
  author_id uuid,
  author_name text,
  -- ecran : Données / Contrôle qualité ; assistant : réponse en langage naturel ; reprise : copie depuis contexts.
  origin text not null default 'ecran' check (origin in ('ecran', 'assistant', 'reprise')),
  created_at timestamptz not null default now()
);
create index if not exists month_decisions_key on public.month_decisions (client_id, period, scope, target, seq desc);

alter table public.month_decisions enable row level security;
drop policy if exists "month_decisions read by staff" on public.month_decisions;
create policy "month_decisions read by staff" on public.month_decisions for select to authenticated
  using (public.staff_can_access(auth.uid(), client_id));
revoke all on public.month_decisions from anon;
revoke insert, update, delete, truncate on public.month_decisions from authenticated;

-- Les décisions en vigueur : la plus récente par cible, sans les retraits.
create or replace view public.month_decisions_current with (security_invoker = true) as
select d.* from (
  select distinct on (client_id, period, scope, target) *
  from public.month_decisions
  order by client_id, period, scope, target, seq desc
) d
where d.kind <> 'retrait';
revoke all on public.month_decisions_current from anon;
grant select on public.month_decisions_current to authenticated, service_role;

-- Reprise des décisions existantes (version courante de chaque fiche), une seule fois.
-- Valeur jugée d'une revue de poste : le chiffre courant du mois au moment de la reprise ; trancher : la valeur
-- retenue, et ce que le moteur retenait seul (row.auto) s'il est connu. Notes de ratio et d'écart : sans valeur
-- (non calculable ici) ; elles restent valables tant qu'on ne les réécrit pas.
do $$
begin
  if exists (select 1 from public.month_decisions where origin = 'reprise') then return; end if;

  create temporary table _ctx on commit drop as
    select client_id, data, created_at from public.contexts where is_current;
  create temporary table _sd on commit drop as
    select client_id, period, data from public.standardized_data where is_current;

  -- Chiffres tranchés (value_overrides[période][poste] = { value, source, by, at }).
  insert into public.month_decisions (client_id, period, scope, target, kind, value, seen_value, note, author_name, origin, created_at)
  select c.client_id, (left(p.key, 7) || '-01')::date, 'value', d.key, 'trancher',
    (d.value->>'value')::numeric,
    (select case when jsonb_typeof(r->'auto') = 'number' then (r->>'auto')::numeric end
       from _sd s, jsonb_path_query_first(s.data, '$.sections[*].rows[*] ? (@.id == $id)', jsonb_build_object('id', d.key)) r
      where s.client_id = c.client_id and s.period = (left(p.key, 7) || '-01')::date),
    nullif(d.value->>'source', ''), nullif(d.value->>'by', ''), 'reprise',
    coalesce((d.value->>'at')::timestamptz, c.created_at)
  from _ctx c,
    jsonb_each(case when jsonb_typeof(c.data->'value_overrides') = 'object' then c.data->'value_overrides' else '{}'::jsonb end) p,
    jsonb_each(case when jsonb_typeof(p.value) = 'object' then p.value else '{}'::jsonb end) d
  where p.key ~ '^\d{4}-\d{2}' and jsonb_typeof(d.value->'value') = 'number';

  -- Notes d'audit (audit_reviews[période]).
  create temporary table _rv on commit drop as
    select c.client_id, (left(p.key, 7) || '-01')::date as period, p.value as rv, c.created_at
    from _ctx c,
      jsonb_each(case when jsonb_typeof(c.data->'audit_reviews') = 'object' then c.data->'audit_reviews' else '{}'::jsonb end) p
    where p.key ~ '^\d{4}-\d{2}' and jsonb_typeof(p.value) = 'object';

  insert into public.month_decisions (client_id, period, scope, target, kind, value, status, note, author_name, origin, created_at)
  select r.client_id, r.period, 'post', d.key,
    case when d.value->>'status' = 'ok' then 'chiffre_justifie' else 'reserve' end,
    (select case when jsonb_typeof(x->'value') = 'number' then (x->>'value')::numeric end
       from _sd s, jsonb_path_query_first(s.data, '$.sections[*].rows[*] ? (@.id == $id)', jsonb_build_object('id', d.key)) x
      where s.client_id = r.client_id and s.period = r.period),
    d.value->>'status', nullif(d.value->>'note', ''), nullif(d.value->>'by', ''), 'reprise',
    coalesce((d.value->>'at')::timestamptz, r.created_at)
  from _rv r, jsonb_each(case when jsonb_typeof(r.rv->'posts') = 'object' then r.rv->'posts' else '{}'::jsonb end) d
  where d.value->>'status' in ('ok', 'reserve');

  insert into public.month_decisions (client_id, period, scope, target, kind, note, author_name, origin, created_at)
  select r.client_id, r.period, part.scope, d.key, part.kind,
    d.value->>'note', nullif(d.value->>'by', ''), 'reprise', coalesce((d.value->>'at')::timestamptz, r.created_at)
  from _rv r,
    (values ('analytics', 'analytic', 'ratio_explique'), ('checks', 'check', 'ecart_explique')) as part(field, scope, kind),
    jsonb_each(case when jsonb_typeof(r.rv->part.field) = 'object' then r.rv->part.field else '{}'::jsonb end) d
  where coalesce(trim(d.value->>'note'), '') <> '';

  insert into public.month_decisions (client_id, period, scope, target, kind, value, author_name, origin, created_at)
  select r.client_id, r.period, 'materiality', '_mois', 'seuil', (r.rv->>'materiality')::numeric, null, 'reprise', r.created_at
  from _rv r where jsonb_typeof(r.rv->'materiality') = 'number';

  insert into public.month_decisions (client_id, period, scope, target, kind, status, note, author_name, origin, created_at)
  select r.client_id, r.period, 'conclusion', '_mois', 'avis', r.rv->'conclusion'->>'opinion',
    nullif(r.rv->'conclusion'->>'note', ''), nullif(r.rv->'conclusion'->>'by', ''), 'reprise',
    coalesce((r.rv->'conclusion'->>'at')::timestamptz, r.created_at)
  from _rv r where r.rv->'conclusion'->>'opinion' in ('sans_reserve', 'avec_reserves', 'defavorable', 'impossible');
end $$;
