// Connecteur LEAN (banques des Émirats en open finance, cadre Al Tareq de la Banque centrale) — module PUR.
// Le client relie sa banque dans la fenêtre Lean (Link SDK) et valide dans l'appli de sa banque ; Lean lit alors
// les comptes de son côté et nous prévient (webhook entity.data.refresh.updated, statut FINISHED). On lit ensuite
// comptes, soldes et mouvements (API data v2, doc UAE du 9 oct. 2026), rangés comme ceux des logiciels comptables :
// src_bank_transactions (source « lean_api », montants signés) + solde de référence de chaque compte.
//
// Contrairement à Xero / QuickBooks / Zoho (écritures comptables), Lean donne le RELEVÉ de la banque, ligne par
// ligne : il est préféré aux MÊMES comptes lus dans un logiciel comptable, les autres banques restent (voir
// preferDirectBank dans registry.ts).

import type { AccBalance, AccTx } from "./accountingBank.ts";
import { localDay, monthStartLocal } from "./clientZone.ts";

export type LeanEnv = "production" | "sandbox";
export const LEAN_SOURCE = "lean_api";
export const LEAN_SDK_URL = "https://cdn.leantech.me/link/loader/prod/ae/latest/lean-link-loader.min.js";

export function leanHosts(env: LeanEnv, over: { api?: string; auth?: string } = {}) {
  return {
    api: over.api || (env === "sandbox" ? "https://sandbox.leantech.me" : "https://api2.leantech.me"),
    auth: over.auth || (env === "sandbox" ? "https://auth.sandbox.leantech.me" : "https://auth.leantech.me"),
  };
}

// Début de la lecture : premier jour du mois, 13 mois avant (Lean ne donne qu'un an d'historique en open finance).
export const leanSince = (now: Date, tz = "UTC") => monthStartLocal(now, tz, 13);

type Obj = Record<string, unknown>;
const num = (v: unknown): number => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, "")); return isFinite(n) ? n : NaN; };
const r2 = (x: number) => Math.round(x * 100) / 100;
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const obj = (v: unknown): Obj => (v && typeof v === "object" ? v as Obj : {});

// Nom lisible d'une banque à partir de son identifiant Lean quand le webhook n'a pas donné le nom (« ENBD_UAE » → « ENBD »).
export function bankName(name: unknown, identifier: unknown): string {
  const n = str(name); if (n) return n;
  const id = str(identifier).replace(/_(UAE|AE|OB|OF|RE)(?=_|$)/gi, "").replace(/_/g, " ").trim();
  return id || "Banque";
}

// Libellé STABLE d'un compte (clé des soldes de référence) : banque, devise et 4 derniers chiffres de l'IBAN.
export function accountLabel(acc: Obj, bank: string): string {
  const ids = Array.isArray(acc.account) ? acc.account as Obj[] : [];
  const iban = ids.find((a) => String(a.scheme_name).toUpperCase() === "IBAN") ?? ids[0];
  const digits = str(iban?.identification).replace(/\s/g, "");
  const tail = digits ? digits.slice(-4) : str(acc.account_id).slice(0, 6);
  const kind = ({ SAVINGS: "épargne", CALL: "dépôt", CREDIT: "carte", CHARGE_CARD: "carte", LOAN: "prêt", MORTGAGE: "prêt" } as Record<string, string>)[String(acc.account_sub_type ?? "").toUpperCase()];
  const cur = str(acc.currency).toUpperCase();
  return [bank, kind, cur, tail ? `···${tail}` : ""].filter(Boolean).join(" ");
}

// Comptes à lire : ouverts (ENABLED), pas les comptes supprimés, désactivés ou non pris en charge.
export const readableAccount = (acc: Obj) => !["DELETED", "DISABLED", "UNSUPPORTED"].includes(String(acc.status ?? "ENABLED").toUpperCase());

