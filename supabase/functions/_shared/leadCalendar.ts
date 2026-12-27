// Rendez-vous des leads d'après l'agenda de Clément (demande de Fabio, 27 déc. 2026).
//
// Pur TypeScript (ni Deno ni navigateur) : utilisé par l'edge function lead-calendar-sync, testé par vitest.
//
// La base, ce sont NOS LEADS, pas l'agenda : on cherche, pour chaque lead déjà connu, un événement à venir où il est
// invité (une de ses adresses e-mail). Un événement qui ne correspond à aucun lead est ignoré, sans être ni compté par
// son nom ni enregistré : l'agenda de Clément contient aussi des rendez-vous qui n'ont rien à voir (Advisory France…).
// Aucune fiche n'est jamais créée d'ici.
//
//   - événement à venir trouvé      → date du rendez-vous sur la fiche ; premier contact, relance ou perdu → « RDV pris » ;
//                                     une étape plus avancée ne recule jamais ;
//   - événement déplacé             → la date suit ;
//   - événement supprimé ou refusé  → rendez-vous annulé, « RDV pris » → « Contacté, à relancer » (comme cal.com).
// Un rendez-vous cal.com à venir garde la main : cal.com envoie lui-même ses reports et ses annulations (lead-intake).
// Un rendez-vous passé n'est jamais supposé tenu : c'est l'équipe qui dit « venu » ou « absent » sur la fiche.

export type CalendarEvent = { id: string; cancelled: boolean; start: string | null; link: string | null; guests: { email: string; declined: boolean }[] };
export type CalendarLead = {
  id: string; email: string | null; alt_emails: string[] | null; stage: string;
  booking_uid: string | null; booking_start: string | null; booking_status: string | null;
};
export type CalendarPatch = {
  id: string;
  /** État lu : la fiche n'est écrite que si elle n'a pas changé entre-temps. */
  seen: { stage: string; booking_uid: string | null };
  set: { stage?: string; booking_uid?: string; booking_title?: string; booking_start?: string; booking_status: 'active' | 'cancelled'; booking_url?: string | null };
  kind: 'rdv_pris' | 'rdv_deplace' | 'rdv_annule'; detail: string;
};
export type CalendarReport = { evenements: number; avec_un_lead: number; ajoutes: number; deplaces: number; annules: number };

const PREFIX = 'gcal:';
const TITLE = 'Rendez-vous avec Clément';
/** Adresses de l'équipe : présentes sur presque tous les événements, jamais un prospect. */
const INTERNAL = /@daftime\.[a-z.]+$/;
const lower = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

export function parseEvents(body: unknown): { ok: true; events: CalendarEvent[] } | { ok: false; error: string } {
  const b = body as { items?: unknown; nextPageToken?: unknown } | null;
  if (!b || !Array.isArray(b.items)) return { ok: false, error: 'réponse inattendue de l’agenda' };
  if (b.nextPageToken) return { ok: false, error: 'agenda lu en partie seulement' };
  const events: CalendarEvent[] = [];
  for (const raw of b.items as Record<string, unknown>[]) {
    const id = typeof raw?.id === 'string' ? raw.id : '';
    if (!id) continue;
    // `date` sans heure = journée entière : ce n'est pas un rendez-vous.
    const at = (raw.start as { dateTime?: unknown } | undefined)?.dateTime;
    const t = typeof at === 'string' ? Date.parse(at) : NaN;
    events.push({
      id, cancelled: raw.status === 'cancelled', start: Number.isNaN(t) ? null : new Date(t).toISOString(),
      link: typeof raw.hangoutLink === 'string' && /^https:\/\//.test(raw.hangoutLink) ? raw.hangoutLink.slice(0, 500) : null,
      guests: (Array.isArray(raw.attendees) ? raw.attendees : []).map((a: Record<string, unknown>) => ({ email: lower(a?.email), declined: a?.responseStatus === 'declined' })).filter((g) => g.email && !INTERNAL.test(g.email)),
    });
  }
  return { ok: true, events };
}

const when = (iso: string) =>
  `${new Intl.DateTimeFormat('fr-FR', { timeZone: 'Asia/Dubai', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))} (heure de Dubaï)`;
const same = (a: string | null, b: string | null) => !!a && !!b && Date.parse(a) === Date.parse(b);

export function planCalendar(leads: CalendarLead[], events: CalendarEvent[], now: Date): { patches: CalendarPatch[]; report: CalendarReport } {
  const patches: CalendarPatch[] = [];
  const matched = new Set<string>();
  const byId = new Map(events.map((e) => [e.id, e]));
  const upcoming = (iso: string | null) => !!iso && Date.parse(iso) > now.getTime();

  for (const lead of leads) {
    if (lead.stage === 'gagne') continue;                        // client signé : ses rendez-vous ne sont plus du suivi commercial
    const mine = new Set([lead.email, ...(lead.alt_emails ?? [])].map(lower).filter((m) => m && !INTERNAL.test(m)));
    const seen = { stage: lead.stage, booking_uid: lead.booking_uid };
    const ours = lead.booking_uid?.startsWith(PREFIX) ? lead.booking_uid.slice(PREFIX.length) : null;
    const active = lead.booking_status === 'active' && upcoming(lead.booking_start);

    const next = events
      .filter((e) => !e.cancelled && upcoming(e.start) && e.guests.some((g) => mine.has(g.email) && !g.declined))
      .sort((a, b) => a.start!.localeCompare(b.start!))[0];
    if (next) {
      matched.add(next.id);
      if (active && !ours) continue;                              // rendez-vous cal.com à venir : il garde la main
      if (ours === next.id && lead.booking_status === 'active' && same(lead.booking_start, next.start)) continue;   // déjà à jour
      const moved = ours === next.id && lead.booking_status === 'active';
      patches.push({
        id: lead.id, seen, kind: moved ? 'rdv_deplace' : 'rdv_pris',
        detail: `${moved ? `${TITLE} déplacé au` : `${TITLE}, le`} ${when(next.start!)}, d’après son agenda`,
        set: {
          booking_uid: PREFIX + next.id, booking_title: TITLE, booking_start: next.start!, booking_status: 'active', booking_url: next.link,
          ...(['nouveau', 'contacte', 'perdu'].includes(lead.stage) ? { stage: 'rdv_pris' } : {}),
        },
      });
      continue;
    }

    // Plus d'événement valable. Annulation seulement si l'agenda la dit : supprimé, ou refusé par le prospect. Un
    // événement simplement absent de la lecture ne prouve rien.
    if (!ours || !active) continue;
    const e = byId.get(ours);
    if (!e) continue;
    const declined = !e.cancelled && e.guests.some((g) => mine.has(g.email) && g.declined);
    if (!e.cancelled && !declined) continue;
    patches.push({
      id: lead.id, seen, kind: 'rdv_annule',
      detail: `Rendez-vous du ${when(lead.booking_start!)} ${declined ? 'refusé par le prospect' : 'supprimé'}, d’après l’agenda de Clément`,
      set: { booking_status: 'cancelled', ...(lead.stage === 'rdv_pris' ? { stage: 'contacte' } : {}) },
    });
  }
  const n = (k: CalendarPatch['kind']) => patches.filter((p) => p.kind === k).length;
  return { patches, report: { evenements: events.length, avec_un_lead: matched.size, ajoutes: n('rdv_pris'), deplaces: n('rdv_deplace'), annules: n('rdv_annule') } };
}
