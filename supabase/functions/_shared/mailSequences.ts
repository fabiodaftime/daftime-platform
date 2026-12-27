// SÉQUENCES DE MAILS ADVISORY (phase 73) : règles pures, sans Deno ni navigateur. Partagées par l'edge function
// mail-sequences (envoi) et par l'écran Commercial → Séquences (aperçu, qui entrerait), testées par vitest.
//
// Une séquence = quelques mails écrits une fois (mailSequenceContent.ts), espacés de quelques jours, envoyés à un
// lead qui a donné son accord. Les blocs du mail changent selon le pays et le secteur du lead. La séquence
// s'arrête dès que le lead prend rendez-vous, devient client, passe en perdu ou se désinscrit.
//
// Décisions de Fabio (20 déc. 2026) :
//   - toutes les séquences poussent le dashboard, et CHAQUE mail rappelle que le dashboard vient avec un directeur
//     financier, et que des missions de directeur financier sans dashboard existent (bloc OFFER_NOTE, posé ici
//     par le rendu : un mail ne peut pas l'oublier) ;
//   - une séquence validée une fois part ensuite seule ; un texte modifié doit être réapprouvé (contentHash) ;
//   - accord : le formulaire d'un e-book le recueille ; pour un rendez-vous, c'est l'échange qui a eu lieu qui
//     vaut accord (même règle que la newsletter du hub Portugal).
import { blockHtml, blockText, isCta, sequenceShell, type Block } from "./mailSequenceLayout.ts";
export type { Block } from "./mailSequenceLayout.ts";

export type Country = "ae" | "hk" | "pt" | "fr";
export type Sector = "restaurant" | "hotel" | "ecommerce";
export type SequenceKey = "ebook-10-chiffres" | "ebook-tresorerie" | "apres-rdv";
export const SEQUENCE_KEYS: SequenceKey[] = ["ebook-10-chiffres", "ebook-tresorerie", "apres-rdv"];

export const COUNTRY_LABEL: Record<Country, string> = { ae: "Émirats", hk: "Hong Kong", pt: "Portugal", fr: "France" };
export const SECTOR_LABEL: Record<Sector, string> = { restaurant: "Restauration", hotel: "Hôtellerie", ecommerce: "E-commerce" };
export const isCountry = (v: unknown): v is Country => v === "ae" || v === "hk" || v === "pt" || v === "fr";
export const isSector = (v: unknown): v is Sector => v === "restaurant" || v === "hotel" || v === "ecommerce";

/** Ce que le texte d'un mail connaît de son lecteur. `company` : le nom de son établissement, s'il est propre. */
export type Ctx = { prenom: string; country: Country | null; sector: Sector | null; company?: string | null };
// Un bloc du corps (mailSequenceLayout.ts) : paragraphe, liste, schéma, encadré, ou le bouton de rendez-vous (un
// seul par mail). Dans un texte : **gras** et [libellé](https://lien).
export type MailDef = {
  /** Jours après le mail précédent ; pour le premier, jours après l'événement d'entrée. */
  delayDays: number;
  subject: (c: Ctx) => string;
  preheader: (c: Ctx) => string;
  /** Grand titre du bandeau : la partie claire, puis la partie mise en avant. */
  title: (c: Ctx) => [string, string?];
  body: (c: Ctx) => Block[];
};
export type SequenceDef = {
  key: SequenceKey;
  name: string;
  /** Étiquette du bandeau, suivie du numéro du mail (« Les 10 chiffres · 1/5 »). */
  kicker: string;
  /** Qui entre, en une phrase (affichée dans l'écran). */
  entry: string;
  /** Pourquoi le lecteur reçoit ces mails (pied de mail). */
  why: string;
  mails: MailDef[];
};

/** Rappel présent dans CHAQUE mail (décision de Fabio du 20 déc. 2026). */
export const OFFER_NOTE =
  "Le dashboard Daftime ne vient jamais seul : un directeur financier le lit avec toi et te dit quoi décider. " +
  "Et si tu as besoin d’un directeur financier sans dashboard, ces missions existent aussi : réponds à ce mail, on en parle.";
export const SIGNATURE = ["Fabio Vieira", "Partner, Daftime Advisory"] as const;

