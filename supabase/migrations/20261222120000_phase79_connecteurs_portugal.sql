-- Phase 79 : connexions du PORTUGAL, branchées en direct (absentes de Nango), en lecture seule.
--  - Vendus et InvoiceXpress (caisse et facturation certifiées) : ventes lues dans le SAF-T de chaque mois, rangées dans
--    src_pos_sales comme les autres caisses ;
--  - Qonto (compte professionnel) et les banques portugaises par Enable Banking : mouvements rangés dans
--    src_bank_transactions comme les autres banques en direct.
-- Les clés et accès sont gardés dans Supabase Vault (connector_token_set, phase 62) ; les tables existantes suffisent.
-- 1) Un compte Vendus, InvoiceXpress ou Qonto par dossier (index unique partiel). Enable Banking : plusieurs banques.
-- 2) Synchro de nuit : les quatre sources ajoutées (même fonction que la phase 69).
-- Migration additive, rejouable.

CREATE UNIQUE INDEX IF NOT EXISTS src_connections_one_portugal_per_client
  ON public.src_connections (client_id, provider)
  WHERE provider IN ('vendus', 'invoicexpress', 'qonto');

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
      AND s.provider IN ('xero', 'zoho-books', 'pennylane', 'shopify', 'foodics', 'eats365', 'loyverse', 'lean', 'finverse', 'airwallex', 'cloudbeds',
                         'vendus', 'invoicexpress', 'qonto', 'enablebanking')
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
