-- Phase 75 : l'e-book est livré dès la première étape du formulaire (prénom, e-mail, pays, numéro).
--
-- Avant : un seul envoi à la fin des deux étapes ; un prospect qui s'arrêtait aux questions était perdu, numéro compris.
-- Maintenant : la ligne est créée dès la première étape, les questions (rôle, établissements, chiffre d'affaires,
-- rappel souhaité) deviennent facultatives et complètent la ligne après coup.
--
--   qualified_at       : quand les questions ont été répondues (vide = contact seul, questions sans réponse) ;
--   notify_started_at  : quand la ligne est partie vers Make (Google Sheet, e-mail avec l'e-book, alerte A et B).
--                        Vide = en attente : elle part dès que les questions sont répondues ou passées, sinon au
--                        bout de 5 minutes par le passage planifié ci-dessous. Poser cette date réserve l'envoi :
--                        une ligne ne part qu'une fois, même si le passage et le formulaire arrivent ensemble.
--
-- Les deux colonnes valent « maintenant » par défaut : tant que l'ancienne version de ebook-intake tourne (elle
-- envoie tout de suite et ne connaît pas ces colonnes), ses lignes sont déjà marquées comme parties.
-- Migration additive : rien n'est retiré, les lignes existantes sont marquées répondues et parties.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'ebook_downloads' and column_name = 'notify_started_at'
  ) then
    alter table public.ebook_downloads
      add column qualified_at timestamptz default now(),
      add column notify_started_at timestamptz default now();
    update public.ebook_downloads
      set qualified_at = created_at, notify_started_at = coalesce(notified_at, created_at);
  end if;
end $$;

comment on column public.ebook_downloads.qualified_at is 'Questions du formulaire répondues à cette date ; vide = contact seul (première étape).';
comment on column public.ebook_downloads.notify_started_at is 'Envoi vers Make réservé à cette date ; vide = en attente (questions en cours ou passage planifié).';

create index if not exists ebook_downloads_en_attente on public.ebook_downloads (created_at) where notify_started_at is null;

-- Passage planifié : s'il reste une ligne en attente depuis plus de 5 minutes, demander à ebook-intake de l'envoyer.
-- La fonction est publique (verify_jwt = false) et ce passage ne fait rien d'autre que ce qu'elle ferait seule :
-- aucun secret à transmettre. Sans ligne en attente, aucun appel ne part.
create or replace function public.ebook_intake_sweep()
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
  if not exists (
    select 1 from public.ebook_downloads
    where notify_started_at is null
      and created_at < now() - interval '5 minutes'
      and created_at > now() - interval '3 days'
  ) then
    return false;
  end if;
  perform net.http_post(
    url := 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/ebook-intake',
    body := jsonb_build_object('sweep', true),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 60000
  );
  return true;
end $$;

revoke all on function public.ebook_intake_sweep() from public, anon, authenticated;
grant execute on function public.ebook_intake_sweep() to service_role;

select cron.schedule('ebooks-envoi-differe', '*/2 * * * *', $$select public.ebook_intake_sweep()$$);
