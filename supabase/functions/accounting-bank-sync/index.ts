// accounting-bank-sync — banque ET compte de résultat d'un client lus dans SON logiciel comptable (Xero, QuickBooks
// Online, Zoho Books), via Nango → registre. Staff uniquement. Les jetons OAuth vivent chez Nango, jamais chez nous.
//  - mouvements bancaires signés → src_bank_transactions (source « xero_api » / « quickbooks_api » / « zoho_books_api »),
//    relus par le moteur comme ceux de Pennylane (préférés au relevé déposé, jamais les deux) ;
//  - solde actuel de chaque compte → solde de référence (cost_params.bank_anchors) : la trésorerie de tous les mois
//    se reconstitue sans saisie.
//  - compte de résultat de chaque mois → std_facts (ventes candidates au CA, charges et comptes pour le croisement).
// Une écriture comptable se corrige après coup (recatégorisée, supprimée) : chaque synchro REMPLACE la période lue.
// Body: { client_id, provider: "xero" | "quickbooks" | "zoho-books", org?: string, from?: "YYYY-MM-01" }  (défaut : 13 mois)
// Plusieurs organisations sur la connexion et aucune retenue pour ce dossier → { choose: [{ id, name }] } sans rien lire ;
// le choix (org) est ensuite gardé dans src_connections.external_account_id.

import { corsHeaders, json } from "../_shared/cors.ts";
import { requireDossierAccess } from "../_shared/guard.ts";
import { counterparty } from "../_shared/parsers.ts";
import {
  type AccBalance, type AccTx, qboLedgerRows, uniqueKeys, xeroBankSummaryBalances, xeroBankTransactionRows,
  xeroPaymentRows, xeroTransferRows, zohoBalance, zohoBankRows, pickOrg, type Org, nangoError,
} from "../_shared/accountingBank.ts";
import { monthRanges, pnlFacts, pnlSkeleton, qboPnl, qboPnlCurrency, sameEveryMonth, xeroPnl, zohoPnl, type PnlMonth } from "../_shared/accountingPnl.ts";
import { ratesToReporting } from "../_shared/fx.ts";

const NANGO_API_URL = Deno.env.get("NANGO_API_URL") ?? "https://api.nango.dev";
const NANGO_SECRET_KEY = Deno.env.get("NANGO_SECRET_KEY") ?? "";
const SOURCE: Record<string, string> = { xero: "xero_api", quickbooks: "quickbooks_api", "zoho-books": "zoho_books_api" };
const LABEL: Record<string, string> = { xero: "Xero", quickbooks: "QuickBooks", "zoho-books": "Zoho Books" };

// noBank : l'organisation n'a aucun compte bancaire. La banque n'est pas lue (et rien n'est effacé), mais le compte de
// résultat l'est quand même : rien ne bloque faute d'une pièce.
type Got = { txs: AccTx[]; balances: AccBalance[]; accounts: string[]; warnings: string[]; noBank?: boolean };
const noBank = (label: string): Got => ({ txs: [], balances: [], accounts: [], noBank: true,
  warnings: [`${label} : banque non lue, aucun compte bancaire dans la comptabilité (le compte de résultat est lu quand même)`] });
type Get = (path: string, headers?: Record<string, string>) => Promise<any>;

