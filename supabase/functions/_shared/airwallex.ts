// Connecteur AIRWALLEX (compte multidevise, très courant à Hong Kong et aux Émirats) — module PUR.
// Le client relie son compte Airwallex en OAuth (programme partenaire Airwallex, lecture seule « balance:read ») ;
// on lit l'historique des soldes (GET /api/v1/balances/history : un mouvement par ligne, avec le solde après
// chaque mouvement) et les soldes du jour (GET /api/v1/balances/current), rangés comme ceux de Lean :
// src_bank_transactions (source « airwallex_api », montants signés) + solde de référence de chaque devise.
//
// Points de la doc Airwallex (lue le 6 déc. 2026) :
//  - jeton d'accès valable 5 minutes ; jeton de renouvellement valable 90 jours, À USAGE UNIQUE : chaque
//    renouvellement en donne un nouveau, à garder aussitôt (l'ancien reste accepté 60 secondes, puis sa
//    réutilisation révoque toute la connexion ; deux renouvellements simultanés → 429) ;
//  - historique : 7 jours au plus par appel (from_post_at inclus, to_post_at exclu), pages par signet (page_after) ;
//  - lignes à écarter : blocages et libérations (réserve de paiement, autorisations de carte) ; montant inversé
//    pour la réserve de paiement (source_type PAYMENT_RESERVE).

import type { AccBalance, AccTx } from "./accountingBank.ts";
import { localDay, monthStartLocal } from "./clientZone.ts";

export type AirwallexEnv = "production" | "sandbox";
export const AIRWALLEX_SOURCE = "airwallex_api";
export const AIRWALLEX_SCOPES = "balance:read";
export const AIRWALLEX_API_VERSION = "2026-08-21";
export const AIRWALLEX_WINDOW_DAYS = 7;

// Adresses : sandbox documentée ; production déduite (même schéma sans « sandbox »), remplaçable par secret.
export function airwallexHosts(env: AirwallexEnv, over: { api?: string; authorize?: string } = {}) {
  return {
    api: (over.api || (env === "sandbox" ? "https://api.sandbox.airwallex.com" : "https://api.airwallex.com")).replace(/\/$/, ""),
    authorize: over.authorize || (env === "sandbox" ? "https://www.sandbox.airwallex.com/oauth/authorize" : "https://www.airwallex.com/oauth/authorize"),
  };
}

export function airwallexAuthorizeUrl(authorize: string, p: { clientId: string; redirectUri: string; state: string; scope?: string }): string {
  const q = new URLSearchParams({ response_type: "code", client_id: p.clientId, redirect_uri: p.redirectUri, state: p.state, scope: p.scope || AIRWALLEX_SCOPES });
  return `${authorize}?${q}`;
}

// Début de la lecture : premier jour du mois LOCAL du dossier, 13 mois avant (comme Lean, de quoi comparer à l'an dernier).
export const airwallexSince = (now: Date, tz = "UTC") => monthStartLocal(now, tz, 13);

// Reprise d'une lecture : 14 jours avant la dernière lue (mouvements comptabilisés en retard), jamais avant le début.
export function airwallexFrom(now: Date, through: string | null | undefined, tz = "UTC"): string {
  const start = airwallexSince(now, tz);
  if (!through || !/^\d{4}-\d{2}-\d{2}$/.test(through)) return start;
  const back = new Date(Date.parse(`${through}T00:00:00Z`) - 14 * 86400000).toISOString().slice(0, 10);
  return back > start ? back : start;
}

// Fenêtres de 7 jours au plus, de « from » (inclus) à « to » (exclu, lendemain d'aujourd'hui), au format Airwallex.
const awDate = (d: string) => `${d}T00:00:00+0000`;
export function airwallexWindows(from: string, toExclusive: string, days = AIRWALLEX_WINDOW_DAYS): { from_post_at: string; to_post_at: string }[] {
  const out: { from_post_at: string; to_post_at: string }[] = [];
  let a = Date.parse(`${from}T00:00:00Z`); const end = Date.parse(`${toExclusive}T00:00:00Z`);
  while (isFinite(a) && a < end) {
    const b = Math.min(a + days * 86400000, end);
    out.push({ from_post_at: awDate(new Date(a).toISOString().slice(0, 10)), to_post_at: awDate(new Date(b).toISOString().slice(0, 10)) });
    a = b;
  }
  return out;
}

