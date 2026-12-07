// COMPTE DE RÉSULTAT d'un logiciel comptable (Zoho Books, Xero, QuickBooks Online) → faits du registre. Module PUR.
// La comptabilité devient une source de plus pour le croisement : son chiffre d'affaires est un candidat au CA
// (priorité 90 : sous un rapport de caisse déposé, 100, et sous une caisse ou une boutique en direct, 110), et
// ses charges servent de contrôle face aux charges lues dans les pièces et la banque. Jamais additionnée.
import type { Fact } from "./registry.ts";

export const ACCOUNTING_PNL_PRIORITY = 90;
/** Préfixe des faits « un compte du compte de résultat » : `_acct|section|nom du compte`. */
export const ACCT_PREFIX = "_acct|";

export type PnlMonth = {
  revenue: number;       // produits d'exploitation (ventes), hors taxes
  cogs: number;          // coût des ventes
  opex: number;          // charges d'exploitation
  otherIncome: number;   // produits hors exploitation
  otherExpense: number;  // charges hors exploitation
  net: number | null;    // résultat net s'il est donné
  accounts: PnlAccount[]; // comptes de chaque section, avec leur montant du mois
};
export type PnlSection = "revenue" | "cogs" | "opex" | "otherIncome" | "otherExpense";
export type PnlAccount = { section: PnlSection; name: string; amount: number };

const r2 = (x: number) => Math.round(x * 100) / 100;
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/[\s,]/g, ""));
  return isFinite(n) ? n : null;
};
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

type Node = Record<string, unknown>;
const childrenOf = (n: Node): Node[] => {
  for (const k of ["account_transactions", "accounts", "sub_accounts", "children"]) if (Array.isArray(n[k])) return n[k] as Node[];
  return [];
};
const nameOf = (n: Node) => norm(n.name ?? n.account_name ?? n.total_label);
const totalOf = (n: Node) => num(n.total ?? n.amount ?? n.total_amount);

// Sections du compte de résultat Zoho Books (en anglais ou en français selon la langue de l'organisation).
const SECTIONS: [PnlSection, RegExp][] = [
  ["otherIncome", /^(non operating income|other income|produits hors exploitation|autres produits)$/],
  ["otherExpense", /^(non operating expenses?|other expenses?|charges hors exploitation|autres charges)$/],
  ["revenue", /^(operating income|income|revenue|revenus?|produits d exploitation|revenus? d exploitation)$/],
  ["cogs", /^(cost of goods sold|cost of sales|cout des marchandises vendues|cout des ventes|cout des biens vendus)$/],
  ["opex", /^(operating expenses?|expenses?|charges d exploitation|depenses d exploitation)$/],
];

/** Compte de résultat Zoho Books (`/reports/profitandloss`) → totaux du mois. `null` si la forme n'est pas reconnue
 *  (aucune des sections attendues) : on ne devine pas un chiffre d'affaires. */
export function zohoPnl(res: unknown): PnlMonth | null {
  const root = (res as Node | null)?.profit_and_loss;
  if (!Array.isArray(root)) return null;
  const out: PnlMonth = { revenue: 0, cogs: 0, opex: 0, otherIncome: 0, otherExpense: 0, net: null, accounts: [] };
  // Comptes d'une section : les feuilles de l'arbre (un compte parent n'est qu'un sous-total de ses sous-comptes).
  const leaves = (section: PnlSection, nodes: Node[]) => {
    for (const n of nodes) {
      const kids = childrenOf(n);
      if (kids.length) { leaves(section, kids); continue; }
      const t = totalOf(n), name = String(n.name ?? n.account_name ?? "").trim();
      if (t != null && t !== 0 && name) out.accounts.push({ section, name, amount: r2(t) });
    }
  };
  const seen = new Set<string>();
  const walk = (nodes: Node[]) => {
    for (const n of nodes) {
      const name = nameOf(n);
      if (/^net (profit|loss|profit loss|income)$|^resultat net$/.test(name)) { const t = totalOf(n); if (t != null) out.net = r2(t); }
      const hit = SECTIONS.find(([, re]) => re.test(name));
      const t = totalOf(n);
      if (hit && t != null && !seen.has(hit[0])) { out[hit[0]] = r2(t); seen.add(hit[0]); leaves(hit[0], childrenOf(n)); continue; }
      walk(childrenOf(n));
    }
  };
  walk(root as Node[]);
  // Un compte parent qui porte ses propres écritures n'est pas une feuille : l'écart entre le total de la section
  // et la somme de ses comptes est gardé sous un nom explicite, pour que rien ne disparaisse.
  for (const sec of seen) {
    const diff = r2(out[sec as PnlSection] - out.accounts.filter((a) => a.section === sec).reduce((t, a) => t + a.amount, 0));
    if (Math.abs(diff) > 0.01) out.accounts.push({ section: sec as PnlSection, name: "Autres comptes de la section", amount: diff });
  }
  return seen.size ? out : null;
}

