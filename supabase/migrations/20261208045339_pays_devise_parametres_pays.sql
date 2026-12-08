-- Paramètres par pays (audit de production du 7 déc. 2026, chantier P7, lot 4).
--
-- Ce qui change d'un pays à l'autre sort du code : acquéreurs de cartes (règlements des terminaux sur le relevé),
-- organismes sociaux (cotisations), administrations fiscales (impôts et taxes), et paire de change proposée dans le
-- rapport. Le moteur lit cette table pour le pays du dossier (clients.location) et retombe sur les listes du code
-- quand une ligne manque ou ne se lit pas : rien ne bloque faute de paramètre.
--
-- Les listes de libellés sont des fragments d'expression régulière, appliqués au libellé bancaire en minuscules et
-- sans accents (ex. "\\bmpf\\b", "inland revenue"). Elles complètent un socle commun à tous les pays, gardé dans le
-- code (merchant, settlement, pension, tax, vat…). Un fragment illisible est ignoré, pas bloquant.
--
-- report_fx_pair : les deux devises entre lesquelles le rapport propose de basculer (l'une doit être l'euro, cours
-- BCE) ; null = pas de bascule. Elle ne s'affiche que si la devise du dossier est l'une des deux.
--
-- Migration additive : nouvelle table, aucune donnée existante modifiée.

create table if not exists public.country_params (
  country text not null,      -- clé d'implantation du dossier (clients.location) : hong_kong, dubai, portugal, france
  key text not null,          -- card_acquirers | social_bodies | tax_authorities | report_fx_pair
  value jsonb,                -- liste de fragments (texte) ; pour report_fx_pair, deux codes ISO ou null
  note text,
  updated_at timestamptz not null default now(),
  primary key (country, key),
  constraint country_params_key_check check (key in ('card_acquirers', 'social_bodies', 'tax_authorities', 'report_fx_pair'))
);

alter table public.country_params enable row level security;

drop policy if exists "country_params readable by staff" on public.country_params;
create policy "country_params readable by staff" on public.country_params
  for select to authenticated using (public.is_staff(auth.uid()));

drop policy if exists "country_params managed by super admin" on public.country_params;
create policy "country_params managed by super admin" on public.country_params
  for all to authenticated using (public.is_super_admin(auth.uid())) with check (public.is_super_admin(auth.uid()));

-- Graines, dans l'ordre décidé par Fabio (n° 10) : Hong Kong, puis Émirats, puis Portugal ; la France reprend les
-- termes français que le code portait déjà. Une ligne déjà présente n'est pas écrasée (réglage de l'équipe gardé).
insert into public.country_params (country, key, value, note) values
  ('hong_kong', 'card_acquirers', '["\\bpayme\\b", "octopus", "alipay", "wechat"]'::jsonb,
   'PayMe (HSBC), Octopus, AlipayHK, WeChat Pay. Le socle commun couvre merchant, settlement, acquirer, cards, Stripe, Adyen, Global Payments…'),
  ('hong_kong', 'social_bodies', '["\\bmpf\\b", "trustee"]'::jsonb,
   'MPF (caisse de retraite obligatoire) et son trustee.'),
  ('hong_kong', 'tax_authorities', '["inland revenue", "\\bird\\b"]'::jsonb,
   'Inland Revenue Department (profits tax, salaries tax).'),
  ('hong_kong', 'report_fx_pair', '["HKD", "EUR"]'::jsonb,
   'Bascule HKD ⇄ EUR dans le rapport (cours BCE du mois).'),

  ('dubai', 'card_acquirers', '["network international", "telr", "payfort", "mamo", "magnati"]'::jsonb,
   'Acquéreurs et prestataires de paiement courants aux Émirats.'),
  ('dubai', 'social_bodies', '["gpssa", "gosi"]'::jsonb,
   'GPSSA (pension des nationaux émiriens) ; GOSI (équivalent saoudien, présent sur certains relevés).'),
  ('dubai', 'tax_authorities', '["\\bfta\\b", "federal tax", "zakat"]'::jsonb,
   'Federal Tax Authority (TVA 5 %, impôt sur les sociétés 9 %) ; zakat.'),
  ('dubai', 'report_fx_pair', '["AED", "EUR"]'::jsonb,
   'Bascule AED ⇄ EUR dans le rapport (cours BCE du mois).'),

  ('portugal', 'card_acquirers', '["sibs", "multibanco", "mb way", "unicre", "reduniq", "ifthenpay", "eupago", "easypay"]'::jsonb,
   'Réseau SIBS / Multibanco, MB Way, Unicre (Reduniq) et prestataires courants. Liste de départ, à compléter avec les libellés des vrais relevés.'),
  ('portugal', 'social_bodies', '["seguranca social", "\\bfct\\b", "\\bfgct\\b", "caixa geral de aposentacoes"]'::jsonb,
   'Segurança Social, fonds de compensation du travail (FCT / FGCT), CGA. Liste de départ.'),
  ('portugal', 'tax_authorities', '["autoridade tributaria", "financas", "\\biva\\b", "\\birc\\b", "\\birs\\b", "pagamento ao estado"]'::jsonb,
   'Autoridade Tributária (Finanças) : IVA, IRC, IRS. Liste de départ.'),
  ('portugal', 'report_fx_pair', 'null'::jsonb,
   'Dossier en euros : pas de bascule de devise dans le rapport.'),

  ('france', 'card_acquirers', '["\\bcb\\b", "telecollecte", "edenred", "swile"]'::jsonb,
   'Remises CB (télécollecte) et titres-restaurant (Edenred, Swile).'),
  ('france', 'social_bodies', '["urssaf", "cotis", "securite sociale", "retraite", "prevoyance", "charges sociales"]'::jsonb,
   'URSSAF, caisses de retraite et de prévoyance.'),
  ('france', 'tax_authorities', '["impot", "\\btva\\b", "dgfip", "douane", "tresor public"]'::jsonb,
   'DGFiP (impôts, TVA), douane, Trésor public.'),
  ('france', 'report_fx_pair', 'null'::jsonb,
   'Dossier en euros : pas de bascule de devise dans le rapport.')
on conflict (country, key) do nothing;

comment on table public.country_params is
  'Paramètres par pays du moteur (P7 lot 4) : libellés des acquéreurs de cartes, organismes sociaux, administrations fiscales, paire de change du rapport. Lus avec repli sur le code.';
