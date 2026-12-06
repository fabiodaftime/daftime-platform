// BANQUE VIA LE LOGICIEL COMPTABLE DU CLIENT (Xero, QuickBooks Online, Zoho Books) — module PUR.
// Les réponses brutes des API deviennent des mouvements bancaires signés (+ entrée, − sortie), un par ligne,
// et un solde par compte. La fonction accounting-bank-sync fait les appels (proxy Nango) et écrit le registre.
//
// Ce que chaque API donne réellement (vérifié dans leurs documentations le 5 déc. 2026) :
//  - Xero : pas de lignes brutes de relevé sans accès partenaire (Finance API). On reconstitue le compte à
//    partir des écritures : BankTransactions (dépenses / recettes saisies), Payments (règlements de factures
//    clients et fournisseurs), BankTransfers (virements entre comptes). Solde : rapport BankSummary.
//  - QuickBooks Online : pas de lignes « For Review » par API. Grand livre du compte bancaire (GeneralLedger,
//    montants déjà signés du point de vue du compte). Solde : Account.CurrentBalance.
//  - Zoho Books : les lignes importées du flux bancaire, catégorisées ou non (banktransactions). Solde de la
//    banque (bank_balance) quand le compte a un flux, solde comptable sinon.

export type AccTx = { account: string; date: string; amount: number; currency: string | null; label: string; key: string };
export type AccBalance = { account: string; balance: number; currency: string | null };

const r2 = (x: number) => Math.round(x * 100) / 100;
const num = (v: unknown): number => { const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/,/g, "")); return isFinite(n) ? n : NaN; };
const clean = (...parts: unknown[]) => parts.map((p) => String(p ?? "").replace(/\s+/g, " ").trim()).filter(Boolean)
  .filter((p, i, a) => a.indexOf(p) === i).join(" · ");
