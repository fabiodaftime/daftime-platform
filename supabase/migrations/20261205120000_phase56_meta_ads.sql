-- Phase 56 — Suivi des publicités Meta (repris du hub Daftime Portugal, D-72), filtré sur les campagnes « dashboard ».
--
-- La plateforme lit les statistiques de Meta (API Marketing, point d'entrée Insights) et les affiche dans
-- Commercial → Publicités, à côté des leads qu'elles ont amenés. Lecture seule : rien n'est créé ni modifié chez Meta.
--   - meta_ad_account : le compte publicitaire (identifiant, nom, devise, filtre de campagnes, état du dernier relevé),
--     une seule ligne ; lisible par l'équipe qui suit les leads ;
--   - meta_ad_token : le jeton d'accès, à part, sans aucune politique : seule la clé de service (edge function
--     meta-ads-sync) le lit, il ne revient jamais au navigateur ;
--   - ad_insight_daily : une ligne par publicité et par jour, écrite par meta-ads-sync ; campagnes et ensembles se
--     recalculent par somme (la portée ne s'additionne pas : elle n'est pas stockée, elle se demande à Meta).
-- Le compte publicitaire est partagé entre les bureaux (Portugal, Hong Kong…) : seules les campagnes dont le nom
-- contient le filtre (« dashboard » par défaut) sont relevées.
-- Migration additive (backend partagé avec la prod Lovable).

create table if not exists public.meta_ad_account (
  id uuid primary key default gen_random_uuid(),
  ad_account_id text not null,
  name text,
  currency text,
  timezone text,
  campaign_filter text default 'dashboard',
  last_day date,
  status text not null default 'connected' check (status in ('connected', 'error', 'reauth_required')),
  last_error text,
  last_sync_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);
comment on table public.meta_ad_account is 'Compte publicitaire Meta suivi par la plateforme (phase 56). Le jeton est dans meta_ad_token.';

create table if not exists public.meta_ad_token (
  account_id uuid primary key references public.meta_ad_account (id) on delete cascade,
  access_token text not null,
  updated_at timestamptz not null default now()
);
comment on table public.meta_ad_token is 'Jeton d''accès Meta (phase 56). Aucune politique : clé de service seulement.';

create table if not exists public.ad_insight_daily (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.meta_ad_account (id) on delete cascade,
  day date not null,
  campaign_id text not null,
  campaign_name text,
  adset_id text not null default '',
  adset_name text,
  ad_id text not null,
  ad_name text,
  objective text,
  spend numeric(12, 2) not null default 0,
  impressions integer not null default 0,
  clicks integer not null default 0,
  link_clicks integer not null default 0,
  actions jsonb not null default '{}'::jsonb,
  currency text,
  fetched_at timestamptz not null default now(),
  unique (account_id, ad_id, day)
);
comment on table public.ad_insight_daily is 'Statistiques Meta Ads par publicité et par jour, relevées par meta-ads-sync (phase 56). actions = {type d''action: nombre}.';
create index if not exists ad_insight_daily_day_idx on public.ad_insight_daily (day);

alter table public.meta_ad_account enable row level security;
alter table public.meta_ad_token enable row level security;
alter table public.ad_insight_daily enable row level security;

-- Lecture : la même équipe que le suivi des leads (can_follow_leads, phase 48). Aucune politique d'écriture.
drop policy if exists "L'équipe lit le compte publicitaire" on public.meta_ad_account;
create policy "L'équipe lit le compte publicitaire" on public.meta_ad_account for select to authenticated
  using (public.can_follow_leads(auth.uid()));
drop policy if exists "L'équipe lit les statistiques publicitaires" on public.ad_insight_daily;
create policy "L'équipe lit les statistiques publicitaires" on public.ad_insight_daily for select to authenticated
  using (public.can_follow_leads(auth.uid()));

revoke all on public.meta_ad_token from anon, authenticated;
grant select on public.meta_ad_account, public.ad_insight_daily to authenticated;
grant all on public.meta_ad_account, public.meta_ad_token, public.ad_insight_daily to service_role;
