-- Phase 89 — Le point pubs part le samedi matin, plus le vendredi (demande de Fabio, 30 déc. 2026).
--
-- Même heure (8 h à Dubaï, rattrapage à 8 h 20 et 8 h 40), même contenu : les 7 derniers jours complets vont donc du
-- samedi au vendredi. Seule la tâche planifiée change, sous un nom qui ne dit plus le jour.

do $$
begin
  if exists (select 1 from cron.job where jobname = 'pubs-point-du-vendredi') then perform cron.unschedule('pubs-point-du-vendredi'); end if;
end $$;

-- 4 h UTC = 8 h à Dubaï, le samedi.
select cron.schedule('pubs-point-hebdo', '0,20,40 4 * * 6', $$select public.ads_report_tick()$$);
comment on table public.ads_report_settings is 'Point pubs de la semaine (samedi) : destinataire et interrupteur.';
comment on table public.ads_report_sends is 'Point pubs de la semaine (samedi) : un rang par envoi, envoyé ou en échec.';