// Appel par le proxy Nango. Nango ne transmet au fournisseur que les en-têtes préfixés « Nango-Proxy- ».
function nango(connectionId: string, configKey: string, label: string): Get {
  return async (path, headers = {}) => {
    const h: Record<string, string> = { Authorization: `Bearer ${NANGO_SECRET_KEY}`, "Connection-Id": connectionId, "Provider-Config-Key": configKey };
    for (const [k, v] of Object.entries(headers)) h[`Nango-Proxy-${k}`] = v;
    for (let attempt = 0; attempt < 4; attempt++) {
      const r = await fetch(`${NANGO_API_URL}/proxy${path}`, { headers: h });
      if (r.status === 429 && attempt < 3) { await new Promise((ok) => setTimeout(ok, Math.min(Number(r.headers.get("retry-after") ?? 5), 20) * 1000)); continue; }
      const t = await r.text();
      if (!r.ok) throw Object.assign(new Error(`${label} ${r.status} : ${t.slice(0, 300)}`), { status: r.status });
      return t ? JSON.parse(t) : {};
    }
    throw new Error(`${label} : trop de requêtes, réessaie dans une minute.`);
  };
}
async function connectionConfig(connectionId: string, configKey: string): Promise<Record<string, any>> {
  const r = await fetch(`${NANGO_API_URL}/connection/${encodeURIComponent(connectionId)}?provider_config_key=${encodeURIComponent(configKey)}`,
    { headers: { Authorization: `Bearer ${NANGO_SECRET_KEY}` } });
  // Connexion illisible chez Nango (jeton expiré ou révoqué, connexion supprimée…) : la cause est gardée pour être
  // dite telle quelle, au lieu de laisser croire qu'il manque seulement un réglage.
  if (!r.ok) return { _error: nangoError(r.status, await r.text().catch(() => "")) };
  const c = await r.json().catch(() => ({}));
  return (c?.connection_config ?? {}) as Record<string, any>;
}
const ymd = (d: string) => d.split("-").map(Number);

// ───────────── Xero : écritures sur les comptes bancaires + solde BankSummary ─────────────
async function xero(get: Get, cfg: Record<string, any>, from: string, to: string): Promise<Got> {
  let tenant = String(cfg.org ?? cfg.tenant_id ?? "");
  if (!tenant) { const cs = await get("/connections"); tenant = String((cs ?? []).find((c: any) => c.tenantType === "ORGANISATION")?.tenantId ?? cs?.[0]?.tenantId ?? ""); }
  if (!tenant) throw new Error("Xero : aucune organisation autorisée sur cette connexion.");
  const H = { "Xero-Tenant-Id": tenant, Accept: "application/json" };
  const accRes = await get(`/api.xro/2.0/Accounts?where=${encodeURIComponent('Type=="BANK"')}`, H);
  const accounts = new Map<string, any>((accRes.Accounts ?? []).filter((a: any) => a.Status !== "ARCHIVED").map((a: any) => [String(a.AccountID), a]));
  if (!accounts.size) return noBank("Xero");
  const [y, m, d] = ymd(from);
  const since = encodeURIComponent(`Date>=DateTime(${y}, ${String(m).padStart(2, "0")}, ${String(d).padStart(2, "0")})`);
  const paged = async (path: string, key: string) => {
    const all: any[] = [];
    for (let page = 1; page <= 200; page++) {
      const res = await get(`${path}${path.includes("?") ? "&" : "?"}page=${page}`, H);
      const items = res[key] ?? []; all.push(...items);
      if (items.length < 100) break;
    }
    return all;
  };
  const warnings: string[] = [];
  const txs: AccTx[] = [
    ...xeroBankTransactionRows(await paged(`/api.xro/2.0/BankTransactions?where=${since}`, "BankTransactions"), accounts),
    ...xeroPaymentRows(await paged(`/api.xro/2.0/Payments?where=${since}`, "Payments"), accounts),
  ];
  try { txs.push(...xeroTransferRows((await get(`/api.xro/2.0/BankTransfers?where=${since}`, H)).BankTransfers ?? [], accounts)); }
  catch (e) { warnings.push(`virements entre comptes non lus (${e instanceof Error ? e.message.slice(0, 120) : e}) : vérifie l'autorisation « bank transfers » de l'appli Xero`); }
  let balances: AccBalance[] = [];
  try { balances = xeroBankSummaryBalances((await get(`/api.xro/2.0/Reports/BankSummary?fromDate=${to}&toDate=${to}`, H)).Reports?.[0], accounts); }
  catch (e) { warnings.push(`soldes non lus (${e instanceof Error ? e.message.slice(0, 120) : e}) : il faut l'accès aux rapports (rôle de l'utilisateur Xero et autorisation « bank summary »)`); }
  return { txs: txs.filter((t) => t.date >= from && t.date <= to), balances, accounts: [...accounts.values()].map((a) => String(a.Name)), warnings };
}

