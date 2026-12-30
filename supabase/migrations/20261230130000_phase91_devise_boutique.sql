-- Phase 91 : devise de la boutique.
-- Un dossier peut être tenu dans une devise (clients.currency, celle du rapport) alors que sa boutique vend dans une
-- autre : shop en dollars suivi en euros. Les exports Shopify n'ont pas de colonne de devise ; ils étaient lus dans la
-- devise du dossier, donc des dollars comptés comme des euros.
--   clients.shop_currency : devise des exports de la boutique quand elle diffère de celle du dossier. Vide = la même.
-- Additif : une colonne et son contrôle. Aucun dossier existant ne change (colonne vide partout).

alter table public.clients add column if not exists shop_currency text;
alter table public.clients drop constraint if exists clients_shop_currency_iso;
alter table public.clients add constraint clients_shop_currency_iso check (shop_currency is null or shop_currency ~ '^[A-Z]{3}$');

comment on column public.clients.shop_currency is 'Devise des exports de la boutique (Shopify) quand elle diffère de clients.currency : leurs montants sont convertis vers la devise du dossier à la lecture. Vide = même devise.';
