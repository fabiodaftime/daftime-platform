// Connecteur ENABLE BANKING (open banking européen, DSP2) pour les banques du PORTUGAL — Millennium BCP, Caixa Geral de
// Depósitos, Santander, novobanco, BPI, Crédito Agrícola, Bankinter, ActivoBank, Revolut… — module PUR.
// Le client choisit sa banque, s'y connecte et autorise la lecture (180 jours au plus : c'est la règle européenne, il
// renouvelle ensuite). Une connexion par banque ; mouvements et soldes rangés comme ceux de Lean et Finverse.
//
// Doc lue le 22 déc. 2026 : https://api.enablebanking.com, jeton JWT signé par la clé privée de l'appli Daftime ;
// GET /aspsps (banques), POST /auth (page de la banque), POST /sessions (code → comptes), GET /accounts/{uid}/balances
// et /transactions. Montants positifs, sens donné par credit_debit_indicator. `identification_hash` : identifiant stable
// d'un compte d'une autorisation à l'autre (l'`uid`, lui, change à chaque autorisation). Il est tiré du NUMÉRO de compte :
// Revolut rend un compte par devise sous le même IBAN, donc avec la même empreinte. D'où la devise dans notre clé.

import type { AccBalance, AccTx } from "./accountingBank.ts";
import { localDay } from "./clientZone.ts";

export const ENABLEBANKING_SOURCE = "enablebanking_api";
export const ENABLEBANKING_API = "https://api.enablebanking.com";
export const ENABLEBANKING_COUNTRY = "PT";
export const CONSENT_DAYS = 180;

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") as Obj[] : []);
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const num = (v: unknown) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return isFinite(n) ? n : NaN; };
const r2 = (x: number) => Math.round(x * 100) / 100;

// ─────────────────────────────────────────────────────────────── clé de l'appli ──
/** Clé privée PEM → DER PKCS#8 (le seul format accepté par crypto.subtle). Accepte aussi l'ancien « RSA PRIVATE KEY »
 *  (PKCS#1) et une clé collée avec des « \n » écrits en toutes lettres. */
export function pkcs8Der(pem: string): Uint8Array {
  const text = pem.replace(/\\n/g, "\n"), m = /-----BEGIN (RSA )?PRIVATE KEY-----([\s\S]+?)-----END (?:RSA )?PRIVATE KEY-----/.exec(text);
  if (!m) throw new Error("clé privée illisible (format PEM attendu)");
  const der = Uint8Array.from(atob(m[2].replace(/[^A-Za-z0-9+/=]/g, "")), (c) => c.charCodeAt(0));
  if (!m[1]) return der;
  const len = (n: number) => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
  const seq = (t: number, ...b: number[][]) => { const n = b.reduce((s, x) => s + x.length, 0); return [t, ...len(n), ...b.flat()]; };
  const alg = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]; // rsaEncryption
  return Uint8Array.from(seq(0x30, [0x02, 0x01, 0x00], alg, seq(0x04, [...der])));
}
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
/** Jeton de l'appli Daftime, valable une heure. */
export async function appJwt(appId: string, pem: string, nowMs: number): Promise<string> {
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o))), iat = Math.floor(nowMs / 1000);
  const body = `${enc({ typ: "JWT", alg: "RS256", kid: appId })}.${enc({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + 3600 })}`;
  const key = await crypto.subtle.importKey("pkcs8", pkcs8Der(pem) as BufferSource, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  return `${body}.${b64url(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(body))))}`;
}