// Xero et QuickBooks : titre d'une section (« Less Operating Expenses », « Plus Other Income »…) → section.
// Les intitulés supplémentaires couvrent les éditions régionales ; un titre inconnu qui porte des montants
// fait échouer la lecture plutôt que de donner un compte de résultat amputé.
const MORE_SECTIONS: [PnlSection, RegExp][] = [
  ["revenue", /^(trading income|sales|turnover)$/],
  ["cogs", /^(direct costs?|cost of revenue|cogs)$/],
  ["opex", /^(overheads?|administrative (costs?|expenses?)|operating costs?)$/],
];
const sectionOfTitle = (title: unknown): PnlSection | null => {
  const t = norm(title).replace(/^(less|plus|add|minus|total) /, "");
  return (SECTIONS.find(([, re]) => re.test(t)) ?? MORE_SECTIONS.find(([, re]) => re.test(t)))?.[0] ?? null;
};
const SUBTOTAL_TITLE = /^(gross (profit|loss)|operating (profit|loss)|net (operating |other )?(income|profit|loss))$/;
const emptyMonth = (): PnlMonth => ({ revenue: 0, cogs: 0, opex: 0, otherIncome: 0, otherExpense: 0, net: null, accounts: [] });
// Écart entre le total d'une section et la somme de ses comptes : gardé sous un nom explicite.
const keepRemainders = (out: PnlMonth, sections: Iterable<PnlSection>) => {
  for (const sec of sections) {
    const diff = r2(out[sec] - out.accounts.filter((a) => a.section === sec).reduce((t, a) => t + a.amount, 0));
    if (Math.abs(diff) > 0.01) out.accounts.push({ section: sec, name: "Autres comptes de la section", amount: diff });
  }
};

/** Compte de résultat Xero (`/Reports/ProfitAndLoss`, une seule période, mise en page standard) → totaux du mois.
 *  Lignes : en-tête, puis des sections titrées (« Income », « Less Cost of Sales », « Plus Other Income »,
 *  « Less Operating Expenses ») faites de comptes et d'un total ; les sections sans titre portent la marge brute
 *  et le résultat net. `null` si la forme n'est pas reconnue ou si une section inconnue porte des montants. */
export function xeroPnl(res: unknown): PnlMonth | null {
  const rows = ((res as Node | null)?.Reports as Node[] | undefined)?.[0]?.Rows;
  if (!Array.isArray(rows)) return null;
  const cell = (r: Node, i: number) => (Array.isArray(r.Cells) ? (r.Cells as Node[])[i]?.Value : undefined);
  const out = emptyMonth();
  const seen = new Set<PnlSection>();
  for (const s of rows as Node[]) {
    if (s.RowType !== "Section") continue;
    const inner = Array.isArray(s.Rows) ? (s.Rows as Node[]) : [];
    if (!norm(s.Title)) {
      for (const r of inner) if (/^net (profit|loss|income)/.test(norm(cell(r, 0)))) { const t = num(cell(r, 1)); if (t != null) out.net = r2(t); }
      continue;
    }
    const accounts = inner.filter((r) => r.RowType === "Row").map((r) => ({ name: String(cell(r, 0) ?? "").trim(), amount: num(cell(r, 1)) ?? 0 }));
    const summary = inner.find((r) => r.RowType === "SummaryRow");
    const total = (summary ? num(cell(summary, 1)) : null) ?? accounts.reduce((t, a) => t + a.amount, 0);
    const sec = sectionOfTitle(s.Title);
    if (!sec) { if (total !== 0 || accounts.some((a) => a.amount !== 0)) return null; continue; }
    out[sec] = r2(out[sec] + total); seen.add(sec);
    for (const a of accounts) if (a.amount !== 0 && a.name) out.accounts.push({ section: sec, name: a.name, amount: r2(a.amount) });
  }
  keepRemainders(out, seen);
  return out;
}

