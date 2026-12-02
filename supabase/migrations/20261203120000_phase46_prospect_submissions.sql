-- Phase 46 — Envois de documents par des PROSPECTS depuis une landing publicitaire (/restauration).
--
-- Le visiteur n'a pas de compte : il laisse ses coordonnées et dépose ses fichiers. Tout passe par
-- l'edge function publique `prospect-intake` (service_role), qui enregistre la demande ici et délivre
-- une adresse de dépôt signée par fichier vers le bucket PRIVÉ `prospect-uploads`.
--
-- Additif (aucune table existante modifiée). RLS activée :
--   - aucune politique pour `anon` : ni lecture ni écriture directe depuis le navigateur ;
--   - lecture et suivi (statut) réservés aux super_admin, depuis /admin/prospects.

create table if not exists public.prospect_submissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  completed_at timestamptz,                       -- fin du dépôt des fichiers (ou création, s'il n'y en a pas)
  status text not null default 'pending'          -- pending : dépôt en cours | received : à traiter | done : traité
    check (status in ('pending', 'received', 'done')),
  page text not null default 'restauration',      -- landing d'origine
  variant text,                                   -- `?a=` : quelle pub a amené la personne
  utm jsonb not null default '{}'::jsonb,
  name text not null,
  establishment text not null,
  kind text,
  city text,
  email text not null,
  whatsapp text,
  message text,
  files jsonb not null default '[]'::jsonb,       -- [{ index, name, size, type, path, uploaded }]
  secret_hash text not null,                      -- SHA-256 du jeton rendu au navigateur pour clore SON envoi
  ip_hash text,                                   -- SHA-256 de l'IP : limite d'envois, jamais l'IP en clair
  user_agent text
);
create index if not exists prospect_submissions_created_at on public.prospect_submissions (created_at desc);
create index if not exists prospect_submissions_ip_recent on public.prospect_submissions (ip_hash, created_at desc);

alter table public.prospect_submissions enable row level security;

-- Supabase accorde par défaut tous les droits à anon et authenticated sur une nouvelle table du schéma
-- public. La RLS les neutralise, mais on retire explicitement ce qui ne sert pas :
--   anon          : aucun droit (tout passe par l'edge function, en service_role) ;
--   authenticated : lecture et mise à jour seulement (filtrées par la RLS : super_admin).
revoke all on public.prospect_submissions from anon;
revoke all on public.prospect_submissions from authenticated;
grant select, update on public.prospect_submissions to authenticated;
grant all on public.prospect_submissions to service_role;

drop policy if exists "Super admins lisent les envois prospects" on public.prospect_submissions;
create policy "Super admins lisent les envois prospects"
  on public.prospect_submissions for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'));

drop policy if exists "Super admins suivent les envois prospects" on public.prospect_submissions;
create policy "Super admins suivent les envois prospects"
  on public.prospect_submissions for update to authenticated
  using (public.has_role(auth.uid(), 'super_admin'))
  with check (public.has_role(auth.uid(), 'super_admin'));

-- Bucket privé : 25 Mo par fichier, formats bureautiques et photos uniquement.
insert into storage.buckets (id, name, public, file_size_limit)
values ('prospect-uploads', 'prospect-uploads', false, 26214400)
on conflict (id) do nothing;

-- Téléchargement des fichiers : super_admin uniquement (liens signés générés depuis /admin/prospects).
-- Le dépôt, lui, ne passe par aucune politique : il utilise les adresses signées émises par la fonction.
drop policy if exists "Super admins lisent les fichiers prospects" on storage.objects;
create policy "Super admins lisent les fichiers prospects"
  on storage.objects for select to authenticated
  using (bucket_id = 'prospect-uploads' and public.has_role(auth.uid(), 'super_admin'));
