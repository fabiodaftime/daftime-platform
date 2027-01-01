-- Phase 94 — Prospection : « déjà connu de Daftime ? »
--
-- Avant qu'une analyse parte à froid, l'équipe doit savoir si le restaurateur a déjà laissé ses coordonnées : lead du
-- suivi commercial, e-book téléchargé, formulaire de la landing, client, lead Hong Kong, désinscription, ou une autre
-- fiche de prospection. prospect_known_matches() compare chaque fiche pas encore close à ces contacts et rend une
-- ligne par rapprochement. L'onglet Prospection s'en sert pour avertir ; il ne bloque rien.
--
-- Ce que la fonction compare, du plus sûr au moins sûr (colonne matched_on) :
--   email        : même adresse (adresses secondaires d'un lead comprises)                        → certainty « sur »
--   domaine      : même domaine que l'adresse ou le site de la fiche, hors messageries publiques  → « sur »
--   telephone    : mêmes 8 derniers chiffres                                                      → « sur »
--   restaurant   : le nom du restaurant se retrouve dans la société du contact (mots entiers)     → « a_verifier »
--   patron       : prénom et nom du patron se retrouvent dans le nom du contact                   → « a_verifier »
--   email_proche : un mot distinctif du restaurant (6 lettres ou plus) est dans l'adresse         → « a_verifier »
--
-- Ce qu'elle ne lit pas : le hub Portugal et les outils hors de cette base (Asana, boîtes mail). À vérifier à part.
--
-- Accès : la fonction lit des tables que toute l'équipe ne voit pas (leads Hong Kong). Elle ne rend donc que le nom,
-- la société et l'état du contact rapproché, jamais son adresse ni son téléphone, et seulement à l'équipe du suivi
-- des leads (can_follow_leads, phase 48) ou à la clé de service (future étape d'envoi).
--
-- Migration additive et rejouable : quatre fonctions, aucune table, aucune donnée modifiée.

-- Texte ramené à des mots simples : minuscules, sans accents, tout le reste devient une espace.
create or replace function public.prospect_norm(t text)
returns text language sql immutable parallel safe set search_path = public as $$
  select btrim(regexp_replace(
    translate(lower(coalesce(t, '')), 'àáâãäåçèéêëìíîïñòóôõöùúûüýÿœæ', 'aaaaaaceeeeiiiinooooouuuuyyoa'),
    '[^a-z0-9]+', ' ', 'g'));
$$;

-- Mots distinctifs d'un nom de restaurant ou de société : 3 lettres au moins, sans les mots de ville et de forme
-- juridique, ni (sauf keep_trade) les mots du métier qui ne distinguent personne (« bistro », « pizzeria »…).
create or replace function public.prospect_name_tokens(t text, keep_trade boolean default false)
returns text[] language sql immutable parallel safe set search_path = public as $$
  select coalesce(array_agg(distinct w order by w), '{}'::text[])
  from regexp_split_to_table(public.prospect_norm(t), ' ') as w
  where length(w) >= 3
    and w <> all (array['the','les','des','and','del','dos','das','lisboa','lisbonne','lisbon','dubai','hong','kong',
                        'ltd','lda','llc','sarl','sas','fzco','fze','unipessoal','limited','company','group','groupe','holding'])
    and (keep_trade or w <> all (array['restaurant','restaurante','restaurants','resto','bistro','bistrot','bistronomie',
                        'brasserie','pizzeria','pizza','cafe','bar','wine','grill','comptoir','creperie','cuisine','kitchen',
                        'table','maison','house','chez','paris','parisien','french','concept','concepts','hospitality']));
$$;

-- Nom collé, sans articles ni mots de ville ou de forme juridique : « Le Comptoir Parisien Lda » et « Comptoir
-- Parisien » donnent la même clé. Sert aux noms faits seulement de mots du métier.
create or replace function public.prospect_name_key(t text)
returns text language sql immutable parallel safe set search_path = public as $$
  select coalesce(string_agg(x.w, '' order by x.ord), '')
  from regexp_split_to_table(public.prospect_norm(t), ' ') with ordinality as x(w, ord)
  where x.w <> ''
    and x.w <> all (array['le','la','l','les','the','un','une','o','a','os','as','el','los','las','da','de','do','du','d',
                          'des','dos','das','et','and','e','del','lisboa','lisbonne','lisbon','dubai','hong','kong',
                          'ltd','lda','llc','sarl','sas','fzco','fze','unipessoal','limited','company','group','groupe','holding']);
$$;

create or replace function public.prospect_known_matches()
returns table (
  prospect_id uuid,
  source text,           -- lead, ebook, hk_lead, formulaire, client, contact_client, desinscription, fiche
  certainty text,        -- sur, a_verifier
  matched_on text,       -- email, domaine, telephone, restaurant, patron, email_proche
  contact_name text,
  contact_company text,
  contact_state text,    -- étape du lead, e-book téléchargé, catégorie du client, statut de la fiche…
  contact_at timestamptz,
  contact_ref uuid,
  lead_id uuid           -- lead du suivi commercial à ouvrir, quand il y en a un
)
language sql stable security definer set search_path = public as $$
  with fiches as (
    select p.id, p.lead_id as own_lead,
      nullif(lower(btrim(p.email)), '') as email,
      case when p.email ~ '@'
            and split_part(lower(btrim(p.email)), '@', 2) !~ '^(gmail|googlemail|hotmail|outlook|live|yahoo|ymail|icloud|me|mac|msn|aol|gmx|proton|protonmail|pm|orange|free|wanadoo|sfr|laposte|bbox|neuf|sapo|mail|consultant|qq|163|126)\.'
           then split_part(lower(btrim(p.email)), '@', 2) end as dom,
      case when h.host <> ''
            and h.host !~ '(^|\.)(instagram|facebook|fb|linktr|google|wanderlog|tripadvisor|thefork|zenchef|wixsite|wordpress|squarespace|linkedin|tiktok|foodpanda|deliveroo|ubereats|talabat|openrice|sevenrooms|opentable)\.'
           then h.host end as site,
      right(regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g'), 8) as tel,
      public.prospect_name_tokens(p.restaurant) as d,
      public.prospect_name_key(p.restaurant) as name_key,
      (select coalesce(array_agg(s.n), '{}'::text[])
         from (select public.prospect_norm(x) as n
                 from regexp_split_to_table(coalesce(p.owner_name, ''), '\s+et\s+|\s*[,&/]\s*') as x) s
        where s.n like '% %') as persons
    from public.prospects p
    cross join lateral (
      select lower(regexp_replace(btrim(coalesce(p.website, '')), '^(https?://)?(www\.)?([^/?#]*).*$', '\3')) as host
    ) h
    where p.status in ('a_valider', 'valide', 'envoye')
      -- Réservé à l'équipe du suivi des leads et à la clé de service.
      and (select public.can_follow_leads(auth.uid()) or coalesce(auth.role(), '') = 'service_role')
  ),
  raw as (
    select 'lead'::text as source, l.id as ref, l.id as lead_id, l.name, l.company, lower(btrim(l.email)) as email,
           (select coalesce(array_agg(lower(btrim(a))), '{}'::text[]) from unnest(l.alt_emails::text[]) as a) as alt,
           l.phone, l.stage as state, l.created_at as at
      from public.leads l
    union all
    select 'ebook', e.id, e.lead_id, e.first_name, e.company, lower(btrim(e.email)), '{}'::text[], e.phone, e.ebook, e.created_at
      from public.ebook_downloads e
    union all
    select 'hk_lead', k.id, null::uuid, k.name, k.company, lower(btrim(k.email)),
           (select coalesce(array_agg(lower(btrim(a))), '{}'::text[]) from unnest(k.alt_emails::text[]) as a),
           k.phone, k.stage, k.created_at
      from public.hk_leads k
    union all
    select 'formulaire', s.id, null::uuid, s.name, s.establishment, lower(btrim(s.email)), '{}'::text[], s.whatsapp, s.status, s.created_at
      from public.prospect_submissions s
    union all
    select 'client', c.id, null::uuid, null::text, c.name, null::text, '{}'::text[], null::text, c.category, c.created_at
      from public.clients c
    union all
    select 'contact_client', u.client_id, null::uuid, u.contact_name, c.name, lower(btrim(u.contact_email)), '{}'::text[], u.contact_phone, c.category, u.created_at
      from public.client_upload_links u join public.clients c on c.id = u.client_id
    union all
    select 'desinscription', o.lead_id, o.lead_id, null::text, null::text, lower(btrim(o.email)), '{}'::text[], null::text, o.reason, o.created_at
      from public.mail_optouts o
    union all
    select 'fiche', q.id, null::uuid, q.owner_name, q.restaurant, lower(btrim(q.email)), '{}'::text[], q.phone, q.status, q.created_at
      from public.prospects q
  ),
  contacts as (
    select r.*,
      case when r.email ~ '@'
            and split_part(r.email, '@', 2) !~ '^(gmail|googlemail|hotmail|outlook|live|yahoo|ymail|icloud|me|mac|msn|aol|gmx|proton|protonmail|pm|orange|free|wanadoo|sfr|laposte|bbox|neuf|sapo|mail|consultant|qq|163|126)\.'
           then split_part(r.email, '@', 2) end as dom,
      split_part(coalesce(r.email, ''), '@', 1) as local_part,
      right(regexp_replace(coalesce(r.phone, ''), '[^0-9]', '', 'g'), 8) as tel,
      public.prospect_name_tokens(r.company) as d,
      public.prospect_name_key(r.company) as name_key,
      coalesce(string_to_array(nullif(public.prospect_norm(r.name), ''), ' '), '{}'::text[]) as name_words
    from raw r
  ),
  hits as (
    select f.id as prospect_id, c.source, c.name, c.company, c.state, c.at, c.ref, c.lead_id,
      case
        when f.email is not null and (c.email = f.email or f.email = any (c.alt)) then 'email'
        when c.dom is not null and (c.dom = f.dom or c.dom = f.site) then 'domaine'
        when length(f.tel) = 8 and c.tel = f.tel then 'telephone'
        when c.name_key <> '' and (
               c.name_key = f.name_key
            or (cardinality(f.d) > 0 and f.d <@ c.d)
            or (cardinality(c.d) > 0 and c.d <@ f.d and length(array_to_string(c.d, '')) >= 5)
          ) then 'restaurant'
        when cardinality(c.name_words) >= 2
             and exists (select 1 from unnest(f.persons) as person where string_to_array(person, ' ') <@ c.name_words) then 'patron'
        when exists (select 1 from unnest(f.d) as t
                      where length(t) >= 6 and (position(t in c.local_part) > 0 or position(t in coalesce(c.dom, '')) > 0)) then 'email_proche'
      end as matched_on
    from fiches f
    join contacts c
      on not (c.source = 'fiche' and c.ref = f.id)                        -- pas la fiche elle-même
     and not (f.own_lead is not null and c.lead_id = f.own_lead)          -- ni le lead né de cette fiche
  )
  select h.prospect_id, h.source,
         case when h.matched_on in ('email', 'domaine', 'telephone') then 'sur' else 'a_verifier' end as certainty,
         h.matched_on, h.name, h.company, h.state, h.at, h.ref, h.lead_id
    from hits h
   where h.matched_on is not null
   order by h.prospect_id, (h.matched_on in ('email', 'domaine', 'telephone')) desc, h.at desc;
$$;

revoke all on function public.prospect_known_matches() from public, anon;
grant execute on function public.prospect_known_matches() to authenticated, service_role;

comment on function public.prospect_known_matches() is 'Prospection (phase 94) : rapproche chaque fiche non close des contacts déjà connus (leads, e-books, formulaires, clients, leads Hong Kong, désinscriptions, autres fiches). Ne rend ni adresse ni téléphone du contact. Équipe du suivi des leads et clé de service seulement.';
comment on function public.prospect_norm(text) is 'Prospection (phase 94) : texte en minuscules, sans accents ni ponctuation, mots séparés par une espace.';
comment on function public.prospect_name_tokens(text, boolean) is 'Prospection (phase 94) : mots distinctifs d''un nom de restaurant ou de société.';
comment on function public.prospect_name_key(text) is 'Prospection (phase 94) : nom collé sans articles, ville ni forme juridique.';