// ───────────── QuickBooks Online : grand livre de chaque compte bancaire + CurrentBalance ─────────────
async function quickbooks(get: Get, cfg: Record<string, any>, from: string, to: string): Promise<Got> {
  const realm = String(cfg.realmId ?? "");
  if (!/^\d+$/.test(realm)) throw new Error(cfg._error
    ? `QuickBooks : la connexion ne répond plus (${cfg._error}) — reconnecte la source.`
    : "QuickBooks : identifiant de société (realmId) absent de la connexion — reconnecte la source.");
  const base = `/v3/company/${realm}`;
  const q = encodeURIComponent("select * from Account where AccountType = 'Bank'");
  const res = await get(`${base}/query?query=${q}&minorversion=75`, { Accept: "application/json" });
  const accs = ((res.QueryResponse?.Account ?? []) as any[]).filter((a) => a.Active !== false);
  if (!accs.length) return noBank("QuickBooks");
  const txs: AccTx[] = [];
  for (const a of accs) {
    const rep = await get(`${base}/reports/GeneralLedger?account=${a.Id}&start_date=${from}&end_date=${to}&accounting_method=Cash`
      + `&columns=tx_date,txn_type,doc_num,name,memo,subt_nat_amount&minorversion=75`, { Accept: "application/json" });
    txs.push(...qboLedgerRows(rep, { id: String(a.Id), name: String(a.Name), currency: a.CurrencyRef?.value ?? null }));
  }
  return { txs, accounts: accs.map((a) => String(a.Name)), warnings: [],
    balances: accs.filter((a) => isFinite(Number(a.CurrentBalance))).map((a) => ({ account: String(a.Name), balance: Math.round(Number(a.CurrentBalance) * 100) / 100, currency: a.CurrencyRef?.value ?? null })) };
}

// ───────────── Zoho Books : lignes du flux bancaire de chaque compte + solde ─────────────
async function zohoBooks(get: Get, cfg: Record<string, any>, from: string, to: string): Promise<Got> {
  if (!cfg.org) throw new Error("Zoho Books : aucune organisation choisie pour ce dossier.");
  const oid = encodeURIComponent(String(cfg.org));
  const accs = (((await get(`/books/v3/bankaccounts?organization_id=${oid}&filter_by=Status.Active`)).bankaccounts ?? []) as any[])
    .filter((a) => String(a.account_type ?? "bank") === "bank");
  if (!accs.length) return noBank("Zoho Books");
  const txs: AccTx[] = []; const balances: AccBalance[] = [];
  for (const a of accs) {
    const list: any[] = [];
    for (let page = 1; page <= 300; page++) {
      const res = await get(`/books/v3/banktransactions?organization_id=${oid}&account_id=${encodeURIComponent(a.account_id)}`
        + `&date_start=${from}&date_end=${to}&filter_by=Status.All&sort_column=date&page=${page}&per_page=200`);
      list.push(...(res.banktransactions ?? []));
      if (!res.page_context?.has_more_page) break;
    }
    const acc = { name: String(a.account_name), currency: a.currency_code ?? null };
    txs.push(...zohoBankRows(list, acc));
    balances.push({ account: acc.name, balance: zohoBalance(a), currency: acc.currency });
  }
  return { txs, balances, accounts: accs.map((a) => String(a.account_name)), warnings: [] };
}

