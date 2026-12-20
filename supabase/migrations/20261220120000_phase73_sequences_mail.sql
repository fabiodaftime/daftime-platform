-- Phase 73 — Séquences de mails Advisory : des mails écrits une fois, envoyés seuls aux leads qui ont donné leur
-- accord, pour les amener au rendez-vous (offre dashboard, avec le directeur financier qui l'accompagne).
--
-- Décisions de Fabio du 20 déc. 2026 : envoi par Brevo (compte Daftime Advisory), séquence validée une fois puis
-- envoi automatique, dashboard pour tous. Les leads Hong Kong (hk_leads, offre « société à Hong Kong ») n'entrent pas.
--
--   - mail_settings     : un seul rang. Interrupteur général (coupé par défaut), expéditeur, adresse de réponse.
--   - mail_sequences    : une ligne par séquence. Le TEXTE vit dans le code (_shared/mailSequenceContent.ts) ;
--                         ici, l'approbation : empreinte du texte approuvé. Texte modifié = empreinte différente =
--                         plus aucun envoi tant que la séquence n'est pas réapprouvée.
--   - mail_enrollments  : un lead dans une séquence (une seule active à la fois), avec le pays et le secteur qui
--                         choisissent les blocs du mail, la source de l'accord et le jeton du lien de désinscription.
--   - mail_sends        : chaque mail parti (ou en échec), avec ce que Brevo en dit ensuite (remis, ouvert, cliqué).
--   - mail_optouts      : adresses à ne plus jamais écrire (désinscription, adresse invalide, signalement).
--   - mail_sequences_run + tâche planifiée : chaque heure, pg_cron appelle l'edge function mail-sequences (même
--     schéma que la synchro de nuit des connecteurs : clé publique + en-tête x-mail-token, jeton dans le coffre).
--
-- Migration additive et rejouable. Rien ne part tant que : la clé Brevo n'est pas posée (secret BREVO_API_KEY),
-- l'interrupteur est coupé, ou la séquence n'est pas approuvée. Accès en lecture : l'équipe du suivi des leads
-- (can_follow_leads, phase 48). Toutes les écritures passent par les edge functions (clé de service).

