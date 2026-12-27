-- Phase 81 — Un lead qui ne répond pas est recontacté toutes les 72 heures (décision de Fabio, 27 déc. 2026).
--
-- La règle elle-même est écrite une seule fois, dans supabase/functions/_shared/leadFollowUp.ts (écran des leads et
-- synchro du Sheet). La base ne retient que les faits dont elle a besoin :
--   last_contact_at  dernier appel ou message de l'équipe ;
--   contact_count    nombre de contacts depuis son arrivée ;
--   awaiting_reply   relancé depuis son dernier changement d'étape, sans réponse.
-- La date choisie à la main (cas exceptionnel) reste leads.next_action_at.
--
-- Additif : trois colonnes, une colonne de synchro, un déclencheur, une fonction ; deux fonctions de la phase 76
-- complétées ; reprise des fiches déjà contactées.

alter table public.leads
  add column if not exists last_contact_at timestamptz,
  add column if not exists contact_count integer not null default 0,
  add column if not exists awaiting_reply boolean not null default false;
comment on column public.leads.last_contact_at is 'Dernier appel ou message de l’équipe. Relance 72 h après sans réponse (règle : _shared/leadFollowUp.ts).';
comment on column public.leads.contact_count is 'Nombre de contacts de l’équipe (appels, messages) depuis l’arrivée du lead.';
comment on column public.leads.awaiting_reply is 'Relancé depuis son dernier changement d’étape, sans réponse.';

