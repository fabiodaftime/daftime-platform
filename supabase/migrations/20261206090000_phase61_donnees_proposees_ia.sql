-- Phase 61 : l'IA propose, le directeur financier tranche.
-- Quand un call arrive dans un dossier essai (ou un call d'onboarding), l'analyse relève les données dont le prospect a
-- parlé (« l'export de caisse par service », « les relevés Foodpanda », « pas d'inventaire chez nous ») et les compare à
-- la liste des données attendues du dossier (ou à défaut à l'aide-mémoire de son activité). Chaque écart devient une
-- PROPOSITION, avec la phrase exacte du prospect. Rien ne change dans la liste tant que l'équipe n'a pas accepté :
--   ajouter    : nouvelle donnée attendue ;
--   preciser   : une donnée déjà attendue, à renommer ou préciser (request_id) ;
--   pas_dispo  : une donnée attendue que le prospect dit ne pas avoir (request_id passe « pas disponible »).
-- Le prospect ne voit jamais ces propositions (page de dépôt et relances lisent client_doc_requests seulement).

CREATE TABLE IF NOT EXISTS public.client_doc_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  call_id uuid REFERENCES public.client_calls(id) ON DELETE SET NULL,
  action text NOT NULL DEFAULT 'ajouter' CHECK (action IN ('ajouter', 'preciser', 'pas_dispo')),
  request_id uuid REFERENCES public.client_doc_requests(id) ON DELETE SET NULL,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 300),
  note text,
  required boolean NOT NULL DEFAULT false,
  quote text,
  at_s integer,
  status text NOT NULL DEFAULT 'propose' CHECK (status IN ('propose', 'accepte', 'ecarte')),
  decided_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_doc_suggestions_client ON public.client_doc_suggestions (client_id, status);
COMMENT ON TABLE public.client_doc_suggestions IS 'Données attendues proposées par l''IA à partir des calls (phase 61), acceptées ou écartées par l''équipe.';

ALTER TABLE public.client_doc_suggestions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "doc suggestions by staff" ON public.client_doc_suggestions;
CREATE POLICY "doc suggestions by staff" ON public.client_doc_suggestions FOR ALL
  USING (public.staff_can_access(auth.uid(), client_id)) WITH CHECK (public.staff_can_access(auth.uid(), client_id));
REVOKE ALL ON public.client_doc_suggestions FROM anon;
