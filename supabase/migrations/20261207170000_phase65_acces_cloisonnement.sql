-- Phase 65 — Fermer les accès (audit de production du 7 déc. 2026, priorité P1 : constats C45 et C46).
--
-- Additif : aucune table ni colonne supprimée. Seules des règles d'accès (policies) sont remplacées.
-- État relu en prod (pg_policies) le 7 déc. 2026 avant écriture ; la requête de retour arrière est en fin de fichier.
--
-- 1) Prévisionnel, mise en page du rapport, échéances de trésorerie : même périmètre par dossier que les autres
--    tables à client_id (phase 45). Avant : tout membre de l'équipe, tous dossiers confondus (is_staff).
-- 2) Conseillers et catalogue d'activités : écriture réservée au super admin (lecture inchangée). Avant : tout membre
--    de l'équipe pouvait modifier la table des conseillers, donc se rattacher au conseiller de son choix et récupérer
--    ses dossiers. Seuls écrans qui écrivent : /admin/advisors, /admin/activities, /admin/activities/:id (super admin).
--    Les photos des conseillers (stockage « advisors ») suivent la même règle : seul écran qui écrit, /admin/advisors.
-- 3) Stockage « client-files » : remplacer ou supprimer une pièce demande l'accès au dossier (premier dossier du chemin
--    = client_id). Avant : tout membre de l'équipe, tous dossiers.
-- 4) Anciennes tables de l'appli Lovable, lisibles jusque-là par tout compte connecté (C45). Lecteurs établis :
--    • code plateforme : tableaux /dashboard-pc-group (pcgroup_*, entity_monthly_inputs « digit »), /dashboard-digit
--      (entity_monthly_inputs « digit »), /dashboard-labarile (labarile_*), écrans super admin d'import et de saisie,
--      /admin/dataroom-upload (super admin) pour dataroom_documents ;
--    • code Lovable (origin/main) : mêmes écrans ; l'appli Lovable pointe sur un autre projet Supabase
--      (ylfatlhfpwmbcdzobpkx) et aucune de ses migrations depuis le 15 juin n'est appliquée ici : ces tables sont
--      une copie figée au 14 juin (dernière écriture), que Lovable ne lit plus ;
--    • comptes en base : 2 super admins, 1 manager, 25 comptes « société » (copiés le 14 juin, aucun ne s'est connecté
--      sauf un compte Richissime, société qui ne lit aucune de ces tables).
--    Règle : super admins + comptes ayant accès à la société concernée (has_company_access, qui couvre aussi l'équipe
--    dans son périmètre). La société est retrouvée par son layout_type, ces tables n'ayant pas de company_id.
--    • dataroom_documents et stockage « dataroom » (data room Forshent/Oxygen, rattachée à aucune société) : super
--      admins seulement (règle « Super admins manage dataroom » déjà en place).
--    • stockage « revision-attachments » (vide, lu par aucun écran) : l'auteur du dépôt (son dossier) et les super admins.

-- 0) Accès à une ancienne société par son type de tableau (layout_type).
CREATE OR REPLACE FUNCTION public.has_legacy_layout_access(_user_id uuid, _layouts text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_super_admin(_user_id) OR EXISTS (
    SELECT 1 FROM public.companies c
    WHERE c.layout_type::text = ANY(_layouts) AND public.has_company_access(_user_id, c.id)
  );
$$;
REVOKE EXECUTE ON FUNCTION public.has_legacy_layout_access(uuid, text[]) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.has_legacy_layout_access(uuid, text[]) TO authenticated, service_role;

-- Identifiant du dossier porté par un chemin de stockage « <client_id>/… » ; NULL si le chemin n'en commence pas par un.
-- (CASE : le cast n'est tenté que sur un identifiant bien formé, jamais d'erreur sur un autre chemin.)
CREATE OR REPLACE FUNCTION public.storage_path_client_id(_name text)
RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN _name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/' THEN left(_name, 36)::uuid
  END;
$$;
GRANT EXECUTE ON FUNCTION public.storage_path_client_id(text) TO authenticated, service_role;

-- 1) Tables du dossier créées le 4 déc. : périmètre par dossier.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['client_forecasts', 'client_report_models', 'client_cash_events'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || ' managed by staff', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.staff_can_access(auth.uid(), client_id)) WITH CHECK (public.staff_can_access(auth.uid(), client_id))',
      t || ' managed by staff', t);
  END LOOP;
