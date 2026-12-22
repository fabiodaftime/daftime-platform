-- Phase 80 : la synchro de nuit retente les sources qui ont échoué (accord de Fabio du 22 déc. 2026).
-- Constat : la nuit du 21 déc. 2026, 3 synchros sur 5 ont échoué (503 et 401, incident passager) et n'ont été relues
-- que la nuit suivante. Rien ne gardait la trace du résultat de chaque appel.
--  - 22 h 30 UTC : premier passage, inchangé, qui garde maintenant le numéro de chaque appel (detail[].req) ;
--  - 22 h 50 et 23 h 50 UTC : les appels en échec passager sont relancés, deux nouveaux essais au plus ;
--  - 0 h 50 UTC : dernier passage, qui ne fait que noter le résultat.
-- Échec passager : pas de réponse, délai dépassé, 401, 408, 429, 5xx, ou une banque du dossier non lue ("ok":false).
-- Pas de nouvel essai pour un refus net (400, 404, 409 : clé à recoller, connexion à refaire), ni pour une source
-- déconnectée entre-temps. La lecture d'un mois n'est toujours jamais relancée.
-- Trace : connector_nightly_runs.detail, par source : req (dernier appel), essais, statut, ok.
-- Migration additive, rejouable : trois fonctions et une tâche planifiée.

-- Un appel de synchro, en tâche de fond (pg_net). Rend le numéro de l'appel ; NULL si un secret manque au coffre.
CREATE OR REPLACE FUNCTION public.connectors_nightly_call(p_client uuid, p_provider text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  base constant text := 'https://emsixhbnlvnhpfleecln.supabase.co/functions/v1/';
  tok text; anon text; compta boolean := p_provider IN ('xero', 'zoho-books');
BEGIN
  SELECT decrypted_secret INTO tok FROM vault.decrypted_secrets WHERE name = 'connectors_nightly_token';
  SELECT decrypted_secret INTO anon FROM vault.decrypted_secrets WHERE name = 'connectors_nightly_anon';
  IF tok IS NULL OR anon IS NULL THEN RETURN NULL; END IF;
  RETURN net.http_post(
    url := base || CASE WHEN compta THEN 'accounting-bank-sync' ELSE p_provider || '-sync' END,
    body := jsonb_build_object('client_id', p_client)
      || CASE WHEN compta THEN jsonb_build_object('provider', p_provider) ELSE '{}'::jsonb END,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || anon, 'apikey', anon, 'x-nightly-token', tok),
    timeout_milliseconds := 290000
  );
END $$;
REVOKE ALL ON FUNCTION public.connectors_nightly_call(uuid, text) FROM PUBLIC, anon, authenticated;

-- Premier passage (mêmes sources que la phase 79).
CREATE OR REPLACE FUNCTION public.connectors_nightly_run()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE r record; v_req bigint; n integer := 0; sent jsonb := '[]'::jsonb;
BEGIN
  FOR r IN
    SELECT DISTINCT s.client_id, s.provider FROM public.src_connections s
    WHERE s.status = 'active'
      AND s.provider IN ('xero', 'zoho-books', 'pennylane', 'shopify', 'foodics', 'eats365', 'loyverse', 'lean', 'finverse', 'airwallex', 'cloudbeds',
                         'vendus', 'invoicexpress', 'qonto', 'enablebanking')
    ORDER BY s.client_id, s.provider
  LOOP
    v_req := public.connectors_nightly_call(r.client_id, r.provider);
    IF v_req IS NULL THEN
      INSERT INTO public.connector_nightly_runs (calls, detail) VALUES (0, jsonb_build_object('erreur', 'jeton ou clé publique absent du coffre'));
      RETURN 0;
    END IF;
    sent := sent || jsonb_build_array(jsonb_build_object('client_id', r.client_id, 'provider', r.provider, 'req', v_req, 'essais', 1));
    n := n + 1;
  END LOOP;
  INSERT INTO public.connector_nightly_runs (calls, detail) VALUES (n, sent);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.connectors_nightly_run() FROM PUBLIC, anon, authenticated;

-- Note le résultat de chaque appel de la nuit et relance les échecs passagers. Rend le nombre d'appels relancés.
CREATE OR REPLACE FUNCTION public.connectors_nightly_retry()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  max_essais constant integer := 3; -- le premier appel et deux nouveaux essais
  v_run record; v_item jsonb; v_rep record; v_ok boolean; v_passager boolean; v_req bigint;
  v_out jsonb := '[]'::jsonb; n integer := 0;
BEGIN
  SELECT id, detail INTO v_run FROM public.connector_nightly_runs
    WHERE ran_at > now() - interval '3 hours' AND jsonb_typeof(detail) = 'array'
    ORDER BY id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(v_run.detail) WITH ORDINALITY ORDER BY ordinality LOOP
    -- Déjà réglé (réussi ou refus net), ou passage d'avant cette migration (sans numéro d'appel) : rien à faire.
    IF v_item ? 'ok' OR NOT v_item ? 'req' THEN
      v_out := v_out || jsonb_build_array(v_item);
      CONTINUE;
    END IF;

    SELECT status_code, coalesce(timed_out, false) AS timed_out, error_msg, coalesce(content, '') ~ '"ok"\s*:\s*false' AS non_lu
      INTO v_rep FROM net._http_response WHERE id = (v_item->>'req')::bigint;
    IF NOT FOUND OR v_rep.timed_out OR v_rep.error_msg IS NOT NULL OR v_rep.status_code IS NULL THEN
      v_ok := false; v_passager := true;
    ELSE
      v_ok := v_rep.status_code BETWEEN 200 AND 299 AND NOT v_rep.non_lu;
      v_passager := NOT v_ok AND (v_rep.status_code IN (401, 408, 429) OR v_rep.status_code >= 500 OR v_rep.status_code < 300);
    END IF;
    v_item := v_item || jsonb_build_object('statut', v_rep.status_code);

    IF v_passager AND (v_item->>'essais')::integer < max_essais AND EXISTS (
      SELECT 1 FROM public.src_connections s
      WHERE s.client_id = (v_item->>'client_id')::uuid AND s.provider = v_item->>'provider' AND s.status = 'active'
    ) THEN
      v_req := public.connectors_nightly_call((v_item->>'client_id')::uuid, v_item->>'provider');
      IF v_req IS NOT NULL THEN
        v_item := v_item || jsonb_build_object('req', v_req, 'essais', (v_item->>'essais')::integer + 1);
        n := n + 1;
      END IF;
    ELSE
      v_item := v_item || jsonb_build_object('ok', v_ok);
    END IF;
    v_out := v_out || jsonb_build_array(v_item);
  END LOOP;

  UPDATE public.connector_nightly_runs SET detail = v_out WHERE id = v_run.id;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.connectors_nightly_retry() FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.connector_nightly_runs IS
  'Synchro de nuit des connecteurs : une ligne par nuit. detail : par source, dernier appel (req), essais, statut HTTP, ok. Le détail d''un échec est sur src_connections.last_error.';

SELECT cron.schedule('connecteurs-synchro-nuit-essais', '50 22,23,0 * * *', $$SELECT public.connectors_nightly_retry()$$);
