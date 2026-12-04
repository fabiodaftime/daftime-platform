-- Phase 52 — Un seul lead par prospect, même quand il utilise deux adresses e-mail.
--
-- Constat du 4 déc. 2026 : un restaurateur a pris rendez-vous avec son adresse personnelle puis, une minute
-- plus tard, envoyé sa demande de documents avec son adresse professionnelle. Le suivi commercial ne
-- reconnaissait un prospect que par son e-mail : deux fiches ont été créées pour la même personne.
--
-- Désormais un prospect est reconnu, dans cet ordre, par :
--   1. son e-mail principal ;
--   2. une adresse déjà rattachée à sa fiche (alt_emails) ;
--   3. son numéro de téléphone (8 derniers chiffres, pour ignorer indicatif, zéro initial, espaces).
-- La seconde adresse est conservée dans alt_emails et notée dans l'historique.
-- Migration additive (base partagée avec la prod Lovable) : une colonne, deux fonctions, un index.

alter table public.leads add column if not exists alt_emails text[] not null default '{}';

-- Clé de rapprochement d'un téléphone : ses 8 derniers chiffres. Null si le numéro est trop court pour être fiable.
create or replace function public.lead_phone_key(p text)
returns text language sql immutable set search_path = public as $$
  select case when length(d) >= 8 then right(d, 8) end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) s
$$;

create index if not exists leads_phone_key on public.leads (public.lead_phone_key(phone))
  where public.lead_phone_key(phone) is not null;

-- Le lead déjà connu pour ce prospect, ou null. Utilisée par le trigger ci-dessous et par l'edge function lead-intake.
create or replace function public.lead_find(p_email text, p_phone text)
returns uuid language sql stable set search_path = public as $$
  select c.id from (
    select l.id, 1 as rang, l.last_event_at from public.leads l
      where lower(l.email) = lower(btrim(coalesce(p_email, '')))
    union all
    select l.id, 2, l.last_event_at from public.leads l
      where lower(btrim(coalesce(p_email, ''))) = any (l.alt_emails)
    union all
    select l.id, 3, l.last_event_at from public.leads l
      where public.lead_phone_key(p_phone) is not null
        and public.lead_phone_key(l.phone) = public.lead_phone_key(p_phone)
  ) c
  order by c.rang, c.last_event_at desc
  limit 1
$$;
revoke all on function public.lead_find(text, text) from public, anon, authenticated;
grant execute on function public.lead_find(text, text) to service_role;

-- Un envoi de documents « reçu » crée le lead, ou se rattache à celui qui existe déjà pour ce prospect.
create or replace function public.lead_from_submission()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_lead uuid;
  v_cree boolean := false;
  v_autre boolean := false;
  v_email text := lower(btrim(new.email));
  v_phone text := nullif(btrim(coalesce(new.whatsapp, '')), '');
  v_files int := coalesce((select count(*) from jsonb_array_elements(new.files) f where (f->>'uploaded')::boolean), 0);
begin
  if new.status <> 'received' or (tg_op = 'UPDATE' and old.status = 'received') then
    return new;
  end if;

  v_lead := public.lead_find(v_email, v_phone);
  if v_lead is null then
    insert into public.leads (email, name, company, phone, kind, city, source, origin, variant, utm, stage, submission_id)
    values (v_email, new.name, new.establishment, v_phone, new.kind, new.city, 'documents', new.page, new.variant, new.utm, 'nouveau', new.id)
    on conflict (lower(email)) do nothing
    returning id into v_lead;
    if v_lead is not null then
      v_cree := true;
    else
      v_lead := public.lead_find(v_email, v_phone); -- créé entre-temps par un autre appel
    end if;
  end if;

  if not v_cree then
    update public.leads l set
      submission_id = new.id,
      alt_emails = case when lower(l.email) = v_email or v_email = any (l.alt_emails) then l.alt_emails else l.alt_emails || v_email end,
      -- Le formulaire donne souvent le nom complet là où cal.com n'a que le prénom : on garde le plus complet.
      name = case
        when l.name is null then new.name
        when new.name is not null and length(new.name) > length(l.name) and position(lower(l.name) in lower(new.name)) > 0 then new.name
        else l.name end,
      company = coalesce(l.company, new.establishment),
      phone = coalesce(l.phone, v_phone),
      kind = coalesce(l.kind, new.kind),
      city = coalesce(l.city, new.city),
      origin = coalesce(l.origin, new.page),
      variant = coalesce(l.variant, new.variant),
      last_event_at = now()
    where l.id = v_lead
    returning (lower(l.email) <> v_email) into v_autre;
  end if;

  insert into public.lead_events (lead_id, kind, detail)
  values (v_lead, 'documents',
    case when v_files > 0 then v_files || ' fichier(s) reçu(s)' else 'Demande sans fichier : documents à récupérer' end
    || case when v_autre then ' (envoi fait avec une autre adresse : ' || v_email || ')' else '' end);
  return new;
exception when others then
  -- Le suivi commercial ne doit jamais faire échouer l'envoi du prospect.
  raise warning 'lead_from_submission: %', sqlerrm;
  return new;
end $$;
