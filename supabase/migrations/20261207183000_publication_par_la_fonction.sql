-- Publier ou retirer un rapport passe obligatoirement par set_dashboard_status (audit de production du 7 déc. 2026, P3).
-- Une écriture directe du statut vers ou depuis « publie » (écran, fonction, script) est refusée : la fonction serveur
-- est la seule à garantir le retrait de l'ancienne version et l'historique. Les autres changements de statut
-- (brouillon, revue, validé, supervision) restent libres. Additif : une fonction et un déclencheur.
-- À appliquer APRÈS la mise en ligne du cockpit qui appelle set_dashboard_status (sinon l'ancien écran ne publie plus).

create or replace function public.dashboards_guard_publication()
returns trigger language plpgsql set search_path = public as $$
begin
  if (old.status = 'publie') is distinct from (new.status = 'publie')
     and coalesce(current_setting('daftime.dashboard_status_fn', true), '') <> 'on' then
    raise exception 'Publier ou retirer un rapport passe par la fonction set_dashboard_status (une seule version publiée par mois, historique tenu).'
      using errcode = '42501';
  end if;
  return new;
end $$;

create or replace trigger dashboards_guard_publication before update of status on public.dashboards
  for each row execute function public.dashboards_guard_publication();