type Obj = Record<string, unknown>;
const num = (v: unknown): number => { if (v === null || v === undefined || v === "") return NaN; const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, "")); return isFinite(n) ? n : NaN; };
const r2 = (x: number) => Math.round(x * 100) / 100;
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

// Libellé STABLE d'un compte (clé des soldes de référence) : une ligne par devise du compte Airwallex.
// Même nom que celui qu'on donne d'habitude au compte dans Xero (« Airwallex HKD »), ce qui garde les soldes alignés.
export const airwallexAccountLabel = (currency: string) => `Airwallex ${currency.toUpperCase()}`.trim();

// Blocages et libérations : ni entrée ni sortie d'argent (l'argent reste sur le compte, mis de côté un temps).
const HOLDS = new Set(["PAYMENT_RESERVE_HOLD", "PAYMENT_RESERVE_RELEASE", "HOLD", "HOLD_RELEASE", "ISSUING_AUTHORISATION_HOLD", "ISSUING_AUTHORISATION_RELEASE"]);
export const isHold = (it: Obj) => HOLDS.has(String(it.transaction_type ?? "").toUpperCase());

// Date Airwallex « 2026-03-31T18:52:34+0000 » → jour LOCAL du dossier (« 2026-04-01 » à Hong Kong) : un mouvement
// de 2 h du matin le 1er, heure locale, appartient au 1er, pas au dernier jour du mois précédent (heure UTC).
export const postedDate = (v: unknown, tz = "UTC") => localDay(str(v), tz);

// Montant du point de vue du compte, avant contrôle par les soldes.
const rawAmount = (it: Obj) => { const a = num(it.amount); return String(it.source_type ?? "").toUpperCase() === "PAYMENT_RESERVE" ? -a : a; };

// CONTRÔLE PAR LES SOLDES : chaque ligne porte le solde après le mouvement. D'une ligne à la suivante (même
// devise, ordre chronologique), l'écart de solde doit valoir le montant — sinon son opposé (signe inversé), ou le
// montant moins les frais (frais prélevés en plus). On ne retient une lecture que si elle explique nettement la
// majorité des écarts (3 au moins) ; sinon on garde la lecture de la doc et on le signale.
export type SignCheck = { invert: boolean; feeOnTop: boolean; checked: number; verdict: "ok" | "inverted" | "unclear" };
export function checkWithBalances(items: Obj[]): SignCheck {
  const byCur = new Map<string, { t: string; i: number; it: Obj }[]>();
  items.forEach((it, i) => {
    if (isHold(it) || !isFinite(num(it.balance)) || !isFinite(num(it.amount))) return;
    const c = str(it.currency).toUpperCase();
    (byCur.get(c) ?? byCur.set(c, []).get(c)!).push({ t: str(it.posted_at), i, it });
  });
  let same = 0, inverted = 0, fee = 0, checked = 0;
  const close = (a: number, b: number) => Math.abs(a - b) < 0.005;
  for (const rows of byCur.values()) {
    // Ordre chronologique ; à heure égale, l'ordre d'Airwallex (du plus récent au plus ancien) est inversé.
    rows.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : b.i - a.i));
    for (let k = 1; k < rows.length; k++) {
      const delta = num(rows[k].it.balance) - num(rows[k - 1].it.balance);
      const amt = rawAmount(rows[k].it), f = Math.abs(num(rows[k].it.fee) || 0);
      if (!amt) continue;
      checked++;
      if (close(delta, amt)) same++;
      else if (close(delta, -amt)) inverted++;
      else if (f && close(delta, amt - f)) { same++; fee++; }
    }
  }
  const clear = (n: number) => checked >= 3 && n / checked >= 0.6;
  if (clear(inverted)) return { invert: true, feeOnTop: false, checked, verdict: "inverted" };
  if (clear(same)) return { invert: false, feeOnTop: fee > 0 && fee >= same / 2, checked, verdict: "ok" };
  return { invert: false, feeOnTop: false, checked, verdict: "unclear" };
}