const QBO_GROUPS: Record<string, PnlSection> = { Income: "revenue", COGS: "cogs", Expenses: "opex", OtherIncome: "otherIncome", OtherExpenses: "otherExpense" };
const QBO_SUBTOTALS = new Set(["GrossProfit", "NetOperatingIncome", "NetOtherIncome", "NetIncome"]);

/** Compte de résultat QuickBooks Online (`/reports/ProfitAndLoss`, une seule colonne) → totaux du mois.
 *  Chaque ligne de premier niveau est une section repérée par `group` (Income, COGS, Expenses, OtherIncome,
 *  OtherExpenses) ; les autres groupes sont des sous-totaux, dont le résultat net. Un compte parent est une
 *  section imbriquée : ses propres écritures sont dans son en-tête, ses sous-comptes dans ses lignes.
 *  `null` si la forme n'est pas reconnue ou si une section inconnue porte des montants. */
export function qboPnl(res: unknown): PnlMonth | null {
  const root = res as Node | null;
  if (!root || typeof root.Header !== "object" || root.Header == null || typeof root.Rows !== "object" || root.Rows == null) return null;
  const top = (root.Rows as Node).Row ?? [];
  if (!Array.isArray(top)) return null;
  const col = (n: unknown, i: number) => { const cd = (n as Node | null)?.ColData; return Array.isArray(cd) ? (cd as Node[])[i]?.value : undefined; };
  const rowsOf = (n: Node): Node[] => { const r = (n.Rows as Node | undefined)?.Row; return Array.isArray(r) ? (r as Node[]) : []; };
  const out = emptyMonth();
  const seen = new Set<PnlSection>();
  const leaves = (section: PnlSection, nodes: Node[]) => {
    for (const n of nodes) {
      const nested = n.Rows != null || n.Header != null;
      const name = String(col(nested ? n.Header : n, 0) ?? "").trim();
      const amount = num(col(nested ? n.Header : n, 1));
      if (amount != null && amount !== 0 && name) out.accounts.push({ section, name, amount: r2(amount) });
      if (nested) leaves(section, rowsOf(n));
    }
  };
  for (const s of top as Node[]) {
    const group = String(s.group ?? "");
    const total = num(col(s.Summary, 1));
    if (group === "NetIncome") { if (total != null) out.net = r2(total); continue; }
    if (QBO_SUBTOTALS.has(group)) continue;
    const title = col(s.Header, 0) ?? col(s.Summary, 0);
    const sec = QBO_GROUPS[group] ?? sectionOfTitle(title);
    if (!sec && SUBTOTAL_TITLE.test(norm(title))) { if (/^net (income|profit|loss)$/.test(norm(title)) && total != null) out.net = r2(total); continue; }
    if (!sec) { if ((total ?? 0) !== 0 || rowsOf(s).length) return null; continue; }
    const before = out.accounts.length;
    leaves(sec, rowsOf(s));
    out[sec] = r2(out[sec] + (total ?? out.accounts.slice(before).reduce((t, a) => t + a.amount, 0))); seen.add(sec);
  }
  keepRemainders(out, seen);
  return out;
}

/** Devise de tenue de la comptabilité QuickBooks, lue dans l'en-tête du rapport. */
export const qboPnlCurrency = (res: unknown): string => String(((res as Node | null)?.Header as Node | undefined)?.Currency ?? "").toUpperCase();

/** Noms des sections de premier et de second niveau, sans montant : pour diagnostiquer une forme non reconnue.
 *  Reconnaît les trois formes (Zoho Books, Xero, QuickBooks). */
export function pnlSkeleton(res: unknown): string {
  const o = (res as Node | null) ?? {};
  const xero = (o.Reports as Node[] | undefined)?.[0]?.Rows;
  if (Array.isArray(xero)) return `sections : ${(xero as Node[]).filter((r) => r.RowType === "Section").map((r) => norm(r.Title) || "(sans titre)").join(" | ").slice(0, 300)}`;
  const qbo = (o.Rows as Node | undefined)?.Row;
  if (Array.isArray(qbo)) return `groupes : ${(qbo as Node[]).map((r) => String(r.group ?? norm(((r.Header as Node | undefined)?.ColData as Node[] | undefined)?.[0]?.value) ?? "?")).join(" | ").slice(0, 300)}`;
  const root = o.profit_and_loss;
  if (!Array.isArray(root)) return `clés : ${Object.keys(o).slice(0, 8).join(", ") || "aucune"}`;
  return (root as Node[]).map((n) => `${nameOf(n)} [${childrenOf(n).map(nameOf).join(" | ")}]`).join(" ; ").slice(0, 300);
}

