-- Phase 76 — Le Google Sheet des leads e-books et le suivi commercial disent la même chose, dans les deux sens.
--
-- Le Sheet « Leads e-books restaurateurs » (une ligne par téléchargement) et les fiches du suivi commercial
-- (table leads) portent trois informations en double : le statut / l'étape, la prochaine étape, les notes.
-- L'edge function ebook-sheet-sync les rapproche (règles : supabase/functions/_shared/ebookSheetSync.ts). Elle lit
-- et écrit le Sheet par un scénario Make qui ne fait que cela (son adresse est dans Vault, secret
-- « ebook_sheet_webhook »), et elle est lancée :
--   - dans la minute qui suit un changement sur une fiche e-book (étape, notes, prochaine action, note d'historique) ;
--   - à l'ouverture de l'écran « Suivi des leads » (au plus une fois toutes les 10 minutes) ;
--   - toutes les 4 heures, à la minute 55, pour que le passage des séquences de mails (minute 5) voie les statuts
--     saisis dans le Sheet.
-- Pas de relève permanente du Sheet : chaque lecture coûte des opérations Make.
--
-- Additif : deux tables, des fonctions, trois déclencheurs qui ne font que dater un changement, une tâche pg_cron.

-- ── Dernière valeur commune, par ligne du Sheet ─────────────────────────────────────────────────────────────
create table if not exists public.ebook_sheet_rows (
  download_id uuid primary key references public.ebook_downloads (id) on delete cascade,
  status text not null default '',        -- statut du Sheet au dernier accord
  stage text not null default 'nouveau',  -- étape de la fiche au dernier accord
  next_step text not null default '',
  notes text not null default '',
  last_call text not null default '',     -- « Dernier appel » : n'existe que dans le Sheet
  notes_cursor timestamptz not null default now(),  -- notes d'historique déjà recopiées jusqu'à cette heure
  synced_at timestamptz not null default now()
);
comment on table public.ebook_sheet_rows is 'Synchro Sheet e-books ↔ suivi commercial : dernière valeur commune aux deux côtés, par téléchargement.';

-- ── État de la synchro (une seule ligne) ────────────────────────────────────────────────────────────────────
create table if not exists public.ebook_sheet_sync_state (
  id int primary key default 1 check (id = 1),
  dirty_at timestamptz,          -- un changement côté plateforme attend d'être porté dans le Sheet
  locked_until timestamptz,      -- un passage est en cours
  last_kick_at timestamptz,      -- dernier appel de la fonction par la tâche planifiée
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_ok_at timestamptz,
  last_reason text,
  last_error text,
  last_report jsonb
);
insert into public.ebook_sheet_sync_state (id) values (1) on conflict (id) do nothing;
comment on table public.ebook_sheet_sync_state is 'Synchro Sheet e-books ↔ suivi commercial : dernier passage, verrou, changement en attente.';

alter table public.ebook_sheet_rows enable row level security;
alter table public.ebook_sheet_sync_state enable row level security;
revoke all on public.ebook_sheet_rows, public.ebook_sheet_sync_state from anon, authenticated;
grant select on public.ebook_sheet_rows, public.ebook_sheet_sync_state to authenticated;
grant all on public.ebook_sheet_rows, public.ebook_sheet_sync_state to service_role;

drop policy if exists "Le staff lit la synchro du Sheet e-books (lignes)" on public.ebook_sheet_rows;
create policy "Le staff lit la synchro du Sheet e-books (lignes)" on public.ebook_sheet_rows for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "Le staff lit la synchro du Sheet e-books (état)" on public.ebook_sheet_sync_state;
create policy "Le staff lit la synchro du Sheet e-books (état)" on public.ebook_sheet_sync_state for select to authenticated
  using (public.can_follow_leads(auth.uid()));

-- ── Adresse du scénario Make qui lit et écrit le Sheet (clé de service seulement) ──────────────────────────
create or replace function public.ebook_sheet_webhook()
returns text language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'ebook_sheet_webhook' limit 1
$$;
revoke all on function public.ebook_sheet_webhook() from public, anon, authenticated;
grant execute on function public.ebook_sheet_webhook() to service_role;

-- ── Début et fin d'un passage ──────────────────────────────────────────────────────────────────────────────
-- Un seul passage à la fois (verrou de 90 s, rendu à la fin). `p_min_gap_seconds` : pas de nouveau passage si le
-- dernier a commencé il y a moins longtemps (ouverture d'écran), sauf changement en attente.
create or replace function public.ebook_sheet_sync_begin(p_reason text, p_min_gap_seconds int default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s public.ebook_sheet_sync_state; started timestamptz := clock_timestamp();
begin
  select * into s from public.ebook_sheet_sync_state where id = 1 for update;
  if s.locked_until is not null and s.locked_until > started then
    return jsonb_build_object('ok', false, 'why', 'busy', 'last_ok_at', s.last_ok_at);
  end if;
  if p_min_gap_seconds > 0 and s.last_started_at is not null and s.last_started_at > started - make_interval(secs => p_min_gap_seconds)
     and not (s.dirty_at is not null and s.dirty_at > s.last_started_at) then
    return jsonb_build_object('ok', false, 'why', 'recent', 'last_ok_at', s.last_ok_at);
  end if;
  update public.ebook_sheet_sync_state
    set locked_until = started + interval '90 seconds', last_started_at = started, last_reason = left(coalesce(p_reason, ''), 40)
    where id = 1;
  return jsonb_build_object('ok', true, 'started_at', started);
end $$;

create or replace function public.ebook_sheet_sync_finish(p_report jsonb, p_error text default null)
returns void language sql security definer set search_path = public as $$
  update public.ebook_sheet_sync_state
    set locked_until = null, last_finished_at = clock_timestamp(), last_report = p_report, last_error = p_error,
        last_ok_at = case when p_error is null then clock_timestamp() else last_ok_at end
    where id = 1
$$;

-- ── Écriture d'un passage, en une transaction ──────────────────────────────────────────────────────────────
-- p = { leads: [{ id, stage?, notes?, next_action?, next_action_at?, lost_reason?, touch? }], events: [{ lead_id, kind, detail }],
--       bases: [{ download_id, status, stage, next, notes, last_call, notes_cursor }] }
-- Une clé présente est écrite (y compris null) ; une clé absente laisse la colonne telle quelle.
-- Le réglage de session « daftime.sheet_sync » dit aux déclencheurs ci-dessous que ces écritures viennent de la
-- synchro elle-même : elles ne redemandent pas un passage.
create or replace function public.ebook_sheet_sync_apply(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare l jsonb;
begin
  perform set_config('daftime.sheet_sync', 'on', true);
  for l in select * from jsonb_array_elements(coalesce(p -> 'leads', '[]'::jsonb)) loop
    update public.leads set
      stage = case when l ? 'stage' then l ->> 'stage' else stage end,
      notes = case when l ? 'notes' then l ->> 'notes' else notes end,
      next_action = case when l ? 'next_action' then l ->> 'next_action' else next_action end,
      next_action_at = case when l ? 'next_action_at' then (l ->> 'next_action_at')::date else next_action_at end,
      lost_reason = case when l ? 'lost_reason' then l ->> 'lost_reason' else lost_reason end,
      last_event_at = case when coalesce((l ->> 'touch')::boolean, false) then now() else last_event_at end
    where id = (l ->> 'id')::uuid;
  end loop;

  insert into public.lead_events (lead_id, kind, detail)
    select (e ->> 'lead_id')::uuid, e ->> 'kind', e ->> 'detail'
    from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) e
    where exists (select 1 from public.leads x where x.id = (e ->> 'lead_id')::uuid);

  insert into public.ebook_sheet_rows (download_id, status, stage, next_step, notes, last_call, notes_cursor, synced_at)
    select (b ->> 'download_id')::uuid, coalesce(b ->> 'status', ''), coalesce(b ->> 'stage', 'nouveau'), coalesce(b ->> 'next', ''),
           coalesce(b ->> 'notes', ''), coalesce(b ->> 'last_call', ''), (b ->> 'notes_cursor')::timestamptz, now()
    from jsonb_array_elements(coalesce(p -> 'bases', '[]'::jsonb)) b
    where exists (select 1 from public.ebook_downloads d where d.id = (b ->> 'download_id')::uuid)
  on conflict (download_id) do update set
    status = excluded.status, stage = excluded.stage, next_step = excluded.next_step, notes = excluded.notes,
    last_call = excluded.last_call, notes_cursor = excluded.notes_cursor, synced_at = excluded.synced_at;
end $$;

revoke all on function public.ebook_sheet_sync_begin(text, int) from public, anon, authenticated;
revoke all on function public.ebook_sheet_sync_finish(jsonb, text) from public, anon, authenticated;
revoke all on function public.ebook_sheet_sync_apply(jsonb) from public, anon, authenticated;
grant execute on function public.ebook_sheet_sync_begin(text, int) to service_role;
grant execute on function public.ebook_sheet_sync_finish(jsonb, text) to service_role;
grant execute on function public.ebook_sheet_sync_apply(jsonb) to service_role;

-- ── Un changement côté plateforme date la synchro ──────────────────────────────────────────────────────────
-- Les déclencheurs ne font que poser une date : ils n'appellent rien et ne font jamais échouer l'écriture d'origine.
create or replace function public.ebook_sheet_mark_dirty(p_lead uuid, p_delay interval default interval '0')
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('daftime.sheet_sync', true), '') = 'on' then return; end if;
  if p_lead is null or not exists (select 1 from public.ebook_downloads d where d.lead_id = p_lead) then return; end if;
  update public.ebook_sheet_sync_state set dirty_at = clock_timestamp() + p_delay where id = 1;
exception when others then
  raise warning 'ebook_sheet_mark_dirty : %', sqlerrm;
end $$;
revoke all on function public.ebook_sheet_mark_dirty(uuid, interval) from public, anon, authenticated;

create or replace function public.ebook_sheet_on_lead_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stage is distinct from old.stage or new.notes is distinct from old.notes
     or new.next_action is distinct from old.next_action or new.lost_reason is distinct from old.lost_reason then
    perform public.ebook_sheet_mark_dirty(new.id);
  end if;
  return null;
end $$;
drop trigger if exists leads_ebook_sheet_sync on public.leads;
create trigger leads_ebook_sheet_sync after update on public.leads
  for each row execute function public.ebook_sheet_on_lead_change();

create or replace function public.ebook_sheet_on_lead_note()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'note' and new.author_id is not null then perform public.ebook_sheet_mark_dirty(new.lead_id); end if;
  return null;
end $$;
drop trigger if exists lead_events_ebook_sheet_sync on public.lead_events;
create trigger lead_events_ebook_sheet_sync after insert on public.lead_events
  for each row execute function public.ebook_sheet_on_lead_note();

-- Nouveau téléchargement : Make écrit sa ligne dans le Sheet en quelques secondes. Trois minutes plus tard, un
-- passage aligne cette ligne sur la fiche (utile quand le prospect avait déjà une fiche avancée).
create or replace function public.ebook_sheet_on_download()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.ebook_sheet_mark_dirty(new.lead_id, interval '3 minutes');
  return null;
end $$;
drop trigger if exists ebook_downloads_sheet_sync on public.ebook_downloads;
create trigger ebook_downloads_sheet_sync after insert on public.ebook_downloads
  for each row execute function public.ebook_sheet_on_download();

-- ── Passage planifié ───────────────────────────────────────────────────────────────────────────────────────
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Jeton du passage : tiré une seule fois (rejouer la migration ne le change pas).
do $$
declare tok text;
begin
  if not exists (select 1 from vault.secrets where name = 'ebook_sheet_sync_token') then
    tok := encode(extensions.gen_random_bytes(32), 'hex');
    perform vault.create_secret(tok, 'ebook_sheet_sync_token', 'Synchro Sheet e-books : en-tête x-sync-token du passage planifié');
    insert into public.integration_tokens (name, token_sha256)
      values ('ebook-sheet-sync', encode(extensions.digest(tok, 'sha256'), 'hex'))
      on conflict (name) do update set token_sha256 = excluded.token_sha256;
  end if;
end $$;

-- Chaque minute : rien à faire la plupart du temps (aucun appel). Un passage part si un changement attend, ou
-- toutes les 4 heures à la minute 55 (rattrapage au bout de 5 heures si ce créneau a été manqué).
-- Garde-fous pour le quota Make : jamais deux appels à moins de 2 minutes, et après un passage en erreur, 30 minutes
-- d'attente avant de réessayer.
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
  if s.last_kick_at is not null and s.last_kick_at > t - interval '2 minutes' then return false; end if;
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

select cron.schedule('ebook-sheet-synchro', '* * * * *', $$select public.ebook_sheet_sync_tick()$$);
