-- Phase 48 — Suivi commercial sur la plateforme : les leads et leur historique.
--
-- Un lead = une personne (une adresse e-mail) entrée par l'une de ces portes :
--   - rdv        : un rendez-vous pris sur cal.com (transmis par Make à l'edge function lead-intake) ;
--   - documents  : un envoi depuis une landing (prospect_submissions, phase 46) — rattaché par trigger ;
--   - manuel     : ajouté à la main depuis l'onglet Commercial.
-- La même personne qui réserve PUIS envoie ses documents reste UN lead (unicité sur l'e-mail).
--
-- Additif. Lecture et suivi : staff (admin, manager, collaborateur) et super_admin. Les FICHIERS des
-- prospects restent réservés aux super_admin (phases 46 et 47) : un lead ne donne accès à aucun document.

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_event_at timestamptz not null default now(),   -- tri « ce qui a bougé en dernier »
  email text not null,
  name text,
  company text,                                       -- établissement / société
  phone text,
  kind text,                                          -- type d'établissement (restaurant, hôtel…)
  city text,
  source text not null default 'manuel'               -- première porte d'entrée
    check (source in ('rdv', 'documents', 'manuel')),
  origin text,                                        -- landing ou offre : restauration, advisory, hong-kong…
  variant text,                                       -- `?a=` : quelle pub
  utm jsonb not null default '{}'::jsonb,
  stage text not null default 'nouveau'
    check (stage in ('nouveau', 'rdv_pris', 'rdv_fait', 'diagnostic', 'proposition', 'gagne', 'perdu')),
  booking_uid text,                                   -- réservation cal.com en cours
  booking_title text,
  booking_start timestamptz,
  booking_status text check (booking_status in ('active', 'cancelled')),
  booking_url text,                                   -- lien de visio
  submission_id uuid references public.prospect_submissions (id) on delete set null,
  advisor_id uuid,
  next_action text,
  next_action_at date,
  notes text,
  lost_reason text
);
create unique index if not exists leads_email_key on public.leads (lower(email));
create index if not exists leads_stage_recent on public.leads (stage, last_event_at desc);
create index if not exists leads_booking_uid on public.leads (booking_uid);

create table if not exists public.lead_events (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads (id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null,                                 -- rdv_pris, rdv_deplace, rdv_annule, documents, etape, note, creation
  detail text,
  author_id uuid                                      -- null = automatique
);
create index if not exists lead_events_lead on public.lead_events (lead_id, created_at desc);

-- Jetons d'intégration (hachés) lus uniquement par les edge functions (service_role). Aucune politique.
create table if not exists public.integration_tokens (
  name text primary key,
  token_sha256 text not null,
  created_at timestamptz not null default now()
);

alter table public.leads enable row level security;
alter table public.lead_events enable row level security;
alter table public.integration_tokens enable row level security;

revoke all on public.leads, public.lead_events, public.integration_tokens from anon;
revoke all on public.leads, public.lead_events, public.integration_tokens from authenticated;
grant select, insert, update, delete on public.leads to authenticated;
grant select, insert on public.lead_events to authenticated;
grant all on public.leads, public.lead_events, public.integration_tokens to service_role;

create or replace function public.can_follow_leads(_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_staff(_user_id) or public.has_role(_user_id, 'super_admin');
$$;

drop policy if exists "Le staff lit les leads" on public.leads;
create policy "Le staff lit les leads" on public.leads for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "Le staff crée des leads" on public.leads;
create policy "Le staff crée des leads" on public.leads for insert to authenticated
  with check (public.can_follow_leads(auth.uid()));
drop policy if exists "Le staff suit les leads" on public.leads;
create policy "Le staff suit les leads" on public.leads for update to authenticated
  using (public.can_follow_leads(auth.uid())) with check (public.can_follow_leads(auth.uid()));
drop policy if exists "Les super admins suppriment des leads" on public.leads;
create policy "Les super admins suppriment des leads" on public.leads for delete to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Le staff lit l'historique des leads" on public.lead_events;
create policy "Le staff lit l'historique des leads" on public.lead_events for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "Le staff écrit dans l'historique des leads" on public.lead_events;
create policy "Le staff écrit dans l'historique des leads" on public.lead_events for insert to authenticated
  with check (public.can_follow_leads(auth.uid()) and author_id = auth.uid());

-- updated_at tenu à jour à chaque modification.
create or replace function public.leads_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists leads_touch on public.leads;
create trigger leads_touch before update on public.leads
  for each row execute function public.leads_touch();

-- Un envoi de documents « reçu » crée le lead, ou se rattache à celui qui existe déjà pour cet e-mail.
create or replace function public.lead_from_submission()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_lead uuid;
  v_files int := coalesce((select count(*) from jsonb_array_elements(new.files) f where (f->>'uploaded')::boolean), 0);
begin
  if new.status <> 'received' or (tg_op = 'UPDATE' and old.status = 'received') then
    return new;
  end if;
  insert into public.leads (email, name, company, phone, kind, city, source, origin, variant, utm, stage, submission_id)
  values (lower(new.email), new.name, new.establishment, new.whatsapp, new.kind, new.city, 'documents', new.page, new.variant, new.utm, 'nouveau', new.id)
  on conflict (lower(email)) do update set
    submission_id = excluded.submission_id,
    name = coalesce(public.leads.name, excluded.name),
    company = coalesce(public.leads.company, excluded.company),
    phone = coalesce(public.leads.phone, excluded.phone),
    kind = coalesce(public.leads.kind, excluded.kind),
    city = coalesce(public.leads.city, excluded.city),
    origin = coalesce(public.leads.origin, excluded.origin),
    variant = coalesce(public.leads.variant, excluded.variant),
    last_event_at = now()
  returning id into v_lead;
  insert into public.lead_events (lead_id, kind, detail)
  values (v_lead, 'documents', case when v_files > 0 then v_files || ' fichier(s) reçu(s)' else 'Demande sans fichier : documents à récupérer' end);
  return new;
exception when others then
  -- Le suivi commercial ne doit jamais faire échouer l'envoi du prospect.
  raise warning 'lead_from_submission: %', sqlerrm;
  return new;
end $$;
drop trigger if exists lead_from_submission on public.prospect_submissions;
create trigger lead_from_submission after insert or update of status on public.prospect_submissions
  for each row execute function public.lead_from_submission();