// ── Montants d'exemple, dans la devise du pays (mêmes ordres de grandeur que les e-books) ─────────────────────
export type Money = { EUR: string; AED: string; HKD: string };
export const money = (c: Ctx, m: Money) => (c.country === "ae" ? m.AED : c.country === "hk" ? m.HKD : m.EUR);
/** Taux des landings e-book pour les exemples (1 € ≈ 4,2 AED ≈ 9 HKD) : un ordre de grandeur, pas un cours. */
const RATE = { EUR: 1, AED: 4.2, HKD: 9 } as const;
/**
 * Un montant d'un e-book (écrit en euros) dans la devise du lecteur. Sert aux calculs posés ligne à ligne, où
 * chaque ligne doit rester la somme des autres : la conversion est donc exacte, sans arrondi « commercial ».
 * `signed` écrit le signe devant (« + 6 000 € », « − 2 100 € »).
 */
export function amount(c: Ctx, eur: number, signed = false): string {
  const cur = c.country === "ae" ? "AED" : c.country === "hk" ? "HKD" : "EUR";
  const n = Math.round(Math.abs(eur) * RATE[cur]);
  const digits = String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const sign = signed ? (eur < 0 ? "− " : "+ ") : eur < 0 ? "− " : "";
  return `${sign}${digits} ${cur === "EUR" ? "€" : cur}`;
}
/** Choix d'un texte selon le pays, avec un texte par défaut. */
export const byCountry = (c: Ctx, v: Partial<Record<Country, string>> & { autre: string }) => (c.country && v[c.country]) || v.autre;
export const bySector = (c: Ctx, v: Partial<Record<Sector, string>> & { autre: string }) => (c.sector && v[c.sector]) || v.autre;

// ── Segment d'un lead ────────────────────────────────────────────────────────────────────────────────────────
export type LeadLite = {
  id: string; email: string | null; name: string | null; kind: string | null; city: string | null;
  source: string | null; origin: string | null; variant: string | null; stage: string;
  booking_start: string | null; booking_status: string | null; client_id: string | null;
  next_action_at: string | null; last_event_at: string;
};
export type DownloadLite = { ebook: string; country: string | null; created_at: string };

const plain = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const CITY_HINTS: [Country, RegExp][] = [
  ["ae", /emirat|dubai|dubay|abu ?dhabi|sharjah|\buae\b|\beau\b/],
  ["hk", /hong ?kong|\bhk\b|kowloon/],
  ["pt", /portugal|lisbo|porto|algarve|faro|cascais/],
  ["fr", /france|paris|lyon|marseille|bordeaux|nice|toulouse|nantes|lille/],
];

/** Pays du lead : celui dit dans le formulaire e-book, sinon la ville de la fiche, sinon le marché de la pub. */
export function countryOf(lead: Pick<LeadLite, "city" | "variant">, downloads: DownloadLite[] = []): Country | null {
  const said = [...downloads].sort((a, b) => b.created_at.localeCompare(a.created_at)).map((d) => d.country).find(isCountry);
  if (said) return said;
  const city = plain(lead.city);
  for (const [k, re] of CITY_HINTS) if (city && re.test(city)) return k;
  return isCountry(lead.variant) ? lead.variant : null;
}

/** Secteur du lead : le type d'établissement de la fiche, sinon la landing d'origine. */
export function sectorOf(lead: Pick<LeadLite, "kind" | "origin">): Sector | null {
  const kind = plain(lead.kind), origin = plain(lead.origin);
  if (/hotel|hostel|resort|riad|chambre/.test(kind)) return "hotel";
  if (/e-?commerce|boutique en ligne|shop/.test(kind) || /ecommerce/.test(origin)) return "ecommerce";
  if (/restau|bar|cafe|brasserie|traiteur|boulanger|dark kitchen|food/.test(kind) || /^(restauration|ebook-)/.test(origin)) return "restaurant";
  return null;
}

/** Langue du lead. Les séquences n'existent qu'en français : un lead anglophone n'y entre pas. */
export const langOf = (lead: Pick<LeadLite, "origin">): "fr" | "en" => (/-en$/.test(lead.origin ?? "") ? "en" : "fr");

