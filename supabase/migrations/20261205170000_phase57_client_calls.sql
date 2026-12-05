-- Phase 57 — Calls clients : les transcriptions arrivent seules (Plaud, via Zapier) ou à la main, sont rattachées au
-- dossier, lues EN ENTIER par l'IA, et nourrissent le contexte du client et les retours appliqués aux rapports suivants.
-- ADDITIF & platform-only : trois tables nouvelles, une colonne ajoutée à `leads`. Rien n'est modifié ni supprimé.
--
--   client_calls          un call = une transcription complète, le dossier (ou le lead) qu'elle concerne, son type
--                         (premier call / onboarding, call mensuel de rendu, autre) et le résultat de l'analyse.
--   client_call_feedback  chaque retour du client relevé dans un call (« j'aurais mis… », « il manque… »), avec ses mots
--                         exacts : les retours « actifs » sont appliqués à chaque génération du rapport de ce dossier.
--   staff_intake_tokens   le jeton personnel de chaque membre de l'équipe pour envoyer ses transcriptions (Zapier) :
--                         seul son SHA-256 est gardé ; il dit qui a fait le call. Lu par les edge functions seulement.

create table if not exists public.client_calls (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  source text not null default 'manuel' check (source in ('gemini', 'plaud', 'manuel', 'autre')),
  external_id text,                                   -- identifiant chez la source : un même call n'entre qu'une fois
  recorded_by uuid references auth.users (id) on delete set null,   -- qui, dans l'équipe, a fait le call
  title text,
  started_at timestamptz,
  duration_s integer,
  transcript text not null,                           -- la transcription COMPLÈTE (jamais un résumé seul)
  summary text,                                       -- résumé fourni par la source, à titre indicatif
  client_id uuid references public.clients (id) on delete cascade,
  lead_id uuid references public.leads (id) on delete set null,
  match_by text,                                      -- comment le dossier a été trouvé : rdv, titre, lead, manuel
  kind text check (kind in ('onboarding', 'mensuel', 'autre')),
  period date,                                        -- call mensuel : mois du rapport rendu
  status text not null default 'a_classer'
    check (status in ('a_classer', 'en_attente', 'en_cours', 'analyse', 'erreur', 'ignore')),
  analysis jsonb not null default '{}'::jsonb,        -- ce que l'analyse a produit (résumé, nombre de retours…)
  analyzed_at timestamptz,
  error text
);
create unique index if not exists client_calls_source_external on public.client_calls (source, external_id) where external_id is not null;
create index if not exists client_calls_client on public.client_calls (client_id, started_at desc);
create index if not exists client_calls_status on public.client_calls (status, created_at desc);

create table if not exists public.client_call_feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  client_id uuid not null references public.clients (id) on delete cascade,
  call_id uuid references public.client_calls (id) on delete cascade,
  category text not null default 'autre'
    check (category in ('ajouter', 'retirer', 'modifier', 'presentation', 'analyse', 'donnee', 'correction', 'autre')),
  request text not null,                              -- la consigne pour les prochains rapports, actionnable
  quote text,                                         -- ce que le client a dit, mot pour mot
  at_s integer,                                       -- moment du call (secondes depuis le début), si connu
  status text not null default 'actif' check (status in ('actif', 'ecarte', 'remplace', 'fait')),
  status_note text,
  replaced_by uuid references public.client_call_feedback (id) on delete set null,
  updated_by uuid
);
create index if not exists client_call_feedback_client on public.client_call_feedback (client_id, status, created_at desc);
create index if not exists client_call_feedback_call on public.client_call_feedback (call_id);

create table if not exists public.staff_intake_tokens (
  user_id uuid primary key references auth.users (id) on delete cascade,
  token_sha256 text not null unique,
  created_at timestamptz not null default now()
);

-- Un lead devenu client : ses calls suivants vont directement dans le bon dossier.
alter table public.leads add column if not exists client_id uuid references public.clients (id) on delete set null;

-- Droits. Lecture par l'équipe, dans son périmètre (phase 45) ; un call pas encore rattaché est visible de celui qui
-- l'a fait et des rôles sans périmètre. Les écritures passent par les edge functions (rattachement, analyse), sauf le
-- statut et le texte d'un retour, que l'équipe corrige directement.
alter table public.client_calls enable row level security;
alter table public.client_call_feedback enable row level security;
alter table public.staff_intake_tokens enable row level security;   -- aucune politique : service_role seulement

grant select on public.client_calls to authenticated;
grant select, update on public.client_call_feedback to authenticated;
grant all on public.client_calls, public.client_call_feedback, public.staff_intake_tokens to service_role;

drop policy if exists "client_calls read by staff" on public.client_calls;
create policy "client_calls read by staff" on public.client_calls
  for select to authenticated using (
    case when client_id is null
      then public.is_staff(auth.uid()) and (recorded_by = auth.uid() or public.is_staff_unscoped(auth.uid()))
      else public.staff_can_access(auth.uid(), client_id) end
  );

drop policy if exists "client_call_feedback read by staff" on public.client_call_feedback;
create policy "client_call_feedback read by staff" on public.client_call_feedback
  for select to authenticated using (public.staff_can_access(auth.uid(), client_id));

drop policy if exists "client_call_feedback updated by staff" on public.client_call_feedback;
create policy "client_call_feedback updated by staff" on public.client_call_feedback
  for update to authenticated using (public.staff_can_access(auth.uid(), client_id))
  with check (public.staff_can_access(auth.uid(), client_id));
