-- Phase 78 — Suivi des leads : une étape « Contacté, à relancer » entre le premier contact et le rendez-vous.
--
-- Jusqu'ici « nouveau » mélangeait le lead que personne n'a encore contacté et celui à qui un premier appel ou
-- message est déjà parti (décision de Fabio, 22 déc. 2026). La nouvelle valeur « contacte » sépare les deux :
--   nouveau  = premier contact à faire ;
--   contacte = contacté, à relancer.
-- Additif : aucune fiche n'est modifiée, seule la liste des valeurs admises s'allonge.

alter table public.leads
  drop constraint if exists leads_stage_check,
  add constraint leads_stage_check
    check (stage in ('nouveau', 'contacte', 'rdv_pris', 'rdv_fait', 'diagnostic', 'proposition', 'gagne', 'perdu'));