// ── Entrée dans une séquence ─────────────────────────────────────────────────────────────────────────────────
const DAY = 86_400_000;
const OPEN_AFTER_RDV = ["rdv_fait", "diagnostic", "proposition"];
// Séquences e-book (règle de Fabio du 22 déc. 2026) : un lead y entre tant que son rendez-vous n'a pas eu lieu, et
// il y reste après un rendez-vous pris, puis fait. Elle ne s'arrête que quand l'échange va plus loin (deuxième
// rendez-vous, proposition : étapes « diagnostic » et « proposition »), quand il devient client ou qu'il est perdu.
const EBOOK_ENTRY_STAGES = ["nouveau", "contacte", "rdv_pris"];
const EBOOK_FURTHER_STAGES = ["diagnostic", "proposition"];
/** Étapes d'une fiche qui prouvent qu'un rendez-vous a été pris. */
export const BOOKED_STAGES = ["rdv_pris", "rdv_fait", "diagnostic", "proposition", "gagne"];
// Libellés de ces étapes tels que l'historique d'un lead les écrit (« Étape : A → B »), dans le suivi des leads
// (src/lib/leads.ts) comme dans la synchro du Sheet des e-books (ebookSheetSync.ts). Tenu d'accord par un test.
const BOOKED_MOVE = /→\s*(RDV pris|RDV fait|Diagnostic|Proposition|Gagné)/;
export type LeadEventLite = { kind: string; detail: string | null; created_at: string };
/**
 * Date à laquelle l'historique d'un lead prouve un rendez-vous : la première réservation reçue de cal.com, ou le
 * premier passage à l'étape « RDV pris » ou plus loin (posé par l'équipe, par le Sheet, par un paiement). null si
 * l'historique ne le dit pas. Sert à ne compter, dans les chiffres d'une séquence, que les rendez-vous pris après
 * un mail : un rendez-vous obtenu au téléphone avant le premier mail ne doit rien à la séquence.
 */
export function bookedSince(events: LeadEventLite[]): string | null {
  let first: string | null = null;
  for (const e of events) {
    const proves = e.kind === "rdv_pris" || e.kind === "rdv_deplace" || (e.kind === "etape" && BOOKED_MOVE.test(e.detail ?? ""));
    if (proves && (first === null || Date.parse(e.created_at) < Date.parse(first))) first = e.created_at;
  }
  return first;
}
/** Jours sans mouvement après un rendez-vous avant de relancer par mail. */
export const IDLE_DAYS_AFTER_RDV = 10;

export const hasUpcomingBooking = (l: Pick<LeadLite, "booking_start" | "booking_status">, now: Date) =>
  l.booking_status === "active" && !!l.booking_start && new Date(l.booking_start).getTime() >= now.getTime() - 3_600_000;

const frDate = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
export const ebookOf = (key: SequenceKey) => (key === "ebook-tresorerie" ? "tresorerie" : key === "ebook-10-chiffres" ? "10-chiffres" : null);

export type EntryState = {
  now: Date;
  optedOut: boolean;
  /** Séquences où le lead est déjà passé (en cours, finie ou arrêtée). */
  enrolledKeys: string[];
  hasActive: boolean;
};
export type Entry = { ok: true; consent: string; startAfter: Date } | { ok: false; why: string };

