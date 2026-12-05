-- Phase 61 (suite) : libellé de la donnée visée par une proposition « préciser » ou « pas disponible ». Sert à la
-- retrouver quand la proposition a été faite sur l'aide-mémoire et que la liste du dossier a été créée depuis.
ALTER TABLE public.client_doc_suggestions ADD COLUMN IF NOT EXISTS target_label text;
COMMENT ON COLUMN public.client_doc_suggestions.target_label IS 'Libellé de la donnée visée (préciser, pas disponible) : sert à la retrouver si la liste du dossier a été refaite depuis l''aide-mémoire.';
