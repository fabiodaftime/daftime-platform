// Calls clients (phase 57) : logique PURE, testée sans base ni IA.
//   - lire une transcription quelle que soit sa forme (texte, liste de répliques Plaud / Zapier) ;
//   - reconnaître le dossier d'un call d'après son titre (« 12-03 Flo Prime Circle ») ou le nom du prospect cal.com
//     (« Intro Call - Daftime Hong Kong (20min) between Fabio VIEIRA and Mohand Touazi ») ;
//   - ne rattacher un call au rendez-vous de la même heure que si l'intitulé ne nomme pas quelqu'un d'autre ;
//   - deviner le type de call ;
//   - écrire les retours du client actifs comme consignes pour la génération du rapport.

export type CallKind = "onboarding" | "mensuel" | "autre";
export type FeedbackCategory = "ajouter" | "retirer" | "modifier" | "presentation" | "analyse" | "donnee" | "correction" | "autre";
export const FEEDBACK_CATEGORIES: FeedbackCategory[] = ["ajouter", "retirer", "modifier", "presentation", "analyse", "donnee", "correction", "autre"];

/** Minuscules, sans accents ni ponctuation : la base des comparaisons de noms. */
export const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Mots qui ne désignent pas un client : formes juridiques, activités, vocabulaire des intitulés de rendez-vous.
const STOP = new Set([
  "group", "groupe", "holding", "limited", "ltd", "sarl", "sas", "sasu", "lda", "fzco", "fze", "llc", "inc", "co", "company", "the",
  "restaurant", "restaurants", "cafe", "bar", "bistrot", "brasserie", "hotel", "shop", "store", "boutique", "studio", "maison",
  "call", "intro", "introduction", "meeting", "reunion", "rendez", "vous", "rdv", "consultation", "client", "clients", "suivi",
  "mensuel", "mensuelle", "point", "dashboard", "rapport", "daftime", "advisory", "hong", "kong", "dubai", "paris", "lisbonne",
  "portugal", "emirats", "between", "and", "with", "avec", "entre", "pour", "demo", "test", "min", "minutes",
  "partners", "partner", "services", "service", "agency", "consulting", "real", "estate", "middle", "east", "international",
  "global", "fictif", "consolide", "presentation", "mensuelle", "catch",
]);

/** Mots qui identifient un nom (client, prospect) : 3 lettres et plus, hors mots génériques. */
export function nameTokens(name: string): string[] {
  return [...new Set(norm(name).split(" ").filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)))];
}

export interface NamedRow { id: string; name: string }

/** Dossier dont le nom apparaît dans le titre du call. Un seul gagnant franc, sinon aucun (le call part « à classer »
 *  avec les candidats). Un nom d'un seul mot doit être présent tel quel ; un nom de plusieurs mots, au moins à moitié,
 *  ou par son premier mot distinctif (« Dashboard Skalis Dubaï » pour « Skalis Middle East »). */
