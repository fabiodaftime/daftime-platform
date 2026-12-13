-- Phase 71 — E-books restaurateurs : chaque téléchargement est enregistré, noté, et rattaché au suivi commercial.
--
-- Deux landings publiques (/ebook/10-chiffres et /ebook/tresorerie) envoient leur formulaire à l'edge function
-- ebook-intake (sans session). Elle :
--   - enregistre le téléchargement ici (ebook_downloads), avec la note du lead (score sur 100, lettre A à D) ;
--   - crée le lead dans le suivi commercial, ou s'y rattache (même règle que les envois de documents : e-mail,
--     adresse déjà rattachée, puis téléphone) ;
--   - prévient Make (webhook gardé dans Vault, secret « ebook_notify_webhook »), qui écrit la ligne dans le
--     Google Sheet de l'équipe commerciale et envoie l'e-book par e-mail.
--
-- Additif : une table, une valeur de plus acceptée dans leads.source, une fonction de lecture du webhook.

create table if not exists public.ebook_downloads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  ebook text not null check (ebook in ('10-chiffres', 'tresorerie')),
  lead_id uuid references public.leads (id) on delete set null,
  email text not null,
  first_name text,
  company text,
  phone text,
  country text,                -- pays de l'établissement : pt, hk, ae, fr, autre
  market text,                 -- `?m=` du lien de la pub (pt, hk, ae)
  role text,                   -- proprietaire, gerant, finance, autre
  sites text,                  -- 1, 2-3, 4+, projet
  revenue_band text,           -- t1 à t4, nsp
  recontact text,              -- semaine, plus_tard, non
  score int not null check (score between 0 and 100),
  grade text not null check (grade in ('A', 'B', 'C', 'D')),
  utm jsonb not null default '{}'::jsonb,
  ip_hash text,
  user_agent text,
  notified_at timestamptz,     -- webhook Make appelé avec succès
  notify_error text
);
create index if not exists ebook_downloads_recent on public.ebook_downloads (created_at desc);
create index if not exists ebook_downloads_lead on public.ebook_downloads (lead_id);
create index if not exists ebook_downloads_ip on public.ebook_downloads (ip_hash, created_at desc);

alter table public.ebook_downloads enable row level security;
revoke all on public.ebook_downloads from anon;
revoke all on public.ebook_downloads from authenticated;
grant select on public.ebook_downloads to authenticated;
grant all on public.ebook_downloads to service_role;

drop policy if exists "Le staff lit les téléchargements d'e-books" on public.ebook_downloads;
create policy "Le staff lit les téléchargements d'e-books" on public.ebook_downloads for select to authenticated
  using (public.can_follow_leads(auth.uid()));

-- Nouvelle porte d'entrée d'un lead : « ebook ».
alter table public.leads drop constraint if exists leads_source_check;
alter table public.leads add constraint leads_source_check
  check (source in ('rdv', 'documents', 'manuel', 'ebook'));

-- Adresse du webhook Make, lue par l'edge function (clé de service seulement). Jamais exposée au front.
create or replace function public.ebook_notify_webhook()
returns text language sql stable security definer set search_path = public as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'ebook_notify_webhook' limit 1
$$;
revoke all on function public.ebook_notify_webhook() from public, anon, authenticated;
grant execute on function public.ebook_notify_webhook() to service_role;
