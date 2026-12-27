-- Phase 84 — Les rendez-vous de nos leads d'après l'agenda de Clément (demande de Fabio, 27 déc. 2026).
--
-- La plateforme ne connaissait que les rendez-vous pris sur cal.com. L'edge function lead-calendar-sync lit l'agenda de
-- Clément par un scénario Make en lecture seule et ne retient que les événements où un lead DÉJÀ CONNU est invité
-- (règles : supabase/functions/_shared/leadCalendar.ts). Toutes les 2 heures de 8 h à 22 h à Dubaï, et au bouton
-- « Synchroniser » de l'écran des leads. Environ 4 opérations Make par passage, donc un millier par mois.
--
-- Additif : une table d'état, deux fonctions, une tâche pg_cron.

create table if not exists public.lead_calendar_sync_state (
  id int primary key default 1 check (id = 1),
  last_started_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  last_report jsonb          -- des compteurs seulement : jamais le contenu de l'agenda
);
insert into public.lead_calendar_sync_state (id) values (1) on conflict (id) do nothing;
comment on table public.lead_calendar_sync_state is 'Lecture de l’agenda de Clément pour dater les rendez-vous des leads : dernier passage et compteurs.';
alter table public.lead_calendar_sync_state enable row level security;
revoke all on public.lead_calendar_sync_state from anon, authenticated;
grant select on public.lead_calendar_sync_state to authenticated;
grant all on public.lead_calendar_sync_state to service_role;
drop policy if exists "Le staff lit l'état de la lecture de l'agenda" on public.lead_calendar_sync_state;
create policy "Le staff lit l'état de la lecture de l'agenda" on public.lead_calendar_sync_state for select to authenticated
  using (public.can_follow_leads(auth.uid()));

-- Adresse du scénario Make (clé de service seulement).
create or replace function public.lead_calendar_webhook()
returns text language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'lead_calendar_webhook' limit 1
$$;
revoke all on function public.lead_calendar_webhook() from public, anon, authenticated;
grant execute on function public.lead_calendar_webhook() to service_role;

-- Jeton du passage : tiré une seule fois (rejouer la migration ne le change pas).
do $$
declare tok text;
begin
  if not exists (select 1 from vault.secrets where name = 'lead_calendar_sync_token') then
    tok := encode(extensions.gen_random_bytes(32), 'hex');
    perform vault.create_secret(tok, 'lead_calendar_sync_token', 'Agenda de Clément : en-tête x-sync-token du passage planifié');
    insert into public.integration_tokens (name, token_sha256)
      values ('lead-calendar-sync', encode(extensions.digest(tok, 'sha256'), 'hex'))
      on conflict (name) do update set token_sha256 = excluded.token_sha256;
  end if;
end $$;

create or replace function public.lead_calendar_sync_tick()
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare tok text; anon text;
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'lead_calendar_webhook') then return false; end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'lead_calendar_sync_token';
  select decrypted_secret into anon from vault.decrypted_secrets where name = 'connectors_nightly_anon';
  if tok is null or anon is null then return false; end if;
  perform net.http_post(
    url := 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/lead-calendar-sync',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || anon, 'apikey', anon, 'x-sync-token', tok),
    timeout_milliseconds := 60000
  );
  return true;
end $$;
revoke all on function public.lead_calendar_sync_tick() from public, anon, authenticated;

select cron.schedule('agenda-clement-leads', '20 4-18/2 * * *', $$select public.lead_calendar_sync_tick()$$);
