// Paramètres de campagne de la page transmis à cal.com (iframe ET repli plein onglet).
//
// Chaque utm_* présent dans l'adresse de la page part sous deux formes :
//   - utm_x=…            cal.com l'enregistre sur la réservation (détail du RDV), comme sur la LP consultation ;
//   - metadata[utm_x]=…  cal.com le recopie tel quel dans son webhook : c'est ce que lit le hub Daftime Portugal
//                        pour rattacher le rendez-vous à sa campagne (source « Meta Ads », analyse par campagne).
//
// Dans le gestionnaire de Meta, les « Paramètres d'URL » de chaque publicité doivent donc porter :
//   utm_source=meta&utm_medium=paid&utm_id={{campaign.id}}&utm_campaign={{campaign.name}}
//   &utm_term={{adset.name}}&utm_content={{ad.name}}
//
// Aucun événement Meta n'est touché ici : « Schedule » continue de partir de CalEmbed, sur la vraie confirmation.

export const FORWARDED_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id', 'utm_content', 'utm_term'] as const;

/** `search` : la partie « ?… » de l'adresse de la page (par défaut celle du navigateur). */
export function withCampaignParams(url: string, search?: string): string {
  try {
    const from = new URLSearchParams(search ?? window.location.search);
    const u = new URL(url);
    for (const k of FORWARDED_PARAMS) {
      const v = from.get(k)?.trim();
      if (!v) continue;
      const value = v.slice(0, 200);
      u.searchParams.set(k, value);
      u.searchParams.set(`metadata[${k}]`, value);
    }
    return u.toString();
  } catch {
    // Une adresse qui ne se lit pas ne doit jamais empêcher la prise de rendez-vous.
    return url;
  }
}
