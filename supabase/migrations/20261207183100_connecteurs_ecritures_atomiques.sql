-- Chantier « connecteurs » (audit de production du 7 déc. 2026, C3, C4, C13) — migration ADDITIVE.
--
-- 1) connector_replace_bank_transactions / connector_replace_facts : une synchro REMPLACE une période « tout ou rien ».
--    Avant, elle effaçait puis réinsérait par paquets de 500 : une coupure en route laissait la période vide jusqu'à la
--    synchro suivante. Ici, effacement et réinsertion se font dans la même transaction : soit tout passe, soit rien.
--    Une valeur supprimée ou revenue à zéro à la source disparaît aussi (elle n'est plus dans les lignes envoyées).
-- 2) merge_bank_anchors : une seule façon de fusionner les soldes de référence (clients.cost_params.bank_anchors), ligne
--    verrouillée le temps de la fusion : deux écritures simultanées ne s'écrasent plus.
--    merge_cost_param : fusion d'une clé de cost_params (tarifs des prestataires de paiement…) sans réécrire le reste.
-- 3) keep_connector_bank_anchors : une saisie faite à l'écran sur une copie ancienne de cost_params ne fait plus
--    disparaître ni reculer un solde lu par un connecteur (champ « source » renseigné).
-- Réservé au rôle service (les fonctions des connecteurs), sauf le déclencheur qui s'applique aux écritures de l'écran.

-- ───────────── 1) Remplacement d'une période ─────────────

-- Mouvements bancaires d'une source pour un dossier. _from NULL = tout l'historique de la source (changement
-- d'organisation) ; _key_prefixes limite l'effacement aux mouvements d'un compte ou d'une banque reliée (clé de
-- dédoublonnage qui commence par l'un d'eux). Les lignes reçoivent toujours le dossier et la source donnés ici.
CREATE OR REPLACE FUNCTION public.connector_replace_bank_transactions(
  _client_id uuid, _source text, _from date, _key_prefixes text[], _rows jsonb)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  IF _client_id IS NULL OR coalesce(_source, '') = '' THEN RAISE EXCEPTION 'dossier et source requis'; END IF;
  DELETE FROM public.src_bank_transactions t
   WHERE t.client_id = _client_id AND t.source = _source AND t.file_id IS NULL
     AND (_from IS NULL OR t.tx_date >= _from)
     AND (_key_prefixes IS NULL OR EXISTS (SELECT 1 FROM unnest(_key_prefixes) p WHERE starts_with(t.dedup_key, p)));
  INSERT INTO public.src_bank_transactions (client_id, source, account, tx_date, amount, currency, label, counterparty, file_id, dedup_key, synced_at)
  SELECT DISTINCT ON (r.dedup_key) _client_id, _source, r.account, r.tx_date, r.amount, r.currency, r.label, r.counterparty, NULL, r.dedup_key, now()
    FROM jsonb_to_recordset(coalesce(_rows, '[]'::jsonb))
      AS r(account text, tx_date date, amount numeric, currency text, label text, counterparty text, dedup_key text)
   WHERE r.dedup_key IS NOT NULL AND r.account IS NOT NULL AND r.tx_date IS NOT NULL AND r.amount IS NOT NULL
  ON CONFLICT (dedup_key) DO UPDATE SET account = excluded.account, tx_date = excluded.tx_date, amount = excluded.amount,
    currency = excluded.currency, label = excluded.label, counterparty = excluded.counterparty, synced_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- Faits d'un connecteur (jamais ceux d'une pièce déposée : file_id NULL). Période remplacée : les mois de _periods
-- s'il est donné, sinon tous les mois à partir de _from (NULL = tout) ; _source_doc limite à un document (une caisse,
-- une boutique).
CREATE OR REPLACE FUNCTION public.connector_replace_facts(
  _client_id uuid, _source text, _from date, _periods date[], _source_doc text, _rows jsonb)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  IF _client_id IS NULL OR coalesce(_source, '') = '' THEN RAISE EXCEPTION 'dossier et source requis'; END IF;
  DELETE FROM public.std_facts f
   WHERE f.client_id = _client_id AND f.source = _source AND f.file_id IS NULL
     AND (_periods IS NULL OR f.period = ANY(_periods))
     AND (_from IS NULL OR f.period >= _from)
     AND (_source_doc IS NULL OR f.source_doc = _source_doc);
  INSERT INTO public.std_facts (client_id, period, concept, amount, source, source_doc, role, exclusive, priority, basis, file_id, dedup_key, written_at)
  SELECT DISTINCT ON (r.dedup_key) _client_id, r.period, r.concept, r.amount, _source, r.source_doc, r.role, coalesce(r.exclusive, false),
         coalesce(r.priority, 0), coalesce(r.basis, 'engagement'), NULL, r.dedup_key, now()
    FROM jsonb_to_recordset(coalesce(_rows, '[]'::jsonb))
      AS r(period date, concept text, amount numeric, source_doc text, role text, exclusive boolean, priority integer, basis text, dedup_key text)
   WHERE r.dedup_key IS NOT NULL AND r.period IS NOT NULL AND r.concept IS NOT NULL AND r.amount IS NOT NULL AND r.source_doc IS NOT NULL
  ON CONFLICT (dedup_key) DO UPDATE SET period = excluded.period, concept = excluded.concept, amount = excluded.amount,
    source_doc = excluded.source_doc, role = excluded.role, exclusive = excluded.exclusive, priority = excluded.priority,
    basis = excluded.basis, written_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- ───────────── 2) Soldes de référence et réglages du dossier ─────────────

