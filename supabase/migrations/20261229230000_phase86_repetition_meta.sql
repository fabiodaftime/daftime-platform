-- Phase 86 — Portée et répétition des publicités gardées en base (demande de Fabio du 29 déc. 2026).
--
-- Jusqu'ici l'écran Publicités les demandait à Meta à chaque affichage et rien n'en restait : impossible de les relire
-- hors de l'écran, ni de voir si une audience se fatigue d'une semaine à l'autre.
--   ad_reach_snapshot : portée et répétition par campagne, ensemble et publicité, sur les 7 et les 30 derniers jours
--   complets, écrites par meta-ads-sync à chaque relevé. Une ligne par entité, par fenêtre et par jour de fin : le
--   dernier relevé du jour remplace le précédent. Les noms sont dans ad_insight_daily.
-- Ces chiffres ne s'additionnent ni entre jours ni entre publicités : lire toujours UNE ligne, jamais une somme.
-- Migration additive. Accès en lecture : la même équipe que les autres statistiques (can_follow_leads, phase 48).

create table if not exists public.ad_reach_snapshot (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.meta_ad_account (id) on delete cascade,
  level text not null check (level in ('campaign', 'adset', 'ad')),
  entity_id text not null,
  window_days smallint not null check (window_days in (7, 30)),
  since date not null,
  until date not null,
  reach integer not null,
  frequency numeric(8, 2),
  fetched_at timestamptz not null default now(),
  unique (account_id, level, entity_id, window_days, until)
);
comment on table public.ad_reach_snapshot is 'Portée et répétition Meta par entité, sur 7 et 30 jours complets, relevées par meta-ads-sync (phase 86). Ne s''additionnent pas.';

alter table public.ad_reach_snapshot enable row level security;
drop policy if exists "L'équipe lit la répétition des publicités" on public.ad_reach_snapshot;
create policy "L'équipe lit la répétition des publicités" on public.ad_reach_snapshot for select to authenticated
  using (public.can_follow_leads(auth.uid()));

revoke all on public.ad_reach_snapshot from anon, authenticated;
grant select on public.ad_reach_snapshot to authenticated;
grant all on public.ad_reach_snapshot to service_role;
