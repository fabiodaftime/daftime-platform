-- Chantier P5 « Ce qui vient de l'IA est marqué et confirmé », lot 5 (audit de production du 7 déc. 2026, C18).
-- Le dictionnaire commun des contreparties (std_counterparties) s'applique à TOUS les dossiers. L'IA y ajoutait seule
-- des entrées (« universelles »), appliquées tout de suite partout, sans qu'un humain les ait vues.
-- Désormais une entrée a un statut :
--   proposee : ajoutée par l'IA, appliquée nulle part tant qu'un membre de l'équipe ne l'a pas validée ;
--   validee  : validée (ou ajoutée) par l'équipe, appliquée à tous les dossiers ;
--   refusee  : écartée par l'équipe, jamais reproposée.
-- Migration ADDITIVE : trois colonnes et une contrainte. Le défaut est « proposee » : rien ne devient commun sans un humain.

alter table public.std_counterparties add column if not exists status text not null default 'proposee';
alter table public.std_counterparties add column if not exists validated_by uuid;
alter table public.std_counterparties add column if not exists validated_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'std_counterparties_status_check') then
    alter table public.std_counterparties add constraint std_counterparties_status_check
      check (status in ('proposee', 'validee', 'refusee'));
  end if;
end $$;

-- Entrées déjà présentes : celles ajoutées par l'équipe restent appliquées ; celles de l'IA redeviennent des
-- propositions (une seule au 8 déc. 2026 : « xero », ajoutée depuis Client Demo, qui garde sa propre règle).
update public.std_counterparties
   set status = 'validee', validated_at = coalesce(validated_at, updated_at)
 where source = 'staff' and status = 'proposee';
