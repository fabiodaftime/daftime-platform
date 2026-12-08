// Taux de change vers la devise de reporting du client.
// Source : BCE (eurofxref, base EUR — publie USD, GBP, CHF, HKD, SGD…) + parité USD/AED (le dirham est arrimé
// au dollar : 1 USD = 3,6725 AED).
// Taux d'un mois = dernier cours BCE publié au plus tard le 28 du mois (le jour même pour le mois en cours).
// Historique : fichier des 90 derniers jours si tous les mois demandés y tiennent, sinon l'historique complet de la
// BCE (depuis 1999) — chaque mois a SON taux, jamais celui d'un autre mois.
// Repli (BCE injoignable) : taux internes fournis (overrides) puis constantes de secours, avec source « repli »
// pour que l'appelant le signale ; les connecteurs n'enregistrent rien sur un taux de secours (voir monthFactors).
// Renvoie factor[CUR] = nombre d'unités de la devise de reporting pour 1 unité de CUR.
// Sans devise de reporting (dossier sans devise), rien n'est converti et rien n'est supposé : jamais l'euro par défaut
// (audit C21).
import { NO_CURRENCY_SYNC } from "./clientProfile.ts";

const PEG_USD_AED = 3.6725;
// Le dollar de Hong Kong est arrimé au dollar US dans une bande 7,75 – 7,85 : le milieu sert de repli
// (jamais de cours officiel : la BCE fait foi dès qu'elle répond).
export const PEG_USD_HKD = 7.8;
// Le riyal saoudien est arrimé au dollar US (1 USD = 3,75 SAR) ; la BCE ne le publie pas (caisses Foodics).
const PEG_USD_SAR = 3.75;
// 1 EUR = X (repli si BCE indispo). AED et HKD sont déduits de l'USD par leur parité.
const FALLBACK_EUR: Record<string, number> = { EUR: 1, USD: 1.08, GBP: 0.85 };
// Devises arrimées au dollar à parité FIXE : entre elles, la conversion ne dépend pas de la BCE.
const FIXED_USD = new Set(["USD", "AED", "SAR"]);

const ECB_90D = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml";
const ECB_ALL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml";
const DAY_MS = 86400000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type EurRates = Record<string, number>; // 1 EUR = x unités
export type MonthRates = { factor: Record<string, number>; source: string };

// Jours de cotation d'un fichier BCE entre `from` et `to` (inclus), du plus récent au plus ancien. Seuls ces jours
// sont détaillés : l'historique complet pèse plusieurs Mo.
export function parseEcbDays(xml: string, from: string, to: string): { d: string; rates: EurRates }[] {
  const out: { d: string; rates: EurRates }[] = [];
  for (const m of xml.matchAll(/<Cube time="(\d{4}-\d{2}-\d{2})">([\s\S]*?)<\/Cube>/g)) {
    if (m[1] > to || m[1] < from) continue;
    const rates: EurRates = { EUR: 1 };
    for (const r of m[2].matchAll(/currency="([A-Z]{3})"\s+rate="([0-9.]+)"/g)) rates[r[1]] = parseFloat(r[2]);
    if (Object.keys(rates).length > 1) out.push({ d: m[1], rates });
  }
  return out.sort((a, b) => (a.d < b.d ? 1 : -1));
}

// Fichiers BCE gardés le temps d'une instance (6 h au plus) : 13 mois d'une synchro = une seule lecture.
const files = new Map<string, { at: number; xml: Promise<string | null> }>();
function ecbFile(url: string): Promise<string | null> {
  const hit = files.get(url);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.xml;
  const xml = (async () => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(url === ECB_ALL ? 20000 : 8000) });
      return res.ok ? await res.text() : null;
    } catch { return null; }
  })();
  files.set(url, { at: Date.now(), xml });
  xml.then((x) => { if (!x) files.delete(url); }); // échec : on réessaiera au prochain appel
  return xml;
}
export function clearEcbCache() { files.clear(); }

// Cours BCE (1 EUR = x) du dernier jour de cotation au plus tard à chaque date demandée ; null si la BCE n'a pas
// répondu (ou ne couvre pas une des dates).
async function ecbRatesAt(dates: string[]): Promise<Record<string, EurRates> | null> {
  if (!dates.length) return {};
  const sorted = [...dates].sort();
  const from = isoDay(Date.parse(`${sorted[0]}T00:00:00Z`) - 10 * DAY_MS), to = sorted[sorted.length - 1];
  const recent = sorted[0] >= isoDay(Date.now() - 80 * DAY_MS);
  for (const url of recent ? [ECB_90D, ECB_ALL] : [ECB_ALL]) {
    const xml = await ecbFile(url);
    if (!xml) continue;
    const days = parseEcbDays(xml, from, to);
    const out: Record<string, EurRates> = {};
    for (const d of dates) { const day = days.find((x) => x.d <= d); if (day) out[d] = day.rates; }
    if (dates.every((d) => out[d])) return out;
  }
  return null;
}

// Date du cours retenu pour un mois : le 28 (cours de fin de mois, connu même en février), le jour même pour le mois
// en cours.
export function rateDate(period: string, today = isoDay(Date.now())): string {
  const d = `${period.slice(0, 8)}28`;
  return d > today ? today : d;
}

