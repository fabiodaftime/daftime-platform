// Hub commercial Hong Kong (phase 72) : types, étapes et règles du suivi des leads. Sans React ni Supabase, pour être
// testable seul. Les étapes sont les statuts du Google Sheet « Daftime HK - Suivi des leads », mot pour mot.

export type HkStage = 'rdv_a_venir' | 'no_show' | 'en_discussion' | 'offre_envoyee' | 'en_attente' | 'a_relancer' | 'gagne' | 'perdu';

export type HkLead = {
  id: string;
  created_at: string;
  last_event_at: string;
  name: string | null;
  company: string | null;
  email: string | null;
  alt_emails: string[] | null;
  phone: string | null;
  source: string | null;
  origin: string | null;
  variant: string | null;
  utm: Record<string, string> | null;
  stage: HkStage;
  booking_uid: string | null;
  booking_title: string | null;
  booking_start: string | null;
  booking_status: 'active' | 'cancelled' | null;
  booking_url: string | null;
  call_on: string | null;          // AAAA-MM-JJ
  call_outcome: 'held' | 'no_show' | null;
  situation: string | null;
  offer: string | null;
  amount_hkd: number | null;
  last_contact_on: string | null;  // AAAA-MM-JJ
  channel: string | null;
  next_action: string | null;
  next_action_at: string | null;   // AAAA-MM-JJ
  notes: string | null;
  lost_reason: string | null;
  won_at: string | null;
  lost_at: string | null;
};
export type HkEvent = { id: string; lead_id: string; created_at: string; kind: string; detail: string | null; author_id: string | null };
export type HkPatch = Partial<Omit<HkLead, 'id' | 'created_at' | 'won_at' | 'lost_at'>>;

export const HK_STAGES: { key: HkStage; label: string; hint: string }[] = [
  { key: 'rdv_a_venir', label: 'RDV à venir', hint: 'Un call est réservé' },
  { key: 'no_show', label: 'No-show', hint: 'Absent au call, à relancer avec le lien de réservation' },
  { key: 'en_discussion', label: 'En discussion', hint: 'Le call a eu lieu, l’échange continue' },
  { key: 'offre_envoyee', label: 'Offre envoyée', hint: 'Récap et devis partis' },
  { key: 'en_attente', label: 'En attente du prospect', hint: 'La balle est dans son camp' },
  { key: 'a_relancer', label: 'À relancer', hint: 'Sans réponse, il faut revenir vers lui' },
  { key: 'gagne', label: 'Gagné', hint: 'Client signé, la production prend la suite' },
  { key: 'perdu', label: 'Perdu', hint: 'Sans suite, motif obligatoire' },
];
export const HK_CLOSED: HkStage[] = ['gagne', 'perdu'];
export const hkStageLabel = (s: string) => HK_STAGES.find((x) => x.key === s)?.label ?? s;
export const HK_CHANNELS = ['WhatsApp', 'Mail', 'Téléphone', 'Visio'];
export const HK_ORIGIN: Record<string, string> = {
  'hong-kong': 'Landing Hong Kong', 'hong-kong-emirats': 'Landing Émirats', 'hong-kong-portugal': 'Landing Portugal',
};
export const hkTitle = (l: Pick<HkLead, 'name' | 'company' | 'email' | 'phone'>) => l.name || l.company || l.email || l.phone || 'Sans nom';
export const isOpen = (l: Pick<HkLead, 'stage'>) => !HK_CLOSED.includes(l.stage);

/** Jour civil de Dubaï (AAAA-MM-JJ) : celui de l'équipe, des rendez-vous du Sheet et du compte publicitaire. */
export const dayOf = (d: Date | string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(d));
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** Jour du call : celui du rendez-vous cal.com s'il y en a un, sinon la date notée. */
export const callDay = (l: Pick<HkLead, 'booking_start' | 'call_on'>) => (l.booking_start ? dayOf(l.booking_start) : l.call_on);

/** Le call est passé : une demi-heure après son début, ou le lendemain quand l'heure n'est pas connue. */
export function callIsPast(l: Pick<HkLead, 'booking_start' | 'call_on'>, now = new Date()): boolean {
  if (l.booking_start) return Date.parse(l.booking_start) + 30 * 60_000 <= now.getTime();
  return !!l.call_on && l.call_on < dayOf(now);
}
export const hasUpcomingCall = (l: HkLead, now = new Date()) =>
  isOpen(l) && l.booking_status !== 'cancelled' && !!callDay(l) && !callIsPast(l, now);

/** Call passé dont personne n'a dit s'il a eu lieu. */
export const needsOutcome = (l: HkLead, now = new Date()) =>
  l.stage === 'rdv_a_venir' && !l.call_outcome && l.booking_status !== 'cancelled' && callIsPast(l, now);

/** Relance prévue aujourd'hui ou en retard. */
export const isDue = (l: HkLead, now = new Date()) => isOpen(l) && !!l.next_action_at && l.next_action_at <= dayOf(now);
/** Rien de prévu : ni call à venir, ni call à trancher, ni date de relance. */
export const isIdle = (l: HkLead, now = new Date()) => isOpen(l) && !hasUpcomingCall(l, now) && !needsOutcome(l, now) && !l.next_action_at;