// ───────────── Compte de résultat mois par mois → ventes (candidat au CA) et charges de contrôle ─────────────
// La comptabilité est une source de plus pour le croisement, jamais la seule lue : le moteur la compare à la caisse,
// aux pièces et à la banque. Un échec ici ne casse pas la lecture de la banque : il devient un avertissement.
type PnlSource = {
  doc: string;                                                   // « xero:<organisation> » : d'où viennent les faits
  month: (m: { start: string; end: string }) => Promise<unknown>; // rapport d'un mois, en comptabilité d'engagement
  parse: (res: unknown) => PnlMonth | null;
  currency: () => Promise<string>;                               // devise de tenue de la comptabilité
  denied?: string;                                               // quoi faire si le rapport est refusé (401 / 403)
};
function pnlSource(provider: string, get: Get, cfg: Record<string, any>): PnlSource | null {
  if (provider === "zoho-books" && cfg.org) {
    const org = String(cfg.org), oid = encodeURIComponent(org);
    return { doc: `zoho-books:${org}`, parse: zohoPnl,
      month: (m) => get(`/books/v3/reports/profitandloss?organization_id=${oid}&from_date=${m.start}&to_date=${m.end}&cash_based=false`),
      currency: async () => {
        const orgs = ((await get("/books/v3/organizations")).organizations ?? []) as { organization_id?: unknown; currency_code?: unknown }[];
        return String(orgs.find((o) => String(o.organization_id) === org)?.currency_code ?? "");
      } };
  }
  if (provider === "xero" && (cfg.org ?? cfg.tenant_id)) {
    const tenant = String(cfg.org ?? cfg.tenant_id);
    const H = { "Xero-Tenant-Id": tenant, Accept: "application/json" };
    return { doc: `xero:${tenant}`, parse: xeroPnl,
      // Mise en page standard : les sections gardent leurs titres d'origine même si le client a personnalisé son rapport.
      month: (m) => get(`/api.xro/2.0/Reports/ProfitAndLoss?fromDate=${m.start}&toDate=${m.end}&standardLayout=true&paymentsOnly=false`, H),
      currency: async () => String((await get("/api.xro/2.0/Organisation", H)).Organisations?.[0]?.BaseCurrency ?? ""),
      denied: "le compte de résultat est refusé : ajoute l'autorisation « accounting.reports.profitandloss.read » à l'intégration Xero dans Nango, puis reconnecte l'organisation" };
  }
  if (provider === "quickbooks" && /^\d+$/.test(String(cfg.realmId ?? ""))) {
    const realm = String(cfg.realmId);
    let cur = "";
    return { doc: `quickbooks:${realm}`, parse: qboPnl,
      month: async (m) => {
        const res = await get(`/v3/company/${realm}/reports/ProfitAndLoss?start_date=${m.start}&end_date=${m.end}&accounting_method=Accrual&minorversion=75`, { Accept: "application/json" });
        cur ||= qboPnlCurrency(res);
        return res;
      },
      currency: async () => cur,
      denied: "le compte de résultat est refusé : vérifie le rôle de l'utilisateur QuickBooks (accès aux rapports) puis reconnecte la source" };
  }
  return null;
}
async function accountingPnl(src: PnlSource, label: string, admin: any, client_id: string, source: string, from: string, to: string, replaceAll: boolean):
  Promise<{ months: string[]; warning?: string }> {
  try {
    const byMonth: Record<string, PnlMonth> = {};
    for (const m of monthRanges(from, to)) {
      const res = await src.month(m);
      const p = src.parse(res);
      if (!p) return { months: [], warning: `${label} : compte de résultat non reconnu (${pnlSkeleton(res)}), ventes non lues.` };
      byMonth[m.period] = p;
    }
    if (sameEveryMonth(byMonth)) return { months: [], warning: `${label} : le compte de résultat renvoie le même total chaque mois (dates ignorées), ventes non lues.` };
    const cur = (await src.currency()).toUpperCase();
    const { data: client } = await admin.from("clients").select("currency").eq("id", client_id).maybeSingle();
    const reporting = String((client as { currency?: string } | null)?.currency ?? "EUR").toUpperCase();
    // Taux du mois pour les mois récents ; au-delà de la fenêtre publiée (90 jours), le plus ancien taux connu sert
    // pour tous les mois antérieurs : inutile de le redemander à chaque mois.
    const factor: Record<string, number> = {};
    const old = new Date(Date.now() - 100 * 86400000).toISOString().slice(0, 10);
    let oldFactor: number | null = null;
    if (cur && cur !== reporting) for (const period of Object.keys(byMonth).sort().reverse()) {
      if (period < old && oldFactor != null) { factor[period] = oldFactor; continue; }
      const f = (await ratesToReporting(period, reporting)).factor[cur];
      if (!f) return { months: [], warning: `${label} : pas de taux de change ${cur} → ${reporting}, ventes non enregistrées.` };
      factor[period] = f;
      if (period < old) oldFactor = f;
    }
    const facts = pnlFacts(byMonth, { client_id, source, doc: src.doc, factorOf: (p) => factor[p] ?? 1 });
    // Remplacement : une écriture corrigée ou supprimée dans la comptabilité disparaît aussi ici.
    let del = admin.from("std_facts").delete().eq("client_id", client_id).eq("source", source).is("file_id", null);
    if (!replaceAll) del = del.gte("period", `${from.slice(0, 7)}-01`);
    const { error: delErr } = await del;
    if (delErr) throw delErr;
    for (let i = 0; i < facts.length; i += 500) {
      const { error } = await admin.from("std_facts").upsert(facts.slice(i, i + 500), { onConflict: "dedup_key" });
      if (error) throw error;
    }
    return { months: [...new Set(facts.filter((x) => x.concept === "ca").map((x) => x.period))].sort() };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn(`compte de résultat ${label} :`, msg);
    const status = (e as { status?: number } | null)?.status;
    if (src.denied && (status === 401 || status === 403)) return { months: [], warning: `${label} : ventes non lues, ${src.denied}.` };
    return { months: [], warning: `${label} : ventes non lues (${msg.slice(0, 200)}).` };
  }
}

