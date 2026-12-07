// Dossier essai d'un prospect (phase 58) : règles pures, sans accès à la base (testées dans __tests__/trialRules.test.ts).
// Ce que le prospect a dit de lui (établissement, type d'activité, ville) donne au dossier son nom, son secteur, son
// implantation et sa devise. Rien n'est inventé : sans indice sûr, le champ garde sa valeur par défaut et le
// directeur financier le règle dans le dossier.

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
