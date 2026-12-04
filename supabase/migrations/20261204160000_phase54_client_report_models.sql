-- Phase 54 — Modèle de rapport par dossier : la mise en page fixée par l'équipe (pages, blocs, titres), reprise à
-- chaque génération à la place de la structure standard. ADDITIF & platform-only (aucune table existante modifiée).
-- `pages` = les pages et leurs blocs, sans aucun chiffre (les chiffres viennent toujours des données du mois).
-- `base`  = les blocs que le modèle standard proposait quand le modèle a été enregistré : ce que l'équipe a vu et
--           gardé ou retiré. Un bloc standard apparu depuis (nouvelle donnée) s'ajoute seul ; un bloc retiré le reste.
create table if not exists public.client_report_models (
  client_id uuid primary key references public.clients(id) on delete cascade,
  pages jsonb not null default '[]'::jsonb,
  base jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.client_report_models enable row level security;
grant select, insert, update, delete on public.client_report_models to authenticated;
grant all on public.client_report_models to service_role;

drop policy if exists "client_report_models managed by staff" on public.client_report_models;
create policy "client_report_models managed by staff" on public.client_report_models
  for all to authenticated using (public.is_staff(auth.uid())) with check (public.is_staff(auth.uid()));
