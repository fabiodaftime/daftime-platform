// Connecteur FINVERSE (open banking en Asie : banques de Hong Kong — HSBC, Hang Seng, Bank of China HK, Standard
// Chartered, DBS, BEA…) — module PUR.
// Le client relie chaque banque dans la page Finverse Link (il se connecte à sa banque) ; Finverse rassemble alors
// comptes, soldes et mouvements (jusqu'à 24 mois). On les lit avec le jeton de cette connexion (« login identity »)
// et on les range comme ceux de Lean : src_bank_transactions (source « finverse_api », montants signés) + solde de
// référence de chaque compte. Plusieurs banques par dossier (une connexion par banque).
//
// Doc Finverse (Postman + SDK officiels, lus le 6 déc. 2026) : hôte unique https://api.prod.finverse.net (test ou
// réel selon l'appli) ; jeton client POST /auth/customer/token ; lien POST /link/token ; échange du code
// POST /auth/token ; renouvellement POST /auth/token/refresh ; données GET /login_identity, /accounts,
// /transactions (offset / limit ≤ 1000, total_transactions) ; nouvelle lecture POST /login_identity/refresh ;
// suppression DELETE /login_identity. Non précisé par la doc : le sens des montants (vérifié ici sur les soldes
// courants des mouvements), la durée des jetons.

import type { AccBalance, AccTx } from "./accountingBank.ts";

export const FINVERSE_SOURCE = "finverse_api";
export const FINVERSE_API = "https://api.prod.finverse.net";
export const FINVERSE_PAGE = 1000;

// Début de la lecture : premier jour du mois, 13 mois avant (comme Lean et Airwallex).
export const finverseSince = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 13, 1)).toISOString().slice(0, 10);

type Obj = Record<string, unknown>;
const num = (v: unknown): number => { if (v === null || v === undefined || v === "") return NaN; const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, "")); return isFinite(n) ? n : NaN; };
const r2 = (x: number) => Math.round(x * 100) / 100;
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? v as Obj : {});

// Nom de la banque d'une connexion (réponse de GET /login_identity), sans les mentions juridiques.
export function institutionName(inst: unknown): string {
  const o = obj(inst);
  const n = str(o.institution_name) || str(o.name) || str(o.institution_id).replace(/[-_]/g, " ");
  if (/hongkong and shanghai|\bhsbc\b/i.test(n)) return "HSBC";                      // nom court usuel
  if (/^bank of china/i.test(n)) return "Bank of China HK";
  return n.replace(/\s*\((hong kong|hk)\)\s*/i, " ").replace(/\b(limited|ltd\.?|corporation|company)\b/gi, "").replace(/\s+/g, " ").trim() || "Banque";
}

// Libellé STABLE d'un compte (clé des soldes de référence) : banque, nature, devise, 4 derniers chiffres.
export function accountLabel(acc: Obj, bank: string): string {
  const masked = str(acc.account_number_masked).replace(/[^0-9A-Za-z]/g, "");
  const tail = masked ? masked.slice(-4) : str(acc.account_id).slice(0, 6);
  const t = obj(acc.account_type);
  const kind = ({ CREDIT_CARD: "carte", CARD: "carte", LOAN: "prêt", MORTGAGE: "prêt", SAVINGS: "épargne", INVESTMENT: "placement" } as Record<string, string>)[String(t.subtype ?? t.type ?? "").toUpperCase()];
  const cur = str(acc.account_currency || obj(acc.balance).currency).toUpperCase();
  return [bank, kind, cur, tail ? `···${tail}` : ""].filter(Boolean).join(" ");
}

// Comptes à lire : ni fermés, ni écartés par le client ; un compte « parent » (regroupement multidevise) n'est
// pas lu quand ses sous-comptes le sont (sinon chaque mouvement compterait deux fois).
export function readableAccounts(accounts: Obj[]): Obj[] {
  const open = accounts.filter((a) => a.is_closed !== true && a.is_excluded !== true);
  const childGroups = new Set(open.filter((a) => a.is_parent !== true).map((a) => str(a.group_id)).filter(Boolean));
  return open.filter((a) => !(a.is_parent === true && childGroups.has(str(a.group_id))));
}

// CONTRÔLE PAR LES SOLDES : la doc ne dit pas si une sortie est négative. Chaque mouvement peut porter le solde
// après lui (running_balance) : d'un mouvement au suivant du même compte, l'écart doit valoir le montant (sinon
// son opposé). On ne retient une lecture que si elle explique nettement la majorité des écarts (3 au moins).
export type SignCheck = { invert: boolean; checked: number; verdict: "ok" | "inverted" | "unclear" };
export function checkWithRunningBalance(txs: Obj[]): SignCheck {
  const byAcc = new Map<string, { d: string; i: number; t: Obj }[]>();
  txs.forEach((t, i) => {
    if (t.is_pending === true || !isFinite(num(obj(t.running_balance).value)) || !isFinite(num(obj(t.amount).value))) return;
    const k = str(t.account_id);
    (byAcc.get(k) ?? byAcc.set(k, []).get(k)!).push({ d: str(t.posted_date), i, t });
  });
  let same = 0, inverted = 0, checked = 0;
  const close = (a: number, b: number) => Math.abs(a - b) < 0.005;
  for (const rows of byAcc.values()) {
    // Ordre chronologique ; le même jour, l'ordre reçu ou l'inverse (la doc ne le fixe pas) : on garde celui qui
    // explique le plus d'écarts.
    const tally = (dir: number) => {
      const sorted = [...rows].sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : dir * (a.i - b.i)));
      let s = 0, v = 0, c = 0;
      for (let k = 1; k < sorted.length; k++) {
        const delta = num(obj(sorted[k].t.running_balance).value) - num(obj(sorted[k - 1].t.running_balance).value);
        const amt = num(obj(sorted[k].t.amount).value); if (!amt) continue;
        c++; if (close(delta, amt)) s++; else if (close(delta, -amt)) v++;
      }
      return { s, v, c };
    };
    const a = tally(1), b = tally(-1);
    const best = Math.max(a.s, a.v) >= Math.max(b.s, b.v) ? a : b;
    same += best.s; inverted += best.v; checked += best.c;
  }
  const clear = (n: number) => checked >= 3 && n / checked >= 0.6;
  if (clear(inverted)) return { invert: true, checked, verdict: "inverted" };
  if (clear(same)) return { invert: false, checked, verdict: "ok" };
  return { invert: false, checked, verdict: "unclear" };
}