const ISO = /^\d{4}-\d{2}-\d{2}/;
// Solde d'ouverture : l'argent déjà sur le compte quand il a été créé dans le logiciel, saisi comme une écriture
// (QuickBooks : dépôt au nom ou au mémo « Opening Balance » ; Zoho : transaction_type opening_balance).
// Ce n'est pas un encaissement : l'écarter. Le solde du compte, lu à part, reste juste, et l'historique d'avant
// cette date repart de ce montant au lieu de zéro. Champ égal à l'expression seulement, pas « contient ».
const OPENING = /^\s*(opening balance( equity)?|solde d'ouverture|solde initial)\s*$/i;
export const isOpeningBalance = (...fields: unknown[]) => fields.some((f) => OPENING.test(String(f ?? "")));

// ───────────────────────────── Xero ─────────────────────────────
// Dates Xero : « /Date(1401062400000+0000)/ » (format .NET) ou ISO (DateString).
export function xeroDate(v: unknown): string | null {
  const s = String(v ?? "");
  const m = s.match(/\/Date\((-?\d+)([+-]\d{4})?\)\//);
  if (m) return new Date(Number(m[1])).toISOString().slice(0, 10);
  return ISO.test(s) ? s.slice(0, 10) : null;
}
type XAcc = { AccountID?: string; Name?: string; CurrencyCode?: string };
const DEAD = new Set(["DELETED", "VOIDED"]);

// Dépenses et recettes saisies sur un compte bancaire. Total n'est pas signé : le type donne le sens.
export function xeroBankTransactionRows(list: Record<string, any>[], accounts: Map<string, XAcc>): AccTx[] {
  const out: AccTx[] = [];
  for (const t of list ?? []) {
    if (DEAD.has(String(t.Status ?? "").toUpperCase())) continue;
    const acc = accounts.get(String(t.BankAccount?.AccountID ?? "")); if (!acc) continue;
    const date = xeroDate(t.DateString ?? t.Date); const total = num(t.Total);
    if (!date || !isFinite(total)) continue;
    const type = String(t.Type ?? "").toUpperCase();
    const sign = type.startsWith("RECEIVE") ? 1 : type.startsWith("SPEND") ? -1 : 0; if (!sign) continue;
    if (isOpeningBalance(t.Contact?.Name, t.Reference, t.LineItems?.[0]?.Description)) continue;
    out.push({ account: acc.Name ?? "compte", date, amount: r2(sign * total), currency: t.CurrencyCode ?? acc.CurrencyCode ?? null,
      label: clean(t.Contact?.Name, t.Reference, t.LineItems?.[0]?.Description), key: `xero:bt:${t.BankTransactionID}` });
  }
  return out;
}

// Règlements de factures : client qui paie (+), fournisseur payé (−), avoirs remboursés dans l'autre sens.
const XERO_PAY_SIGN: Record<string, number> = {
  ACCRECPAYMENT: 1, ACCPAYPAYMENT: -1, ARCREDITPAYMENT: -1, APCREDITPAYMENT: 1,
  AROVERPAYMENTPAYMENT: -1, APOVERPAYMENTPAYMENT: 1, ARPREPAYMENTPAYMENT: -1, APPREPAYMENTPAYMENT: 1,
};
export function xeroPaymentRows(list: Record<string, any>[], accounts: Map<string, XAcc>): AccTx[] {
  const out: AccTx[] = [];
  for (const p of list ?? []) {
    if (DEAD.has(String(p.Status ?? "").toUpperCase())) continue;
    const acc = accounts.get(String(p.Account?.AccountID ?? "")); if (!acc) continue;   // payé depuis un compte non bancaire
    const date = xeroDate(p.DateString ?? p.Date); const amount = num(p.Amount);
    let sign = XERO_PAY_SIGN[String(p.PaymentType ?? "").toUpperCase()];
    if (!sign) { const it = String(p.Invoice?.Type ?? "").toUpperCase(); sign = it === "ACCREC" ? 1 : it === "ACCPAY" ? -1 : 0; }
    if (!date || !isFinite(amount) || !sign) continue;
    out.push({ account: acc.Name ?? "compte", date, amount: r2(sign * amount), currency: p.Invoice?.CurrencyCode ?? acc.CurrencyCode ?? null,
      label: clean(p.Invoice?.Contact?.Name, p.Invoice?.InvoiceNumber, p.Reference), key: `xero:pay:${p.PaymentID}` });
  }
  return out;
}

// Virements entre comptes : une sortie sur le compte d'origine, une entrée sur le compte de destination.
export function xeroTransferRows(list: Record<string, any>[], accounts: Map<string, XAcc>): AccTx[] {
  const out: AccTx[] = [];
  for (const t of list ?? []) {
    const date = xeroDate(t.DateString ?? t.Date); const amount = num(t.Amount);
    if (!date || !isFinite(amount)) continue;
    const from = accounts.get(String(t.FromBankAccount?.AccountID ?? "")), to = accounts.get(String(t.ToBankAccount?.AccountID ?? ""));
    const label = clean("Virement interne", t.Reference);
    if (from) out.push({ account: from.Name ?? "compte", date, amount: r2(-amount), currency: from.CurrencyCode ?? null, label: clean(label, `vers ${to?.Name ?? t.ToBankAccount?.Name ?? ""}`), key: `xero:tr:${t.BankTransferID}:out` });
    if (to) out.push({ account: to.Name ?? "compte", date, amount: r2(amount), currency: to.CurrencyCode ?? null, label: clean(label, `depuis ${from?.Name ?? t.FromBankAccount?.Name ?? ""}`), key: `xero:tr:${t.BankTransferID}:in` });
  }
  return out;
}

// Rapport BankSummary : solde de clôture de chaque compte (colonne « Closing Balance », repérée par son titre).
export function xeroBankSummaryBalances(report: Record<string, any> | null | undefined, accounts: Map<string, XAcc>): AccBalance[] {
  const rows: Record<string, any>[] = report?.Rows ?? [];
  const head: string[] = (rows.find((r) => r.RowType === "Header")?.Cells ?? []).map((c: { Value?: string }) => String(c.Value ?? "").toLowerCase());
  let col = head.findIndex((h) => h.includes("closing")); if (col < 0) col = 4;
  const out: AccBalance[] = [];
  const walk = (rs: Record<string, any>[]) => { for (const r of rs ?? []) {
    if (r.Rows) walk(r.Rows);
    if (r.RowType !== "Row") continue;
    const id = (r.Cells?.[0]?.Attributes ?? []).find((a: { Id?: string }) => a.Id === "accountID")?.Value;
    const acc = id ? accounts.get(String(id)) : [...accounts.values()].find((a) => a.Name === r.Cells?.[0]?.Value);
    const bal = num(r.Cells?.[col]?.Value);
    if (acc && isFinite(bal)) out.push({ account: acc.Name ?? "compte", balance: r2(bal), currency: acc.CurrencyCode ?? null });
  } };
  walk(rows);
  return out;
}

// ───────────────────────────── QuickBooks Online ─────────────────────────────
// Rapport GeneralLedger d'UN compte bancaire : lignes « Data » (sections imbriquées), colonnes repérées par
// leur clé (MetaData ColKey) ; « Beginning Balance » et totaux écartés (pas de date).
export function qboLedgerRows(report: Record<string, any> | null | undefined, account: { name: string; currency: string | null; id: string }): AccTx[] {
  const cols: Record<string, any>[] = report?.Columns?.Column ?? [];
  const keyAt = cols.map((c, i) => String((c.MetaData ?? []).find((m: { Name?: string }) => m.Name === "ColKey")?.Value ?? c.ColType ?? i).toLowerCase());
  const at = (k: string, fallback: number) => { const i = keyAt.indexOf(k); return i >= 0 ? i : fallback; };
  const iDate = at("tx_date", 0), iType = at("txn_type", 1), iDoc = at("doc_num", 2), iName = at("name", 3), iMemo = at("memo", 4);
  let iAmt = keyAt.indexOf("subt_nat_amount"); if (iAmt < 0) iAmt = keyAt.indexOf("subt_nat_home_amount"); if (iAmt < 0) iAmt = 5;
  const out: AccTx[] = []; const seen = new Map<string, number>();
  const walk = (rs: Record<string, any>[]) => { for (const r of rs ?? []) {
    if (r.Rows?.Row) walk(r.Rows.Row);
    const cd: { value?: string; id?: string }[] | undefined = r.ColData; if (!cd || (r.type && r.type !== "Data")) continue;
    const date = String(cd[iDate]?.value ?? ""); const amount = num(cd[iAmt]?.value);
    if (!ISO.test(date) || !isFinite(amount) || amount === 0) continue;
    if (isOpeningBalance(cd[iName]?.value, cd[iMemo]?.value, cd[iType]?.value)) continue;
    const txId = cd[iType]?.id ?? cd[iDate]?.id ?? `${cd[iDoc]?.value ?? ""}`;
    const base = `qbo:${account.id}:${cd[iType]?.value ?? ""}:${txId}:${date}:${amount}`;
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
    out.push({ account: account.name, date: date.slice(0, 10), amount: r2(amount), currency: account.currency,
      label: clean(cd[iName]?.value, cd[iMemo]?.value, cd[iType]?.value, cd[iDoc]?.value), key: `${base}:${n}` });
  } };
  walk(report?.Rows?.Row ?? []);
  return out;
}

// ───────────────────────────── Zoho Books ─────────────────────────────
// banktransactions d'un compte : montant positif, sens donné par debit_or_credit (débit d'un compte de banque
// = entrée). Les lignes « exclues » (doublons écartés par le comptable) ne comptent pas.
export function zohoBankRows(list: Record<string, any>[], account: { name: string; currency: string | null }): AccTx[] {
  const out: AccTx[] = []; const seen = new Set<string>();
  for (const t of list ?? []) {
    if (String(t.status ?? "").toLowerCase() === "excluded") continue;
    if (String(t.transaction_type ?? "").toLowerCase() === "opening_balance" || isOpeningBalance(t.payee, t.description)) continue;
    // Une ligne importée et l'opération qui lui a été rapprochée décrivent le MÊME mouvement : une seule fois.
    const key = `zoho:${t.imported_transaction_id || t.transaction_id}`; if (seen.has(key)) continue;
    const date = String(t.date ?? ""); const amount = num(t.amount);
    const dc = String(t.debit_or_credit ?? "").toLowerCase();
    const sign = dc === "debit" ? 1 : dc === "credit" ? -1 : 0;
    if (!ISO.test(date) || !isFinite(amount) || !sign) continue;
    out.push({ account: account.name, date: date.slice(0, 10), amount: r2(sign * amount), currency: t.currency_code ?? account.currency,
      label: clean(t.payee, t.description, t.reference_number), key });
    seen.add(key);
  }
  return out;
}
// Le compte a-t-il un flux bancaire ? (lignes importées vues) → solde de la banque, sinon solde comptable.
export function zohoBalance(acc: Record<string, any>): number {
  // bank_balance = solde transmis par un flux bancaire connecté à Zoho. Sans flux (relevés importés à la main, cas courant
  // aux Émirats), Zoho le laisse à 0 : le solde du compte est alors le solde comptable (balance).
  const feed = !!(acc.feed_status || acc.feeds_last_refresh_date);
  const bank = num(acc.bank_balance), book = num(acc.balance);
  return r2(feed && isFinite(bank) ? bank : isFinite(book) ? book : 0);
}

// Organisation lue : celle choisie pour le dossier, la seule autorisée, ou bien il faut choisir.
// Un compte de cabinet voit souvent plusieurs organisations (Zoho : toutes celles de l'utilisateur ; Xero : toutes celles cochées).
export type Org = { id: string; name: string };
export function pickOrg(orgs: Org[], wanted?: string | null): { org?: Org; choose?: Org[] } {
  const w = wanted ? orgs.find((o) => o.id === wanted) : undefined;
  if (w) return { org: w };
  if (orgs.length === 1) return { org: orgs[0] };
  return orgs.length ? { choose: orgs } : {};
}

// Clés uniques dans un même lot (une même écriture peut toucher deux fois un compte).
export function uniqueKeys(txs: AccTx[]): AccTx[] {
  const n = new Map<string, number>();
  return txs.map((t) => { const k = n.get(t.key) ?? 0; n.set(t.key, k + 1); return k ? { ...t, key: `${t.key}#${k}` } : t; });
}

// ───────────────────────────── Nango ─────────────────────────────
/** Réponse d'erreur de Nango → une phrase courte : code et message, sans le reste de la charge utile. */
export function nangoError(status: number, body: string): string {
  let detail = "";
  try {
    const e = (JSON.parse(body) as { error?: { code?: unknown; message?: unknown } | string })?.error;
    detail = typeof e === "string" ? e : [e?.code, e?.message].filter((x) => typeof x === "string" && x).join(" : ");
  } catch { detail = body; }
  return `Nango ${status}${detail ? ` : ${detail.replace(/\s+/g, " ").slice(0, 160)}` : ""}`;
}