export function matchByTitle(title: string, rows: NamedRow[]): { id: string | null; candidates: string[] } {
  const words = new Set(norm(title).split(" "));
  const scored = rows.map((r) => {
    const toks = nameTokens(r.name);
    if (!toks.length) return { id: r.id, score: 0 };
    const hit = toks.filter((t) => words.has(t)).length;
    const ok = toks.length === 1 ? hit === 1 : hit >= Math.ceil(toks.length / 2) || (toks[0].length >= 4 && words.has(toks[0]));
    return { id: r.id, score: ok ? hit / toks.length + hit * 0.01 : 0 };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length) return { id: null, candidates: [] };
  const clear = scored.length === 1 || scored[0].score - scored[1].score >= 0.25;
  return { id: clear ? scored[0].id : null, candidates: scored.slice(0, 5).map((x) => x.id) };
}

/** Les personnes nommées dans un intitulé cal.com : « … between Fabio VIEIRA and Mohand Touazi ». */
export function peopleInTitle(title: string): string[] {
  const m = title.match(/\b(?:between|entre)\s+(.+?)\s+(?:and|et)\s+(.+?)\s*$/i);
  return m ? [m[1].trim(), m[2].trim()] : [];
}

// Les mots d'un nom de personne. Pas de liste de mots génériques ici (« Hong », « Kong » ou « Paris » sont aussi des
// noms de personnes) ; une initiale seule (« Adam D ») ne compte pas.
const personWords = (name: string) => [...new Set(norm(name).split(" ").filter((w) => w.length >= 2))];

/** Deux écritures du même nom : casse, accents et ordre prénom / nom indifférents (« Fabio VIEIRA », « Vieira Fabio »),
 *  prénom seul d'un côté et nom complet de l'autre (« Loïs », « Lois Martin »), espaces en plus ou en moins
 *  (« De Lépine », « Delepine »). Tous les mots de l'écriture la plus courte doivent se retrouver dans l'autre. */
export function samePerson(a: string, b: string): boolean {
  const wa = personWords(a), wb = personWords(b);
  if (!wa.length || !wb.length) return false;
  if (norm(a).replace(/ /g, "") === norm(b).replace(/ /g, "")) return true;
  const [short, long] = wa.length <= wb.length ? [wa, wb] : [wb, wa];
  return short.every((w) => long.includes(w));
}

/** Les interlocuteurs que l'intitulé nomme : la personne de « … between Fabio VIEIRA and Mohand Touazi » (cal.com) ou
 *  le nom entre parenthèses qui termine l'intitulé, « Intro Call - Daftime Group (Sabrina FILALI) » (prise de
 *  rendez-vous de Google Agenda). Une durée, « (20min) », n'est pas un nom. `team` : les noms du membre de l'équipe qui
 *  a fait le call, pour ne pas le prendre pour l'interlocuteur. Vide quand l'intitulé ne nomme personne. */
export function guestsInTitle(title: string, team: string[] = []): string[] {
  let named = peopleInTitle(title);
  if (!named.length) {
    const inside = title.match(/\(([^()]*)\)\s*$/)?.[1].replace(/\s+/g, " ").trim() ?? "";
    if (inside && !/\d/.test(inside)) named = [inside];
  }
  named = named.filter((p) => personWords(p).length > 0);
  // Un seul hôte par call : « between Fabio VIEIRA and Fabio » garde le second.
  const host = named.findIndex((p) => team.some((t) => samePerson(p, t)));
  return named.filter((_, i) => i !== host);
}

/** Parmi les prospects qui ont un rendez-vous à l'heure du call (`rows`), celui du call, ou aucun.
 *  L'horaire seul ne prouve rien : les calls se suivent dans l'agenda, et celui d'un autre démarre dans le créneau d'un
 *  prospect qui n'est pas venu. Quand l'intitulé nomme l'interlocuteur, l'horaire ne rattache donc que ce prospect-là ;
 *  s'il nomme quelqu'un d'autre, rien n'est rattaché (le call reste « à classer »).
 *  Quand l'intitulé ne nomme personne : le seul rendez-vous du créneau, ou celui dont le nom est dans l'intitulé.
 *  Un rendez-vous annulé ne compte pas : l'annulation garde l'heure sur le lead (`booking_status = "cancelled"`), mais
 *  le call qui démarre à cette heure-là est celui de quelqu'un d'autre. */
export function leadForSlot<T extends { name?: unknown; booking_status?: unknown }>(title: string, slot: T[], team: string[] = []): T | null {
  const rows = slot.filter((r) => r.booking_status !== "cancelled");
  if (!rows.length) return null;
  const guests = guestsInTitle(title, team);
  if (guests.length) {
    const same = rows.filter((r) => typeof r.name === "string" && guests.some((g) => samePerson(g, r.name as string)));
    return same.length === 1 ? same[0] : null;
  }
  const words = norm(title).split(" ");
  const named = rows.filter((r) => typeof r.name === "string" && nameTokens(r.name).some((w) => words.includes(w)));
  return rows.length === 1 ? rows[0] : named.length === 1 ? named[0] : null;
}

/** Type de call deviné : un intitulé de découverte, ou le tout premier call d'un dossier, est un onboarding ; un call
 *  d'un dossier qui a déjà un rapport publié est un call mensuel de rendu. L'équipe corrige au besoin. */
export function guessKind(title: string, opts: { priorCalls: number; hasPublished: boolean }): CallKind {
  const t = norm(title);
  // Le rendu mensuel d'abord : « Dashboard Skalis - Présentation mensuelle » n'est pas un premier call.
  if (/\b(mensuel|mensuelle|rendu|restitution|review|revue|bilan|point mensuel)\b/.test(t)) return "mensuel";
  if (/\b(intro|introduction|decouverte|onboarding|presentation|premier|consultation)\b/.test(t)) return "onboarding";
  if (opts.hasPublished) return "mensuel";
  if (opts.priorCalls === 0) return "onboarding";
  return "autre";
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Secondes depuis le début, à partir de « 12:34 », « 1:02:03 », d'un nombre de secondes ou de millisecondes. */
export function toSeconds(v: unknown): number | null {
  if (typeof v === "number" && isFinite(v) && v >= 0) return v > 36_000 ? Math.round(v / 1000) : Math.round(v);
  if (typeof v !== "string") return null;
  const p = v.trim().split(":").map(Number);
  if (!p.length || p.some((x) => !isFinite(x))) return null;
  return p.reduce((acc, x) => acc * 60 + x, 0);
}

/** Transcription en texte lisible « [mm:ss] Orateur : propos », quelle que soit la forme reçue. Une transcription
 *  déjà en texte est gardée telle quelle : on ne résume ni ne coupe rien. */
export function transcriptText(input: unknown): string {
  if (typeof input === "string") {
    const s = input.trim();
    if (s.startsWith("[") || s.startsWith("{")) { try { return transcriptText(JSON.parse(s)); } catch { /* texte qui commence par un crochet */ } }
    return s;
  }
  if (Array.isArray(input)) {
    return input.map((u) => {
      if (typeof u === "string") return u;
      if (!u || typeof u !== "object") return "";
      const o = u as Record<string, unknown>;
      const text = [o.content, o.text, o.sentence, o.transcript].find((x) => typeof x === "string") as string | undefined;
      if (!text) return "";
      const who = [o.speaker, o.speaker_name, o.name].find((x) => typeof x === "string" && x.trim()) as string | undefined;
      const at = toSeconds(o.start_time ?? o.start ?? o.startTime ?? o.timestamp);
      return `${at != null ? `[${clock(at)}] ` : ""}${who ? `${who} : ` : ""}${text.trim()}`;
    }).filter(Boolean).join("\n");
  }
  if (input && typeof input === "object") {
    const o = input as Record<string, unknown>;
    for (const k of ["transcript", "transcription", "utterances", "segments", "trans_result", "data", "content", "text"]) {
      if (o[k] != null) { const t = transcriptText(o[k]); if (t) return t; }
    }
  }
  return "";
}

/** Découpe un très long texte en morceaux d'au plus `max` caractères, sur des fins de ligne : chaque morceau est lu
 *  en entier par l'IA (rien n'est jeté). */
export function chunks(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max * 0.6) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  if (rest.trim()) out.push(rest);
  return out;
}

export interface FeedbackRow {
  id?: string; category: string; request: string; quote?: string | null; created_at?: string;
  call?: { started_at?: string | null; title?: string | null } | null;
}

const CAT_LABEL: Record<string, string> = {
  ajouter: "à ajouter", retirer: "à retirer", modifier: "à modifier", presentation: "présentation", analyse: "analyse attendue",
  donnee: "donnée à obtenir", correction: "chiffre contesté", autre: "autre",
};

/** Les retours actifs écrits pour la génération : du plus récent au plus ancien (le plus récent prime en cas de
 *  contradiction), avec les mots du client pour que l'IA comprenne l'intention et pas seulement la consigne. */
export function feedbackGuidance(rows: FeedbackRow[], max = 40): string {
  if (!rows.length) return "";
  const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }) : "");
  const lines = rows.slice(0, max).map((r) => {
    const when = day(r.call?.started_at ?? r.created_at);
    const q = r.quote ? ` — le client : « ${r.quote.replace(/\s+/g, " ").slice(0, 180)} »` : "";
    return `- [${CAT_LABEL[r.category] ?? r.category}] ${r.request.trim()}${when ? ` (call du ${when})` : ""}${q}`;
  });
  return [
    "RETOURS DU CLIENT RELEVÉS DANS SES CALLS (à appliquer à CHAQUE rapport ; du plus récent au plus ancien, le plus récent prime) :",
    ...lines,
    "Une « donnée à obtenir » absente des chiffres ne s'invente pas : le rapport le dit simplement. Un « chiffre contesté » se vérifie avant d'être commenté.",
  ].join("\n");
}