END $$;

-- 2) Conseillers et catalogue : écriture super admin. La lecture reste ouverte à tout compte connecté
--    (« advisors readable by authenticated », « activity_types readable by authenticated », inchangées).
DROP POLICY IF EXISTS "advisors managed by staff" ON public.advisors;
DROP POLICY IF EXISTS "advisors managed by super admin" ON public.advisors;
CREATE POLICY "advisors managed by super admin" ON public.advisors FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid())) WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "activity_types managed by staff" ON public.activity_types;
DROP POLICY IF EXISTS "activity_types managed by super admin" ON public.activity_types;
CREATE POLICY "activity_types managed by super admin" ON public.activity_types FOR ALL TO authenticated
  USING (public.is_super_admin(auth.uid())) WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "advisors photos staff write" ON storage.objects;
CREATE POLICY "advisors photos staff write" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'advisors' AND public.is_super_admin(auth.uid()));
DROP POLICY IF EXISTS "advisors photos staff update" ON storage.objects;
CREATE POLICY "advisors photos staff update" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'advisors' AND public.is_super_admin(auth.uid()))
  WITH CHECK (bucket_id = 'advisors' AND public.is_super_admin(auth.uid()));
DROP POLICY IF EXISTS "advisors photos staff delete" ON storage.objects;
CREATE POLICY "advisors photos staff delete" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'advisors' AND public.is_super_admin(auth.uid()));

-- 3) Pièces du dossier : remplacer / supprimer dans le périmètre du dossier.
DROP POLICY IF EXISTS "client-files: update by staff" ON storage.objects;
CREATE POLICY "client-files: update by staff" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'client-files' AND public.staff_can_access(auth.uid(), public.storage_path_client_id(name)))
  WITH CHECK (bucket_id = 'client-files' AND public.staff_can_access(auth.uid(), public.storage_path_client_id(name)));
DROP POLICY IF EXISTS "client-files: delete by staff" ON storage.objects;
CREATE POLICY "client-files: delete by staff" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'client-files' AND public.staff_can_access(auth.uid(), public.storage_path_client_id(name)));

-- 4) Anciennes tables Lovable : lecture réservée aux lecteurs légitimes.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('pcgroup_entities',            'Authenticated read pcgroup_entities',       'prime_circle_group'),
    ('pcgroup_months',              'Authenticated read pcgroup_months',         'prime_circle_group'),
    ('pcgroup_rules',               'Authenticated read pcgroup_rules',          'prime_circle_group'),
    ('pcgroup_manual_facts',        'Authenticated read pcgroup_manual_facts',   'prime_circle_group'),
    ('pcgroup_holding_facts',       'Authenticated read pcgroup_holding_facts',  'prime_circle_group'),
    ('pcgroup_intercos_cash',       'Authenticated read pcgroup_intercos_cash',  'prime_circle_group'),
    ('pcgroup_intercos_cash_audit', 'Authenticated read intercos cash audit',    'prime_circle_group'),
    ('labarile_monthly_pl',         'Authenticated read labarile_monthly_pl',    'labarile'),
    ('labarile_pl_accounts',        'Authenticated read labarile_pl_accounts',   'labarile')
  ) AS v(tbl, old_policy, layout) LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.old_policy, r.tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.tbl || ' readable by company access', r.tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.has_legacy_layout_access(auth.uid(), ARRAY[%L]))',
      r.tbl || ' readable by company access', r.tbl, r.layout);
  END LOOP;
END $$;

-- entity_monthly_inputs : les lignes sans société (saisies « digit », lues par /dashboard-digit et le consolidé
-- /dashboard-pc-group) ne sont plus lisibles par tout compte connecté.
DROP POLICY IF EXISTS "Read entity inputs" ON public.entity_monthly_inputs;
CREATE POLICY "Read entity inputs" ON public.entity_monthly_inputs FOR SELECT TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR (company_id IS NOT NULL AND public.has_company_access(auth.uid(), company_id))
    OR (company_id IS NULL AND public.has_legacy_layout_access(
          auth.uid(),
          CASE WHEN entity_layout = 'digit' THEN ARRAY['digit', 'prime_circle_group'] ELSE ARRAY[entity_layout] END))
  );

