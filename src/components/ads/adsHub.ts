// Ce qui distingue l'écran Publicités d'un hub à l'autre : le compte suivi, la table des leads et les mots affichés.
import { funnelOf, type AdLead, type Funnel } from '@/lib/adLeads';
import { hkFunnel, hkStageLabel, type HkFunnelLead } from '@/lib/hkLeads';
import { stageLabel } from '@/lib/leads';

export type AdsHub = {
  key: 'advisory' | 'hong-kong';
  group: string;                                  // sur-titre de la page
  intro: string;
  filter: string;                                 // filtre de campagnes proposé à la connexion
  leadsTable: string;
  leadColumns: string;
  leadsPath: string;
  proposed: string;                               // libellé de l'étape « offre »
  stageLabel: (s: string) => string;
  funnel: (leads: readonly AdLead[]) => Funnel;
};

const BASE_COLUMNS = 'id, created_at, name, email, company, stage, booking_uid, origin, utm';

export const ADVISORY_ADS: AdsHub = {
  key: 'advisory', group: 'Commercial', filter: 'dashboard', leadsTable: 'leads', leadColumns: BASE_COLUMNS, leadsPath: '/?view=commercial',
  intro: 'Ce que Meta dit des campagnes « dashboard » et les leads qu’elles ont amenés sur la plateforme.',
  proposed: 'Propositions', stageLabel, funnel: funnelOf,
};
export const HONG_KONG_ADS: AdsHub = {
  key: 'hong-kong', group: 'Marketing', filter: 'hong kong', leadsTable: 'hk_leads',
  leadColumns: `${BASE_COLUMNS}, booking_start, call_on, call_outcome, offer`, leadsPath: '/hub-hk/leads',
  intro: 'Ce que Meta dit des campagnes Hong Kong et les leads qu’elles ont amenés ici.',
  proposed: 'Offres posées', stageLabel: hkStageLabel, funnel: (leads) => hkFunnel(leads as unknown as HkFunnelLead[]),
};
