-- Chantier connecteurs, lot 5 (constat C9 de l'audit du 7 déc. 2026) : plusieurs établissements sous un même
-- compte de caisse. Chaque ticket rangé garde son site (Loyverse : magasin, store_id) ; l'équipe choisit les sites
-- du dossier sur la connexion (src_connections.meta.sites, vide = tous) et seuls leurs tickets comptent dans les mois.
-- Migration additive : colonne facultative, aucune donnée modifiée (les tickets déjà lus reçoivent leur site à la
-- relecture que déclenche un choix de sites).

ALTER TABLE public.src_pos_sales ADD COLUMN IF NOT EXISTS site text;

COMMENT ON COLUMN public.src_pos_sales.site IS
  'Site (magasin) du ticket quand le compte de caisse en a plusieurs (Loyverse : store_id). Vide : un seul site ou ticket lu avant ce lot.';
