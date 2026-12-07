-- Fuseau horaire du dossier (chantier connecteurs, lot 3 — constat C7 de l'audit du 7 déc. 2026).
-- Sert à ranger chaque mouvement bancaire, vente de caisse ou pièce dans le bon mois (heure locale du client, pas
-- l'heure UTC du serveur) et à compter les fenêtres de lecture en mois locaux.
-- Vide (par défaut) = déduit : fuseau donné par la source (caisse), sinon pays du dossier (clients.location), sinon
-- devise propre à un pays (AED, HKD, SAR), sinon UTC. Voir supabase/functions/_shared/clientZone.ts.
-- Migration additive : colonne facultative, aucune donnée existante modifiée.

ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS timezone text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'clients_timezone_format') THEN
    ALTER TABLE public.clients ADD CONSTRAINT clients_timezone_format
      CHECK (timezone IS NULL OR timezone = 'UTC' OR timezone ~ '^[A-Za-z]+(/[A-Za-z0-9_+-]+){1,2}$');
  END IF;
END $$;

COMMENT ON COLUMN public.clients.timezone IS
  'Fuseau IANA du dossier (ex. Asia/Hong_Kong). Vide : déduit de la source, du pays (location) ou de la devise. Range les mouvements dans le bon mois.';
