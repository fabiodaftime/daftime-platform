-- Phase 63 : connecteur Eats365 (caisse, Hong Kong). Pas de jeton par client : l'appli Daftime s'authentifie avec
-- ses propres identifiants et voit les restaurants qui lui ont donné accès dans leur portail Eats365.
-- 1) src_connections.sync_cursor : point de reprise d'une lecture par lots (Eats365 : dernier numéro de version lu).
-- 2) src_pos_sales : une ligne par vente de caisse lue (montants du ticket, journée d'exploitation, type, couverts).
--    Les mois du registre sont recalculés depuis cette table ; une vente modifiée (annulée, remboursée) remplace
--    l'ancienne version. Aucune policy : seules les fonctions (rôle service) y touchent.

ALTER TABLE public.src_connections ADD COLUMN IF NOT EXISTS sync_cursor jsonb;
COMMENT ON COLUMN public.src_connections.sync_cursor IS 'Point de reprise d''une lecture par lots (Eats365 : { after: dernière version lue }).';

CREATE TABLE IF NOT EXISTS public.src_pos_sales (
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  source text NOT NULL,                -- eats365_api
  account text NOT NULL,               -- restaurant (code Eats365)
  sale_id text NOT NULL,
  version bigint,
  business_date date NOT NULL,         -- journée d'exploitation (fuseau et heure de clôture du restaurant)
  order_type text,                     -- dine_in | pick_up | delivery
  status text NOT NULL,
  net_sales numeric NOT NULL DEFAULT 0,      -- HT après remises, service charge et frais compris
  discount numeric NOT NULL DEFAULT 0,
  service_charge numeric NOT NULL DEFAULT 0,
  tax numeric NOT NULL DEFAULT 0,
  tips numeric NOT NULL DEFAULT 0,
  total numeric NOT NULL DEFAULT 0,          -- TTC du ticket
  party_size integer,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, source, sale_id)
);
CREATE INDEX IF NOT EXISTS src_pos_sales_month ON public.src_pos_sales (client_id, source, business_date);
ALTER TABLE public.src_pos_sales ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.src_pos_sales IS 'Ventes de caisse lues par un connecteur (Eats365) : base du recalcul mensuel des ventes, couverts et livraison.';