// ─────────────────────────────────────────────────────────────── banques et accord ──
export type EbBank = { name: string; days: number; beta: boolean };
/** Banques proposées : celles qui ouvrent les comptes PROFESSIONNELS. */
export function banks(list: unknown): EbBank[] {
  return arr(list).filter((a) => str(a.name) && (Array.isArray(a.psu_types) ? a.psu_types as unknown[] : ["business"]).includes("business"))
    .map((a) => ({ name: str(a.name), days: Math.min(CONSENT_DAYS, Math.floor((num(a.maximum_consent_validity) || CONSENT_DAYS * 86400) / 86400)), beta: a.beta === true }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt"));
}
/** Fin de l'accord demandé : le plus long que la banque accepte, moins une heure de marge. */
export const consentUntil = (now: Date, days: number) => new Date(now.getTime() + Math.max(1, Math.min(CONSENT_DAYS, days)) * 86400_000 - 3600_000).toISOString();

/** Refus de la banque ou d'Enable Banking qui demande au client de redonner son accord. */
const RECONNECT = /^(EXPIRED_SESSION|CLOSED_SESSION|REVOKED_SESSION|SESSION_DOES_NOT_EXIST)$/;
export const needsReconnect = (code: unknown) => RECONNECT.test(String(code ?? ""));
export const periodRefused = (code: unknown) => String(code ?? "") === "WRONG_TRANSACTIONS_PERIOD";

// ─────────────────────────────────────────────────────────────── comptes et mouvements ──
/** Nom court de la banque pour les libellés de comptes. */
export function bankName(name: string): string {
  const n = name.replace(/\s*\((?:pt|portugal)\)\s*/i, " ").replace(/\b(S\.?\s?A\.?|Sucursal em Portugal)$/i, "").replace(/\s+/g, " ").trim();
  if (/caixa geral/i.test(n)) return "Caixa Geral de Depósitos";
  if (/millennium|\bbcp\b/i.test(n)) return "Millennium BCP";
  if (/santander/i.test(n)) return "Santander";
  return n || "Banque";
}
/** hash : identifiant stable du compte (clé des mouvements), « empreinte:devise », puis « #2 » pour un deuxième compte de
 *  même IBAN et même devise ; uid : identifiant de l'autorisation en cours (appels). */
export type EbAccount = { uid: string; hash: string; label: string; currency: string; card: boolean };
/** Empreinte seule : le même numéro de compte, quelle que soit la devise. */
export const ibanHash = (hash: string) => hash.split(":")[0];
/** Clé sans le rang : comptes de même IBAN et même devise. */
export const twinKey = (hash: string) => hash.replace(/#\d+$/, "");
export function ebAccounts(session: Obj, bank: string): EbAccount[] {
  const seen = new Map<string, number>(), nth = (k: string) => { const n = (seen.get(k) ?? 0) + 1; seen.set(k, n); return n; };
  return arr(session.accounts).filter((a) => str(a.uid)).map((a) => {
    const id = obj(a.account_id), tail = (str(id.iban) || str(obj(id.other).identification)).replace(/[^0-9A-Za-z]/g, "").slice(-4) || str(a.uid).slice(0, 6);
    const type = str(a.cash_account_type).toUpperCase(), cur = str(a.currency).toUpperCase(), currency = /^[A-Z]{3}$/.test(cur) && cur !== "XXX" ? cur : "EUR"; // « XXX » : compte multidevise
    const kind = type === "CARD" ? "carte" : type === "LOAN" ? "prêt" : type === "SVGS" ? "épargne" : "";
    const hash = `${str(a.identification_hash) || str(a.uid)}:${currency}`, label = [bank, kind, currency, `···${tail}`].filter(Boolean).join(" ");
    const h = nth(`h ${hash}`), l = nth(`l ${label}`); // deux comptes ne partagent jamais ni leur clé ni leur libellé
    return { uid: str(a.uid), hash: h > 1 ? `${hash}#${h}` : hash, label: l > 1 ? `${label} (${l})` : label, currency, card: type === "CARD" };
  });
}

const balanceCurrency = (b: Obj) => str(obj(b.balance_amount).currency).toUpperCase();
/** Devises d'un compte multidevise dont le solde n'est pas celui du compte : elles ne sont pas additionnées, on le dit. */
export const otherCurrencies = (list: unknown, account: EbAccount) =>
  [...new Set(arr(list).filter((b) => num(obj(b.balance_amount).amount)).map(balanceCurrency).filter((c) => c && c !== account.currency))].sort();
/** Solde comptabilisé le plus sûr, dans la devise du compte : clôture, puis en cours de journée, puis disponible. */
const BALANCES = ["CLBD", "ITBD", "PRCD", "XPCD", "CLAV", "ITAV"];
export function ebBalance(list: unknown, account: EbAccount, today: string): (AccBalance & { date: string }) | null {
  const all = arr(list).filter((b) => isFinite(num(obj(b.balance_amount).amount)) && [account.currency, ""].includes(balanceCurrency(b)));
  const rank = (b: Obj) => { const i = BALANCES.indexOf(str(b.balance_type).toUpperCase()); return i < 0 ? 99 : i; };
  const best = [...all].sort((a, b) => rank(a) - rank(b))[0];
  if (!best) return null;
  const date = str(best.reference_date).slice(0, 10), m = obj(best.balance_amount);
  return { account: account.label, balance: r2(num(m.amount)), currency: str(m.currency).toUpperCase() || account.currency, date: /^\d{4}-\d{2}-\d{2}$/.test(date) && date <= today ? date : today };
}

/** Mouvements comptabilisés → mouvements signés. Un mouvement en attente change encore : il reviendra comptabilisé. */
export function ebTxRows(txs: Obj[], account: EbAccount, from: string, tz = "Europe/Lisbon"): AccTx[] {
  const out: AccTx[] = [];
  for (const t of txs) {
    const status = str(t.status).toUpperCase(), side = str(t.credit_debit_indicator).toUpperCase();
    if (status && status !== "BOOK") continue;
    const m = obj(t.transaction_amount), a = num(m.amount);
    if (!isFinite(a) || !a || (side !== "CRDT" && side !== "DBIT")) continue;
    const date = [t.booking_date, t.transaction_date, t.value_date].map((d) => localDay(d, tz)).find((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) ?? "";
    if (!date || date < from) continue;
    const who = str(obj(side === "CRDT" ? t.debtor : t.creditor).name);
    const info = (Array.isArray(t.remittance_information) ? t.remittance_information : [t.remittance_information]).map(str).filter(Boolean).join(" ");
    // Le nom du tiers est souvent déjà dans le libellé : on ne l'écrit pas deux fois.
    const label = (who && info.toUpperCase().includes(who.toUpperCase()) ? info : [who, info].filter(Boolean).join(" · ")) || "Mouvement bancaire";
    const amount = r2(side === "CRDT" ? Math.abs(a) : -Math.abs(a));
    const id = str(t.entry_reference) || `${date}|${amount}|${label.slice(0, 80)}`; // certaines banques ne numérotent pas leurs mouvements
    out.push({ account: account.label, date, amount, currency: str(m.currency).toUpperCase() || account.currency, label, key: `${ENABLEBANKING_SOURCE}|${account.hash}|${id}` });
  }
  return out;
}

/** Début de la période à remplacer : le premier mouvement rendu par la banque. Beaucoup de banques ne rendent plus que
 *  90 jours quelque temps après l'accord : ce qui a été lu avant reste. null : rien rendu, rien à remplacer. */
export const replaceFrom = (rows: AccTx[]): string | null => rows.reduce<string | null>((m, t) => (m === null || t.date < m ? t.date : m), null);