// ──────────────────────────────────────────────────────── notes Gemini (Google Meet) ──
// La plupart des calls sont transcrits par Gemini dans Google Meet. Gemini crée dans le Drive de l'organisateur un
// document « <réunion> - 2026/11/27 17:30 GMT+04:00 - Notes par Gemini » à deux onglets : les notes (résumé, décisions,
// étapes suivantes, détails) et la TRANSCRIPTION complète, réplique par réplique. C'est la transcription qu'on analyse.

// Fuseaux écrits en lettres par Google selon le réglage du compte (« 2026/11/18 14:31 CET »), en heures depuis UTC.
const ZONES: Record<string, number> = {
  GMT: 0, UTC: 0, WET: 0, WEST: 1, BST: 1, CET: 1, CEST: 2, EET: 2, EEST: 3, MSK: 3, GST: 4, PKT: 5, IST: 5.5,
  ICT: 7, WIB: 7, HKT: 8, SGT: 8, AWST: 8, CST: 8, JST: 9, KST: 9, AEST: 10, AEDT: 11,
};

/** Intitulé de la réunion et début du call, lus dans le nom du document Gemini :
 *  « <réunion> - 2026/11/27 17:30 GMT+04:00 - Notes par Gemini », ou « … - 2026/11/18 14:31 CET - Notes de Gemini ». */
