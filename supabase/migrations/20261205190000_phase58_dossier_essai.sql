-- Phase 58 : dossier « essai » d'un prospect (dashboard test offert avant la signature).
--
-- Un prospect qui envoie sa data (dépôt sur la landing, ou fichiers reçus après le premier call) reçoit un dossier
-- dès ce moment, pour préparer son dashboard test. Ce dossier porte la catégorie « essai » (colonne existante
-- clients.category, phase 11) : il reste hors du suivi mensuel de production, comme les dossiers de test.
--
--  1. Toute l'équipe voit et travaille les dossiers essai (le prospect n'est encore suivi par aucun conseiller
--     en particulier) : staff_can_access l'accepte pour tout rôle staff, collaborateurs compris.
--  2. L'étape du prospect pilote le dossier : perdu → dossier « perdu », rouvert → de nouveau « essai »,
--     gagné → « production ».
-- Le dossier lui-même est créé par l'edge function prospect-trial (fichiers à recopier, calls à rattacher).

COMMENT ON COLUMN public.clients.category IS
  'production | test | ponctuel | a_categoriser | essai (dashboard test d''un prospect) | perdu (prospect perdu) — seuls les dossiers production comptent dans le suivi mensuel.';

CREATE OR REPLACE FUNCTION public.staff_can_access(_user_id uuid, _client_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.is_staff_unscoped(_user_id) OR EXISTS (
    SELECT 1
    FROM public.user_roles r
    JOIN public.advisors a ON a.user_id = r.user_id
    JOIN public.clients  c ON c.advisor_id = a.id
    WHERE r.user_id = _user_id AND r.role = 'collaborateur' AND c.id = _client_id
  ) OR (
    -- Dossier essai (phase 58) : ouvert à toute l'équipe.
    public.is_staff(_user_id) AND EXISTS (SELECT 1 FROM public.clients c WHERE c.id = _client_id AND c.category = 'essai')
  );
$function$;

CREATE OR REPLACE FUNCTION public.lead_stage_to_client()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.client_id is null or new.stage is not distinct from old.stage then
    return new;
  end if;
  if new.stage = 'perdu' then
    update public.clients set category = 'perdu' where id = new.client_id and category = 'essai';
  elsif new.stage = 'gagne' then
    update public.clients set category = 'production' where id = new.client_id and category in ('essai', 'perdu');
  elsif old.stage = 'perdu' then
    update public.clients set category = 'essai' where id = new.client_id and category = 'perdu';
  end if;
  return new;
exception when others then
  -- Le suivi commercial ne doit jamais échouer à cause du dossier.
  raise warning 'lead_stage_to_client: %', sqlerrm;
  return new;
end $function$;

DROP TRIGGER IF EXISTS lead_stage_to_client ON public.leads;
CREATE TRIGGER lead_stage_to_client AFTER UPDATE OF stage ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.lead_stage_to_client();
