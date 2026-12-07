-- Chantier connecteurs, lot 4 (constats C10 et C12 de l'audit du 7 déc. 2026).
-- Migration additive : une colonne facultative et deux index uniques partiels ; aucune donnée modifiée
-- (vérifié avant application : aucune connexion en double en base).

-- C10 — contrôle de lecture de chaque ticket de caisse lu ticket par ticket (Eats365, Loyverse) :
-- « ok », « tips », « ecart » ou « sans_lignes ». Le recalcul des mois en tire un bilan par mois, gardé sur la
-- connexion (src_connections.meta.read_checks) et affiché à l'équipe dans l'onglet Connecteurs.
-- Vide pour les tickets lus avant ce lot : ils ne comptent pas dans le contrôle.
ALTER TABLE public.src_pos_sales ADD COLUMN IF NOT EXISTS read_check text;
COMMENT ON COLUMN public.src_pos_sales.read_check IS
  'Contrôle de lecture du ticket (cohérence de la pièce) : ok, tips, ecart, sans_lignes. Vide : ticket lu avant le contrôle.';

-- C12 — pas de connexion en double. Les synchros lisent « la » connexion d'un logiciel par dossier
-- (une seule ligne attendue) : deux lignes feraient échouer la lecture. Comptabilités, Shopify et caisses :
-- une connexion par dossier et par logiciel. Banques (Lean, Finverse, Airwallex) : plusieurs comptes possibles,
-- déjà uniques par (dossier, logiciel, compte) ; l'index ci-dessous ferme le trou des comptes encore vides
-- (NULL passe la contrainte unique existante).
CREATE UNIQUE INDEX IF NOT EXISTS src_connections_one_per_client_provider
  ON public.src_connections (client_id, provider)
  WHERE provider IN ('xero', 'quickbooks', 'zoho-books', 'pennylane', 'shopify', 'foodics', 'eats365', 'loyverse');

CREATE UNIQUE INDEX IF NOT EXISTS src_connections_one_unnamed_per_client_provider
  ON public.src_connections (client_id, provider)
  WHERE external_account_id IS NULL;
