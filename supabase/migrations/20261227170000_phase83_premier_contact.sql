-- Phase 83 — Date du premier contact d'un lead, pour contrôler le délai de 24 h (demande de Fabio, 27 déc. 2026).
--
-- leads.last_contact_at avance à chaque relance : sans garder le premier, on ne sait plus si le lead a été contacté à
-- temps. Additif : une colonne, un déclencheur, une reprise.

alter table public.leads add column if not exists first_contact_at timestamptz;
comment on column public.leads.first_contact_at is 'Premier appel ou message de l’équipe ; vide si jamais contacté ou si la date n’est pas connue.';

-- Un seul contact : c'est le premier (une date corrigée dans le Sheet le corrige aussi). Plusieurs : il ne bouge plus.
-- Le nom place ce déclencheur APRÈS leads_follow_up (ordre alphabétique), qui peut poser le premier contact.
create or replace function public.leads_set_first_contact()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.contact_count = 0 then new.first_contact_at := null;
  elsif new.contact_count = 1 then new.first_contact_at := new.last_contact_at;
  end if;
  return new;
end $$;
drop trigger if exists leads_set_first_contact on public.leads;
create trigger leads_set_first_contact before insert or update on public.leads
  for each row execute function public.leads_set_first_contact();

update public.leads set first_contact_at = last_contact_at where contact_count = 1 and first_contact_at is distinct from last_contact_at;