// Mouvements Finverse → mouvements signés (+ entrée, − sortie). Seuls les mouvements comptabilisés (pas en
// attente : ils changent encore et reviendront comptabilisés), de la période lue.
export function finverseTxRows(txs: Obj[], labels: Map<string, string>, loginIdentityId: string, from: string, invert = false): AccTx[] {
  const out: AccTx[] = [];
  for (const t of txs) {
    if (t.is_pending === true) continue;
    const account = labels.get(str(t.account_id)); if (!account) continue;      // compte non lu (fermé, parent…)
    const amt = obj(t.amount); const a = num(amt.value);
    if (!isFinite(a) || a === 0) continue;
    const date = str(t.posted_date).slice(0, 10) || str(t.transaction_time).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from) continue;
    const desc = str(t.description), merchant = str(t.merchant_name);
    const label = [desc, merchant && !desc.toUpperCase().includes(merchant.toUpperCase()) ? merchant : ""].filter(Boolean).join(" · ")
      || str(t.transaction_reference) || "Mouvement bancaire";
    const id = str(t.transaction_id) || `${str(t.account_id)}|${date}|${a}|${str(t.transaction_reference)}`;
    out.push({ account, date, amount: r2(invert ? -a : a), currency: str(amt.currency).toUpperCase() || null, label, key: `${FINVERSE_SOURCE}|${loginIdentityId}|${id}` });
  }
  return out;
}

// Solde de référence d'un compte : le solde donné par la banque (balance), à défaut le solde comptable (ledger).
// Carte de crédit / prêt : l'encours est une dette, il compte en négatif s'il est donné en positif.
export function accountBalance(acc: Obj, label: string, date: string): (AccBalance & { date: string }) | null {
  const b = obj(acc.balance), l = obj(acc.ledger_balance);
  let v = num(b.value); let cur = str(b.currency);
  if (!isFinite(v)) { v = num(l.value); cur = str(l.currency); }
  if (!isFinite(v)) return null;
  const t = String(obj(acc.account_type).type ?? "").toUpperCase();
  if ((t === "CREDIT_CARD" || t === "CARD" || t === "LOAN") && v > 0) v = -v;
  return { account: label, balance: r2(v), currency: (cur || str(acc.account_currency)).toUpperCase() || null, date };
}

// État d'une connexion (GET /login_identity) : données prêtes, en cours de lecture chez Finverse, ou en erreur.
export function loginState(li: unknown): "ready" | "pending" | "error" {
  const s = String(obj(li).status ?? "").toUpperCase();
  if (s === "DATA_RETRIEVAL_COMPLETE" || s === "DATA_RETRIEVAL_PARTIALLY_SUCCESSFUL") return "ready";
  if (s === "ERROR" || s.includes("FAIL") || s.includes("REVOKED") || s.includes("EXPIRED")) return "error";
  return "pending";
}

// Banques connues de Hong Kong : leur nom tel qu'il apparaît dans un logiciel comptable (Xero, QuickBooks…). Sert
// à écarter, quand une banque est reliée en direct par Finverse, les MÊMES comptes lus dans le logiciel comptable.
const HK_BANKS: RegExp[] = [
  /\bhsbc\b|hongkong and shanghai/i, /hang\s*seng/i, /bank of china|\bboc(hk)?\b/i, /standard chartered|\bscb\b|\bstanchart\b/i,
  /\bdbs\b/i, /\bciti(bank)?\b/i, /bank of east asia|\bbea\b/i, /\bocbc\b|wing hang/i, /dah sing/i, /chong hing/i, /\bicbc\b/i,
  /china construction|\bccb\b/i, /\bfubon\b/i, /\bcitic\b/i, /public bank/i, /shanghai commercial/i, /\bza\s*bank\b/i, /\bmox\b/i,
  /\bwelab\b/i, /airstar/i, /livi\s*bank/i, /\bfusion bank\b/i, /\bant bank\b/i, /\bpaob\b|ping an one/i,
];
// Motif du nom de banque d'un libellé Finverse (« HSBC HKD ···1234 » → /hsbc/), à défaut le premier mot distinctif.
export function bankPattern(label: string): RegExp | null {
  const known = HK_BANKS.find((re) => re.test(label));
  if (known) return known;
  const word = label.split(/\s+/).find((w) => w.length >= 3 && !/^(bank|the|of|banque|carte|prêt|épargne|placement|[A-Z]{3}|···.*)$/i.test(w));
  return word ? new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i") : null;
}
