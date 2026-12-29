-- Phase 90 : valorisation d'un dossier (ou d'un groupe).
-- Une ligne par dossier : ce que le conseiller a saisi (retraitements du résultat, bilan et dettes, hypothèses,
-- méthodes et poids imposés) et la photo du dernier calcul enregistré (les trois méthodes, la fourchette, les repères
-- sectoriels utilisés avec leur date). Les chiffres du dossier ne sont pas recopiés : la base est toujours relue dans
-- les mois du dossier. Calcul : supabase/functions/_shared/valuation.ts ; méthode : docs/Doctrine_Valorisation_Daftime.md.
-- ADDITIF : une table nouvelle, lue et écrite par l'équipe seulement (le client ne la lit pas).

create table if not exists public.client_valuations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  as_of date not null,                          -- dernier mois de la base (1er du mois)
  inputs jsonb not null default '{}'::jsonb,
  result jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (client_id)
);

alter table public.client_valuations enable row level security;
grant select, insert, update, delete on public.client_valuations to authenticated;
grant all on public.client_valuations to service_role;

drop policy if exists "client_valuations managed by staff" on public.client_valuations;
create policy "client_valuations managed by staff" on public.client_valuations
  for all to authenticated
  using (public.staff_can_access(auth.uid(), client_id))
  with check (public.staff_can_access(auth.uid(), client_id));