/** Le lead entre-t-il dans cette séquence maintenant ? `why` dit en clair ce qui l'en empêche. */
export function entryOf(key: SequenceKey, lead: LeadLite, downloads: DownloadLite[], s: EntryState): Entry {
  const no = (why: string): Entry => ({ ok: false, why });
  if (!lead.email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lead.email)) return no("pas d’e-mail");
  if (s.optedOut) return no("désinscrit");
  if (s.enrolledKeys.includes(key)) return no("déjà passé par cette séquence");
  if (s.hasActive) return no("déjà dans une autre séquence");
  if (lead.stage === "gagne") return no("déjà client");
  if (lead.stage === "perdu") return no("lead perdu");
  if (lead.client_id) return no("dossier ouvert : l’équipe s’en occupe");
  if (langOf(lead) !== "fr") return no("lead anglophone : pas de version anglaise");

  const ebook = ebookOf(key);
  if (ebook) {
    const mine = downloads.filter((d) => d.ebook === ebook).sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    if (!mine) return no("n’a pas téléchargé cet e-book");
    // Un rendez-vous pris (ou à venir) n'empêche pas d'entrer ; un rendez-vous déjà fait, si.
    if (!EBOOK_ENTRY_STAGES.includes(lead.stage)) return no("déjà en échange avec l’équipe");
    if (s.enrolledKeys.some((k) => ebookOf(k as SequenceKey))) return no("a déjà reçu la séquence de l’autre e-book");
    // Deux e-books téléchargés : c'est le premier qui décide de la séquence.
    const first = [...downloads].sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
    if (first && first.ebook !== ebook) return no("a d’abord téléchargé l’autre e-book");
    return { ok: true, consent: `Formulaire e-book du ${frDate(mine.created_at)}`, startAfter: new Date(mine.created_at) };
  }

  // Après un rendez-vous : l'échange a eu lieu, plus rien ne bouge et rien n'est prévu.
  if (hasUpcomingBooking(lead, s.now)) return no("rendez-vous à venir");
  if (!OPEN_AFTER_RDV.includes(lead.stage)) return no("pas de rendez-vous fait");
  const idleSince = new Date(lead.last_event_at);
  if (s.now.getTime() - idleSince.getTime() < IDLE_DAYS_AFTER_RDV * DAY) return no(`échange de moins de ${IDLE_DAYS_AFTER_RDV} jours`);
  if (lead.next_action_at && new Date(`${lead.next_action_at}T23:59:59Z`).getTime() >= s.now.getTime()) return no("prochaine action prévue par l’équipe");
  return { ok: true, consent: `Rendez-vous fait (dernier échange le ${frDate(lead.last_event_at)})`, startAfter: new Date(idleSince.getTime() + IDLE_DAYS_AFTER_RDV * DAY) };
}

/** Une séquence en cours doit-elle s'arrêter ? Rend la raison (clé de STOP_LABEL) ou null.
 *  Séquence e-book : un rendez-vous pris ou fait ne l'arrête pas, seule la suite de l'échange le fait (« suite »).
 *  Séquence « après rendez-vous » : elle s'arrête dès qu'un nouveau rendez-vous est pris. */
export function stopReasonOf(lead: LeadLite | null, now: Date, optedOut: boolean, key?: string | null): string | null {
  if (optedOut) return "desinscrit";
  if (!lead || !lead.email) return "manuel";
  if (lead.stage === "gagne") return "client";
  if (lead.stage === "perdu") return "perdu";
  if (key && ebookOf(key as SequenceKey)) {
    if (EBOOK_FURTHER_STAGES.includes(lead.stage)) return "suite";
  } else if (hasUpcomingBooking(lead, now)) return "rdv_pris";
  if (lead.client_id) return "dossier";
  return null;
}
export const STOP_LABEL: Record<string, string> = {
  rdv_pris: "Rendez-vous pris", suite: "Diagnostic ou proposition en cours", client: "Devenu client", perdu: "Lead perdu", dossier: "Dossier ouvert",
  desinscrit: "Désinscrit", adresse_invalide: "Adresse invalide", signalement: "Signalé comme indésirable",
  manuel: "Arrêtée par l’équipe", echec_envoi: "Envoi en échec",
};

// ── Calendrier d'envoi : en semaine, à 9 h, heure du pays du lead ───────────────────────────────────────────
export const SEND_HOUR = 9;
const TZ: Record<Country | "autre", string> = { ae: "Asia/Dubai", hk: "Asia/Hong_Kong", pt: "Europe/Lisbon", fr: "Europe/Paris", autre: "Europe/Paris" };

function localParts(d: Date, tz: string) {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" }).formatToParts(d)) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, weekday: p.weekday };
}
function zonedToUtc(y: number, m: number, d: number, h: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, h);
  const p = localParts(new Date(guess), tz);
  return new Date(guess - (Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - guess));
}

/** Premier créneau d'envoi à partir de `from` : un jour de semaine, à 9 h dans le fuseau du pays. */
export function nextWindow(from: Date, country: Country | null): Date {
  const tz = TZ[country ?? "autre"];
  const p = localParts(from, tz);
  for (let i = 0; i < 10; i++) {
    const slot = zonedToUtc(p.y, p.m, p.d + i, SEND_HOUR, tz);
    const wd = localParts(slot, tz).weekday;
    if (slot.getTime() >= from.getTime() && wd !== "Sat" && wd !== "Sun") return slot;
  }
  return new Date(from.getTime() + DAY);
}

