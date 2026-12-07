-- Chantier connecteurs, lot 7 (suite) : les mois dont une source connectée a VRAIMENT changé.
-- La synchro de nuit relit les sources chaque nuit et réécrit leurs lignes (horodatage remis à neuf même quand rien
-- ne bouge). Pour que l'écran du mois n'affiche « sources modifiées depuis la dernière lecture » que si c'est vrai,
-- les deux fonctions d'écriture des connecteurs comparent, mois par mois, l'empreinte de ce que la source avait écrit
-- avant et après la synchro, et notent les seuls mois qui ont changé (ligne ajoutée, retirée ou modifiée).
-- La lecture du mois n'est jamais relancée toute seule.
-- Migration additive : une table ; les deux fonctions gardent leur signature, leurs droits et leur comportement
-- (même effacement, même réinsertion), elles notent seulement en plus les mois modifiés.

CREATE TABLE IF NOT EXISTS public.source_month_changes (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  period date NOT NULL,                       -- 1er du mois
  source text NOT NULL,                       -- xero_api, zoho_books_api, lean_api, loyverse_api…
  kind text NOT NULL CHECK (kind IN ('faits', 'banque')), -- chiffres du mois (std_facts) ou mouvements bancaires
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, period, source, kind)
);
ALTER TABLE public.source_month_changes ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'source_month_changes' AND policyname = 'source_month_changes: read staff') THEN
    CREATE POLICY "source_month_changes: read staff" ON public.source_month_changes FOR SELECT TO authenticated
      USING (public.staff_can_access(auth.uid(), client_id));
  END IF;
END $$;
COMMENT ON TABLE public.source_month_changes IS
  'Dernière fois que les données d''une source connectée ont changé pour un mois (écrit par connector_replace_facts / connector_replace_bank_transactions). Comparé à la dernière lecture du mois.';

CREATE OR REPLACE FUNCTION public.connector_replace_bank_transactions(
  _client_id uuid, _source text, _from date, _key_prefixes text[], _rows jsonb)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE n integer; before jsonb; after jsonb;
BEGIN
  IF _client_id IS NULL OR coalesce(_source, '') = '' THEN RAISE EXCEPTION 'dossier et source requis'; END IF;
  -- Empreinte, par mois, des mouvements de la période remplacée, avant la synchro.
  SELECT coalesce(jsonb_object_agg(s.p, s.h), '{}'::jsonb) INTO before FROM (
    SELECT to_char(date_trunc('month', t.tx_date), 'YYYY-MM-DD') AS p,
           md5(string_agg(concat_ws('|', t.dedup_key, t.account, t.tx_date::text, trim_scale(t.amount)::text, t.currency, t.label, t.counterparty), ',' ORDER BY t.dedup_key)) AS h
      FROM public.src_bank_transactions t
     WHERE t.client_id = _client_id AND t.source = _source AND t.file_id IS NULL
       AND (_from IS NULL OR t.tx_date >= _from)
       AND (_key_prefixes IS NULL OR EXISTS (SELECT 1 FROM unnest(_key_prefixes) p WHERE starts_with(t.dedup_key, p)))
     GROUP BY 1) s;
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
  -- Même empreinte après : les mois qui diffèrent sont notés.
  SELECT coalesce(jsonb_object_agg(s.p, s.h), '{}'::jsonb) INTO after FROM (
    SELECT to_char(date_trunc('month', t.tx_date), 'YYYY-MM-DD') AS p,
           md5(string_agg(concat_ws('|', t.dedup_key, t.account, t.tx_date::text, trim_scale(t.amount)::text, t.currency, t.label, t.counterparty), ',' ORDER BY t.dedup_key)) AS h
      FROM public.src_bank_transactions t
     WHERE t.client_id = _client_id AND t.source = _source AND t.file_id IS NULL
       AND (_from IS NULL OR t.tx_date >= _from)
       AND (_key_prefixes IS NULL OR EXISTS (SELECT 1 FROM unnest(_key_prefixes) p WHERE starts_with(t.dedup_key, p)))
     GROUP BY 1) s;
  INSERT INTO public.source_month_changes (client_id, period, source, kind, changed_at)
  SELECT _client_id, k.k::date, _source, 'banque', now()
    FROM (SELECT jsonb_object_keys(before) AS k UNION SELECT jsonb_object_keys(after)) k
   WHERE before->>k.k IS DISTINCT FROM after->>k.k
  ON CONFLICT (client_id, period, source, kind) DO UPDATE SET changed_at = excluded.changed_at;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.connector_replace_facts(
  _client_id uuid, _source text, _from date, _periods date[], _source_doc text, _rows jsonb)
RETURNS integer LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE n integer; before jsonb; after jsonb;
BEGIN
  IF _client_id IS NULL OR coalesce(_source, '') = '' THEN RAISE EXCEPTION 'dossier et source requis'; END IF;
  -- Empreinte, par mois, des faits de la période remplacée, avant la synchro.
  SELECT coalesce(jsonb_object_agg(s.p, s.h), '{}'::jsonb) INTO before FROM (
    SELECT f.period::text AS p,
           md5(string_agg(concat_ws('|', f.dedup_key, f.concept, trim_scale(f.amount)::text, f.source_doc, f.role, f.exclusive::text, f.priority::text, f.basis), ',' ORDER BY f.dedup_key)) AS h
      FROM public.std_facts f
     WHERE f.client_id = _client_id AND f.source = _source AND f.file_id IS NULL
       AND (_periods IS NULL OR f.period = ANY(_periods))
       AND (_from IS NULL OR f.period >= _from)
       AND (_source_doc IS NULL OR f.source_doc = _source_doc)
     GROUP BY 1) s;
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
  SELECT coalesce(jsonb_object_agg(s.p, s.h), '{}'::jsonb) INTO after FROM (
    SELECT f.period::text AS p,
           md5(string_agg(concat_ws('|', f.dedup_key, f.concept, trim_scale(f.amount)::text, f.source_doc, f.role, f.exclusive::text, f.priority::text, f.basis), ',' ORDER BY f.dedup_key)) AS h
      FROM public.std_facts f
     WHERE f.client_id = _client_id AND f.source = _source AND f.file_id IS NULL
       AND (_periods IS NULL OR f.period = ANY(_periods))
       AND (_from IS NULL OR f.period >= _from)
       AND (_source_doc IS NULL OR f.source_doc = _source_doc)
     GROUP BY 1) s;
  INSERT INTO public.source_month_changes (client_id, period, source, kind, changed_at)
  SELECT _client_id, k.k::date, _source, 'faits', now()
    FROM (SELECT jsonb_object_keys(before) AS k UNION SELECT jsonb_object_keys(after)) k
   WHERE before->>k.k IS DISTINCT FROM after->>k.k
  ON CONFLICT (client_id, period, source, kind) DO UPDATE SET changed_at = excluded.changed_at;
  RETURN n;
END $$;
