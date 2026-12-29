-- Phase 87 — Le point pubs du vendredi (demande de Fabio, 30 déc. 2026).
--
-- Chaque vendredi à 8 h à Dubaï, l'edge function ads-weekly-report relève Meta puis envoie à Fabio les chiffres des
-- 7 derniers jours complets (contenu : supabase/functions/_shared/adsReport.ts). Un seul mail par vendredi ; les
-- passages de 8 h 20 et 8 h 40 ne servent qu'à rattraper un échec.
--
-- Coupé par défaut : rien ne part tant que ads_report_settings.enabled est faux.
-- Additif : deux tables, une fonction, une tâche pg_cron. Même montage que le mail du matin des leads (phase 85).

create table if not exists public.ads_report_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,
  to_email text not null check (to_email = lower(to_email)),
  first_name text not null,
  updated_at timestamptz not null default now()
);
insert into public.ads_report_settings (id, to_email, first_name) values (1, 'fabio@daftime.ae', 'Fabio') on conflict (id) do nothing;
comment on table public.ads_report_settings is 'Point pubs du vendredi : destinataire et interrupteur.';

create table if not exists public.ads_report_sends (
  day date primary key,               -- jour à Dubaï : un seul mail par jour
  status text not null check (status in ('en_cours', 'envoye', 'echec')),
  subject text,
  spend numeric(12, 2),
  leads int,
  booked int,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
comment on table public.ads_report_sends is 'Point pubs du vendredi : un rang par envoi, envoyé ou en échec.';

do $$
declare t text;
begin
  foreach t in array array['ads_report_settings', 'ads_report_sends'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.can_follow_leads(auth.uid()))', t || '_staff_read', t);
  end loop;
end $$;

-- Jeton du passage : tiré une seule fois (rejouer la migration ne le change pas).
do $$
declare tok text;
begin
  if not exists (select 1 from vault.secrets where name = 'ads_report_token') then
    tok := encode(extensions.gen_random_bytes(32), 'hex');
    perform vault.create_secret(tok, 'ads_report_token', 'Point pubs du vendredi : en-tête x-report-token du passage planifié');
    insert into public.integration_tokens (name, token_sha256)
      values ('ads-weekly-report', encode(extensions.digest(tok, 'sha256'), 'hex'))
      on conflict (name) do update set token_sha256 = excluded.token_sha256;
  end if;
end $$;

-- p_dry : prépare le mail sans l'envoyer (la réponse se lit dans net._http_response).
create or replace function public.ads_report_tick(p_dry boolean default false)
returns bigint language plpgsql security definer set search_path = public, extensions as $$
declare tok text; anon text;
begin
  if not p_dry and not exists (select 1 from public.ads_report_settings where id = 1 and enabled) then return null; end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'ads_report_token';
  select decrypted_secret into anon from vault.decrypted_secrets where name = 'connectors_nightly_anon';
  if tok is null or anon is null then return null; end if;
  return net.http_post(
    url := 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/ads-weekly-report',
    body := jsonb_build_object('dry', p_dry),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || anon, 'apikey', anon, 'x-report-token', tok),
    timeout_milliseconds := 120000
  );
end $$;
revoke all on function public.ads_report_tick(boolean) from public, anon, authenticated;

-- 4 h UTC = 8 h à Dubaï, le vendredi.
select cron.schedule('pubs-point-du-vendredi', '0,20,40 4 * * 5', $$select public.ads_report_tick()$$);
