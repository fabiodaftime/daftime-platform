-- Phase 96 — Prospection : la recherche de nouveaux restaurateurs se lance depuis l'onglet.
--
-- Jusqu'ici les fiches « à valider » étaient préparées à la main, hors de la plateforme. L'onglet Prospection
-- gagne une vue « Recherche » : l'équipe donne des noms de restaurants, ou demande d'en trouver dans une ville ;
-- la fonction `prospect-research` lit le web restaurant par restaurant, construit la fiche
-- (supabase/functions/_shared/prospectResearch.ts) et la dépose au statut « à valider ». Rien ne part sans la
-- validation d'équipe, comme avant.
--
--   prospect_searches       une demande de recherche (ville, mode, avancement) ;
--   prospect_search_items   un restaurant de la demande : à faire, en cours, fiche déposée, écarté (avec la
--                           raison) ou échec ; le relevé brut et les pages consultées y restent pour contrôle.
--
-- Migration additive et rejouable. Accès : l'équipe du suivi des leads (can_follow_leads, phase 48) LIT ;
-- seule la fonction (clé de service) écrit : une demande se crée par la fonction, qui borne ce qu'elle lance.
-- anon n'a aucun droit.

create table if not exists public.prospect_searches (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  requested_by uuid references auth.users (id) on delete set null,
  market text not null check (market in ('ae', 'hk', 'pt')),
  city text not null,
  mode text not null check (mode in ('noms', 'ville')),  -- noms donnés par l'équipe, ou candidats à trouver dans la ville
  wanted int not null check (wanted between 1 and 5),    -- nombre de restaurants demandés
  precision_note text,                                   -- précision libre de l'équipe (quartier, type de lieu)
  status text not null default 'en_cours'
    check (status in ('recherche', 'en_cours', 'terminee', 'echec')),  -- recherche = liste de candidats en préparation
  step_started_at timestamptz,                           -- début de la recherche de candidats (une seule à la fois)
  error text,
  finished_at timestamptz
);
create index if not exists prospect_searches_created on public.prospect_searches (created_at desc);
create index if not exists prospect_searches_status on public.prospect_searches (status);

create table if not exists public.prospect_search_items (
  id uuid primary key default gen_random_uuid(),
  search_id uuid not null references public.prospect_searches (id) on delete cascade,
  position int not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  name text not null,                                    -- nom du restaurant demandé ou trouvé
  hint text,                                             -- ce que la liste de candidats a relevé (patron, page de preuve)
  status text not null default 'a_faire'
    check (status in ('a_faire', 'en_cours', 'deposee', 'ecartee', 'echec')),
  started_at timestamptz,
  finished_at timestamptz,
  prospect_id uuid references public.prospects (id) on delete set null,  -- la fiche déposée
  detail text,                                           -- déposée : points à contrôler ; écartée ou échec : la raison
  research jsonb,                                        -- relevé brut du restaurant (chaque information avec sa page)
  pages jsonb                                            -- pages listées par la recherche web
);
create index if not exists prospect_search_items_search on public.prospect_search_items (search_id, position);
create index if not exists prospect_search_items_status on public.prospect_search_items (status);

-- updated_at tenu à jour à chaque modification (fonction commune, déjà utilisée par prospects).
drop trigger if exists prospect_searches_set_updated_at on public.prospect_searches;
create trigger prospect_searches_set_updated_at before update on public.prospect_searches
  for each row execute function public.update_updated_at_column();
drop trigger if exists prospect_search_items_set_updated_at on public.prospect_search_items;
create trigger prospect_search_items_set_updated_at before update on public.prospect_search_items
  for each row execute function public.update_updated_at_column();

alter table public.prospect_searches enable row level security;
alter table public.prospect_search_items enable row level security;

-- Supabase accorde par défaut tous les droits à anon et authenticated sur une nouvelle table du schéma public :
-- on les retire, puis on ne rend que la lecture à l'équipe.
revoke all on public.prospect_searches, public.prospect_search_items from anon;
revoke all on public.prospect_searches, public.prospect_search_items from authenticated;
grant select on public.prospect_searches, public.prospect_search_items to authenticated;
grant all on public.prospect_searches, public.prospect_search_items to service_role;

drop policy if exists "L'équipe lit les recherches de prospects" on public.prospect_searches;
create policy "L'équipe lit les recherches de prospects" on public.prospect_searches for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe lit les restaurants d'une recherche" on public.prospect_search_items;
create policy "L'équipe lit les restaurants d'une recherche" on public.prospect_search_items for select to authenticated
  using (public.can_follow_leads(auth.uid()));

comment on table public.prospect_searches is
  'Demandes de recherche de nouveaux restaurateurs lancées depuis l''onglet Prospection (phase 96). Écrites par la fonction prospect-research uniquement.';
comment on table public.prospect_search_items is
  'Un restaurant d''une demande de recherche : son état, la fiche déposée ou la raison de l''écart, le relevé brut et les pages consultées.';