-- Retire les soldes de _drop_source, ceux des comptes de _drop_accounts et ceux des comptes reçus (par compte, ou par
-- compte ET date si _by_date : saisies datées de l'équipe), puis ajoute les soldes reçus. Renvoie la liste obtenue.
CREATE OR REPLACE FUNCTION public.merge_bank_anchors(
  _client_id uuid, _anchors jsonb, _drop_accounts text[] DEFAULT '{}', _drop_source text DEFAULT NULL, _by_date boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE cp jsonb; incoming jsonb; kept jsonb;
BEGIN
  SELECT coalesce(c.cost_params, '{}'::jsonb) INTO cp FROM public.clients c WHERE c.id = _client_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'dossier introuvable'; END IF;
  incoming := CASE WHEN jsonb_typeof(_anchors) = 'array' THEN _anchors ELSE '[]'::jsonb END;
  SELECT coalesce(jsonb_agg(a), '[]'::jsonb) INTO kept
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(cp->'bank_anchors') = 'array' THEN cp->'bank_anchors' ELSE '[]'::jsonb END) a
   WHERE NOT (_drop_source IS NOT NULL AND a->>'source' IS NOT DISTINCT FROM _drop_source)
     AND NOT (coalesce(a->>'account', '') = ANY(coalesce(_drop_accounts, '{}')))
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(incoming) b
                      WHERE b->>'account' = a->>'account' AND (NOT _by_date OR b->>'date' IS NOT DISTINCT FROM a->>'date'));
  UPDATE public.clients SET cost_params = jsonb_set(cp, '{bank_anchors}', kept || incoming) WHERE id = _client_id;
  RETURN kept || incoming;
END $$;

-- Fusionne _patch dans l'objet cost_params->_key (clés de premier niveau), sans toucher au reste de cost_params.
CREATE OR REPLACE FUNCTION public.merge_cost_param(_client_id uuid, _key text, _patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE cp jsonb; cur jsonb;
BEGIN
  IF coalesce(_key, '') = '' OR _key = 'bank_anchors' THEN RAISE EXCEPTION 'clé invalide (soldes : merge_bank_anchors)'; END IF;
  SELECT coalesce(c.cost_params, '{}'::jsonb) INTO cp FROM public.clients c WHERE c.id = _client_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'dossier introuvable'; END IF;
  cur := CASE WHEN jsonb_typeof(cp->_key) = 'object' THEN cp->_key ELSE '{}'::jsonb END;
  cur := cur || CASE WHEN jsonb_typeof(_patch) = 'object' THEN _patch ELSE '{}'::jsonb END;
  UPDATE public.clients SET cost_params = jsonb_set(cp, ARRAY[_key], cur) WHERE id = _client_id;
  RETURN cur;
END $$;

REVOKE ALL ON FUNCTION public.connector_replace_bank_transactions(uuid, text, date, text[], jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.connector_replace_facts(uuid, text, date, date[], text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_bank_anchors(uuid, jsonb, text[], text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.merge_cost_param(uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.connector_replace_bank_transactions(uuid, text, date, text[], jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.connector_replace_facts(uuid, text, date, date[], text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.merge_bank_anchors(uuid, jsonb, text[], text, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.merge_cost_param(uuid, text, jsonb) TO service_role;

-- ───────────── 3) Écran contre connecteur ─────────────

-- Écriture de cost_params depuis l'écran (rôle « authenticated ») : les saisies sans source sont celles de l'écran ;
-- pour chaque compte lu par un connecteur, on garde le solde le plus récent (date), celui de la base en cas d'égalité.
-- Un solde de connecteur absent de la copie de l'écran (copie ancienne) est donc gardé ; la synchro suivante le
-- réécrit de toute façon. Les fonctions des connecteurs (rôle service) ne passent pas par ici.
CREATE OR REPLACE FUNCTION public.keep_connector_bank_anchors()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE old_a jsonb; new_a jsonb; merged jsonb;
BEGIN
  IF current_user <> 'authenticated' THEN RETURN NEW; END IF;
  old_a := CASE WHEN jsonb_typeof(OLD.cost_params->'bank_anchors') = 'array' THEN OLD.cost_params->'bank_anchors' ELSE '[]'::jsonb END;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(old_a) a WHERE coalesce(a->>'source', '') <> '') THEN RETURN NEW; END IF;
  new_a := CASE WHEN jsonb_typeof(NEW.cost_params->'bank_anchors') = 'array' THEN NEW.cost_params->'bank_anchors' ELSE '[]'::jsonb END;
  WITH conn AS (
    SELECT a, a->>'account' AS acc, a->>'date' AS d, 1 AS from_db FROM jsonb_array_elements(old_a) a WHERE coalesce(a->>'source', '') <> ''
    UNION ALL
    SELECT a, a->>'account', a->>'date', 0 FROM jsonb_array_elements(new_a) a WHERE coalesce(a->>'source', '') <> ''
  ), best AS (
    SELECT DISTINCT ON (acc) a FROM conn ORDER BY acc, d DESC NULLS LAST, from_db DESC
  )
  SELECT coalesce(jsonb_agg(x.a), '[]'::jsonb) INTO merged FROM (
    SELECT a FROM jsonb_array_elements(new_a) a WHERE coalesce(a->>'source', '') = ''
    UNION ALL
    SELECT a FROM best
  ) x;
  NEW.cost_params := jsonb_set(coalesce(NEW.cost_params, '{}'::jsonb), '{bank_anchors}', merged);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS clients_keep_connector_bank_anchors ON public.clients;
CREATE TRIGGER clients_keep_connector_bank_anchors BEFORE UPDATE OF cost_params ON public.clients
  FOR EACH ROW EXECUTE FUNCTION public.keep_connector_bank_anchors();
