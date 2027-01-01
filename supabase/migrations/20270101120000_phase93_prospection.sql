-- Phase 93 — Prospection : des restaurateurs contactés à froid, chacun avec sa page privée d'analyse.
--
-- Pour chaque restaurant d'un lot (« pilote-lisbonne »…), l'équipe prépare une fiche : faits publics relevés,
-- hypothèses (ticket moyen, jours ouverts, matières, salaires, loyer, autres charges) et e-mail. La page publique
-- /analyse/<jeton> montre au patron son point mort en couverts par jour ; il peut y remplacer quatre chiffres,
-- demander à être rappelé, déposer son Z de caisse, ou aller prendre rendez-vous.
--
-- Règles de la campagne (tenues par _shared/prospects.ts et l'edge function publique prospect-analysis) :
--   - rien ne part sans une validation d'équipe (statut a_valider → valide) ;
--   - pas d'appel avant que le patron l'ait demandé : un lead du suivi commercial n'est créé que sur une demande de
--     rappel ou un dépôt de Z, jamais sur une ouverture ni sur un chiffre ajusté ;
--   - la page publique ne lit rien ici : tout passe par l'edge function (clé de service), qui ne rend ni e-mail,
--     ni téléphone, ni note interne.
--
--   - prospects        : une ligne par restaurant prospecté (colonnes = ProspectRow de _shared/prospects.ts).
--   - prospect_events  : historique d'une fiche (ouverture, ajustement, clic_rdv, rappel_demande, depot, stop, et
--                        les gestes de l'équipe). author_id vide = automatique.
--   - leads.source     : une valeur de plus, « prospection ».
--   - dépôts de Z      : bucket privé `prospect-uploads` (phase 46, déjà en place, 25 Mo par fichier), sous
--                        prospection/<id du prospect>/. Aucun bucket créé ici. Lecture des fichiers : politiques
--                        existantes (super_admin en phase 46, équipe tous dossiers en phase 50).
--
-- Migration additive et rejouable. Accès : l'équipe du suivi des leads (can_follow_leads, phase 48) lit, crée et
-- modifie ; la suppression est réservée au super_admin ; anon n'a aucun droit.

create table if not exists public.prospects (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Jeton privé de la page d'analyse, en clair (l'équipe ouvre la page pour la relire) : 32 caractères base64url
  -- tirés au hasard quand la fiche est créée sans jeton.
  token text not null unique
    default translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/', '-_')
    check (token ~ '^[A-Za-z0-9_-]{32,64}$'),
  batch text not null,                                 -- lot de préparation (« pilote-lisbonne »)
  market text not null check (market in ('ae', 'hk', 'pt')),
  city text not null,
  language text not null default 'fr' check (language in ('fr', 'en')),
  restaurant text not null,
  owner_name text,
  owner_first_name text,
  email text,
  email_kind text check (email_kind in ('patron', 'general')), -- adresse du patron, ou adresse générale du restaurant
  phone text,
  website text,
  address text,
  district text,
  facts jsonb not null default '[]'::jsonb,            -- [{ label, value, source }] : faits publics relevés
  hypotheses jsonb not null,                           -- { currency, ticket, openDays, foodCostPct, staff, rent, otherFixed }
  sources jsonb not null default '{}'::jsonb,          -- par hypothèse : { kind: vu | suppose | repere | declare, note? }
  email_subject text,
  email_body text,
  status text not null default 'a_valider'
    check (status in ('a_valider', 'valide', 'envoye', 'ecarte', 'archive', 'stop')),
  validated_at timestamptz,
  validated_by uuid references auth.users (id) on delete set null,
  sent_at timestamptz,
  followup_count int not null default 0,
  last_email_at timestamptz,
  expires_at timestamptz,                              -- fin de validité du lien (30 jours après l'envoi ou la remise papier)
  paper_given_at timestamptz,                          -- remise en main propre de la version imprimée
  opened_at timestamptz,
  adjusted jsonb,                                      -- chiffres du patron : { covers?, ticket?, rent?, staff? }
  adjusted_at timestamptz,
  booking_clicked_at timestamptz,
  callback_requested_at timestamptz,
  callback_phone text,
  deposit_at timestamptz,
  pdf_requested_at timestamptz,                        -- le patron a téléchargé son analyse en PDF contre son e-mail
  pdf_email text,                                      -- l'adresse qu'il a donnée pour ça
  replied_at timestamptz,
  unsubscribed_at timestamptz,
  handled_at timestamptz,                              -- l'équipe a traité la demande (rappel fait, premier jet lancé)
  handled_by uuid references auth.users (id) on delete set null,
  lead_id uuid references public.leads (id) on delete set null,
  notes text
);
create index if not exists prospects_status on public.prospects (status);
create index if not exists prospects_batch on public.prospects (batch);
create index if not exists prospects_market on public.prospects (market);

create table if not exists public.prospect_events (
  id uuid primary key default gen_random_uuid(),
  prospect_id uuid not null references public.prospects (id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null,                                  -- ouverture, ajustement, clic_rdv, rappel_demande, depot, pdf_demande, stop, et gestes de l'équipe
  detail jsonb,
  author_id uuid default auth.uid()                    -- null = automatique (page publique, clé de service)
);
create index if not exists prospect_events_prospect on public.prospect_events (prospect_id, created_at desc);

-- updated_at tenu à jour à chaque modification (fonction commune, déjà utilisée par clients, dashboards…).
drop trigger if exists prospects_set_updated_at on public.prospects;
create trigger prospects_set_updated_at before update on public.prospects
  for each row execute function public.update_updated_at_column();

alter table public.prospects enable row level security;
alter table public.prospect_events enable row level security;

-- Supabase accorde par défaut tous les droits à anon et authenticated sur une nouvelle table du schéma public :
--   anon          : aucun droit (la page publique passe par l'edge function, en clé de service) ;
--   authenticated : filtré par la RLS ci-dessous (équipe du suivi des leads ; suppression : super_admin).
revoke all on public.prospects, public.prospect_events from anon;
revoke all on public.prospects, public.prospect_events from authenticated;
grant select, insert, update, delete on public.prospects, public.prospect_events to authenticated;
grant all on public.prospects, public.prospect_events to service_role;

drop policy if exists "L'équipe lit les prospects" on public.prospects;
create policy "L'équipe lit les prospects" on public.prospects for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe crée des prospects" on public.prospects;
create policy "L'équipe crée des prospects" on public.prospects for insert to authenticated
  with check (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe suit les prospects" on public.prospects;
create policy "L'équipe suit les prospects" on public.prospects for update to authenticated
  using (public.can_follow_leads(auth.uid())) with check (public.can_follow_leads(auth.uid()));
drop policy if exists "Les super admins suppriment des prospects" on public.prospects;
create policy "Les super admins suppriment des prospects" on public.prospects for delete to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "L'équipe lit l'historique des prospects" on public.prospect_events;
create policy "L'équipe lit l'historique des prospects" on public.prospect_events for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe écrit dans l'historique des prospects" on public.prospect_events;
create policy "L'équipe écrit dans l'historique des prospects" on public.prospect_events for insert to authenticated
  with check (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe corrige l'historique des prospects" on public.prospect_events;
create policy "L'équipe corrige l'historique des prospects" on public.prospect_events for update to authenticated
  using (public.can_follow_leads(auth.uid())) with check (public.can_follow_leads(auth.uid()));
drop policy if exists "Les super admins suppriment l'historique des prospects" on public.prospect_events;
create policy "Les super admins suppriment l'historique des prospects" on public.prospect_events for delete to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));

comment on table public.prospects is 'Prospection (phase 93) : un restaurant contacté à froid, sa fiche d''analyse, son e-mail préparé et ce qu''il a fait sur sa page /analyse/<jeton>. Le jeton est en clair : table lisible de l''équipe seulement.';
comment on column public.prospects.token is 'Jeton privé de la page d''analyse (32 à 64 caractères base64url).';
comment on column public.prospects.batch is 'Lot de préparation (« pilote-lisbonne »).';
comment on column public.prospects.market is 'Marché de la campagne : ae (Dubaï), hk (Hong Kong), pt (Portugal).';
comment on column public.prospects.email_kind is '« patron » : adresse du patron ; « general » : adresse générale du restaurant.';
comment on column public.prospects.facts is 'Faits publics relevés sur le restaurant : [{ label, value, source }].';
comment on column public.prospects.hypotheses is 'Hypothèses de départ du calcul (ProspectHypotheses de _shared/prospectAnalysis.ts).';
comment on column public.prospects.sources is 'D''où vient chaque hypothèse : vu, supposé, repère du secteur, ou chiffre du patron.';
comment on column public.prospects.status is 'Statut tenu par l''équipe : a_valider, valide, envoye, ecarte, archive, stop. Le reste se lit sur les dates.';
comment on column public.prospects.expires_at is 'Fin de validité du lien : 30 jours après l''envoi ou la remise papier.';
comment on column public.prospects.paper_given_at is 'Remise en main propre de la version imprimée.';
comment on column public.prospects.adjusted is 'Chiffres saisis par le patron sur sa page : { covers?, ticket?, rent?, staff? }.';
comment on column public.prospects.callback_requested_at is 'Le patron a demandé à être rappelé depuis sa page.';
comment on column public.prospects.deposit_at is 'Le patron a déposé son Z de caisse (bucket prospect-uploads, prospection/<id>/).';
comment on column public.prospects.handled_at is 'L''équipe a traité la demande (rappel fait, premier jet lancé). Remis à vide par une nouvelle demande.';
comment on column public.prospects.lead_id is 'Lead du suivi commercial, créé seulement sur une demande de rappel ou un dépôt de Z.';
comment on table public.prospect_events is 'Prospection (phase 93) : historique d''une fiche. author_id vide = automatique (page publique).';

-- Nouvelle porte d'entrée d'un lead : « prospection » (demande de rappel ou dépôt de Z depuis une page d'analyse).
alter table public.leads drop constraint if exists leads_source_check;
alter table public.leads add constraint leads_source_check
  check (source in ('rdv', 'documents', 'manuel', 'ebook', 'prospection'));
