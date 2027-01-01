// RELEVÉ « UNE LIGNE PAR MOUVEMENT, MONTANT SIGNÉ » (banques en ligne : Wise, Slash, Revolut…) — module PUR.
//
// Avant : ces exports n'étaient reconnus par aucun lecteur. L'IA les lisait sur un extrait de 40 000 caractères : un
// relevé de 10 000 lignes n'y montrait qu'une journée, et le mois sortait « dépense publicitaire introuvable » alors
// que tous les prélèvements Meta et Google y étaient. Vu le 1er janv. 2027 sur un dossier e-commerce.
// Maintenant : le relevé est ramené à la forme de l'export Pennylane (date, compte, libellé, montant, devise) et lu
// par le même lecteur : débits classés par contrepartie, virements entre les comptes du client écartés, trésorerie
// prise dans la colonne de solde quand le relevé en a une. Aucun nom de banque n'est exigé : ce sont les colonnes
// qui font reconnaître le relevé (français ou anglais).

import { ownTransferLabel } from "./paymentAccounts.ts";

type Deps = { isoOf: (s: string | undefined) => string | null; toNum: (s: string | undefined) => number | null };
export type MonthCount = { skipped: number; skippedAmount: number; pending: number; pendingAmount: number };
export interface SignedStatement {
  bank: string | null;                  // banque reconnue à ses colonnes (« Wise », « Slash »), sinon null
  rows: string[][];                     // forme de l'export Pennylane, en-tête comprise
  /** Solde affiché après le dernier mouvement de chaque compte (colonne de solde qui suit bien les mouvements). */
  anchors: { account: string; date: string; balance: number; currency: string | null }[];
  balanceCol: string | null;            // nom de la colonne de solde utilisée
  from: string; to: string;             // premier et dernier jour portés par le relevé
  internal: number;                     // mouvements entre les comptes du client
  byMonth: Record<string, MonthCount>;  // AAAA-MM → mouvements refusés ou annulés (laissés de côté), en attente (comptés)
}
export const PENNYLANE_HEAD = ["Date", "Bank account", "Wording", "Amount", "Currency", "Justified"];

const norm = (s: string | undefined) => String(s ?? "").replace(/\s+/g, " ").trim();
const first = (h: string[], ...res: RegExp[]) => { for (const re of res) { const i = h.findIndex((c) => re.test(norm(c))); if (i >= 0) return i; } return -1; };
const DATE = [/^(date|date \(utc\)|transaction date|booking date|posting date|posted date|date de l[’']op[ée]ration|date d[’']op[ée]ration|date op[ée]ration|date comptable)$/i,
  /^(date completed( \(utc\))?|completed date|value date|date de valeur)$/i, /^(date started( \(utc\))?|started date|created( on| at)?)$/i];
