-- Phase 55 — Échéances de trésorerie du dossier : ce qui ne tombe PAS tous les mois (loyer annuel, assurance,
-- impôt, achat de matériel, remboursement d'emprunt, rentrée exceptionnelle), noté par l'équipe pour revenir dans
-- le prévisionnel et dans la trésorerie à 13 semaines. ADDITIF & platform-only (aucune table existante modifiée).
-- `amount`        = montant toujours positif ; le sens est donné par `direction` ('out' = sortie, 'in' = entrée).
-- `first_date`    = date de la première échéance (ou de l'unique échéance).
-- `every_months`  = 0 pour une seule fois ; sinon l'écart en mois entre deux échéances (3 = trimestriel, 12 = annuel).
-- `until_date`    = dernière date possible d'une échéance récurrente (vide = sans fin).
-- `spread_months` = 0 si la somme n'est pas dans les charges mensuelles du prévisionnel (matériel, impôt, emprunt) ;
--                   sinon le nombre de mois sur lesquels elle est déjà comptée dans le résultat (loyer annuel = 12) :
--                   la trésorerie ne bouge alors qu'à la date du paiement, sans compter la charge deux fois.
create table if not exists public.client_cash_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  label text not null,
  amount numeric not null check (amount > 0),
  direction text not null default 'out' check (direction in ('out', 'in')),
  first_date date not null,
  every_months integer not null default 0 check (every_months >= 0),
  until_date date,
  spread_months integer not null default 0 check (spread_months >= 0),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index if not exists idx_client_cash_events_client on public.client_cash_events (client_id, first_date);

alter table public.client_cash_events enable row level security;
grant select, insert, update, delete on public.client_cash_events to authenticated;
grant all on public.client_cash_events to service_role;

drop policy if exists "client_cash_events managed by staff" on public.client_cash_events;
create policy "client_cash_events managed by staff" on public.client_cash_events
  for all to authenticated using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
