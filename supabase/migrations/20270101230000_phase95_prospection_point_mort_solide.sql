-- Phase 95 — Prospection : un point mort plus solide.
--
-- Rien ne change dans la structure : `hypotheses` et `adjusted` sont déjà du jsonb. Le calcul lit désormais,
-- quand la fiche les porte, le détail des autres charges fixes, les frais de carte, les places assises et la
-- rémunération du patron (supabase/functions/_shared/prospectAnalysis.ts). Une fiche qui n'a qu'un total
-- d'autres charges se calcule exactement comme avant.
--
-- Cette migration ne fait que remettre les commentaires des deux colonnes d'accord avec ce qu'elles contiennent.
-- Additive, sans effet sur les données ni sur les droits.

comment on column public.prospects.hypotheses is
  'Hypothèses de départ du calcul (ProspectHypotheses de _shared/prospectAnalysis.ts) : { currency, ticket, openDays, foodCostPct, staff, rent, otherFixed } obligatoires ; facultatifs : energy, admin, upkeep, marketing (détail des autres charges fixes, leur somme remplace otherFixed), paymentPct (frais de carte en % des ventes), seats (places assises), ownerPay (rémunération du patron par mois).';

comment on column public.prospects.adjusted is
  'Chiffres saisis par le patron sur sa page : { covers?, ticket?, rent?, staff?, seats?, otherFixed?, ownerPay? }. Un otherFixed saisi remplace le détail des autres charges.';