-- ── Un changement d'étape met la relance à jour ────────────────────────────────────────────────────────────
-- Quel que soit l'endroit d'où il vient : carte glissée, fiche, Sheet, rendez-vous cal.com.
create or replace function public.leads_follow_up()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.stage is not distinct from old.stage then return new; end if;
  -- « Appeler sous 72 h · lead B… » (posé à l'arrivée) ne vaut que pour le premier contact.
  if old.stage = 'nouveau' and new.next_action ~ '^Appeler sous [0-9]+ h · lead [A-D] ' then
    new.next_action := null;
    if new.next_action_at is not distinct from old.next_action_at then new.next_action_at := null; end if;
  end if;
  if new.stage = 'nouveau' then              -- finalement jamais contacté
    new.last_contact_at := null; new.contact_count := 0; new.awaiting_reply := false;
  elsif new.stage = 'contacte' then
    new.awaiting_reply := true;
    -- Premier contact noté par le seul changement d'étape : il vient d'avoir lieu.
    if old.stage = 'nouveau' and new.last_contact_at is not distinct from old.last_contact_at then
      new.last_contact_at := now(); new.contact_count := old.contact_count + 1;
    end if;
  else                                        -- il a répondu : la relance s'arrête
    new.awaiting_reply := false;
  end if;
  return new;
end $$;
drop trigger if exists leads_follow_up on public.leads;
create trigger leads_follow_up before update of stage on public.leads
  for each row execute function public.leads_follow_up();

-- ── « Appel sans réponse », « WhatsApp envoyé », « E-mail envoyé » ─────────────────────────────────────────
-- Droits de l'appelant (RLS de leads et lead_events) : l'équipe commerciale seulement.
create or replace function public.lead_log_contact(p_lead uuid, p_channel text)
returns public.leads language plpgsql security invoker set search_path = public as $$
declare l public.leads; label text;
begin
  label := case p_channel when 'appel' then 'Appel sans réponse' when 'whatsapp' then 'Message WhatsApp envoyé' when 'email' then 'E-mail envoyé' end;
  if label is null then raise exception 'canal inconnu : %', p_channel using errcode = '22023'; end if;
  update public.leads set
    last_contact_at = now(),
    contact_count = contact_count + 1,
    awaiting_reply = true,
    stage = case when stage = 'nouveau' then 'contacte' else stage end,
    -- La date choisie à la main est tenue : la règle des 72 h reprend. Le texte de l'action, lui, reste.
    next_action_at = case when next_action_at <= (now() at time zone 'Asia/Dubai')::date then null else next_action_at end,
    last_event_at = now()
    where id = p_lead and stage not in ('gagne', 'perdu')
    returning * into l;
  if l.id is null then raise exception 'lead introuvable ou clos' using errcode = 'P0002'; end if;
  insert into public.lead_events (lead_id, kind, detail, author_id)
    values (p_lead, 'contact', label || ' (contact n° ' || l.contact_count || ')', auth.uid());
  return l;
end $$;
revoke all on function public.lead_log_contact(uuid, text) from public, anon;
grant execute on function public.lead_log_contact(uuid, text) to authenticated;

-- ── Synchro du Sheet : « Dernier contact », « Prochain contact », « Contacts » ─────────────────────────────
alter table public.ebook_sheet_rows add column if not exists next_contact text not null default '';
comment on column public.ebook_sheet_rows.last_call is '« Dernier contact » du Sheet au dernier accord (jj/mm/aaaa).';
comment on column public.ebook_sheet_rows.next_contact is '« Prochain contact » du Sheet au dernier accord (jj/mm/aaaa).';

-- Comme en phase 76, avec last_contact_at, contact_count et awaiting_reply côté fiche, next_contact côté mémoire.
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
      last_contact_at = case when l ? 'last_contact_at' then (l ->> 'last_contact_at')::timestamptz else last_contact_at end,
      contact_count = case when l ? 'contact_count' then (l ->> 'contact_count')::int else contact_count end,
      awaiting_reply = case when l ? 'awaiting_reply' then (l ->> 'awaiting_reply')::boolean else awaiting_reply end,
      last_event_at = case when coalesce((l ->> 'touch')::boolean, false) then now() else last_event_at end
    where id = (l ->> 'id')::uuid;
  end loop;

  insert into public.lead_events (lead_id, kind, detail)
    select (e ->> 'lead_id')::uuid, e ->> 'kind', e ->> 'detail'
    from jsonb_array_elements(coalesce(p -> 'events', '[]'::jsonb)) e
    where exists (select 1 from public.leads x where x.id = (e ->> 'lead_id')::uuid);

  insert into public.ebook_sheet_rows (download_id, status, stage, next_step, notes, last_call, next_contact, notes_cursor, synced_at)
    select (b ->> 'download_id')::uuid, coalesce(b ->> 'status', ''), coalesce(b ->> 'stage', 'nouveau'), coalesce(b ->> 'next', ''),
           coalesce(b ->> 'notes', ''), coalesce(b ->> 'last_call', ''), coalesce(b ->> 'next_contact', ''), (b ->> 'notes_cursor')::timestamptz, now()
    from jsonb_array_elements(coalesce(p -> 'bases', '[]'::jsonb)) b
    where exists (select 1 from public.ebook_downloads d where d.id = (b ->> 'download_id')::uuid)
  on conflict (download_id) do update set
    status = excluded.status, stage = excluded.stage, next_step = excluded.next_step, notes = excluded.notes,
    last_call = excluded.last_call, next_contact = excluded.next_contact, notes_cursor = excluded.notes_cursor, synced_at = excluded.synced_at;
end $$;
revoke all on function public.ebook_sheet_sync_apply(jsonb) from public, anon, authenticated;
grant execute on function public.ebook_sheet_sync_apply(jsonb) to service_role;

-- Tout ce qui déplace la date de relance part aussi vers le Sheet.
create or replace function public.ebook_sheet_on_lead_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.stage is distinct from old.stage or new.notes is distinct from old.notes
     or new.next_action is distinct from old.next_action or new.lost_reason is distinct from old.lost_reason
     or new.next_action_at is distinct from old.next_action_at or new.last_contact_at is distinct from old.last_contact_at
     or new.contact_count is distinct from old.contact_count or new.awaiting_reply is distinct from old.awaiting_reply
     or new.booking_start is distinct from old.booking_start or new.booking_status is distinct from old.booking_status then
    perform public.ebook_sheet_mark_dirty(new.id);
  end if;
  return null;
end $$;

-- ── Reprise des fiches existantes ──────────────────────────────────────────────────────────────────────────
-- Déjà à « Contacté, à relancer » : un contact, daté du passage à cette étape. Les quatre fiches rangées en bloc le
-- 22 déc. (« rangement du 22 déc. ») gardent une date inconnue : la règle compte alors à partir de leur arrivée.
update public.leads l set
  awaiting_reply = true,
  contact_count = greatest(l.contact_count, 1),
  last_contact_at = coalesce(l.last_contact_at, (
    select max(e.created_at) from public.lead_events e
    where e.lead_id = l.id and e.kind = 'etape' and e.detail like '%→ Contacté, à relancer%' and e.detail not like '%rangement du 22 déc.%'))
where l.stage = 'contacte';

-- « Appeler sous 72 h… » resté sur des fiches déjà contactées : périmé.
update public.leads set next_action = null, next_action_at = null
where stage <> 'nouveau' and next_action ~ '^Appeler sous [0-9]+ h · lead [A-D] ';
