-- Phase 82 : séquences de mails, les ouvertures par relais sont datées à part.
-- (Appliquée en prod le 27 déc. 2026 sous le nom « phase81_sequences_ouvertures_relais » : la phase 81 a été prise
-- le même jour par la relance à 72 h, ce fichier a été renuméroté ensuite. Le contenu est le même.)
--
-- Brevo rapporte deux sortes d'ouverture : « opened » (l'image de suivi a été chargée par la messagerie du lead)
-- et « loadedByProxy » (elle a été chargée par un relais, Apple Mail surtout, qui charge souvent les mails tout
-- seul, que la personne les lise ou non). Le suivi ne gardait que la première : au 27 déc. 2026, Brevo avait 3
-- ouvertures par relais sur nos 14 mails, et l'écran n'en montrait aucune.
--
-- Elles sont datées dans leur propre colonne, pour être affichées à part des ouvertures classiques et jamais
-- additionnées sans le dire. Additive : une colonne, vide pour tout ce qui existe ; le moteur la remplit au
-- passage suivant, sur les 30 jours de journal qu'il relit. Les droits de lecture de la table (équipe) la couvrent.

alter table public.mail_sends add column if not exists proxy_opened_at timestamptz;

comment on column public.mail_sends.proxy_opened_at is
  'Première ouverture par relais (événement Brevo loadedByProxy, Apple Mail surtout) : signal faible, compté à part de opened_at.';
