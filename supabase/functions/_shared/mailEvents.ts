// SUIVI DES MAILS (phase 73) : lecture du journal d'événements de Brevo. Règles pures, sans Deno ni réseau : l'appel
// à Brevo est passé en paramètre, ce qui permet de les tester par vitest.
//
// Pourquoi ce fichier : le compte Brevo peut être partagé avec un autre produit (le hub Portugal envoie lui aussi
// des mails à l'unité). Le journal est celui du COMPTE : sans filtre, les événements des autres mails peuvent
// pousser les nôtres hors de la page lue, et une ouverture, un rejet ou un signalement serait perdu.
//
//   1. Lecture filtrée sur l'étiquette posée sur chaque mail de séquence (EVENTS_TAG), page après page.
//   2. Contrôle : tout mail parti récemment doit apparaître dans cette lecture (Brevo journalise chaque envoi).
//      S'il en manque, si Brevo refuse le filtre ou si la lecture est tronquée, le filtre n'est pas fiable.
//   3. Dans ce cas, lecture complète du journal du compte, page après page. Le rattachement se fait de toute façon
//      par identifiant de message : un mail d'un autre produit n'est jamais compté sur un lead.
//
// Le format du filtre : la doc Brevo dit « serialized and urlencoded array ». Envoyé en tableau JSON
// (tags=["sequence"]), il n'a jamais rien rendu en prod (constat du 27 déc. 2026). La trace du premier passage
// corrigé a montré comment Brevo range l'étiquette d'un mail : une chaîne, les étiquettes séparées par des virgules
// (« sequence,ebook-10-chiffres »). Le filtre est donc envoyé en clair (tags=sequence). Ce format-là n'a pas pu
// être essayé non plus avant d'être en prod : c'est le contrôle n° 2 qui garantit le résultat, pas le format. S'il
// ne rend toujours pas nos mails, la lecture complète prend le relais et la trace du passage le dit.
//
// Fenêtres (corrigées le 27 déc. 2026). Le contrôle n° 2 ne portait que sur les mails partis depuis moins de 36 h,
// et le journal n'était lu que sur 3 jours : passé 36 h sans nouvel envoi, la lecture filtrée (vide) était crue sur
// parole et plus rien n'était lu ; un clic, un rejet ou un signalement arrivé plus de 3 jours après le mail était
// perdu. Le journal est maintenant lu sur EVENTS_DAYS jours, et tout mail parti dans cette fenêtre doit y figurer.

export type BrevoEvent = { messageId?: unknown; event?: unknown; date?: unknown; [k: string]: unknown };
export type EventPage = { ok: boolean; status: number; events: BrevoEvent[] };
/** Appel à Brevo : une page du journal, à partir de `offset`, filtrée ou non sur l'étiquette des séquences. */
export type FetchPage = (offset: number, tagged: boolean) => Promise<EventPage>;

/** Étiquette posée sur chaque mail de séquence à l'envoi (pas sur les mails d'essai). */
export const EVENTS_TAG = "sequence";
/** Jours de journal lus à chaque passage (Brevo en accepte 90). Un mois : l'écart entre deux mails mensuels. */
export const EVENTS_DAYS = 30;
export const EVENTS_PAGE = 2500;
/** Plafonds de lecture par passage : 10 000 événements filtrés, 30 000 sans filtre. */
export const MAX_PAGES_TAGGED = 4;
export const MAX_PAGES_ALL = 12;
/** Fenêtre des mails partis qui doivent figurer au journal : assez vieux pour y être écrits, assez récents pour
 *  être dans les EVENTS_DAYS jours lus, quel que soit le fuseau de Brevo (« days » compte le jour en cours). */
export const EXPECTED_MIN_AGE_MS = 30 * 60_000;
export const EXPECTED_MAX_AGE_MS = (EVENTS_DAYS - 2) * 24 * 3_600_000;
/** Ancienneté au-delà de laquelle un mail n'est plus suivi : aucun événement plus vieux n'est lu. */
export const TRACKED_MAX_AGE_MS = (EVENTS_DAYS + 1) * 24 * 3_600_000;

export function eventsPath(offset: number, tagged: boolean): string {
  const q = new URLSearchParams({ days: String(EVENTS_DAYS), limit: String(EVENTS_PAGE), offset: String(offset), sort: "desc" });
  if (tagged) q.set("tags", EVENTS_TAG);
  return `/smtp/statistics/events?${q.toString()}`;
}

type Read = { events: BrevoEvent[]; pages: number; complete: boolean; error: string | null };

/** Lit le journal page après page. `complete` : la dernière page n'était pas pleine, donc tout a été lu. */
async function readPages(fetchPage: FetchPage, tagged: boolean, maxPages: number): Promise<Read> {
  const events: BrevoEvent[] = [];
  for (let pages = 0; pages < maxPages; pages++) {
    const p = await fetchPage(pages * EVENTS_PAGE, tagged);
    if (!p.ok) return { events, pages, complete: false, error: `Brevo ${p.status}` };
    events.push(...p.events);
    if (p.events.length < EVENTS_PAGE) return { events, pages: pages + 1, complete: true, error: null };
  }
  return { events, pages: maxPages, complete: false, error: null };
}

