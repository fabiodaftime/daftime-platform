-- Phase 59 : données attendues d'un dossier, lien de dépôt sans compte, relances.
--
-- La partie la plus longue du parcours prospect → client est d'obtenir une data complète. Chaque dossier a donc :
--  1. sa liste de données attendues (client_doc_requests), copiée de l'aide-mémoire de son activité puis libre :
--     le directeur financier ajoute, retire, rend obligatoire. Un élément est « reçu » quand le prospect le dépose
--     par son lien, quand l'équipe le coche, ou tout seul quand un fichier reconnu de la bonne nature arrive ;
--  2. un lien de dépôt sans compte (client_upload_links, un par dossier) : le prospect y voit ce qui manque et
--     dépose ses fichiers directement dans le dossier (edge function publique client-upload, jeton du lien) ;
--  3. des relances : message prêt à envoyer par l'équipe (WhatsApp, e-mail), ou e-mails automatiques activés
--     dossier par dossier (J+2, J+5, J+10 tant qu'il manque une donnée obligatoire ; edge function doc-reminders,
--     appelée par Make qui envoie depuis la boîte de Daftime).

CREATE TABLE IF NOT EXISTS public.client_doc_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  grp text,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 300),
  note text,
  required boolean NOT NULL DEFAULT false,
  kinds text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'attendu' CHECK (status IN ('attendu', 'recu', 'non_dispo')),
  received_at timestamptz,
  received_via text CHECK (received_via IN ('lien', 'equipe', 'auto')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_doc_requests_client ON public.client_doc_requests (client_id, position);
COMMENT ON TABLE public.client_doc_requests IS 'Données attendues d''un dossier (phase 59). kinds : natures de fichier (docKinds) qui cochent l''élément à l''arrivée d''un fichier reconnu.';

CREATE TABLE IF NOT EXISTS public.client_upload_links (
  client_id uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE CHECK (token ~ '^[A-Za-z0-9_-]{32,64}$'),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  last_upload_at timestamptz,
  contact_name text,
  contact_email text,
  contact_phone text,
  auto_remind boolean NOT NULL DEFAULT false,
  reminders_sent integer NOT NULL DEFAULT 0,
  last_reminded_at timestamptz,
  next_remind_at timestamptz
);
COMMENT ON TABLE public.client_upload_links IS 'Lien de dépôt sans compte d''un dossier (phase 59). Le jeton est en clair (il sert aux relances) : table lisible de l''équipe seulement, jamais du portail client.';

ALTER TABLE public.client_doc_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_upload_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "doc requests by staff" ON public.client_doc_requests;
CREATE POLICY "doc requests by staff" ON public.client_doc_requests FOR ALL
  USING (public.staff_can_access(auth.uid(), client_id)) WITH CHECK (public.staff_can_access(auth.uid(), client_id));
DROP POLICY IF EXISTS "upload links by staff" ON public.client_upload_links;
CREATE POLICY "upload links by staff" ON public.client_upload_links FOR ALL
  USING (public.staff_can_access(auth.uid(), client_id)) WITH CHECK (public.staff_can_access(auth.uid(), client_id));

REVOKE ALL ON public.client_doc_requests FROM anon;
REVOKE ALL ON public.client_upload_links FROM anon;

CREATE OR REPLACE FUNCTION public.doc_requests_touch()
 RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
begin
  new.updated_at := now();
  if new.status = 'recu' and (tg_op = 'INSERT' or old.status is distinct from 'recu') then
    new.received_at := coalesce(new.received_at, now());
  elsif new.status <> 'recu' then
    new.received_at := null;
    new.received_via := null;
  end if;
  return new;
end $function$;
DROP TRIGGER IF EXISTS doc_requests_touch ON public.client_doc_requests;
CREATE TRIGGER doc_requests_touch BEFORE INSERT OR UPDATE ON public.client_doc_requests
  FOR EACH ROW EXECUTE FUNCTION public.doc_requests_touch();

-- Un fichier reconnu (files.detected.kind) coche les données attendues de même nature, encore « attendues ».
CREATE OR REPLACE FUNCTION public.doc_requests_from_file()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare v_kind text := new.detected->>'kind';
begin
  if v_kind is null or v_kind = '' or (tg_op = 'UPDATE' and old.detected->>'kind' is not distinct from v_kind) then
    return new;
  end if;
  update public.client_doc_requests
     set status = 'recu', received_via = 'auto'
   where client_id = new.client_id and status = 'attendu' and v_kind = any (kinds);
  return new;
exception when others then
  raise warning 'doc_requests_from_file: %', sqlerrm;
  return new;
end $function$;
DROP TRIGGER IF EXISTS doc_requests_from_file ON public.files;
CREATE TRIGGER doc_requests_from_file AFTER INSERT OR UPDATE OF detected ON public.files
  FOR EACH ROW EXECUTE FUNCTION public.doc_requests_from_file();
