-- Phase 72 — Hub commercial Hong Kong (/hub-hk) : suivi des leads et marketing de l'offre « société à Hong Kong ».
--
-- Offre distincte de Daftime Advisory : ses leads vivent dans LEURS tables et n'entrent jamais dans `leads` (décision
-- de Fabio du 14 déc. 2026). Les colonnes et les étapes reprennent le Google Sheet « Daftime HK - Suivi des leads ».
--   - hk_leads / hk_lead_events : les leads et leur historique ;
--   - meta_ad_account.hub       : un compte publicitaire suivi par hub (advisory, hong-kong), chacun son filtre de
--                                 campagnes ; les lignes existantes restent celles d'Advisory.
-- Migration additive. Accès : la même équipe que le suivi des leads (can_follow_leads, phase 48).

create table if not exists public.hk_leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_event_at timestamptz not null default now(),
  name text,
  company text,
  email text,                                         -- facultatif : un lead peut n'exister que sur WhatsApp
  alt_emails text[] not null default '{}',
  phone text,
  source text,                                        -- libre : cal.com, recommandation, réseaux sociaux…
  origin text,                                        -- landing : hong-kong, hong-kong-emirats, hong-kong-portugal
  variant text,
  utm jsonb not null default '{}'::jsonb,
  stage text not null default 'rdv_a_venir'
    check (stage in ('rdv_a_venir', 'no_show', 'en_discussion', 'offre_envoyee', 'en_attente', 'a_relancer', 'gagne', 'perdu')),
  booking_uid text,
  booking_title text,
  booking_start timestamptz,                          -- rendez-vous daté à l'heure près (cal.com)
  booking_status text check (booking_status in ('active', 'cancelled')),
  booking_url text,
  call_on date,                                       -- « Date du call » du Sheet, ou jour du rendez-vous
  call_outcome text check (call_outcome in ('held', 'no_show')),
  situation text,
  offer text,                                         -- « Offre posée », en clair
  amount_hkd numeric(12, 2) check (amount_hkd >= 0),  -- valeur de la première année, saisie à la main
  last_contact_on date,
  channel text,
  next_action text,
  next_action_at date,
  notes text,
  lost_reason text,
  won_at timestamptz,                                 -- posés par trigger au changement d'étape
  lost_at timestamptz,
  check (coalesce(name, company, email, phone) is not null)
);
create unique index if not exists hk_leads_email_key on public.hk_leads (lower(email)) where email is not null;
create index if not exists hk_leads_stage_recent on public.hk_leads (stage, last_event_at desc);
create index if not exists hk_leads_booking_uid on public.hk_leads (booking_uid);

create table if not exists public.hk_lead_events (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.hk_leads (id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null,                                 -- rdv_pris, rdv_deplace, rdv_annule, etape, note, creation, import
  detail text,
  author_id uuid                                      -- null = automatique
);
create index if not exists hk_lead_events_lead on public.hk_lead_events (lead_id, created_at desc);

alter table public.hk_leads enable row level security;
alter table public.hk_lead_events enable row level security;
revoke all on public.hk_leads, public.hk_lead_events from anon, authenticated;
grant select, insert, update, delete on public.hk_leads to authenticated;
grant select, insert on public.hk_lead_events to authenticated;
grant all on public.hk_leads, public.hk_lead_events to service_role;

drop policy if exists "L'équipe lit les leads HK" on public.hk_leads;
create policy "L'équipe lit les leads HK" on public.hk_leads for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe crée des leads HK" on public.hk_leads;
create policy "L'équipe crée des leads HK" on public.hk_leads for insert to authenticated
  with check (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe suit les leads HK" on public.hk_leads;
create policy "L'équipe suit les leads HK" on public.hk_leads for update to authenticated
  using (public.can_follow_leads(auth.uid())) with check (public.can_follow_leads(auth.uid()));
drop policy if exists "Les super admins suppriment des leads HK" on public.hk_leads;
create policy "Les super admins suppriment des leads HK" on public.hk_leads for delete to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "L'équipe lit l'historique HK" on public.hk_lead_events;
create policy "L'équipe lit l'historique HK" on public.hk_lead_events for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe écrit l'historique HK" on public.hk_lead_events;
create policy "L'équipe écrit l'historique HK" on public.hk_lead_events for insert to authenticated
  with check (public.can_follow_leads(auth.uid()) and author_id = auth.uid());

create or replace function public.hk_leads_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    new.won_at := case when new.stage = 'gagne' then coalesce(new.won_at, now()) end;
    new.lost_at := case when new.stage = 'perdu' then coalesce(new.lost_at, now()) end;
  end if;
  return new;
end $$;
drop trigger if exists hk_leads_touch on public.hk_leads;
create trigger hk_leads_touch before insert or update on public.hk_leads
  for each row execute function public.hk_leads_touch();

-- Même prospect : même e-mail, adresse déjà rattachée, ou même téléphone (8 derniers chiffres). Appelée par
-- hk-lead-intake seulement.
create or replace function public.hk_lead_find(p_email text, p_phone text)
returns uuid language sql stable security definer set search_path = public as $$
  with k as (
    select nullif(lower(trim(p_email)), '') as email,
           case when length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 8
                then right(regexp_replace(p_phone, '\D', '', 'g'), 8) end as phone
  )
  select l.id from public.hk_leads l, k
  where lower(l.email) = k.email
     or k.email = any (l.alt_emails)
     or (k.phone is not null and length(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g')) >= 8
         and right(regexp_replace(l.phone, '\D', '', 'g'), 8) = k.phone)
  order by (lower(l.email) = k.email) desc nulls last, (k.email = any (l.alt_emails)) desc nulls last, l.last_event_at desc
  limit 1;
$$;
revoke all on function public.hk_lead_find(text, text) from public, anon, authenticated;
grant execute on function public.hk_lead_find(text, text) to service_role;

-- Publicités : un compte suivi par hub.
alter table public.meta_ad_account add column if not exists hub text not null default 'advisory'
  check (hub in ('advisory', 'hong-kong'));
create unique index if not exists meta_ad_account_hub_key on public.meta_ad_account (hub);
comment on column public.meta_ad_account.hub is 'Hub qui suit ces campagnes (phase 72) : advisory ou hong-kong.';
