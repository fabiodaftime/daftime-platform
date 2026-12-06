-- Phase 64 : banques des Émirats en direct via LEAN (open finance, cadre Al Tareq de la Banque centrale).
-- Un « customer » Lean par dossier ; chaque banque reliée par le client est une « entity » Lean, rangée comme une
-- connexion (src_connections, provider « lean », compte = entity_id) : plusieurs banques par dossier.
-- Les mouvements vont dans src_bank_transactions (source « lean_api »), comme ceux des logiciels comptables.
-- Aucune policy sur les nouvelles tables : seules les fonctions (rôle service) y touchent.

-- 1) Renseignements d'une connexion (Lean : nom de la banque, comptes lus, identifiant de reconnexion).
ALTER TABLE public.src_connections ADD COLUMN IF NOT EXISTS meta jsonb;
COMMENT ON COLUMN public.src_connections.meta IS 'Renseignements de la connexion (Lean : { bank_name, bank_identifier, bank_type, accounts: [{ id, label }], reconnect_id, consent_expires }).';

-- 2) Customer Lean de chaque dossier (créé au premier clic sur « Connecter ma banque »).
CREATE TABLE IF NOT EXISTS public.src_lean_customers (
  client_id uuid PRIMARY KEY REFERENCES public.clients(id) ON DELETE CASCADE,
  customer_id text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.src_lean_customers ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.src_lean_customers IS 'Customer Lean (open finance Émirats) de chaque dossier : ses banques reliées sont des connexions « lean ».';

-- 3) Avis reçus des connecteurs (webhooks), pour ne traiter chaque avis qu'une fois (Lean renvoie en cas d'échec).
CREATE TABLE IF NOT EXISTS public.src_webhook_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  type text,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);
ALTER TABLE public.src_webhook_events ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.src_webhook_events IS 'Avis reçus des connecteurs (Lean) : un avis déjà vu est ignoré.';
