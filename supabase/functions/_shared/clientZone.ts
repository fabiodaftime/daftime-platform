// Fuseau horaire du DOSSIER — module PUR. Sert à ranger chaque mouvement bancaire, vente ou pièce dans le bon mois :
// l'heure locale du client, jamais l'heure UTC du serveur (un paiement à 2 h du matin le 1er, heure de Hong Kong,
// appartient au 1er, pas au dernier jour du mois précédent). Mêmes fenêtres de lecture (13 mois) pour tous les
// connecteurs, comptées en mois LOCAUX.
//
// Ordre de décision : la colonne clients.timezone si l'équipe l'a renseignée ; sinon le fuseau donné par la source
// elle-même (fuseau du restaurant dans la caisse) ; sinon celui du pays du dossier (clients.location) ; sinon celui
// de sa devise quand elle désigne un seul pays ; à défaut UTC.

const BY_LOCATION: Record<string, string> = {
  dubai: "Asia/Dubai", hong_kong: "Asia/Hong_Kong", france: "Europe/Paris", portugal: "Europe/Lisbon",
};
// Devises propres à un seul pays (l'euro et le dollar US ne disent rien du pays).
const BY_CURRENCY: Record<string, string> = { AED: "Asia/Dubai", HKD: "Asia/Hong_Kong", SAR: "Asia/Riyadh" };

export function validZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz.trim()) return false;
  try { new Intl.DateTimeFormat("en-CA", { timeZone: tz.trim() }); return true; } catch { return false; }
}

export type ZoneClient = { timezone?: string | null; location?: string | null; currency?: string | null } | null | undefined;

export function clientTimeZone(c: ZoneClient, sourceZone?: string | null): string {
  if (validZone(c?.timezone)) return c!.timezone!.trim();
  if (validZone(sourceZone)) return sourceZone!.trim();
  const byLoc = BY_LOCATION[String(c?.location ?? "").toLowerCase()];
  if (byLoc) return byLoc;
  return BY_CURRENCY[String(c?.currency ?? "").toUpperCase()] ?? "UTC";
}

// Date locale (AAAA-MM-JJ) d'un instant dans le fuseau donné.
export function localDate(instant: Date | number, tz: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(instant)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// Jour local d'une date donnée par une source : une date seule (« 2026-04-01 ») est gardée telle quelle (c'est déjà
// le jour de la banque) ; un instant (« 2026-04-01T03:52:34+0000 ») est ramené au jour local du dossier. Un minuit
// UTC exact (« 2026-04-01T00:00:00Z ») est une date seule écrite comme un instant : gardée telle quelle.
// "" si la valeur n'est pas une date.
export function localDay(v: unknown, tz: string): string {
  const s = typeof v === "string" ? v.trim() : "";
  const day = s.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const rest = s.slice(10);
  if (!rest || /^[T ]00:00(:00(\.0+)?)?(Z|[+-]00:?00)?$/i.test(rest)) return day;
  // « +0000 » (Airwallex) → « +00:00 » pour que la date soit lue partout.
  const ms = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return isNaN(ms) ? day : localDate(ms, tz);
}

// Premier jour du mois local, `back` mois avant le mois en cours (0 : mois en cours) — « AAAA-MM-01 ».
export function monthStartLocal(now: Date, tz: string, back = 0): string {
  const [y, m] = localDate(now, tz).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
}

// Jour local d'aujourd'hui.
export const todayLocal = (now: Date, tz: string) => localDate(now, tz);

// Veille d'une date « AAAA-MM-JJ » : pour interroger une source en UTC sans perdre les premières heures du jour local.
export const dayBefore = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