function toReporting(eurIn: EurRates, rep: string, overrides?: Record<string, number>): { factor: Record<string, number>; repKnown: boolean } {
  const eur = { ...eurIn };
  if (eur.AED == null && eur.USD != null) eur.AED = eur.USD * PEG_USD_AED; // AED via parité USD
  if (eur.HKD == null && eur.USD != null) eur.HKD = eur.USD * PEG_USD_HKD; // HKD via parité USD (repli)
  if (eur.SAR == null && eur.USD != null) eur.SAR = eur.USD * PEG_USD_SAR; // SAR via parité USD
  // Devise de reporting sans taux : on ne convertit RIEN (un facteur 1 par défaut traiterait la devise comme
  // de l'euro et fausserait tous les montants sans le dire). Les autres devises restent telles quelles, signalées.
  const repPerEur = eur[rep];
  const factor: Record<string, number> = {};
  if (typeof repPerEur === "number" && repPerEur > 0)
    for (const [cur, eurRate] of Object.entries(eur)) if (eurRate > 0) factor[cur] = (1 / eurRate) * repPerEur; // 1 cur -> EUR -> rep
  factor[rep] = 1;
  if (overrides) for (const [k, v] of Object.entries(overrides)) if (typeof v === "number" && isFinite(v) && v > 0) factor[k.toUpperCase()] = v;
  return { factor, repKnown: typeof repPerEur === "number" && repPerEur > 0 };
}

// Taux de plusieurs mois d'un coup (une seule lecture BCE) : période « AAAA-MM-01 » → { factor, source }.
export async function ratesForMonths(periods: string[], reporting: string, overrides?: Record<string, number>): Promise<Record<string, MonthRates>> {
  const rep = String(reporting ?? "").trim().toUpperCase();
  const today = isoDay(Date.now());
  const ps = [...new Set(periods.filter((p) => /^\d{4}-\d{2}/.test(p)))];
  if (!rep) return Object.fromEntries(ps.map((p) => [p, { factor: {}, source: "aucune devise du dossier" }]));
  const ecb = await ecbRatesAt([...new Set(ps.map((p) => rateDate(p, today)))]);
  const inter = overrides && Object.keys(overrides).length ? "+interne" : "";
  const out: Record<string, MonthRates> = {};
  for (const p of ps) {
    const eur = ecb?.[rateDate(p, today)] ?? null;
    const { factor, repKnown } = toReporting(eur ?? FALLBACK_EUR, rep, overrides);
    out[p] = { factor, source: `${!repKnown ? `aucun taux pour ${rep}` : eur ? "BCE" : "repli"}${inter}` };
  }
  return out;
}

export async function ratesToReporting(
  period: string,
  reporting: string,
  overrides?: Record<string, number>,
): Promise<{ factor: Record<string, number>; source: string }> {
  const key = /^\d{4}-\d{2}/.test(period) ? period : isoDay(Date.now());
  return (await ratesForMonths([key], reporting, overrides))[key];
}

// Facteur de conversion MOIS PAR MOIS d'une devise vers la devise de reporting, pour les connecteurs.
// `problem` (phrase prête à afficher) si un mois n'a pas de taux, ou si la BCE n'a pas répondu alors que la
// conversion en dépend (hors parités fixes USD / AED / SAR) : l'appelant n'enregistre alors rien.
export async function monthFactors(periods: string[], currency: string | null | undefined, reporting: string):
  Promise<{ factorOf: (period: string) => number; factors: Record<string, number>; problem: string | null }> {
  const cur = String(currency ?? "").toUpperCase(), rep = String(reporting ?? "").trim().toUpperCase();
  if (!rep) return { factors: {}, problem: NO_CURRENCY_SYNC, factorOf: () => { throw new Error(NO_CURRENCY_SYNC); } };
  if (!cur || cur === rep || !periods.length) return { factorOf: () => 1, factors: {}, problem: null };
  const rates = await ratesForMonths(periods, rep);
  const factors: Record<string, number> = {};
  const missing: string[] = [], fallback: string[] = [];
  for (const [p, r] of Object.entries(rates)) {
    const f = r.factor[cur];
    if (!f) missing.push(p);
    else if (!r.source.startsWith("BCE") && !(FIXED_USD.has(cur) && FIXED_USD.has(rep))) fallback.push(p);
    else factors[p] = Math.round(f * 1e8) / 1e8;
  }
  const problem = missing.length ? `Pas de taux de change ${cur} → ${rep} : chiffres non enregistrés.`
    : fallback.length ? `Taux de change ${cur} → ${rep} indisponibles (BCE injoignable) : chiffres non enregistrés, relance la synchro plus tard.`
    : null;
  return { factors, problem, factorOf: (p) => {
    const f = factors[p];
    if (!f) throw new Error(`Pas de taux de change ${cur} → ${rep} pour ${p.slice(0, 7)} : chiffres non enregistrés.`);
    return f;
  } };
}

// Convertit un montant d'une devise vers la devise de reporting via la table de facteurs.
export function convert(amount: number, currency: string | undefined, factor: Record<string, number>): number {
  const f = currency ? factor[currency.toUpperCase()] : undefined;
  return typeof f === "number" ? amount * f : amount; // devise inconnue → on laisse tel quel (signalé ailleurs)
}