/** Créneau d'envoi du jour (heure du pays) où tombe `from`, décalé de `days` jours de calendrier. */
function slotAfterDays(from: Date, days: number, country: Country | null): Date {
  const tz = TZ[country ?? "autre"];
  const p = localParts(from, tz);
  return zonedToUtc(p.y, p.m, p.d + days, SEND_HOUR, tz);
}

/**
 * Date du mail n° `step` (1 = premier). `after` : l'événement d'entrée pour le premier, l'envoi précédent sinon.
 * Premier mail : le délai court depuis l'événement d'entrée, à l'heure près. Mails suivants : il se compte en jours
 * de calendrier depuis le jour du mail précédent. Compté à l'heure près, il partait de l'heure réelle d'envoi (le
 * passage horaire, à 9 h 05) : le créneau de 9 h du bon jour était déjà passé de cinq minutes, et chaque mail
 * partait un jour ouvré trop tard.
 */
export function sendAtFor(def: SequenceDef, step: number, after: Date, country: Country | null, now = after): Date | null {
  const mail = def.mails[step - 1];
  if (!mail) return null;
  const due = step > 1 ? slotAfterDays(after, mail.delayDays, country) : new Date(after.getTime() + mail.delayDays * DAY);
  return nextWindow(new Date(Math.max(due.getTime(), now.getTime())), country);
}

// ── Liens ────────────────────────────────────────────────────────────────────────────────────────────────────
export const SITE = "https://www.daftime-advisory-platform.com";
/**
 * Lien du bouton : la landing du secteur, ouverte sur son calendrier intégré (jamais une page cal.com à part).
 * Les utm_* suivent jusqu'au rendez-vous (la landing les transmet à cal.com) : un rendez-vous pris depuis un mail
 * arrive dans le suivi des leads avec utm_campaign = seq-<séquence>.
 */
export function bookingUrl(key: SequenceKey, step: number, sector: Sector | null, site = SITE): string {
  const q = `utm_source=email&utm_medium=sequence&utm_campaign=seq-${key}&utm_content=mail-${step}`;
  return `${site}/${sector === "ecommerce" ? "consultation-ecommerce" : "restauration"}?${q}#reserver`;
}