// Organisations autorisées sur la connexion (null : une seule par construction, cas de QuickBooks).
async function listOrgs(provider: string, get: Get): Promise<Org[] | null> {
  if (provider === "xero") return ((await get("/connections")) ?? [] as any[])
    .filter((c: any) => !c.tenantType || c.tenantType === "ORGANISATION")
    .map((c: any) => ({ id: String(c.tenantId), name: String(c.tenantName ?? c.tenantId) }));
  if (provider === "zoho-books") return ((await get("/books/v3/organizations")).organizations ?? [])
    .map((o: any) => ({ id: String(o.organization_id), name: String(o.name ?? o.organization_id) }));
  return null;
}

const READERS: Record<string, (get: Get, cfg: Record<string, any>, from: string, to: string) => Promise<Got>> = { xero, quickbooks, "zoho-books": zohoBooks };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  let connId: string | null = null; let adminRef: any = null;
  try {
    const body = await req.json().catch(() => ({}));
    const client_id: string | undefined = body.client_id; const provider = String(body.provider ?? "");
    if (!READERS[provider]) return json({ error: `provider inconnu : ${provider} (xero, quickbooks ou zoho-books)` }, 400);
    // Équipe dans son périmètre, ou le client sur SON dossier (juste après avoir branché son logiciel).
    const guard = await requireDossierAccess(req, client_id);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin } = guard; adminRef = admin;
    if (!client_id) return json({ error: "client_id requis" }, 400);
    if (!NANGO_SECRET_KEY) return json({ error: "NANGO_SECRET_KEY manquant côté serveur." }, 500);
    const now = new Date();
    const from: string = body.from ?? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 13, 1)).toISOString().slice(0, 10);
    const to = now.toISOString().slice(0, 10);

    const { data: conn } = await admin.from("src_connections").select("id, nango_connection_id, external_account_id")
      .eq("client_id", client_id).eq("provider", provider).eq("status", "active").maybeSingle();
    if (!conn?.nango_connection_id) return json({ error: `Aucun compte ${LABEL[provider]} connecté pour ce client.` }, 404);
    connId = conn.id;

    const cfg = await connectionConfig(conn.nango_connection_id, provider);
    const get = nango(conn.nango_connection_id, provider, LABEL[provider]);
    // Organisation : celle demandée (body.org), sinon celle déjà retenue pour ce dossier, sinon la seule autorisée.
    const orgs = await listOrgs(provider, get);
    let org: Org | undefined;
    if (orgs) {
      const pick = pickOrg(orgs, typeof body.org === "string" && body.org ? body.org : conn.external_account_id);
      if (pick.choose) return json({ choose: pick.choose, provider });
      if (!pick.org) throw new Error(`${LABEL[provider]} : aucune organisation autorisée sur cette connexion.`);
      org = pick.org; cfg.org = org.id;
    }
    const switched = !!(org && conn.external_account_id && org.id !== conn.external_account_id);
    const got = await READERS[provider](get, cfg, from, to);
    const source = SOURCE[provider];
    const rows = uniqueKeys(got.txs).map((t) => ({ client_id, source, account: t.account, tx_date: t.date, amount: t.amount, currency: t.currency,
      label: t.label, counterparty: counterparty(t.label), dedup_key: `${client_id}|${t.key}` }));

    // Remplacement de la période : ce qui a été corrigé ou supprimé dans la compta disparaît aussi ici.
    // Changement d'organisation : tout l'historique de l'ancienne disparaît, pas seulement la période relue.
    // Aucun compte bancaire : la banque n'est pas touchée (sauf changement d'organisation).
    if (!got.noBank || switched) {
      let del = admin.from("src_bank_transactions").delete().eq("client_id", client_id).eq("source", source);
      if (!switched) del = del.gte("tx_date", from);
      const { error: delErr } = await del;
      if (delErr) throw delErr;
    }
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await admin.from("src_bank_transactions").upsert(rows.slice(i, i + 500), { onConflict: "dedup_key" });
      if (error) throw error;
    }
    // Soldes de référence : solde actuel de chaque compte, daté d'aujourd'hui.
    if (got.balances.length) {
      const { data: cl } = await admin.from("clients").select("cost_params").eq("id", client_id).maybeSingle();
      const cp = { ...(((cl as { cost_params?: Record<string, unknown> } | null)?.cost_params) ?? {}) } as { bank_anchors?: { account: string; date: string; balance: number; source?: string }[] };
      const names = new Set(got.balances.map((b) => b.account));
      cp.bank_anchors = [...(cp.bank_anchors ?? []).filter((a) => a.source !== source && !names.has(a.account)), ...got.balances.map((b) => ({ account: b.account, date: to, balance: b.balance, source }))];
      await admin.from("clients").update({ cost_params: cp }).eq("id", client_id);
    }
    // Ventes et charges selon la comptabilité : une source de plus pour le croisement du mois.
    let salesMonths: string[] = [];
    const pnlSrc = pnlSource(provider, get, cfg);
    if (pnlSrc) {
      const pnl = await accountingPnl(pnlSrc, LABEL[provider], admin, client_id, source, from, to, switched);
      salesMonths = pnl.months;
      if (pnl.warning) got.warnings.push(pnl.warning);
    }
    await admin.from("src_connections").update({ last_synced_at: new Date().toISOString(), last_error: got.warnings.length ? got.warnings.join(" ; ").slice(0, 500) : null,
      ...(org ? { external_account_id: org.id } : {}) }).eq("id", conn.id);
    return json({ ok: true, provider, from, org: org?.name ?? null, transactions: rows.length, accounts: got.accounts, anchors: got.balances.length, warnings: got.warnings, sales_months: salesMonths,
      months: [...new Set(rows.map((r) => String(r.tx_date).slice(0, 7)))].sort().map((m) => `${m}-01`) });
  } catch (e) {
    console.error("accounting-bank-sync:", e);
    const msg = e instanceof Error ? e.message : String(e);
    if (connId && adminRef) await adminRef.from("src_connections").update({ last_error: msg.slice(0, 500) }).eq("id", connId);
    return json({ error: msg }, 500);
  }
});
