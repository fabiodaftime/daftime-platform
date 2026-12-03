-- Phase 49 — Rôles d'équipe utilisables (manager, collaborateur).
--
-- Contexte : les rôles d'équipe existent depuis la phase 1 et le périmètre par dossier depuis la phase 45, mais seuls
-- des super_admin existaient. Premier compte « manager » le 3 déc. 2026.
--
-- 1) Anciens dashboards (tables Lovable « companies ») : jusque-là lisibles par un super_admin ou par un compte
--    rattaché à l'entreprise. Les six dossiers en production sont d'anciens dashboards : sans cette règle, un
--    manager verrait la liste des dossiers mais des dashboards vides.
--    Désormais lisibles aussi par l'équipe qui a le dossier dans son périmètre :
--      • admin / manager / super_admin : toutes les entreprises ;
--      • collaborateur : les entreprises des clients rattachés à son conseiller (staff_can_access, phase 45).
--    Lecture seulement : les politiques d'écriture des tables Lovable restent sur is_super_admin.
--    Même signature, mêmes droits d'exécution : aucun accès existant ne change (personne n'a encore ces rôles).
CREATE OR REPLACE FUNCTION public.has_company_access(_user_id uuid, _company_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.user_roles
        WHERE user_id = _user_id
          AND (role IN ('super_admin', 'admin', 'manager') OR company_id = _company_id)
    ) OR EXISTS (
        SELECT 1
        FROM public.clients c
        WHERE c.legacy_company_id = _company_id
          AND public.staff_can_access(_user_id, c.id)
    )
$$;

-- 2) Supprimer un dossier client : super_admin seulement.
--    La politique « clients managed by staff » (FOR ALL) laissait toute l'équipe supprimer un dossier et tout son
--    contenu (cascade). Politique restrictive : elle s'ajoute aux autres, lecture et modification inchangées.
DROP POLICY IF EXISTS "clients deletable by super admin only" ON public.clients;
CREATE POLICY "clients deletable by super admin only" ON public.clients AS RESTRICTIVE FOR DELETE TO authenticated
  USING (public.is_super_admin(auth.uid()));
