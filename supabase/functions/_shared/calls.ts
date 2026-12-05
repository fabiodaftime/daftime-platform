// Calls clients (phase 57) : logique PURE, testée sans base ni IA.
//   - lire une transcription quelle que soit sa forme (texte, liste de répliques Plaud / Zapier) ;
//   - reconnaître le dossier d'un call d'après son titre (« 12-03 Flo Prime Circle ») ou le nom du prospect cal.com
//     (« Intro Call - Daftime Hong Kong (20min) between Fabio VIEIRA and Mohand Touazi ») ;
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
]);

/** Mots qui identifient un nom (client, prospect) : 3 lettres et plus, hors mots génériques. */
export function nameTokens(name: string): string[] {
  return [...new Set(norm(name).split(" ").filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w)))];
}

export interface NamedRow { id: string; name: string }

/** Dossier dont le nom apparaît dans le titre du call. Un seul gagnant franc, sinon aucun (le call part « à classer »
 *  avec les candidats). Un nom d'un seul mot doit être présent tel quel ; un nom de plusieurs mots, au moins à moitié. */
export function matchByTitle(title: string, rows: NamedRow[]): { id: string | null; candidates: string[] } {
  const words = new Set(norm(title).split(" "));
  const scored = rows.map((r) => {
    const toks = nameTokens(r.name);
    if (!toks.length) return { id: r.id, score: 0 };
    const hit = toks.filter((t) => words.has(t)).length;
    const ok = toks.length === 1 ? hit === 1 : hit >= Math.ceil(toks.length / 2);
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

/** Type de call deviné : un intitulé de découverte, ou le tout premier call d'un dossier, est un onboarding ; un call
 *  d'un dossier qui a déjà un rapport publié est un call mensuel de rendu. L'équipe corrige au besoin. */
export function guessKind(title: string, opts: { priorCalls: number; hasPublished: boolean }): CallKind {
  const t = norm(title);
  if (/\b(intro|introduction|decouverte|onboarding|presentation|premier|consultation)\b/.test(t)) return "onboarding";
  if (/\b(mensuel|mensuelle|rendu|restitution|review|revue|bilan|point mensuel)\b/.test(t)) return "mensuel";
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
