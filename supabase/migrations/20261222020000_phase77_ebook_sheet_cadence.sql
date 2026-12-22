-- Phase 77 — Synchro Sheet e-books : un changement part vraiment à la minute suivante.
--
-- La tâche tourne toutes les 60 secondes et refusait deux appels à moins de 2 minutes : à quelques millisecondes
-- près, le passage tombait une fois sur deux juste sous la limite et attendait une minute de plus (vu en prod le
-- 22 déc. 2026). La limite passe à 100 secondes : jamais deux appels dans la même minute, jamais d'attente en trop.
-- Seule cette ligne change dans ebook_sheet_sync_tick().

create or replace function public.ebook_sheet_sync_tick()
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare s public.ebook_sheet_sync_state; tok text; anon text; t timestamptz := clock_timestamp(); reason text;
begin
  select * into s from public.ebook_sheet_sync_state where id = 1;
  if s.locked_until is not null and s.locked_until > t then return false; end if;
  if s.last_kick_at is not null and s.last_kick_at > t - interval '100 seconds' then return false; end if;
  if s.last_error is not null and s.last_finished_at is not null and s.last_finished_at > t - interval '30 minutes' then return false; end if;
  if s.dirty_at is not null and s.dirty_at <= t and (s.last_started_at is null or s.dirty_at > s.last_started_at) then
    reason := 'changement';
  elsif (extract(minute from t at time zone 'UTC')::int = 55 and extract(hour from t at time zone 'UTC')::int % 4 = 0)
     or coalesce(greatest(s.last_started_at, s.last_kick_at), '-infinity') < t - interval '5 hours' then
    reason := 'planifie';
  else
    return false;
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'ebook_sheet_webhook') then return false; end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'ebook_sheet_sync_token';
  select decrypted_secret into anon from vault.decrypted_secrets where name = 'connectors_nightly_anon';
  if tok is null or anon is null then return false; end if;
  update public.ebook_sheet_sync_state set last_kick_at = t where id = 1;
  perform net.http_post(
    url := 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/ebook-sheet-sync',
    body := jsonb_build_object('reason', reason),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || anon, 'apikey', anon, 'x-sync-token', tok),
    timeout_milliseconds := 60000
  );
  return true;
end $$;
revoke all on function public.ebook_sheet_sync_tick() from public, anon, authenticated;