/** Mois (« AAAA-MM-01 ») du premier au dernier jour donnés, avec leurs bornes ; le dernier mois s'arrête à `to`. */
export function monthRanges(from: string, to: string): { period: string; start: string; end: string }[] {
  const out: { period: string; start: string; end: string }[] = [];
  const d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
  const last = `${to.slice(0, 7)}-01`;
  for (let i = 0; i < 36; i++) {
    const period = d.toISOString().slice(0, 10);
    if (period > last) break;
    const e = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    out.push({ period, start: period, end: e > to ? to : e });
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

/** Garde-fou : si le filtre de dates est ignoré, chaque mois renvoie le même cumul. Trois mois actifs identiques
 *  au centime sur les ventes ET les charges ne sont pas une coïncidence. */
export function sameEveryMonth(byMonth: Record<string, PnlMonth>): boolean {
  const active = Object.values(byMonth).filter((m) => m.revenue !== 0 || m.cogs !== 0 || m.opex !== 0);
  if (active.length < 3) return false;
  const k = (m: PnlMonth) => `${m.revenue}|${m.cogs}|${m.opex}`;
  return active.every((m) => k(m) === k(active[0]));
}

/** Mois comptables → faits. `ca` est un candidat au chiffre d'affaires ; les concepts « _acc_… » ne servent qu'aux
 *  contrôles croisés. Un mois sans aucune écriture ne produit rien, et des ventes nulles ne produisent pas de CA à 0
 *  (comptabilité pas encore tenue pour ce mois : ce n'est pas un chiffre d'affaires nul). */
export function pnlFacts(byMonth: Record<string, PnlMonth>, ctx: { client_id: string; source: string; doc: string; factorOf?: (period: string) => number }): Fact[] {
  const out: Fact[] = [];
  // factorOf : conversion de la devise de la comptabilité vers la devise de reporting du dossier, au taux du mois.
  const push = (period: string, concept: string, amount: number) => out.push({
    client_id: ctx.client_id, period, concept, amount: r2(amount * (ctx.factorOf?.(period) ?? 1)), source: ctx.source, source_doc: ctx.doc,
    role: "revenue", exclusive: true, priority: ACCOUNTING_PNL_PRIORITY, file_id: null, basis: "engagement",
    dedup_key: `${ctx.client_id}|${ctx.source}|${ctx.doc}|${concept}|${period}` });
  for (const [period, m] of Object.entries(byMonth)) {
    const charges = m.cogs + m.opex;
    if (m.revenue === 0 && charges === 0 && m.otherIncome === 0 && m.otherExpense === 0) continue;
    if (m.revenue > 0) push(period, "ca", m.revenue);
    push(period, "_acc_revenue", m.revenue);
    push(period, "_acc_cogs", m.cogs);
    push(period, "_acc_opex", m.opex);
    if (m.otherIncome) push(period, "_acc_other_income", m.otherIncome);
    if (m.otherExpense) push(period, "_acc_other_expense", m.otherExpense);
    if (m.net != null) push(period, "_acc_net", m.net);
    // Détail par compte : c'est lui qui est rangé dans les postes du secteur à la lecture du mois.
    // Deux comptes de même nom dans une section (sous deux parents) : un seul fait, montants additionnés.
    const byName = new Map<string, number>();
    for (const a of m.accounts) { const k = `${ACCT_PREFIX}${a.section}|${a.name.replace(/\|/g, "/").slice(0, 80)}`; byName.set(k, (byName.get(k) ?? 0) + a.amount); }
    for (const [k, amount] of byName) push(period, k, amount);
  }
  return out;
}

/** Nom lisible de la source comptable d'un fait (« zoho_books_api » → « Zoho Books »). */
export const ACCOUNTING_PNL_LABELS: Record<string, string> = { zoho_books_api: "Zoho Books", xero_api: "Xero", quickbooks_api: "QuickBooks" };

/** Fait « compte » → compte (section, nom, montant), ou null si ce n'en est pas un. */
export function accountOfConcept(concept: string, amount: number): PnlAccount | null {
  if (!concept.startsWith(ACCT_PREFIX)) return null;
  const [section, ...rest] = concept.slice(ACCT_PREFIX.length).split("|");
  const name = rest.join("|");
  return name && ["revenue", "cogs", "opex", "otherIncome", "otherExpense"].includes(section) ? { section: section as PnlSection, name, amount } : null;
}

// ───────── Comptes → postes du secteur ─────────
// Restauration : chaque compte de charges est rangé dans un poste par son intitulé ; ce qui n'entre nulle part
// va dans « autres charges d'exploitation ». Amortissements et provisions ne sont pas des charges du mois au sens
// du rapport (ni décaissés ni pilotables) : ils sont laissés de côté et nommés.
const RESTO_RULES: [string, RegExp][] = [
  ["payroll", /salar|wages?|payroll|staff|employee|personnel|\bpaie\b|masse salariale|\bmpf\b|pension|gratuity|bonus|social (security|charges)|charges sociales|cotisation|recruit|medical insurance|labou?r/i],
  ["rent", /\brent\b|loyer|\blease\b|\bbail\b|occupancy|management fee|\brates\b|service charge.*(building|immeuble)/i],
  ["energy", /utilit|electric|[ée]lectri|\bgas\b|\bgaz\b|water|\beau\b|energy|[ée]nergie|fluides|\bdewa\b|\bsewa\b|towngas/i],
  ["delivery_fees", /(deliver|livraison|aggregat|talabat|deliveroo|foodpanda|keeta|uber ?eats|careem|noon food).*(commission|fee|frais)|(commission|fee|frais).*(deliver|livraison|aggregat|plate?forme?)/i],
  ["payment_fees", /merchant|card (fees?|charges?|processing)|payment (fees?|processing|gateway)|frais (de |d['’])?(paiement|encaissement|mon[ée]tique)|stripe|\bpos (fees?|charges?)\b|commission (cb|carte)/i],
  ["marketing", /marketing|advertis|publicit|promotion|communication|social media|influenc|\bpr\b|branding/i],
];
const NOT_A_MONTHLY_COST = /depreciat|amorti|provision|impairment|d[ée]pr[ée]ciation|exchange (gain|loss)|[ée]cart de change/i;

/** Amortissements, provisions, écarts de change : ni décaissés ni pilotables, jamais comparés aux charges du mois. */
export const isNotMonthlyCost = (accountName: string): boolean => NOT_A_MONTHLY_COST.test(accountName);

export type AccountingLines = { values: Record<string, number>; sources: Record<string, string>; excluded: PnlAccount[] };

/** Comptes du mois → postes d'un restaurant, avec pour chaque poste les comptes qui le composent (provenance). */
export function restaurantLinesFromAccounts(accounts: PnlAccount[], totals: { revenue?: number | null } = {}): AccountingLines {
  const by: Record<string, PnlAccount[]> = {};
  const excluded: PnlAccount[] = [];
  for (const a of accounts) {
    if (a.section === "otherIncome" || a.section === "otherExpense") continue; // hors exploitation : pas un poste du mois
    if (a.section === "revenue") { (by.ca ??= []).push(a); continue; }
    if (NOT_A_MONTHLY_COST.test(a.name)) { excluded.push(a); continue; }
    if (a.section === "cogs") { (by.food_cost ??= []).push(a); continue; }
    const hit = RESTO_RULES.find(([, re]) => re.test(a.name));
    (by[hit ? hit[0] : "other_opex"] ??= []).push(a);
  }
  const fmt = (n: number) => Math.round(n).toLocaleString("fr-FR");
  const values: Record<string, number> = {}, sources: Record<string, string> = {};
  for (const [k, list] of Object.entries(by)) {
    const total = r2(list.reduce((s, a) => s + a.amount, 0));
    if (total === 0) continue;
    values[k] = total;
    const top = [...list].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
    sources[k] = `compte de résultat du mois · ${top.slice(0, 4).map((a) => `${a.name} ${fmt(a.amount)}`).join(" + ")}${top.length > 4 ? ` + ${top.length - 4} autres comptes` : ""}`;
  }
  // Ventes sans détail par compte : le total de la section fait l'affaire.
  if (values.ca == null && typeof totals.revenue === "number" && totals.revenue > 0) { values.ca = r2(totals.revenue); sources.ca = "compte de résultat du mois · produits d'exploitation"; }
  return { values, sources, excluded };
}