// ── Rendu ────────────────────────────────────────────────────────────────────────────────────────────────────
/** Prénom propre pour la salutation (« karim BEN ALI » → « Karim ») ; vide si le nom n'en est pas un. */
export function firstNameOf(name: string | null | undefined): string {
  const w = (name ?? "").trim().split(/\s+/)[0] ?? "";
  if (!/^[\p{L}'’-]{2,30}$/u.test(w)) return "";
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/** Nom d'établissement utilisable dans un objet ou une phrase ; vide s'il est absent, trop long ou sans vraie valeur. */
export function companyOf(company: string | null | undefined): string {
  const c = (company ?? "").replace(/\s+/g, " ").trim();
  if (c.length < 2 || c.length > 32 || !/\p{L}{2}/u.test(c) || /[<>@{}[\]|\\]|https?:|www\./i.test(c)) return "";
  if (/^(n\/?a|none|aucun|aucune|non|test|x+|-+|\?+|restaurant|resto|mon restaurant|société|societe|entreprise|perso|particulier)$/i.test(c)) return "";
  return c;
}

/** Nom d'établissement d'exemple, pour l'aperçu de l'écran et le mail d'essai. */
export const SAMPLE_COMPANY = "Le Comptoir";

/** Objet d'un mail : la première proposition qui tient dans la longueur visible d'une boîte de réception. */
export const SUBJECT_MAX = 70;
export const fit = (...candidates: string[]) => candidates.find((x) => x.length <= SUBJECT_MAX) ?? candidates[candidates.length - 1];
/** « Karim, » en tête d'objet quand le prénom est connu ; la suite garde alors sa minuscule. */
export const named = (c: Ctx, rest: string) => (c.prenom ? `${c.prenom}, ${rest.charAt(0).toLowerCase()}${rest.slice(1)}` : rest);

export type Rendered = { subject: string; preheader: string; html: string; text: string };

/** Le mail n° `step` (1 = premier) tel qu'il part : objet, HTML à la charte, version texte. */
export function renderMail(def: SequenceDef, step: number, ctx: Ctx, links: { booking: string; unsubscribe: string }): Rendered {
  const mail = def.mails[step - 1];
  if (!mail) throw new Error(`Séquence ${def.key} : pas de mail n° ${step}`);
  const hello = ctx.prenom ? `Bonjour ${ctx.prenom},` : "Bonjour,";
  const blocks = mail.body(ctx);
  if (blocks.filter(isCta).length !== 1) throw new Error(`Séquence ${def.key}, mail ${step} : il faut un bouton, et un seul`);
  const preheader = mail.preheader(ctx), title = mail.title(ctx);
  const text: string[] = [hello, "", title.filter(Boolean).join(" "), ""];
  for (const b of blocks) text.push(...blockText(b, links.booking));
  text.push(...SIGNATURE, "", OFFER_NOTE, "", `${def.why} Ne plus recevoir ces mails : ${links.unsubscribe}`);
  const html = sequenceShell({
    preheader, kicker: `${def.kicker} · ${step}/${def.mails.length}`, title, hello,
    body: blocks.map((b) => blockHtml(b, links.booking)).join("\n"),
    offer: OFFER_NOTE, signature: SIGNATURE, why: def.why, unsubscribe: links.unsubscribe,
  });
  return { subject: mail.subject(ctx), preheader, html, text: text.join("\n") };
}

/** Segments possibles : chaque pays (ou aucun) × chaque secteur (ou aucun). */
export const ALL_SEGMENTS: { country: Country | null; sector: Sector | null }[] =
  ([null, "ae", "hk", "pt", "fr"] as const).flatMap((country) => ([null, "restaurant", "hotel", "ecommerce"] as const).map((sector) => ({ country, sector })));
/** Tous les lecteurs possibles d'un texte : chaque segment, avec ou sans prénom, avec ou sans nom d'établissement. */
export const ALL_READERS: Ctx[] = ALL_SEGMENTS.flatMap((seg) => [
  { prenom: "Prénom", company: "Établissement", ...seg },
  { prenom: "Prénom", company: null, ...seg },
  { prenom: "", company: null, ...seg },
]);

/**
 * Empreinte du texte d'une séquence : tous ses mails, rendus pour tous les segments. Le moindre mot changé (texte,
 * délai, rappel commun, signature) change l'empreinte, et la séquence doit être réapprouvée avant de repartir.
 */
export async function contentHash(def: SequenceDef): Promise<string> {
  const parts: string[] = [def.key, def.kicker, def.why];
  def.mails.forEach((m, i) => {
    parts.push(`#${i + 1}+${m.delayDays}j`);
    for (const ctx of ALL_READERS) {
      const r = renderMail(def, i + 1, ctx, { booking: bookingUrl(def.key, i + 1, ctx.sector), unsubscribe: "u" });
      parts.push(r.subject, r.preheader, r.text);
    }
  });
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("\u241E")));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Textes interdits dans un mail envoyé à un prospect : tiret cadratin (règle de Fabio) et vouvoiement. */
export function textProblems(def: SequenceDef): string[] {
  const out: string[] = [];
  def.mails.forEach((_, i) => {
    for (const ctx of ALL_READERS) {
      const r = renderMail(def, i + 1, ctx, { booking: "b", unsubscribe: "u" });
      const all = `${r.subject}\n${r.preheader}\n${r.text}`;
      const where = `${def.key} mail ${i + 1} (${ctx.country ?? "pays inconnu"}, ${ctx.sector ?? "secteur inconnu"})`;
      if (/[—–]/.test(all)) out.push(`${where} : tiret long`);
      if (/(?<!rendez-)\b(vous|votre|vos)\b/i.test(all)) out.push(`${where} : vouvoiement`);
      if (r.subject.length > SUBJECT_MAX) out.push(`${where} : objet de plus de ${SUBJECT_MAX} caractères`);
      if (/[!]{2,}|\b(GRATUIT|URGENT|OFFRE)\b/.test(r.subject)) out.push(`${where} : objet racoleur`);
    }
  });
  return [...new Set(out)];
}
