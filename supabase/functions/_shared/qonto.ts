// Connecteur QONTO (compte professionnel européen, ouvert aux sociétés portugaises depuis 2024) — module PUR.
// Le client copie l'identifiant et la clé secrète de son compte (Intégrations et partenariats → Clé API) et les colle
// dans la plateforme ; ils sont rangés dans Supabase Vault. Lecture seule : aucun appel d'écriture n'existe ici.
// Doc de l'API v2 lue le 22 déc. 2026 : GET /v2/organization (comptes et soldes), GET /v2/transactions (100 par page,
// 10 000 lignes au plus par requête). Montants toujours positifs, sens donné par `side`.

import type { AccBalance, AccTx } from "./accountingBank.ts";
import { localDay } from "./clientZone.ts";

export const QONTO_SOURCE = "qonto_api";
export const QONTO_API = "https://thirdparty.qonto.com";
export const QONTO_PAGE = 100;
export const QONTO_MAX_PAGES = 100; // page × 100 ≤ 10 000

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const num = (v: unknown) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "")); return isFinite(n) ? n : NaN; };
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Identifiant + clé secrète collés → secret à ranger. Accepte « identifiant:clé » collé d'un bloc dans un des champs. */
export type QontoKey = { login: string; secret: string };
export function cleanQontoKey(login: unknown, secret: unknown): QontoKey | null {
  const c = (v: unknown) => String(v ?? "").trim().replace(/^["'«\s]+|["'»\s]+$/g, "");
  let l = c(login), s = c(secret);
  const joined = [s, l].find((x) => /^[^:\s]+:[^:\s]+$/.test(x));
  if (joined) [l, s] = joined.split(":");
  return /^[A-Za-z0-9._-]{3,120}$/.test(l) && /^[A-Za-z0-9_-]{16,200}$/.test(s) ? { login: l, secret: s } : null;
}
export function parseQontoKey(raw: unknown): QontoKey | null {
  try { const o = JSON.parse(String(raw)) as Obj; return cleanQontoKey(o.login, o.secret); } catch { return null; }
}

export type QontoAccount = { id: string; label: string; currency: string; balance: number | null; open: boolean };
/** Comptes Qonto de l'organisation. Les comptes d'autres banques affichés dans Qonto (« externes ») ne sont pas lus. */
export function qontoAccounts(org: Obj): QontoAccount[] {
  const list = Array.isArray(org.bank_accounts) ? org.bank_accounts as Obj[] : [];
  return list.filter((a) => a && a.is_external_account !== true && str(a.id)).map((a) => {
    // L'IBAN peut être masqué : ses 4 derniers chiffres s'ils sont lisibles, sinon le début de l'identifiant du compte.
    const tail = /(\d{4})$/.exec(str(a.iban).replace(/\s/g, ""))?.[1] ?? str(a.id).slice(0, 6), currency = str(a.currency).toUpperCase() || "EUR";
    const b = num(a.balance), cents = num(a.balance_cents);
    return { id: str(a.id), label: `Qonto ${currency} ···${tail}`, currency, balance: isFinite(b) ? r2(b) : isFinite(cents) ? r2(cents / 100) : null, open: str(a.status).toLowerCase() !== "closed" };
  });
}

/** Mouvements réglés → mouvements signés (+ entrée, − sortie), datés du jour local de règlement. */
export function qontoTxRows(txs: Obj[], account: QontoAccount, from: string, tz = "Europe/Lisbon"): AccTx[] {
  const out: AccTx[] = [];
  for (const t of txs) {
    if (str(t.status) && str(t.status).toLowerCase() !== "completed") continue; // en attente, refusé, annulé
    const side = str(t.side).toLowerCase(), cents = num(t.amount_cents), amount = isFinite(cents) ? cents / 100 : num(t.amount);
    if (!isFinite(amount) || !amount || (side !== "credit" && side !== "debit")) continue;
    const date = localDay(t.settled_at, tz) || localDay(t.emitted_at, tz);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from) continue;
    const name = str(t.label) || str(t.clean_counterparty_name), ref = str(t.reference);
    const label = [name, ref && !name.toUpperCase().includes(ref.toUpperCase()) ? ref : ""].filter(Boolean).join(" · ") || str(t.operation_type) || "Mouvement bancaire";
    const id = str(t.id) || str(t.transaction_id) || `${date}|${amount}|${label}`;
    out.push({ account: account.label, date, amount: r2(side === "credit" ? Math.abs(amount) : -Math.abs(amount)), currency: str(t.currency).toUpperCase() || account.currency, label, key: `${QONTO_SOURCE}|${account.id}|${id}` });
  }
  return out;
}

export const qontoBalances = (accounts: QontoAccount[], date: string): (AccBalance & { date: string })[] =>
  accounts.filter((a) => a.open && a.balance !== null).map((a) => ({ account: a.label, balance: a.balance!, currency: a.currency, date }));
