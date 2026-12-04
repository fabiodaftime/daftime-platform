-- Phase 53 — Prévisionnel par dossier : une ligne par mois, saisie et corrigée à la main par l'équipe.
-- ADDITIF & platform-only (aucune table existante n'est modifiée). `values` = { id du poste → montant prévu }
-- (CA, couverts, matières, personnel, loyer…) ; les paliers (résultat, trésorerie projetée) sont recalculés,
-- jamais stockés. Le client ne lit pas cette table : il voit le prévisionnel dans son rapport publié.
create table if not exists public.client_forecasts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  period date not null,
  "values" jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (client_id, period)
);
create index if not exists idx_client_forecasts_client on public.client_forecasts (client_id, period);

alter table public.client_forecasts enable row level security;
grant select, insert, update, delete on public.client_forecasts to authenticated;
grant all on public.client_forecasts to service_role;

drop policy if exists "client_forecasts managed by staff" on public.client_forecasts;
create policy "client_forecasts managed by staff" on public.client_forecasts
  for all to authenticated using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