/** Ordre de travail : calls à trancher, relances dues (la plus ancienne d'abord), calls à venir, puis le plus récent. */
export function sortHk(leads: readonly HkLead[], now = new Date()): HkLead[] {
  const rank = (l: HkLead) => (needsOutcome(l, now) ? 0 : isDue(l, now) ? 1 : hasUpcomingCall(l, now) ? 2 : 3);
  const key = (l: HkLead, r: number) => (r === 1 ? l.next_action_at! : r < 3 ? l.booking_start ?? l.call_on ?? '' : '');
  return [...leads].sort((a, b) => {
    const ra = rank(a), rb = rank(b);
    return ra - rb || key(a, ra).localeCompare(key(b, rb)) || b.last_event_at.localeCompare(a.last_event_at);
  });
}

/** Changement d'étape : l'issue du call en découle quand elle n'était pas encore notée. */
export function stagePatch(l: Pick<HkLead, 'stage' | 'call_outcome' | 'booking_start' | 'call_on'>, stage: HkStage, lostReason?: string): HkPatch {
  const p: HkPatch = { stage };
  if (stage === 'no_show') p.call_outcome = 'no_show';
  else if (stage === 'en_discussion' && l.stage === 'rdv_a_venir') p.call_outcome = 'held';
  else if (stage === 'rdv_a_venir') p.call_outcome = null;
  p.lost_reason = stage === 'perdu' ? lostReason?.trim() || null : null;
  return p;
}

// --- Entonnoir et provenance ---------------------------------------------------------------------------------------
export type HkFunnelLead = Pick<HkLead, 'stage' | 'booking_uid' | 'booking_start' | 'call_on' | 'call_outcome' | 'offer'>;
export type HkFunnel = { leads: number; booked: number; met: number; absent: number; proposed: number; won: number; lost: number };
const AFTER_CALL: HkStage[] = ['en_discussion', 'offre_envoyee', 'gagne'];
/** Un lead perdu garde ce qu'il a atteint : l'issue du call et l'offre sont notées sur la fiche. */
export function hkFunnel(leads: readonly HkFunnelLead[]): HkFunnel {
  const f: HkFunnel = { leads: leads.length, booked: 0, met: 0, absent: 0, proposed: 0, won: 0, lost: 0 };
  for (const l of leads) {
    const won = l.stage === 'gagne';
    const proposed = won || l.stage === 'offre_envoyee' || !!l.offer?.trim();
    const met = proposed || l.call_outcome === 'held' || AFTER_CALL.includes(l.stage);
    const absent = !met && (l.call_outcome === 'no_show' || l.stage === 'no_show');
    if (met || absent || l.booking_uid || l.booking_start || l.call_on) f.booked += 1;
    if (met) f.met += 1;
    if (absent) f.absent += 1;
    if (proposed) f.proposed += 1;
    if (won) f.won += 1;
    if (l.stage === 'perdu') f.lost += 1;
  }
  return f;
}
export function groupFunnel(leads: readonly HkLead[], keyOf: (l: HkLead) => string): { key: string; funnel: HkFunnel }[] {
  const m = new Map<string, HkLead[]>();
  for (const l of leads) { const k = keyOf(l); m.set(k, [...(m.get(k) ?? []), l]); }
  return [...m.entries()].map(([key, ls]) => ({ key, funnel: hkFunnel(ls) })).sort((a, b) => b.funnel.leads - a.funnel.leads || a.key.localeCompare(b.key));
}
/** « Recommandation (Fanny, Dubaï) » et « Recommandation (Paul) » comptent ensemble : le détail reste sur la fiche. */
export const sourceKey = (l: Pick<HkLead, 'source'>) => l.source?.replace(/\s*\(.*$/, '').trim() || 'Non renseignée';
export const originKey = (l: Pick<HkLead, 'origin'>) => (l.origin ? HK_ORIGIN[l.origin] ?? l.origin : 'Landing non connue');
export const monthKey = (l: Pick<HkLead, 'created_at'>) => dayOf(l.created_at).slice(0, 7);
export const rate = (n: number, of: number) => (of > 0 ? n / of : null);

// --- Relance d'un no-show ------------------------------------------------------------------------------------------
export const HK_BOOKING_URL = 'https://www.daftime-advisory-platform.com/hong-kong';
/** Jamais « ce matin » ni « cet après-midi » : les fuseaux diffèrent. Brouillon, relu et envoyé par un humain. */
export function noShowMessage(l: Pick<HkLead, 'name' | 'booking_start' | 'call_on'>, now = new Date()): { subject: string; body: string } {
  const day = callDay(l), today = dayOf(now);
  const gap = day ? daysBetween(day, today) : null;
  const when = gap === 0 ? 'aujourd’hui' : gap === 1 ? 'hier' : day ? `le ${new Date(`${day}T12:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' })}` : '';
  const first = l.name?.trim().split(/\s+/)[0];
  return {
    subject: 'Notre call sur ta société à Hong Kong',
    body: `Bonjour${first ? ` ${first}` : ''},\n\nOn devait se parler${when ? ` ${when}` : ''} au sujet de ta société à Hong Kong, et on s'est manqués.\n\nSi le projet est toujours d'actualité, tu peux reprendre un créneau ici : ${HK_BOOKING_URL}\n\nÀ bientôt,`,
  };
}
