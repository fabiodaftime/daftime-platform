-- Phase 92 — Classement d'un tableau à mois, gardé une fois par dossier.
-- Un compte de résultat ou un suivi tenu par le client (un mois par ligne ou par colonne) était relu par l'IA à chaque
-- mois, et classé différemment d'un mois à l'autre. Désormais l'IA dit une fois quelle série alimente quel poste ;
-- ce classement est gardé ici, et le code relève les montants de chaque mois dans les cellules.
-- Additive. Écriture réservée aux edge functions (service role) ; lecture par l'équipe, dossier par dossier.

create table if not exists public.std_month_maps (
  client_id uuid not null references public.clients(id) on delete cascade,
  key text not null,                         -- empreinte : structure du tableau (feuilles, séries) + postes du modèle + consigne + règles de lecture
  map jsonb not null,                        -- { source_type, currency, fields: [{ id, series, labels }] }
  file_name text,                            -- pièce sur laquelle le classement a été fait
  read_at timestamptz not null default now(),
  primary key (client_id, key)
);

comment on table public.std_month_maps is
  'Classement des séries d''un tableau à mois (compte de résultat ou suivi mensuel) vers les postes du modèle, fait une fois par dossier et par structure de document.';

alter table public.std_month_maps enable row level security;

drop policy if exists "std_month_maps: read staff" on public.std_month_maps;
create policy "std_month_maps: read staff" on public.std_month_maps for select to authenticated
  using (public.staff_can_access(auth.uid(), client_id));