-- Data room : super admins seulement (« Super admins manage dataroom » et « … dataroom files » restent en place).
DROP POLICY IF EXISTS "Authenticated can read dataroom" ON public.dataroom_documents;
DROP POLICY IF EXISTS "Authenticated can read dataroom files" ON storage.objects;

-- Pièces jointes de révision : l'auteur (son dossier) et les super admins.
DROP POLICY IF EXISTS "Auth users view revision attachments" ON storage.objects;
CREATE POLICY "Auth users view revision attachments" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'revision-attachments'
         AND ((auth.uid())::text = (storage.foldername(name))[1] OR public.is_super_admin(auth.uid())));

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- Retour arrière (à n'exécuter qu'en cas de besoin) : rétablit exactement les règles relues en prod le 7 déc. 2026.
--
-- DO $$ DECLARE t text; BEGIN
--   FOREACH t IN ARRAY ARRAY['client_forecasts','client_report_models','client_cash_events'] LOOP
--     EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || ' managed by staff', t);
--     EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()))', t || ' managed by staff', t);
--   END LOOP; END $$;
-- DROP POLICY IF EXISTS "advisors managed by super admin" ON public.advisors;
-- CREATE POLICY "advisors managed by staff" ON public.advisors FOR ALL TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()));
-- DROP POLICY IF EXISTS "activity_types managed by super admin" ON public.activity_types;
-- CREATE POLICY "activity_types managed by staff" ON public.activity_types FOR ALL TO authenticated USING (public.is_staff(auth.uid())) WITH CHECK (public.is_staff(auth.uid()));
-- DROP POLICY IF EXISTS "advisors photos staff write" ON storage.objects;
-- CREATE POLICY "advisors photos staff write" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'advisors' AND public.is_staff(auth.uid()));
-- DROP POLICY IF EXISTS "advisors photos staff update" ON storage.objects;
-- CREATE POLICY "advisors photos staff update" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'advisors' AND public.is_staff(auth.uid()));
-- DROP POLICY IF EXISTS "advisors photos staff delete" ON storage.objects;
-- CREATE POLICY "advisors photos staff delete" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'advisors' AND public.is_staff(auth.uid()));
-- DROP POLICY IF EXISTS "client-files: update by staff" ON storage.objects;
-- CREATE POLICY "client-files: update by staff" ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'client-files' AND public.is_staff(auth.uid())) WITH CHECK (bucket_id = 'client-files' AND public.is_staff(auth.uid()));
-- DROP POLICY IF EXISTS "client-files: delete by staff" ON storage.objects;
-- CREATE POLICY "client-files: delete by staff" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'client-files' AND public.is_staff(auth.uid()));
-- DO $$ DECLARE r record; BEGIN
--   FOR r IN SELECT * FROM (VALUES
--     ('pcgroup_entities','Authenticated read pcgroup_entities'), ('pcgroup_months','Authenticated read pcgroup_months'),
--     ('pcgroup_rules','Authenticated read pcgroup_rules'), ('pcgroup_manual_facts','Authenticated read pcgroup_manual_facts'),
--     ('pcgroup_holding_facts','Authenticated read pcgroup_holding_facts'), ('pcgroup_intercos_cash','Authenticated read pcgroup_intercos_cash'),
--     ('pcgroup_intercos_cash_audit','Authenticated read intercos cash audit'),
--     ('labarile_monthly_pl','Authenticated read labarile_monthly_pl'), ('labarile_pl_accounts','Authenticated read labarile_pl_accounts')
--   ) AS v(tbl, old_policy) LOOP
--     EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.tbl || ' readable by company access', r.tbl);
--     EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (true)', r.old_policy, r.tbl);
--   END LOOP; END $$;
-- DROP POLICY IF EXISTS "Read entity inputs" ON public.entity_monthly_inputs;
-- CREATE POLICY "Read entity inputs" ON public.entity_monthly_inputs FOR SELECT TO authenticated USING (public.is_super_admin(auth.uid()) OR company_id IS NULL OR public.has_company_access(auth.uid(), company_id));
-- CREATE POLICY "Authenticated can read dataroom" ON public.dataroom_documents FOR SELECT TO authenticated USING (true);
-- CREATE POLICY "Authenticated can read dataroom files" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'dataroom');
-- DROP POLICY IF EXISTS "Auth users view revision attachments" ON storage.objects;
-- CREATE POLICY "Auth users view revision attachments" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'revision-attachments');
