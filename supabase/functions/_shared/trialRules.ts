// Dossier essai d'un prospect (phase 58) : règles pures, sans accès à la base (testées dans __tests__/trialRules.test.ts).
// Ce que le prospect a dit de lui (établissement, type d'activité, ville) donne au dossier son nom, son secteur, son
// implantation et sa devise. Rien n'est inventé : sans indice sûr, le champ reste vide (devise, fuseau) ou garde sa
// valeur par défaut (implantation), et le directeur financier le règle dans le dossier (alerte dans le cockpit).

const fold = (s: string | null | undefined) =>
  (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Même règle que la création manuelle d'un dossier (AdminClients). */
export function slugify(s: string): string {
  return fold(s).replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

export type Place = { location: "dubai" | "france" | "portugal" | "hong_kong"; currency: string };

const PLACES: { re: RegExp; place: Place }[] = [
  { re: /hong ?kong|\bhk\b|kowloon|wan chai|tsim sha tsui|sheung wan|causeway bay/, place: { location: "hong_kong", currency: "HKD" } },
  { re: /duba|abu ?dhabi|sharjah|ajman|fujairah|ras al|emirat|\buae\b|\beau\b/, place: { location: "dubai", currency: "AED" } },
  { re: /portugal|lisbo|porto|faro|algarve|braga|coimbra|madeira|cascais/, place: { location: "portugal", currency: "EUR" } },
  { re: /france|paris|lyon|marseille|bordeaux|toulouse|lille|nantes|strasbourg|montpellier|rennes|cannes|\bnice\b/, place: { location: "france", currency: "EUR" } },
];

/** Implantation et devise d'après la ville donnée par le prospect ; null si la ville ne dit rien de sûr. */
export function placeFor(city: string | null | undefined): Place | null {
  const c = fold(city);
  if (!c.trim()) return null;
  return PLACES.find((p) => p.re.test(c))?.place ?? null;
}

const ACTIVITIES: { re: RegExp; slug: string }[] = [
  { re: /restau|\bbar\b|cafe|coffee|hotel|traiteur|boulang|patisser|brasserie|bistro|pizz|burger|snack|cuisine|food|hospitality|f&b/, slug: "restaurant" },
  { re: /marketplace|amazon/, slug: "ecommerce_marketplace" },
  { re: /e-?commerce|shopify|boutique en ligne|vente en ligne|online store/, slug: "ecommerce" },
  { re: /immobili|real estate/, slug: "immo_agence" },
  { re: /agence|media|marketing|communication/, slug: "agence_media" },
  { re: /saas|logiciel|software|\btech\b/, slug: "saas" },
  { re: /coach|formation|training/, slug: "coach" },
  { re: /holding|groupe/, slug: "holding" },
  { re: /startup|start-up/, slug: "startup" },
  { re: /conseil|consult|cabinet|services?\b/, slug: "services" },
];

/** Secteur (slug d'activity_types) d'après le type d'activité déclaré, puis la landing d'origine. */
export function activitySlugFor(kind: string | null | undefined, origin?: string | null): string | null {
  for (const text of [fold(kind), fold(origin)]) {
    const hit = ACTIVITIES.find((a) => a.re.test(text));
    if (hit) return hit.slug;
  }
  return null;
}

/** Mois du dashboard test : le dernier mois clos (le prospect envoie ce qu'il a, au plus tard le mois écoulé). */
export function trialPeriod(now = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

type LeadLike = { name?: string | null; company?: string | null; email?: string | null; alt_emails?: string[] | null };

/** Nom du dossier : l'établissement, sinon le nom du prospect, sinon le début de son e-mail. Première lettre en capitale. */
export function trialName(lead: LeadLike, establishment?: string | null): string {
  const raw = (lead.company || establishment || lead.name || (lead.email ?? "").split("@")[0] || "Prospect").trim().replace(/\s+/g, " ");
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

/** Toutes les adresses connues du prospect, en minuscules, sans doublon. */
export function leadEmails(lead: LeadLike): string[] {
  return [...new Set([lead.email, ...(lead.alt_emails ?? [])].filter(Boolean).map((e) => String(e).trim().toLowerCase()))];
}

/**
 * Nom de fichier sûr pour un chemin de stockage : pas de dossier caché dans le nom, et seulement les caractères que le
 * stockage Supabase accepte dans une clé (lettres et chiffres ASCII, espace et ! - . * ' ( ) & $ @ = ; : + ,).
 * Les accents sont retirés (« Relevé » → « Releve ») : une clé accentuée est refusée (« Invalid key ») et l'envoi échouait.
 * Le nom d'origine reste lisible ailleurs (files.original_name).
 */
export function safeFileName(name: string): string {
  const n = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    // eslint-disable-next-line no-control-regex -- caractères de contrôle retirés du nom de fichier
    .replace(/[\\/]+/g, "-").replace(/[\u0000-\u001f]/g, "")
    .replace(/[^\w!\-.*'() &$@=;:+,]/g, "-")
    .trim();
  return n.replace(/^\.+/, "") || "document";
}

/** Premier slug libre : base, base-2, base-3… */
export function freeSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const b = base || "prospect";
  if (!used.has(b)) return b;
  for (let i = 2; ; i++) if (!used.has(`${b}-${i}`)) return `${b}-${i}`;
}

// ─── Mois d'une pièce déposée par le lien du client (constat C11 de l'audit du 7 déc. 2026) ───────────────────────
// Le mois suit la pièce : le choix du client s'il en a fait un, sinon les dates du fichier (CSV, TXT : lues au dépôt),
// sinon le nom du fichier, sinon — rien ne le dit — le dernier mois clos, signalé « à vérifier » à l'équipe.
// Admis : du mois en cours à 36 mois en arrière (un nom ou une date hors de cette plage ne compte pas).

export type MonthSource = "choix" | "contenu" | "nom" | "défaut";
const pad2 = (n: number) => String(n).padStart(2, "0");
const ymKey = (y: number, m: number) => `${y}-${pad2(m)}-01`;
const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
export const monthLabelFr = (p: string) => `${MOIS_FR[Number(p.slice(5, 7)) - 1] ?? "?"} ${p.slice(0, 4)}`;

/** Mois admis pour une pièce (« YYYY-MM » ou « YYYY-MM-01 ») : du mois en cours à 36 mois en arrière. */
export function acceptedMonth(p: unknown, now = new Date()): string | null {
  if (typeof p !== "string" || !/^\d{4}-(0[1-9]|1[0-2])(-01)?$/.test(p.trim())) return null;
  const v = `${p.trim().slice(0, 7)}-01`;
  const max = ymKey(now.getUTCFullYear(), now.getUTCMonth() + 1);
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 36, 1));
  const min = ymKey(d.getUTCFullYear(), d.getUTCMonth() + 1);
  return v >= min && v <= max ? v : null;
}

// Noms de mois (français, anglais ; abrégés seulement suivis d'une année, pour ne pas lire « mar » dans un mot).
const MONTH_WORDS: [RegExp, number][] = [
  ["janvier|january|janv|jan", 1], ["fevrier|february|fevr|fev|feb", 2], ["mars|march|mar", 3], ["avril|april|avr|apr", 4],
  ["mai|may", 5], ["juin|june|jun", 6], ["juillet|july|juil|jul", 7], ["aout|august|aug", 8],
  ["septembre|september|sept|sep", 9], ["octobre|october|oct", 10], ["novembre|november|nov", 11], ["decembre|december|dec", 12],
].map(([w, m]) => [new RegExp(`(?<![a-z])(?:${w})(?![a-z])`, "g"), m as number]);
const FULL_NAMES = /(?<![a-z])(janvier|january|fevrier|february|mars|march|avril|april|mai|may|juin|june|juillet|july|aout|august|septembre|september|octobre|october|novembre|november|decembre|december)(?![a-z])/g;
const FULL_MONTH: Record<string, number> = { janvier: 1, january: 1, fevrier: 2, february: 2, mars: 3, march: 3, avril: 4, april: 4, mai: 5, may: 5, juin: 6, june: 6,
  juillet: 7, july: 7, aout: 8, august: 8, septembre: 9, september: 9, octobre: 10, october: 10, novembre: 11, november: 11, decembre: 12, december: 12 };

/** Mois que donne le nom d'un fichier (le plus récent s'il en donne plusieurs : export sur plusieurs mois) ; null sinon. */
export function nameMonth(name: string | null | undefined, now = new Date()): string | null {
  const n = fold(name).replace(/\.[a-z0-9]{2,5}$/, "");
  const found: string[] = [];
  const add = (y: number, m: number) => { const p = acceptedMonth(ymKey(y, m), now); if (p) found.push(p); };
  // 2026-10, 2026_10, 202610, 2026-10-15, 20261015
  for (const x of n.matchAll(/(?<!\d)(20\d{2})[-_. ]?(0[1-9]|1[0-2])(?:[-_. ]?(?:0[1-9]|[12]\d|3[01]))?(?!\d)/g)) add(Number(x[1]), Number(x[2]));
  // 10-2026, 10.2026, 15-10-2026, 15/10/2026 (jour d'abord)
  for (const x of n.matchAll(/(?<!\d)(0?[1-9]|1[0-2])[-_. ](20\d{2})(?!\d)/g)) add(Number(x[2]), Number(x[1]));
  // octobre 2026, oct-26, oct2026, 2026 octobre
  for (const [re, m] of MONTH_WORDS) {
    for (const x of n.matchAll(new RegExp(`${re.source}[-_. ']*(20\\d{2}|\\d{2})(?!\\d)`, "g"))) add(x[1].length === 2 ? 2000 + Number(x[1]) : Number(x[1]), m);
    for (const x of n.matchAll(new RegExp(`(?<!\\d)(20\\d{2})[-_. ]*${re.source}`, "g"))) add(Number(x[1]), m);
  }
  if (found.length) return found.sort().pop()!;
  // Mois en toutes lettres sans année (« Relevé octobre ») : le plus récent mois de ce nom, au plus le mois en cours.
  const bare = [...n.matchAll(FULL_NAMES)].map((x) => FULL_MONTH[x[1]]);
  if (!bare.length) return null;
  const m = Math.max(...bare), y = now.getUTCFullYear() - (m > now.getUTCMonth() + 1 ? 1 : 0);
  return acceptedMonth(ymKey(y, m), now);
}

/**
 * Mois que donnent les dates écrites dans un fichier texte (CSV, TXT) : celui qui en porte au moins 60 %, sinon le plus
 * récent (export sur plusieurs mois). Au moins 3 dates admises ; null sinon. Dates JJ/MM/AAAA par défaut (Europe,
 * Émirats, Hong Kong) ; MM/JJ/AAAA reconnu quand le jour dépasse 12.
 */
export function contentMonth(text: string | null | undefined, now = new Date()): string | null {
  const t = (text ?? "").slice(0, 2_000_000);
  const count = new Map<string, number>(); let total = 0;
  const add = (y: number, m: number) => { const p = acceptedMonth(ymKey(y, m), now); if (p) { count.set(p, (count.get(p) ?? 0) + 1); total++; } };
  for (const x of t.matchAll(/(?<!\d)(20\d{2})[-/.](0[1-9]|1[0-2])[-/.](0[1-9]|[12]\d|3[01])(?!\d)/g)) add(Number(x[1]), Number(x[2]));
  for (const x of t.matchAll(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2}|\d{2})(?![\d/.-]*\d)/g)) {
    const a = Number(x[1]), b = Number(x[2]), y = x[3].length === 2 ? 2000 + Number(x[3]) : Number(x[3]);
    const [d, m] = a > 12 ? [a, b] : b > 12 ? [b, a] : [a, b];
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) add(y, m);
  }
  if (total < 3) return null;
  const ranked = [...count.entries()].sort((p, q) => q[1] - p[1] || q[0].localeCompare(p[0]));
  return ranked[0][1] >= 0.6 * total ? ranked[0][0] : [...count.keys()].sort().pop()!;
}

/** Mois d'une pièce au dépôt (avant lecture du contenu) : choix du client, sinon nom du fichier, sinon dernier mois clos. */
export function pieceMonth(name: string | null | undefined, chosen: unknown, now = new Date()): { period: string; by: MonthSource } {
  const c = acceptedMonth(chosen, now);
  if (c) return { period: c, by: "choix" };
  const n = nameMonth(name, now);
  return n ? { period: n, by: "nom" } : { period: trialPeriod(now), by: "défaut" };
}