export function parseGeminiTitle(name: string): { title: string; started_at: string | null } {
  const m = name.match(/^(.*?)\s*-\s*(\d{4})\/(\d{2})\/(\d{2})\s+(\d{1,2}):(\d{2})\s*([A-Z]{2,5})?\s*([+-]\d{1,2}(?::?\d{2})?)?\s*-\s*(?:Notes|Transcript|Transcription|Enregistrement|Recording)\b.*$/i);
  if (!m) return { title: name.replace(/\s*-\s*(?:Notes (?:par|by|de) Gemini|Transcript(?:ion)?)\s*$/i, "").trim(), started_at: null };
  const [, title, y, mo, d, h, mi, zone, tz] = m;
  let hours = zone ? ZONES[zone.toUpperCase()] ?? null : 0;
  const t = tz?.match(/^([+-])(\d{1,2})(?::?(\d{2}))?$/);
  if (t) hours = (hours ?? 0) + (t[1] === "-" ? -1 : 1) * (Number(t[2]) + Number(t[3] ?? 0) / 60);
  if (hours == null) return { title: title.trim(), started_at: null }; // fuseau inconnu : l'heure du document fera foi
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi)) - hours * 3_600_000;
  return { title: title.trim(), started_at: new Date(utc).toISOString() };
}

const NOTE_SECTIONS = /^\W*(r[ée]sum[ée]|summary|d[ée]cisions?|[ée]tapes suivantes|next steps|suggested next steps|d[ée]tails|details)\W*$/i;
const NO_CONTENT = /aucun (r[ée]sum[ée]|d[ée]tail)[^.]*n['’]a été généré|no (summary|details) (was|were) generated/i;
const FOOTER = /^\W*(nous vous conseillons d['’]examiner les notes|que pensez-vous de la qualité|cette transcription modifiable|you should review gemini|how is the quality|this editable transcript)/i;

/** Ce qu'on garde d'un document Gemini : la transcription complète (sinon les notes, quand la transcription n'était pas
 *  activée), le résumé de Gemini à titre indicatif, la durée et les e-mails des invités (pour reconnaître le dossier).
 *  `notes` et `transcript` sont les textes des deux onglets ; un texte unique est aussi accepté (coupé à « Transcription »). */
export function geminiParts(notesIn: string, transcriptIn = ""): {
  transcript: string; summary: string | null; duration_s: number | null; emails: string[]; notesOnly: boolean;
} {
  let notes = notesIn.replace(/\r/g, ""), tr = transcriptIn.replace(/\r/g, "").trim();
  if (!tr) {
    const cut = notes.search(/^\W*(transcription|transcript)\W*$/im);
    if (cut > 0) { tr = notes.slice(cut).trim(); notes = notes.slice(0, cut); }
  }
  const clean = (s: string) => s.split("\n").filter((l) => !FOOTER.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();

  // Résumé : la section « Résumé » des notes, si Gemini en a fait un.
  const lines = notes.split("\n");
  const start = lines.findIndex((l) => /^\W*(r[ée]sum[ée]|summary)\W*$/i.test(l));
  let summary: string | null = null;
  if (start >= 0) {
    const end = lines.findIndex((l, i) => i > start && NOTE_SECTIONS.test(l));
    summary = lines.slice(start + 1, end > 0 ? end : undefined).join("\n").replace(/\n{2,}/g, "\n").trim() || null;
    if (summary && NO_CONTENT.test(summary)) summary = null;
  }

  const dur = tr.match(/(?:transcription termin[ée]e apr[èe]s|transcription ended after)\s*(\d{1,2}:\d{2}(?::\d{2})?)/i);
  const emails = [...new Set((notes.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []).map((e) => e.toLowerCase()))]
    .filter((e) => !/@daftime\./.test(e));

  // Une transcription utile a au moins quelques répliques « Orateur: propos ».
  const transcript = clean(tr.replace(/^.*(?:transcription termin[ée]e apr[èe]s|transcription ended after).*$/gim, ""));
  const spoken = (transcript.match(/^[^\n:]{2,60}:\s+\S/gm) ?? []).length;
  if (spoken >= 3) return { transcript, summary: summary?.slice(0, 20_000) ?? null, duration_s: dur ? toSeconds(dur[1]) : null, emails, notesOnly: false };
  // Pas de transcription : les notes, si Gemini y a écrit quelque chose.
  const body = clean(notes);
  const empty = !summary && (NO_CONTENT.test(body) || body.length < 400);
  return { transcript: empty ? "" : body, summary: summary?.slice(0, 20_000) ?? null, duration_s: dur ? toSeconds(dur[1]) : null, emails, notesOnly: true };
}