create table if not exists public.mail_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  sender_name text not null default 'Fabio de Daftime',
  sender_email text,                                   -- adresse validée dans Brevo ; vide = aucun envoi
  reply_to text,                                       -- les réponses arrivent ici (boîte d'une personne)
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.mail_settings (id) values (true) on conflict (id) do nothing;

create table if not exists public.mail_sequences (
  key text primary key,
  status text not null default 'brouillon' check (status in ('brouillon', 'approuvee', 'en_pause')),
  approved_hash text,                                  -- empreinte du texte au moment de l'approbation
  approved_at timestamptz,
  approved_by uuid,
  updated_at timestamptz not null default now()
);
insert into public.mail_sequences (key) values ('ebook-10-chiffres'), ('ebook-tresorerie'), ('apres-rdv')
  on conflict (key) do nothing;

create table if not exists public.mail_enrollments (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads (id) on delete cascade,
  sequence_key text not null references public.mail_sequences (key),
  status text not null default 'active' check (status in ('active', 'terminee', 'arretee')),
  stop_reason text,                                    -- rdv_pris, client, perdu, dossier, desinscrit, adresse_invalide, signalement, manuel, echec_envoi
  country text,                                        -- ae, hk, pt, fr ou vide (blocs génériques)
  sector text,                                         -- restaurant, hotel, ecommerce ou vide
  consent_source text not null,                        -- d'où vient l'accord, en clair
  token text not null unique,                          -- lien de désinscription
  step int not null default 0 check (step >= 0),       -- nombre de mails déjà partis
  next_send_at timestamptz,
  enrolled_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (lead_id, sequence_key)
);
create unique index if not exists mail_enrollments_one_active on public.mail_enrollments (lead_id) where status = 'active';
create index if not exists mail_enrollments_due on public.mail_enrollments (next_send_at) where status = 'active';

create table if not exists public.mail_sends (
  id uuid primary key default gen_random_uuid(),
  enrollment_id uuid not null references public.mail_enrollments (id) on delete cascade,
  lead_id uuid not null references public.leads (id) on delete cascade,
  sequence_key text not null,
  step int not null check (step >= 1),                 -- numéro du mail dans la séquence (1 = premier)
  to_email text not null,
  subject text not null,
  status text not null default 'en_cours' check (status in ('en_cours', 'envoye', 'echec')),
  attempts int not null default 0,
  provider_id text,                                    -- messageId rendu par Brevo
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  opened_at timestamptz,
  clicked_at timestamptz,
  bounced_at timestamptz,
  unique (enrollment_id, step)
);
create index if not exists mail_sends_provider on public.mail_sends (provider_id);
create index if not exists mail_sends_recent on public.mail_sends (sent_at desc);

create table if not exists public.mail_optouts (
  email text primary key check (email = lower(email)),
  lead_id uuid references public.leads (id) on delete set null,
  reason text not null check (reason in ('desinscrit', 'adresse_invalide', 'signalement', 'manuel')),
  created_at timestamptz not null default now()
);

create table if not exists public.mail_runs (
  id bigserial primary key,
  ran_at timestamptz not null default now(),
  detail jsonb
);

do $$
declare t text;
begin
  foreach t in array array['mail_settings', 'mail_sequences', 'mail_enrollments', 'mail_sends', 'mail_optouts', 'mail_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke all on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.can_follow_leads(auth.uid()))', t || '_staff_read', t);
  end loop;
end $$;
grant usage, select on sequence public.mail_runs_id_seq to service_role;
-- Le jeton de désinscription ne sort pas de la base : l'équipe lit les inscriptions sans lui.
revoke select on public.mail_enrollments from authenticated;
grant select (id, lead_id, sequence_key, status, stop_reason, country, sector, consent_source, step, next_send_at, enrolled_at, ended_at)
  on public.mail_enrollments to authenticated;

comment on table public.mail_sequences is 'Séquences de mails Advisory : état d''approbation. Le texte est dans le code (_shared/mailSequenceContent.ts).';
comment on table public.mail_enrollments is 'Un lead dans une séquence de mails : segment (pays, secteur), accord, avancement.';
comment on table public.mail_sends is 'Mails de séquence partis par Brevo, avec leur suivi (remis, ouvert, cliqué, rejeté).';
comment on table public.mail_optouts is 'Adresses à ne plus écrire : désinscription, adresse invalide, signalement.';

-- ── Passage horaire ─────────────────────────────────────────────────────────────────────────────────────────
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Jeton du passage : tiré une seule fois (rejouer la migration ne le change pas).
do $$
declare tok text;
begin
  if not exists (select 1 from vault.secrets where name = 'mail_sequences_token') then
    tok := encode(extensions.gen_random_bytes(32), 'hex');
    perform vault.create_secret(tok, 'mail_sequences_token', 'Séquences de mails : en-tête x-mail-token du passage horaire');
    insert into public.integration_tokens (name, token_sha256)
      values ('mail-sequences', encode(extensions.digest(tok, 'sha256'), 'hex'))
      on conflict (name) do update set token_sha256 = excluded.token_sha256;
  end if;
end $$;

-- Appelle l'edge function (tâche de fond pg_net). La clé publique est celle déjà rangée pour la synchro de nuit.
create or replace function public.mail_sequences_run()
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare tok text; anon text;
begin
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'mail_sequences_token';
  select decrypted_secret into anon from vault.decrypted_secrets where name = 'connectors_nightly_anon';
  if tok is null or anon is null then
    insert into public.mail_runs (detail) values (jsonb_build_object('erreur', 'jeton ou clé publique absent du coffre'));
    return false;
  end if;
  perform net.http_post(
    url := 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/mail-sequences',
    body := jsonb_build_object('action', 'tick'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || anon, 'apikey', anon, 'x-mail-token', tok),
    timeout_milliseconds := 120000
  );
  return true;
end $$;
revoke all on function public.mail_sequences_run() from public, anon, authenticated;

-- Chaque heure à la minute 5. Tant que rien n'est approuvé ni branché, le passage ne fait que constater.
select cron.schedule('sequences-mail-passage', '5 * * * *', $$select public.mail_sequences_run()$$);
