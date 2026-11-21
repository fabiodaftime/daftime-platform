-- Phase 45 — Cloisonnement des dossiers par conseiller.
--
-- Avant : tout rôle staff (admin, manager, collaborateur, super_admin) voyait et modifiait tous les clients,
-- en base (RLS via is_staff / has_client_access) comme dans les edge functions (requireStaff).
-- Après :
--   • admin / manager / super_admin : tous les dossiers (inchangé) ;
--   • collaborateur : uniquement les clients rattachés (clients.advisor_id) à un conseiller (advisors)
--     dont le compte est le sien (advisors.user_id, nouvelle colonne).
-- Additif : aucune table ni colonne supprimée ; is_staff() et has_client_access() gardent leur signature,
-- seules les politiques « managed by staff » des tables à client_id passent par le nouveau test.
-- État au moment de l'écriture : seuls des super_admin existent en prod → aucun accès ne change à l'application.

-- 1) Lien conseiller ↔ compte.
ALTER TABLE public.advisors
  ADD COLUMN IF NOT EXISTS user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.advisors.user_id IS 'Compte (auth.users) du conseiller : porte l''accès « collaborateur » aux clients rattachés.';

-- Rapprochement initial par e-mail (idempotent : seulement les lignes sans compte).
UPDATE public.advisors a SET user_id = u.id
FROM auth.users u
WHERE a.user_id IS NULL AND a.email IS NOT NULL AND lower(a.email) = lower(u.email);

-- 2) Fonctions d'accès.
-- Staff « sans périmètre » : voit tous les dossiers.
CREATE OR REPLACE FUNCTION public.is_staff_unscoped(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role IN ('admin', 'manager', 'super_admin')
  );
$$;

-- Accès staff à UN dossier : sans périmètre, ou collaborateur rattaché via son conseiller.
CREATE OR REPLACE FUNCTION public.staff_can_access(_user_id uuid, _client_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_staff_unscoped(_user_id) OR EXISTS (
    SELECT 1
    FROM public.user_roles r
    JOIN public.advisors a ON a.user_id = r.user_id
    JOIN public.clients  c ON c.advisor_id = a.id
    WHERE r.user_id = _user_id AND r.role = 'collaborateur' AND c.id = _client_id
  );
$$;

-- Accès à un client (staff OU utilisateur client rattaché) : même signature qu'avant, périmètre staff appliqué.
CREATE OR REPLACE FUNCTION public.has_client_access(_user_id uuid, _client_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.staff_can_access(_user_id, _client_id) OR EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND client_id = _client_id
  );
$$;

REVOKE EXECUTE ON FUNCTION public.is_staff_unscoped(uuid)      FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.staff_can_access(uuid, uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.is_staff_unscoped(uuid)      TO authenticated, service_role;
GRANT  EXECUTE ON FUNCTION public.staff_can_access(uuid, uuid) TO authenticated, service_role;

-- 3) Politiques « managed by staff » des tables à client_id : périmètre par dossier.
--    (Les tables globales — activity_types, advisors, std_counterparties… — restent sur is_staff.)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'contexts', 'standardized_data', 'dashboards', 'production_status', 'src_ad_spend', 'src_connections',
    'src_orders', 'client_flow_maps', 'client_kpi_pins', 'daily_metrics'
  ] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || ' managed by staff', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.staff_can_access(auth.uid(), client_id)) WITH CHECK (public.staff_can_access(auth.uid(), client_id))',
      t || ' managed by staff', t);
  END LOOP;
END $$;

-- clients : la clé est « id ». Créer un client reste réservé au staff sans périmètre
-- (un collaborateur n'a pas encore de rattachement sur une ligne qui n'existe pas).
DROP POLICY IF EXISTS "clients managed by staff" ON public.clients;
CREATE POLICY "clients managed by staff" ON public.clients FOR ALL TO authenticated
  USING (public.staff_can_access(auth.uid(), id))
  WITH CHECK (public.staff_can_access(auth.uid(), id));

-- dashboards : lecture staff dans son périmètre, client sur ses rapports publiés.
DROP POLICY IF EXISTS "dashboards selectable by staff or published to client" ON public.dashboards;
CREATE POLICY "dashboards selectable by staff or published to client" ON public.dashboards FOR SELECT TO authenticated
  USING (public.staff_can_access(auth.uid(), client_id)
      OR (public.has_client_access(auth.uid(), client_id) AND status = 'publie'));

-- files : les politiques de lecture / dépôt passent déjà par has_client_access ; modification et suppression suivent.
DROP POLICY IF EXISTS "files updatable by staff" ON public.files;
CREATE POLICY "files updatable by staff" ON public.files FOR UPDATE TO authenticated
  USING (public.staff_can_access(auth.uid(), client_id)) WITH CHECK (public.staff_can_access(auth.uid(), client_id));
DROP POLICY IF EXISTS "files deletable by staff" ON public.files;
CREATE POLICY "files deletable by staff" ON public.files FOR DELETE TO authenticated
  USING (public.staff_can_access(auth.uid(), client_id));

-- dashboard_status_history : périmètre hérité du dashboard.
DROP POLICY IF EXISTS "dashboard_status_history managed by staff" ON public.dashboard_status_history;
CREATE POLICY "dashboard_status_history managed by staff" ON public.dashboard_status_history FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.dashboards d WHERE d.id = dashboard_id AND public.staff_can_access(auth.uid(), d.client_id)))
  WITH CHECK (EXISTS (SELECT 1 FROM public.dashboards d WHERE d.id = dashboard_id AND public.staff_can_access(auth.uid(), d.client_id)));

-- Registre de faits et extraits (lecture staff) : périmètre par dossier.
DROP POLICY IF EXISTS "std_facts: read staff" ON public.std_facts;
CREATE POLICY "std_facts: read staff" ON public.std_facts FOR SELECT TO authenticated
  USING (public.staff_can_access(auth.uid(), client_id));
DROP POLICY IF EXISTS "std_file_extracts: read staff" ON public.std_file_extracts;
CREATE POLICY "std_file_extracts: read staff" ON public.std_file_extracts FOR SELECT TO authenticated
  USING (public.staff_can_access(auth.uid(), client_id));
