-- Phase 67 — prévenir le client quand son rapport du mois est publié (vérification de l'interface client, 7 déc. 2026).
--
-- À la PREMIÈRE publication d'un mois, chaque compte client du dossier reçoit un e-mail « Ton rapport de … est prêt »
-- avec les 3 points du mois et le lien vers son espace. Une republication du même mois (v2, v3…) ne renvoie rien.
-- L'envoi passe par le scénario Make des relances (doc-reminders, kind « rapport »), 30 minutes après la publication :
-- une publication retirée entre-temps n'envoie rien, et le contenu est relu au moment de l'envoi.
--
-- La détection est en base (déclencheur sur le statut), quel que soit le chemin de publication (set_dashboard_status
-- de la phase 65 ou autre). Elle ne bloque jamais une publication : une erreur ici devient un simple avertissement.
-- Additive : une table, une fonction, un déclencheur. Rien d'existant n'est modifié.

create table if not exists public.client_report_notices (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  period date not null,
  user_id uuid,
  email text not null check (char_length(email) between 3 and 320),
  first_name text,
  dashboard_id uuid references public.dashboards(id) on delete set null,
  status text not null default 'a_envoyer' check (status in ('a_envoyer', 'envoye', 'annule')),
  due_at timestamptz not null default (now() + interval '30 minutes'),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (client_id, period, email)
);

comment on table public.client_report_notices is
  'E-mails « ton rapport est prêt » : un par compte client et par mois, à la première publication (phase 67).';

create index if not exists client_report_notices_due on public.client_report_notices (due_at) where status = 'a_envoyer';

alter table public.client_report_notices enable row level security;

-- L'équipe du dossier peut lire ce qui a été envoyé. Aucune écriture par le navigateur : seuls le déclencheur
-- et la fonction serveur (clé de service) écrivent.
drop policy if exists "report notices readable by staff" on public.client_report_notices;
create policy "report notices readable by staff" on public.client_report_notices
  for select to authenticated using (public.staff_can_access(auth.uid(), client_id));

create or replace function public.queue_report_notice() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  begin
    insert into public.client_report_notices (client_id, period, user_id, email, first_name, dashboard_id)
    select distinct on (lower(p.email))
           new.client_id, new.period, ur.user_id, lower(trim(p.email)),
           nullif(split_part(trim(coalesce(p.full_name, '')), ' ', 1), ''), new.id
      from public.user_roles ur
      join public.profiles p on p.id = ur.user_id
     where ur.client_id = new.client_id
       and ur.role::text in ('client', 'client_admin', 'client_viewer')
       and coalesce(trim(p.email), '') like '%@%'
       and not public.is_staff(ur.user_id)
     order by lower(p.email), ur.created_at
    on conflict (client_id, period, email) do update
       set dashboard_id = excluded.dashboard_id,
           due_at = greatest(public.client_report_notices.due_at, excluded.due_at)
     where public.client_report_notices.status = 'a_envoyer';
  exception when others then
    raise warning 'queue_report_notice (%): %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.queue_report_notice() from public, anon, authenticated;

drop trigger if exists dashboards_report_notice on public.dashboards;
create trigger dashboards_report_notice
  after update of status on public.dashboards
  for each row
  when (new.status = 'publie' and old.status is distinct from 'publie')
  execute function public.queue_report_notice();
