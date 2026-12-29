-- Phase 87 : groupes de dossiers (consolidation).
-- Une même société peut avoir plusieurs shops, établissements ou entités, chacun avec ses pièces et son compte de
-- résultat. Chacun reste un dossier à part entière (sa lecture, sa cascade, son point mort publicitaire) ; un dossier
-- « groupe » les additionne mois par mois, convertis dans sa devise (standardize-data, mode consolidation).
--   clients.is_group  : ce dossier est un groupe (son mois est la somme de ses membres, il n'a pas de pièces à lui) ;
--   clients.parent_id : groupe auquel le dossier appartient (un seul niveau : un groupe n'a pas de groupe).
-- Additif : deux colonnes, un index, un déclencheur de cohérence. Aucun dossier existant ne change.

alter table public.clients add column if not exists is_group boolean not null default false;
alter table public.clients add column if not exists parent_id uuid references public.clients(id) on delete set null;
create index if not exists clients_parent_id_idx on public.clients(parent_id) where parent_id is not null;

comment on column public.clients.is_group is 'Dossier « groupe » : son mois est la somme des mois de ses dossiers membres (parent_id), sans pièce à lui.';
comment on column public.clients.parent_id is 'Groupe auquel ce dossier appartient (clients.is_group). Un seul niveau.';

create or replace function public.clients_group_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  parent_changed boolean := true;
begin
  if tg_op = 'UPDATE' then
    parent_changed := new.parent_id is distinct from old.parent_id;
    if old.is_group and not new.is_group and exists (select 1 from public.clients c where c.parent_id = new.id) then
      raise exception 'Retire d''abord les dossiers de ce groupe.' using errcode = '22023';
    end if;
  end if;
  if new.is_group and new.parent_id is not null then
    raise exception 'Un groupe ne peut pas appartenir à un autre groupe.' using errcode = '22023';
  end if;
  if new.parent_id is not null and parent_changed then
    if new.parent_id = new.id then
      raise exception 'Un dossier ne peut pas être son propre groupe.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.clients g where g.id = new.parent_id and g.is_group) then
      raise exception 'Le dossier choisi n''est pas un groupe.' using errcode = '22023';
    end if;
    -- Rattacher un dossier à un groupe demande l'accès au groupe aussi (l'accès au dossier est déjà exigé par RLS).
    if auth.uid() is not null and not public.staff_can_access(auth.uid(), new.parent_id) then
      raise exception 'Accès refusé à ce groupe.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists clients_group_guard on public.clients;
create trigger clients_group_guard
  before insert or update of parent_id, is_group on public.clients
  for each row execute function public.clients_group_guard();
