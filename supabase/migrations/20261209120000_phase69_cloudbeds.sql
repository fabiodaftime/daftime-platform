-- Phase 69 : logiciel hôtelier CLOUDBEDS branché en direct (absent de Nango), en lecture seule.
-- L'hôtel clique « Connect » chez Cloudbeds ; Cloudbeds renvoie un code à la fonction cloudbeds-callback, échangé
-- contre une clé API propre à l'hôtel (« cbat_… »), gardée dans Supabase Vault (connector_token_set, phase 62).
-- 1) src_pms_days : une ligne par JOURNÉE d'un hôtel lue dans Cloudbeds (hébergement, articles, frais, taxes,
--    encaissements, chambres disponibles et vendues). Les mois du registre (std_facts) sont recalculés depuis cette
--    table. Une table à part plutôt que src_pos_sales : une journée d'hôtel n'est pas un ticket de caisse (pas de
--    statut ni de couverts) et porte ce que la caisse n'a pas (nuitées vendues, chambres disponibles, encaissements).
--    Aucune policy : seules les fonctions (rôle service) y touchent.
-- 2) Un hôtel Cloudbeds par dossier (index unique partiel), comme les caisses.
-- 3) Synchro de nuit : Cloudbeds ajouté. La clé API expire si elle ne sert pas pendant 30 jours : la lecture de
--    chaque nuit la garde en vie.
-- Migration additive, rejouable.

CREATE TABLE IF NOT EXISTS public.src_pms_days (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  source text NOT NULL,                        -- cloudbeds_api
  property_id text NOT NULL,                   -- hôtel (propertyID Cloudbeds)
  day date NOT NULL,                           -- journée de l'hôtel (fuseau de l'hôtel)
  currency text,                               -- devise de l'hôtel dans Cloudbeds
  room_revenue numeric NOT NULL DEFAULT 0,     -- hébergement, hors taxes
  item_revenue numeric NOT NULL DEFAULT 0,     -- articles, suppléments, caisse et annulations facturées (restauration passée en chambre…), hors taxes
  fee_revenue numeric NOT NULL DEFAULT 0,      -- frais facturés (taxe de séjour, Tourism Dirham, ménage…) : souvent reversés, hors CA
  taxes numeric NOT NULL DEFAULT 0,            -- taxes facturées (TVA, taxe municipale…)
  payments numeric NOT NULL DEFAULT 0,         -- encaissements reçus du jour, remboursements déduits
  rooms_available integer,                     -- chambres physiques de l'hôtel (capacité lue à la synchro) ; vide si inconnue
  rooms_sold integer,                          -- chambres vendues cette nuit-là (tarif de la nuit positif) = nuitées vendues
  detail jsonb,                                -- ventilation lue (catégories de la source), pour le contrôle
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, source, property_id, day)
);
CREATE INDEX IF NOT EXISTS src_pms_days_month ON public.src_pms_days (client_id, source, day);
ALTER TABLE public.src_pms_days ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.src_pms_days IS
  'Journées d''un hôtel lues dans son logiciel hôtelier (Cloudbeds) : base du recalcul mensuel du CA hébergement, des nuitées, de l''occupation et des encaissements.';

CREATE UNIQUE INDEX IF NOT EXISTS src_connections_one_cloudbeds_per_client
  ON public.src_connections (client_id, provider)
  WHERE provider = 'cloudbeds';

-- Synchro de nuit : même fonction que la migration 20261207233000, Cloudbeds en plus.
CREATE OR REPLACE FUNCTION public.connectors_nightly_run()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  base constant text := 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/';
  tok text; anon text; r record; fn text; n integer := 0; sent jsonb := '[]'::jsonb;
BEGIN
  SELECT decrypted_secret INTO tok FROM vault.decrypted_secrets WHERE name = 'connectors_nightly_token';
  SELECT decrypted_secret INTO anon FROM vault.decrypted_secrets WHERE name = 'connectors_nightly_anon';
  IF tok IS NULL OR anon IS NULL THEN
    INSERT INTO public.connector_nightly_runs (calls, detail) VALUES (0, jsonb_build_object('erreur', 'jeton ou clé publique absent du coffre'));
    RETURN 0;
  END IF;
  FOR r IN
    SELECT DISTINCT s.client_id, s.provider FROM public.src_connections s
    WHERE s.status = 'active'
      AND s.provider IN ('xero', 'zoho-books', 'pennylane', 'shopify', 'foodics', 'eats365', 'loyverse', 'lean', 'finverse', 'airwallex', 'cloudbeds')
    ORDER BY s.client_id, s.provider
  LOOP
    fn := CASE WHEN r.provider IN ('xero', 'zoho-books') THEN 'accounting-bank-sync' ELSE r.provider || '-sync' END;
    PERFORM net.http_post(
      url := base || fn,
      body := jsonb_build_object('client_id', r.client_id)
        || CASE WHEN r.provider IN ('xero', 'zoho-books') THEN jsonb_build_object('provider', r.provider) ELSE '{}'::jsonb END,
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || anon, 'apikey', anon, 'x-nightly-token', tok),
      timeout_milliseconds := 290000
    );
    sent := sent || jsonb_build_array(jsonb_build_object('client_id', r.client_id, 'provider', r.provider));
    n := n + 1;
  END LOOP;
  INSERT INTO public.connector_nightly_runs (calls, detail) VALUES (n, sent);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.connectors_nightly_run() FROM PUBLIC, anon, authenticated;
