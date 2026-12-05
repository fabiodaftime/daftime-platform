-- Phase 60 : paiement d'un dossier essai par lien Stripe du compte Daftime Advisory.
-- Le directeur financier envoie au prospect le lien d'une offre (mise en place + mensuel), marqué du numéro du dossier
-- (client_reference_id). Au paiement, le webhook stripe-advisory-webhook :
--   1. note le paiement (client_payments) ;
--   2. passe le prospect en « gagné », ce qui fait passer le dossier essai en production (trigger de la phase 58) ;
--   3. donne l'accès client et prépare l'e-mail de bienvenue (client_welcome_mails), envoyé par le scénario Make qui
--      appelle doc-reminders.

-- Offres proposées (une par lien de paiement Stripe). Montants dans la plus petite unité de la devise (centimes).
create table if not exists public.payment_offers (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  currency text not null,
  setup_amount integer,
  monthly_amount integer,
  payment_link_id text unique,
  url text not null check (url ~ '^https://(buy\.stripe\.com|checkout\.stripe\.com)/'),
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.payment_offers enable row level security;
drop policy if exists payment_offers_staff_read on public.payment_offers;
create policy payment_offers_staff_read on public.payment_offers for select to authenticated using (public.is_staff(auth.uid()));
drop policy if exists payment_offers_admin_write on public.payment_offers;
create policy payment_offers_admin_write on public.payment_offers for all to authenticated
  using (public.is_staff_unscoped(auth.uid())) with check (public.is_staff_unscoped(auth.uid()));
revoke all on public.payment_offers from anon;

-- Offres de départ (compte Stripe Daftime Advisory, produit prod_VktblYIRTF7Ug5, prix mensuels hors taxes, 5 déc. 2026).
insert into public.payment_offers (label, currency, setup_amount, monthly_amount, payment_link_id, url, position) values
  ('Mensuel 700 USD', 'usd', null, 70000, 'plink_1UjNoLPeRrIOvNe6kJILqdmE', 'https://buy.stripe.com/5kQbJ3gh39V2g04gzX1sQ04', 0),
  ('Mensuel 1 000 USD', 'usd', null, 100000, 'plink_1UjNoTPeRrIOvNe6jV24Kyr6', 'https://buy.stripe.com/14A00l6Gtd7e9BG1F31sQ05', 1),
  ('Mensuel 1 200 USD (plusieurs entités)', 'usd', null, 120000, 'plink_1UjNoUPeRrIOvNe6ghpiJRJe', 'https://buy.stripe.com/fZu4gB3uhffm9BGerP1sQ06', 2)
on conflict (payment_link_id) do nothing;

-- Paiements reçus (une ligne par session Stripe payée). client_id vide : paiement sans numéro de dossier, à rattacher.
create table if not exists public.client_payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete set null,
  offer_id uuid references public.payment_offers(id) on delete set null,
  checkout_session_id text not null unique,
  payment_link_id text,
  customer_id text,
  subscription_id text,
  email text,
  name text,
  amount_total integer,
  currency text,
  livemode boolean not null default true,
  paid_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists client_payments_client_idx on public.client_payments (client_id);
alter table public.client_payments enable row level security;
drop policy if exists client_payments_staff_read on public.client_payments;
create policy client_payments_staff_read on public.client_payments for select to authenticated
  using (case when client_id is null then public.is_staff_unscoped(auth.uid()) else public.staff_can_access(auth.uid(), client_id) end);
revoke all on public.client_payments from anon;

-- E-mails de bienvenue à envoyer (lien d'accès en clair jusqu'à l'envoi, effacé ensuite).
create table if not exists public.client_welcome_mails (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  payment_id uuid references public.client_payments(id) on delete set null,
  email text not null,
  first_name text,
  link text,
  status text not null default 'a_envoyer' check (status in ('a_envoyer', 'envoye', 'annule')),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists client_welcome_mails_todo_idx on public.client_welcome_mails (status) where status = 'a_envoyer';
alter table public.client_welcome_mails enable row level security;
drop policy if exists client_welcome_mails_staff_read on public.client_welcome_mails;
create policy client_welcome_mails_staff_read on public.client_welcome_mails for select to authenticated
  using (public.staff_can_access(auth.uid(), client_id));
drop policy if exists client_welcome_mails_staff_cancel on public.client_welcome_mails;
create policy client_welcome_mails_staff_cancel on public.client_welcome_mails for update to authenticated
  using (public.staff_can_access(auth.uid(), client_id)) with check (public.staff_can_access(auth.uid(), client_id));
revoke all on public.client_welcome_mails from anon;

-- Journal des événements Stripe reçus (idempotence : un événement déjà traité n'est pas rejoué). Service seulement.
create table if not exists public.stripe_advisory_events (
  id text primary key,
  type text not null,
  livemode boolean,
  status text not null default 'processing',
  error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
alter table public.stripe_advisory_events enable row level security;
revoke all on public.stripe_advisory_events from anon, authenticated;
