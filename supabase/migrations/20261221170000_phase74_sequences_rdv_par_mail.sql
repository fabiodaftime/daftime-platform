-- Phase 74 : séquences de mails, le rendez-vous pris depuis le bouton d'un mail est noté sur ce mail.
--
-- Le bouton de chaque mail porte utm_campaign = seq-<séquence> et utm_content = mail-<numéro>. La landing les
-- transmet à cal.com, Make les passe à lead-intake avec la réservation. Jusqu'ici la fiche d'un lead déjà connu
-- gardait sa première origine (la pub) et celle du mail était perdue. lead-intake date désormais le mail concerné :
-- Commercial → Séquences peut dire quel mail amène des rendez-vous.
--
-- Additive : une colonne, vide pour tout ce qui existe. Les droits de lecture de la table (équipe) la couvrent.

alter table public.mail_sends add column if not exists booked_at timestamptz;

comment on column public.mail_sends.booked_at is
  'Rendez-vous pris depuis le bouton de ce mail : date de réception de la réservation par lead-intake (première réservation gardée).';