const AMOUNT = /^(amount|montant|transaction amount|(amount|montant) \([a-z]{3}\))$/i;
const TWO_AMOUNTS = /^(debits?|credits?|d[ée]bits?|cr[ée]dits?|withdrawals?|deposits?|paid in|paid out|money in|money out|retraits?|d[ée]p[ôo]ts?)\b/i;
const DESC = [/^(description|libell[ée]|label|narrative|details?|transaction details?)$/i, /^(name|counterparty|contrepartie|merchant|commer[çc]ant)$/i];
const BALANCE = /^(balance|running balance|account balance|balance after|solde|solde actuel|solde apr[èe]s op[ée]ration)$/i;
const CURRENCY = /^(currency|devise|account currency|devise du compte)$/i;
const ACCOUNT = /^(account|account name|account number|account iban|bank account|compte|virtual account name|wallet)$/i;
const ACCOUNT_TYPE = /^(account type|type de compte)$/i;
const STATUS = /^(status|statut|state|[ée]tat)$/i;
const TYPE = /^(type|transaction type|type de transaction|transaction details type|type d[’']informations de transaction)$/i;
const PAYEE = /^(payee name|nom du b[ée]n[ée]ficiaire|beneficiary( name)?|b[ée]n[ée]ficiaire)$/i;
const MERCHANT = /^(merchant|commer[çc]ant)$/i;
const PAYER = /^(payer name|nom du payeur|sender( name)?)$/i;
const REFS = /^(payment reference|r[ée]f[ée]rence du paiement|reference|r[ée]f[ée]rence|memo|message from sender|external description)$/i;
// Sans colonne de solde, deux colonnes propres à un relevé (carte, bénéficiaire, compte…) prouvent que c'en est un :
// une simple liste « date, description, montant » (factures, ventes) reste lue par l'IA.
const BANK_WORD = /card|carte|iban|payee|payer|payeur|b[ée]n[ée]ficiaire|beneficiary|merchant|commer[çc]ant|virtual account|account type|exchange rate|taux de change/i;
const VOID = /declin|revers|fail|cancel|refus|annul|reject|void|[ée]chou|expired/i;      // jamais débité, ou repris
const PENDING = /pending|en attente|en cours|processing/i;
const INTERNAL = /between[_ ].*accounts?|(^|[^a-z])internal([^a-z]|$)|own[_ ]account|virement interne|entre (mes )?comptes|(^|[^a-z])conversion([^a-z]|$)/i;
const r2 = (x: number) => Math.round(x * 100) / 100;

function bankOf(h: string[]): string | null {
  const has = (re: RegExp) => h.some((c) => re.test(norm(c)));
  if (has(/^(payment reference|r[ée]f[ée]rence du paiement)$/i) && has(/^(running balance|solde actuel)$/i)) return "Wise";
  if (has(/^virtual account name$/i) && has(/^card group name$/i)) return "Slash";
  if (has(/^date completed \(utc\)$/i) && has(/^orig amount$/i)) return "Revolut";
  return null;
}

/** Relevé à montant signé reconnu dans un tableau déjà découpé en cellules, ou null (une autre forme, ou pas un relevé). */
export function signedStatement(fileName: string, table: string[][], d: Deps): SignedStatement | null {
  const hi = table.slice(0, 12).findIndex((r) => first(r, ...DATE) >= 0 && first(r, AMOUNT) >= 0);
  if (hi < 0) return null;
  const h = table[hi];
  const iDate = first(h, ...DATE), iAmt = first(h, AMOUNT), iDesc = first(h, ...DESC), iBal = first(h, BALANCE);
  if (iDesc < 0 || h.some((c) => TWO_AMOUNTS.test(norm(c)))) return null;
  if (iBal < 0 && h.filter((c) => BANK_WORD.test(norm(c))).length < 2) return null;
  const iCur = first(h, CURRENCY), iAcc = first(h, ACCOUNT), iAccType = first(h, ACCOUNT_TYPE), iStatus = first(h, STATUS);
  const iPayee = first(h, PAYEE), iMerchant = first(h, MERCHANT), iPayer = first(h, PAYER);
  const types = h.map((c, i) => (TYPE.test(norm(c)) ? i : -1)).filter((i) => i >= 0);
  const refs = h.map((c, i) => (REFS.test(norm(c)) && i !== iDesc ? i : -1)).filter((i) => i >= 0);
  const bank = bankOf(h);
  const id = (fileName.match(/(?:^|[^\d])(\d{6,14})(?:[^\d]|$)/) ?? [])[1];
  const currencies = new Set<string>();
  if (iCur >= 0) for (const r of table.slice(hi + 1)) { const c = norm(r[iCur]).toUpperCase(); if (/^[A-Z]{3}$/.test(c)) currencies.add(c); }

  type Row = { date: string; raw: string; amount: number; cur: string | null; account: string; wording: string; bal: number | null; internal: boolean; pending: boolean };
  const kept: Row[] = [];
  const byMonth: Record<string, MonthCount> = {};
  const month = (ym: string) => (byMonth[ym] ??= { skipped: 0, skippedAmount: 0, pending: 0, pendingAmount: 0 });
  for (const r of table.slice(hi + 1)) {
    const date = d.isoOf(r[iDate]); const amount = d.toNum(r[iAmt]);
    if (!date || amount == null) continue;
    const status = iStatus >= 0 ? norm(r[iStatus]) : "";
    if (VOID.test(status)) { const m = month(date.slice(0, 7)); m.skipped++; m.skippedAmount = r2(m.skippedAmount + Math.abs(amount)); continue; }
    const cur = iCur >= 0 && /^[A-Za-z]{3}$/.test(norm(r[iCur])) ? norm(r[iCur]).toUpperCase() : null;
    const accType = iAccType >= 0 ? norm(r[iAccType]) : "";
    const named = iAcc >= 0 ? norm(r[iAcc]) : "";
    // Sans colonne de compte : un compte par devise (relevé multi-devises), repéré par le numéro porté par le nom du fichier.
    const base = named || [bank ?? "Compte", iAcc < 0 ? cur : null, iAcc < 0 && id ? `···${id.slice(-4)}` : null].filter(Boolean).join(" ");
    const account = [base, accType ? `(${accType})` : "", named && cur && currencies.size > 1 ? cur : ""].filter(Boolean).join(" ");
    const desc = norm(r[iDesc]);
    const contact = norm(amount < 0 ? (iPayee >= 0 ? r[iPayee] : "") || (iMerchant >= 0 ? r[iMerchant] : "") : iPayer >= 0 ? r[iPayer] : "");
    const extra = [...new Set(refs.map((i) => norm(r[i])).filter((x) => x && x !== desc && x !== contact))].slice(0, 2);
    // « Contact · libellé · référence » : la contrepartie est le contact seul (même convention que les connecteurs comptables).
    const wording = [contact && contact !== desc ? contact : "", desc, ...extra].filter(Boolean).join(" · ");
    const pending = PENDING.test(status);
    if (pending) { const m = month(date.slice(0, 7)); m.pending++; m.pendingAmount = r2(m.pendingAmount + Math.abs(amount)); }
    kept.push({ date, raw: norm(r[iDate]), amount, cur, account, wording, bal: iBal >= 0 ? d.toNum(r[iBal]) : null,
      internal: types.some((i) => INTERNAL.test(norm(r[i]))), pending });
  }
  // Un relevé a des sorties : une liste de montants tous positifs est autre chose (ventes, encaissements).
  if (kept.length < 3 || !kept.some((x) => x.amount < 0)) return null;

  // Mouvement entre deux comptes du même relevé : même instant, même montant, un débit d'un côté, un crédit de l'autre.
  const open = new Map<string, Row[]>();
  for (const x of kept) {
    if (x.internal || x.amount === 0) continue;
    const k = `${x.raw}|${Math.round(Math.abs(x.amount) * 100)}|${x.cur ?? ""}`;
    const others = open.get(k) ?? [];
    const j = others.findIndex((o) => o.account !== x.account && Math.sign(o.amount) !== Math.sign(x.amount));
    if (j >= 0) { others[j].internal = true; x.internal = true; others.splice(j, 1); } else { others.push(x); open.set(k, others); }
  }

  // Solde : gardé seulement s'il suit les mouvements (solde précédent + mouvement = solde), dans l'ordre du relevé
  // ou dans l'ordre inverse (les exports commencent souvent par le plus récent).
  const anchors: SignedStatement["anchors"] = [];
  if (iBal >= 0) {
    const run = (list: Row[]) => {
      const last = new Map<string, Row>(); let breaks = 0, n = 0;
      for (const x of list) {
        if (x.bal == null) continue;
        const p = last.get(x.account);
        if (p) { n++; if (Math.abs((p.bal as number) + x.amount - x.bal) > 0.011) breaks++; }
        last.set(x.account, x);
      }
      return { last, breaks, n };
    };
    const asc = run(kept), desc = run([...kept].reverse());
    const best = desc.breaks < asc.breaks ? desc : asc;
    if (best.breaks <= Math.max(1, best.n * 0.02)) for (const [account, x] of best.last) anchors.push({ account, date: x.date, balance: x.bal as number, currency: x.cur });
  }
  const dates = kept.map((x) => x.date).sort();
  const rows = [PENNYLANE_HEAD, ...kept.map((x) => [x.date, x.account, x.internal ? ownTransferLabel(x.wording) : x.wording, String(x.amount), x.cur ?? "", "No"])];
  return { bank, rows, anchors, balanceCol: anchors.length ? norm(h[iBal]) : null, from: dates[0], to: dates[dates.length - 1],
    internal: kept.filter((x) => x.internal).length, byMonth };
}
