-- Chantier connecteurs, lot 7 : synchro de nuit des sources connectées (audit du 7 déc. 2026, priorité P8).
-- Chaque nuit à 22 h 30 UTC (2 h 30 à Dubaï, 6 h 30 à Hong Kong, 23 h 30 à Paris), pg_cron appelle par pg_net la
-- fonction de synchro de chaque source active de chaque dossier. Elle LIT les sources (banques, comptabilités,
-- caisses, Shopify) et renouvelle au passage les accès qui expirent s'ils ne servent pas (Airwallex : jeton de
-- renouvellement à usage unique, valable 90 jours). Elle ne relance JAMAIS la lecture d'un mois : l'écran du mois
-- affiche « sources modifiées depuis la dernière lecture ».
-- QuickBooks est exclu (laissé de côté tant qu'aucun client n'y est : reconnexion payante).
--
-- Sécurité : l'appel porte la clé publique du projet (la passerelle des fonctions exige un JWT) et l'en-tête
-- x-nightly-token. Le jeton est tiré au hasard ici, gardé en clair dans le coffre (vault, 'connectors_nightly_token')
-- et vérifié par les fonctions contre son empreinte SHA-256 (integration_tokens, 'connectors-nightly' ;
-- supabase/functions/_shared/nightly.ts). La clé publique est rangée à part dans le coffre ('connectors_nightly_anon').
-- Trace : une ligne par nuit dans connector_nightly_runs ; le résultat de chaque source reste sur sa connexion
-- (src_connections.last_synced_at, last_error), affiché dans l'onglet Connexions.
-- Migration additive (extensions, une table, une fonction, une tâche planifiée), rejouable.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
GRANT USAGE ON SCHEMA cron TO postgres;

-- Jeton de nuit : tiré une seule fois (rejouer la migration ne le change pas).
DO $$
DECLARE tok text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'connectors_nightly_token') THEN
    tok := encode(extensions.gen_random_bytes(32), 'hex');
    PERFORM vault.create_secret(tok, 'connectors_nightly_token', 'Synchro de nuit des connecteurs : en-tête x-nightly-token');
    INSERT INTO public.integration_tokens (name, token_sha256)
      VALUES ('connectors-nightly', encode(extensions.digest(tok, 'sha256'), 'hex'))
      ON CONFLICT (name) DO UPDATE SET token_sha256 = EXCLUDED.token_sha256;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.connector_nightly_runs (
  id bigserial PRIMARY KEY,
  ran_at timestamptz NOT NULL DEFAULT now(),
  calls integer NOT NULL DEFAULT 0,
  detail jsonb
);
ALTER TABLE public.connector_nightly_runs ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'connector_nightly_runs' AND policyname = 'connector_nightly_runs_staff_read') THEN
    CREATE POLICY connector_nightly_runs_staff_read ON public.connector_nightly_runs FOR SELECT TO authenticated USING (public.is_staff(auth.uid()));
  END IF;
END $$;
COMMENT ON TABLE public.connector_nightly_runs IS
  'Synchro de nuit des connecteurs : une ligne par passage (sources appelées). Le résultat de chaque source est sur src_connections.';

-- Appelle la synchro de chaque source active (une requête par dossier et par logiciel ; Lean, Finverse et Airwallex
-- lisent tous les comptes du dossier en un appel). Les requêtes partent en tâche de fond (pg_net) : la fonction rend
-- la main tout de suite.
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
      AND s.provider IN ('xero', 'zoho-books', 'pennylane', 'shopify', 'foodics', 'eats365', 'loyverse', 'lean', 'finverse', 'airwallex')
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

SELECT cron.schedule('connecteurs-synchro-nuit', '30 22 * * *', $$SELECT public.connectors_nightly_run()$$);