const idOf = (e: BrevoEvent) => String(e.messageId ?? "");
const missingFrom = (events: BrevoEvent[], expectedIds: string[]) => {
  const seen = new Set(events.map(idOf));
  return expectedIds.filter((id) => !seen.has(id));
};

export type Collected = {
  events: BrevoEvent[];
  /** `filtre` : lecture filtrée seule, jugée fiable. `complet` : tout le journal du compte a été lu. */
  mode: "filtre" | "complet";
  pages: number;
  /** Pourquoi le filtre n'a pas suffi (absent quand il a suffi). */
  filtre?: string;
  /** Le plafond de lecture a été atteint : des événements anciens ont pu ne pas être lus. */
  tronque: boolean;
  /** Mails partis récemment que le journal ne montre pas, même lu en entier. */
  introuvables: number;
  erreur?: string;
};

/**
 * Événements des mails de séquence, sur les derniers jours. `expectedIds` : identifiants des mails partis
 * récemment, qui doivent tous figurer au journal.
 */
export async function collectEvents(fetchPage: FetchPage, expectedIds: string[]): Promise<Collected> {
  const tagged = await readPages(fetchPage, true, MAX_PAGES_TAGGED);
  const missing = missingFrom(tagged.events, expectedIds);
  if (!tagged.error && tagged.complete && !missing.length) {
    return { events: tagged.events, mode: "filtre", pages: tagged.pages, tronque: false, introuvables: 0 };
  }
  const filtre = tagged.error ? `refusé par Brevo (${tagged.error})`
    : !tagged.complete ? "lecture filtrée incomplète"
    : `${missing.length} mail(s) parti(s) absent(s) de la lecture filtrée`;

  const all = await readPages(fetchPage, false, MAX_PAGES_ALL);
  // Les deux lectures se complètent : un même événement lu deux fois ne change rien (la première date est gardée).
  const events = [...all.events, ...tagged.events];
  return {
    events, mode: "complet", pages: tagged.pages + all.pages, filtre,
    tronque: !all.complete && !all.error,
    introuvables: missingFrom(events, expectedIds).length,
    ...(all.error ? { erreur: all.error } : {}),
  };
}

/**
 * Clic sur le lien de désinscription d'un de nos mails (…/desinscription?t=…). Brevo le journalise comme tout autre
 * clic, avec le lien dans `link` : il prouve que le mail a été ouvert, pas que le lead s'intéresse à l'offre. Sans
 * `link`, on ne peut pas trancher : le clic reste un clic.
 */
export function isUnsubscribeClick(e: BrevoEvent): boolean {
  return String(e.event ?? "") === "clicks" && /\/desinscription(?:[?#/]|$)/.test(String(e.link ?? ""));
}

/** Du plus ancien au plus récent (les lectures arrivent du plus récent au plus ancien, et peuvent se recouvrir). */
export function oldestFirst(events: BrevoEvent[]): BrevoEvent[] {
  const t = (e: BrevoEvent) => { const n = Date.parse(String(e.date ?? "")); return Number.isNaN(n) ? 0 : n; };
  return events.map((e, i) => ({ e, i })).sort((a, b) => t(a.e) - t(b.e) || b.i - a.i).map((x) => x.e);
}

/**
 * Ce que le journal lu dit de NOS mails, pour la trace du passage : combien d'événements de chaque type, et
 * l'étiquette telle que Brevo la rend. Sert à trancher sur pièces deux questions restées ouvertes : sous quelle
 * forme Brevo range l'étiquette (donc quel filtre lui passer), et si des ouvertures arrivent sous un type que le
 * suivi ne compte pas (« loadedByProxy » : ouverture par un relais, Apple Mail notamment).
 */
export function ownTrace(events: BrevoEvent[], isOurs: (messageId: string) => boolean): { types: Record<string, number>; etiquette?: string } {
  const types: Record<string, number> = {};
  const seen = new Set<string>();
  let etiquette: string | undefined;
  for (const e of events) {
    const id = idOf(e), kind = String(e.event ?? "");
    if (!id || !isOurs(id)) continue;
    // Les deux lectures se recouvrent : un même événement n'est compté qu'une fois.
    const k = `${id}|${kind}|${String(e.date ?? "")}`;
    if (seen.has(k)) continue;
    seen.add(k);
    types[kind] = (types[kind] ?? 0) + 1;
    if (etiquette === undefined && e.tag != null && e.tag !== "") etiquette = (typeof e.tag === "string" ? e.tag : JSON.stringify(e.tag)).slice(0, 120);
  }
  return { types, ...(etiquette !== undefined ? { etiquette } : {}) };
}
