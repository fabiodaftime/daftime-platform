// COMPTE DE RÉSULTAT d'un logiciel comptable (Zoho Books…) → faits du registre. Module PUR.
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

/** Noms des sections de premier et de second niveau, sans montant : pour diagnostiquer une forme non reconnue. */
export function pnlSkeleton(res: unknown): string {
  const root = (res as Node | null)?.profit_and_loss;
  if (!Array.isArray(root)) return `clés : ${Object.keys((res as Node | null) ?? {}).slice(0, 8).join(", ") || "aucune"}`;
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