// Mouvements Lean → mouvements signés (+ entrée, − sortie). Seuls les mouvements comptabilisés (BOOKED) : un
// mouvement en attente change encore (montant, identifiant) et reviendra comptabilisé.
// Date : jour de comptabilisation de la banque ; un horodatage est ramené au jour LOCAL du dossier.
export function leanTxRows(txs: Obj[], account: string, accountId: string, tz = "UTC"): AccTx[] {
  const out: AccTx[] = [];
  for (const t of txs) {
    const st = String(t.status ?? "BOOKED").toUpperCase();
    if (st && st !== "BOOKED") continue;
    const amt = obj(t.amount); const a = Math.abs(num(amt.amount));
    if (!isFinite(a) || a === 0) continue;
    const sign = String(t.credit_debit_indicator ?? "").toUpperCase() === "DEBIT" ? -1 : 1;
    const date = localDay(t.booking_date_time, tz) || localDay(t.value_date_time, tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const info = str(t.transaction_information), merchant = str(obj(t.merchant_details).merchant_name);
    const other = sign < 0 ? str(obj(t.creditor_account).name) : str(obj(t.debtor_account).name);
    const label = [info, merchant && !info.toUpperCase().includes(merchant.toUpperCase()) ? merchant : "", other && !info.toUpperCase().includes(other.toUpperCase()) ? other : ""]
      .filter(Boolean).join(" · ") || str(t.transaction_reference) || "Mouvement bancaire";
    const id = str(t.transaction_id) || `${date}|${sign * a}|${str(t.transaction_reference)}|${t.index ?? ""}`;
    out.push({ account, date, amount: r2(sign * a), currency: str(amt.currency).toUpperCase() || null, label, key: `${LEAN_SOURCE}|${accountId}|${id}` });
  }
  return out;
}

// Solde de référence d'un compte : le solde comptabilisé le plus récent (en cours de journée, sinon de clôture),
// à défaut le disponible. DEBIT = solde négatif (découvert, carte).
const BALANCE_ORDER = ["INTERIM_BOOKED", "CLOSING_BOOKED", "INTERIM_CLEARED", "CLOSING_CLEARED", "INTERIM_AVAILABLE", "CLOSING_AVAILABLE", "EXPECTED", "OPENING_BOOKED", "OPENING_AVAILABLE"];
export function pickBalance(balances: Obj[], account: string): (AccBalance & { date: string | null }) | null {
  let best: Obj | null = null, rank = 99;
  for (const b of balances) {
    const r = BALANCE_ORDER.indexOf(String(b.type ?? "").toUpperCase());
    const k = r < 0 ? 50 : r;
    if (k < rank || (k === rank && str(b.date_time) > str(best?.date_time))) { best = b; rank = k; }
  }
  if (!best) return null;
  const amt = obj(best.amount); const a = num(amt.amount);
  if (!isFinite(a)) return null;
  const sign = String(best.credit_debit_indicator ?? "CREDIT").toUpperCase() === "DEBIT" ? -1 : 1;
  return { account, balance: r2(sign * Math.abs(a)), currency: str(amt.currency).toUpperCase() || null, date: str(best.date_time).slice(0, 10) || null };
}

// État d'une banque reliée d'après ses consentements : actif tant qu'un accord ACTIVE / AUTHORISED n'a pas expiré.
export function entityState(entity: Obj, now = new Date()): { status: "active" | "revoked"; expires: string | null } {
  const consents = Array.isArray(entity.consents) ? entity.consents as Obj[] : [];
  if (!consents.length) return { status: "active", expires: null };
  let expires: string | null = null, active = false;
  for (const c of consents) {
    if (String(c.consent_type ?? "ACCOUNT_ACCESS").toUpperCase() !== "ACCOUNT_ACCESS") continue;
    const s = String(c.standard_consent_status ?? c.consent_status ?? "").toUpperCase();
    const exp = str(c.expiration_date_time);
    const live = (s === "ACTIVE" || s === "AUTHORISED") && (!exp || new Date(exp).getTime() > now.getTime());
    if (live) { active = true; if (!expires || (exp && exp > expires)) expires = exp || expires; }
  }
  return { status: active ? "active" : "revoked", expires };
}

// Signature d'un avis Lean : en-tête « lean-signature: sha512=<hmac> », HMAC-SHA512 du corps BRUT avec le secret
// des webhooks (onglet Integration du tableau de bord Lean). Hexadécimal ou base64 acceptés ; comparaison à temps constant.
export async function verifyLeanSignature(rawBody: string, header: string | null, secret: string): Promise<boolean> {
  if (!header || !secret) return false;
  const given = header.trim().replace(/^sha512=/i, "");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-512" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  const b64 = btoa(String.fromCharCode(...mac));
  const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
  return same(given.toLowerCase(), hex) || same(given, b64);
}