// Lignes de l'historique → mouvements signés (+ entrée, − sortie), une ligne par mouvement (frais à part quand
// les soldes montrent qu'ils sont prélevés en plus du montant).
export function airwallexTxRows(items: Obj[], accountId: string, check: Pick<SignCheck, "invert" | "feeOnTop"> = { invert: false, feeOnTop: false }, tz = "UTC"): AccTx[] {
  const out: AccTx[] = [];
  for (const it of items) {
    if (isHold(it)) continue;
    const a = rawAmount(it); if (!isFinite(a) || a === 0) continue;
    const date = postedDate(it.posted_at, tz); if (!date) continue;
    const cur = str(it.currency).toUpperCase(); if (!cur) continue;
    const amount = check.invert ? -a : a;
    const kind = str(it.transaction_type).replace(/_/g, " ").toLowerCase();
    const label = [str(it.description), str(it.reference)].filter((x, i, arr) => x && arr.indexOf(x) === i).join(" · ") || (kind ? `Airwallex ${kind}` : "Mouvement Airwallex");
    const id = str(it.id) || `${str(it.posted_at)}|${a}|${cur}|${str(it.source)}`;
    const account = airwallexAccountLabel(cur);
    out.push({ account, date, amount: r2(amount), currency: cur, label, key: `${AIRWALLEX_SOURCE}|${accountId}|${id}` });
    const f = Math.abs(num(it.fee) || 0);
    if (check.feeOnTop && f) out.push({ account, date, amount: r2(-f), currency: cur, label: `Frais Airwallex · ${label}`, key: `${AIRWALLEX_SOURCE}|${accountId}|${id}:fee` });
  }
  return out;
}

// Soldes du jour (balances/current) → un solde de référence par devise : le total (disponible + en attente +
// réservé : l'argent du client, même mis de côté). Devises à zéro sans mouvement lu : ignorées.
export function airwallexBalances(current: Obj[], date: string, seen: Set<string> = new Set()): (AccBalance & { date: string })[] {
  const out: (AccBalance & { date: string })[] = [];
  for (const b of current) {
    const cur = str(b.currency).toUpperCase(); if (!cur) continue;
    let total = num(b.total_amount);
    if (!isFinite(total)) {
      const parts = [b.available_amount, b.pending_amount, b.reserved_amount].map(num).filter(isFinite);
      if (!parts.length) continue;
      total = parts.reduce((s, x) => s + x, 0);
    }
    if (total === 0 && !seen.has(cur)) continue;
    out.push({ account: airwallexAccountLabel(cur), balance: r2(total), currency: cur, date });
  }
  return out;
}

// Erreur OAuth d'Airwallex : « invalid_grant » = accès retiré ou jeton expiré → le client doit reconnecter.
export const isRevokedGrant = (status: number, body: Obj) => status === 400 && /invalid_grant/i.test(String(body.error ?? body.code ?? body.message ?? ""));

// Secret gardé dans Vault pour une connexion : clé API (identifiant + clé) ou jeton de renouvellement OAuth
// (anciennes connexions : JSON sans « mode », ou jeton brut).
export type AirwallexSecret = { mode: "api_key"; client_id: string; api_key: string } | { mode: "oauth"; refresh_token: string };
export function parseSecret(raw: unknown): AirwallexSecret {
  let o: Record<string, unknown> | null = null;
  try { const j = JSON.parse(String(raw ?? "")); if (j && typeof j === "object") o = j; } catch { /* jeton brut */ }
  if (o?.mode === "api_key") return { mode: "api_key", client_id: String(o.client_id ?? ""), api_key: String(o.api_key ?? "") };
  return { mode: "oauth", refresh_token: o ? String(o.refresh_token ?? "") : String(raw ?? "") };
}

// Compte Airwallex couvert par un jeton (JWT) : son identifiant s'il y figure, sinon null.
export function accountIdFromJwt(token: string): string | null {
  const part = token.split(".")[1]; if (!part) return null;
  try {
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=");
    const c = JSON.parse(atob(b64)) as Record<string, unknown>;
    const data = (c.data && typeof c.data === "object" ? c.data : {}) as Record<string, unknown>;
    const id = c.account_id ?? c.accountId ?? data.account_id ?? data.accountId;
    return typeof id === "string" && id ? id : null;
  } catch { return null; }
}
