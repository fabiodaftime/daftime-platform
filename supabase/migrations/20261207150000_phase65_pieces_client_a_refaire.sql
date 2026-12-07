-- Phase 65 : le client voit dans son espace les pièces demandées à son dossier, et l'équipe peut marquer une pièce
-- « à refaire » avec un mot pour lui (7 déc. 2026, vérification de l'interface client).
-- Additif : une règle de lecture en plus, une colonne en plus, une valeur de statut en plus. Table propre à la
-- plateforme (phase 59), absente de l'application Lovable.

-- 1. Lecture par le client de son dossier (l'équipe garde sa règle « doc requests by staff », inchangée).
--    Le client voyait déjà ces lignes (libellé, note, statut) sur sa page de dépôt /depot/:token.
drop policy if exists "doc requests readable by client" on public.client_doc_requests;
create policy "doc requests readable by client" on public.client_doc_requests
  for select to authenticated
  using (public.has_client_access(auth.uid(), client_id));

-- 2. Le mot de l'équipe quand une pièce est à refaire (lu par le client ; la note d'origine reste intacte).
alter table public.client_doc_requests add column if not exists redo_reason text;
alter table public.client_doc_requests drop constraint if exists client_doc_requests_redo_reason_check;
alter table public.client_doc_requests add constraint client_doc_requests_redo_reason_check
  check (redo_reason is null or length(btrim(redo_reason)) <= 500);

-- 3. Statut « a_refaire » : la pièce est arrivée mais ne convient pas (illisible, incomplète, mauvais mois…).
--    Elle compte comme manquante (relances, progression) jusqu'au prochain dépôt.
alter table public.client_doc_requests drop constraint if exists client_doc_requests_status_check;
alter table public.client_doc_requests add constraint client_doc_requests_status_check
  check (status = any (array['attendu'::text, 'recu'::text, 'non_dispo'::text, 'a_refaire'::text]));

-- 4. Le client coche une demande en déposant la pièce depuis son espace (provenance « espace »). Il n'a aucun droit
--    d'écriture sur la table : cette fonction ne fait QUE passer à « reçu » une demande attendue ou à refaire de
--    son propre dossier.
alter table public.client_doc_requests drop constraint if exists client_doc_requests_received_via_check;
alter table public.client_doc_requests add constraint client_doc_requests_received_via_check
  check (received_via = any (array['lien'::text, 'equipe'::text, 'auto'::text, 'espace'::text]));

create or replace function public.client_mark_doc_received(_request_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  _client uuid;
begin
  select client_id into _client from public.client_doc_requests where id = _request_id;
  if _client is null or not public.has_client_access(auth.uid(), _client) then
    raise exception 'Demande introuvable.' using errcode = '42501';
  end if;
  update public.client_doc_requests
     set status = 'recu', received_via = 'espace', redo_reason = null
   where id = _request_id and status in ('attendu', 'a_refaire');
  return found;
end;
$$;
revoke all on function public.client_mark_doc_received(uuid) from public, anon;
grant execute on function public.client_mark_doc_received(uuid) to authenticated;
