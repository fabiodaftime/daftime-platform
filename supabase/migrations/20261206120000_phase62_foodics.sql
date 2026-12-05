-- Phase 62 : connecteur Foodics (caisse), branché en direct (Foodics n'est pas dans Nango).
-- 1) src_oauth_states : « state » d'un parcours OAuth en cours (dossier + utilisateur qui l'a lancé), lu au retour.
-- 2) src_connection_tokens : jeton d'accès d'une connexion directe, rangé dans Supabase Vault (chiffré) ; la table
--    ne garde que l'identifiant du secret. Aucune policy : seules les fonctions (rôle service) y touchent.
-- 3) connector_token_set / connector_token_get : écriture et lecture du jeton, réservées au rôle service.

CREATE TABLE IF NOT EXISTS public.src_oauth_states (
  state text PRIMARY KEY,
  provider text NOT NULL,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.src_oauth_states ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.src_oauth_states IS 'Parcours OAuth direct en cours (Foodics) : state → dossier et utilisateur. Valable 15 minutes, supprimé au retour.';

CREATE TABLE IF NOT EXISTS public.src_connection_tokens (
  connection_id uuid PRIMARY KEY REFERENCES public.src_connections(id) ON DELETE CASCADE,
  secret_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.src_connection_tokens ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.src_connection_tokens IS 'Jeton d''une connexion directe (hors Nango) : identifiant du secret Supabase Vault. Jamais lisible par le front.';

CREATE OR REPLACE FUNCTION public.connector_token_set(_connection_id uuid, _token text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE sid uuid;
BEGIN
  SELECT secret_id INTO sid FROM public.src_connection_tokens WHERE connection_id = _connection_id;
  IF sid IS NULL THEN
    sid := vault.create_secret(_token, 'connector:' || _connection_id::text, 'Jeton de connecteur direct (Daftime)');
    INSERT INTO public.src_connection_tokens (connection_id, secret_id) VALUES (_connection_id, sid);
  ELSE
    PERFORM vault.update_secret(sid, _token);
    UPDATE public.src_connection_tokens SET updated_at = now() WHERE connection_id = _connection_id;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.connector_token_get(_connection_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT d.decrypted_secret FROM vault.decrypted_secrets d
  JOIN public.src_connection_tokens t ON t.secret_id = d.id
  WHERE t.connection_id = _connection_id
$$;

-- Connexion supprimée → secret supprimé du coffre (pas de jeton orphelin).
CREATE OR REPLACE FUNCTION public.connector_token_cleanup()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM vault.secrets WHERE id = OLD.secret_id;
  RETURN OLD;
END $$;
DROP TRIGGER IF EXISTS src_connection_tokens_cleanup ON public.src_connection_tokens;
CREATE TRIGGER src_connection_tokens_cleanup AFTER DELETE ON public.src_connection_tokens
  FOR EACH ROW EXECUTE FUNCTION public.connector_token_cleanup();

REVOKE ALL ON FUNCTION public.connector_token_set(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.connector_token_get(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.connector_token_cleanup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.connector_token_set(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.connector_token_get(uuid) TO service_role;
