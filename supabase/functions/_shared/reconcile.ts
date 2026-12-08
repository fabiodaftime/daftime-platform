// Réconciliation multi-sources : à partir des extractions par fichier, choisit une valeur
// par poste selon une PRIORITÉ ajustable, détecte les corroborations et les conflits.
// Les postes MONÉTAIRES sont convertis dans la devise de reporting AVANT toute comparaison.
//
// Recoupement (audit de production C33) : deux montants égaux ne se recoupent que s'ils viennent de pièces de NATURE
// différente (un rapport de caisse et la comptabilité). Une caisse et son propre détail de ventes, ou deux relevés de la
// même plateforme, décrivent la même source : leur accord confirme la lecture, pas le chiffre.
// Chaque valeur dit aussi QUI l'a lue (`by`) : l'IA, le code (lecteur ligne à ligne) ou un connecteur.
//
// Secteurs dotés d'une table « poste → sources » (docKinds, restauration) : la NATURE du document
// décide. La source qui fait foi est retenue (« arbitré ») et les autres servent de contrôle ; les
// documents additifs de même nature (deux comptes bancaires, deux plateformes de livraison) sont
// additionnés. Toutes les valeurs candidates sont rendues, pour que le conseiller puisse trancher.

import { convert } from "./fx.ts";
import { KIND_LABELS, kindRank, lineSources, whyRetained, type DocKind } from "./docKinds.ts";
import type { PieceFacts } from "./pieceFacts.ts";

/** Qui a lu une valeur : l'IA (lecture d'une pièce), le code (lecteur ligne à ligne) ou un connecteur (API). */
export type ReadBy = "ia" | "code" | "connecteur";

export type SourceType =
  | "sales_export" | "ads_dashboard" | "pnl" | "bank_statement" | "payroll" | "invoice" | "other";

export interface FileExtract {
  file: string;
  type: SourceType;
  values: Record<string, number>;
  sources?: Record<string, string>;
  currency?: string; // devise principale du fichier (ISO : EUR/AED/USD/GBP)
  kind?: DocKind | null; // nature du document (classement), si connue
  facts?: PieceFacts | null; // lignes lues dans un tableau (jours de vente, terminal, plateformes) : programme d'audit
  by?: ReadBy;               // qui a lu les valeurs (défaut : le code)
}

// Priorité par défaut (validée) : export plateforme > compta (P&L) > relevé bancaire > reste.
// Ajustable ici ; dépend en partie de la méthode comptable du client.
const BASE_PRIORITY: SourceType[] = ["sales_export", "ads_dashboard", "pnl", "bank_statement", "payroll", "invoice", "other"];

// Exceptions par métrique (là où une source fait foi).
const METRIC_PRIORITY: Record<string, SourceType[]> = {
  cash_end: ["bank_statement", "pnl"],
  cash_start: ["bank_statement", "pnl"],
  cash_variation: ["bank_statement", "pnl"],
  ads_total: ["ads_dashboard", "pnl", "bank_statement"],
  ads_meta: ["ads_dashboard"],
  ads_google: ["ads_dashboard"],
  impressions: ["ads_dashboard"],
  clicks: ["ads_dashboard"],
  sessions: ["ads_dashboard", "other"],
};

const rankOf = (id: string, type: SourceType): number => {
  const order = METRIC_PRIORITY[id] ?? BASE_PRIORITY;
  const i = order.indexOf(type);
  return i < 0 ? 99 : i;
};

// Natures dont plusieurs documents du mois se CUMULENT (chaque document porte des montants distincts) :
// un relevé par compte bancaire, un relevé par plateforme de livraison, une facture par fournisseur d'énergie…
// Les autres natures décrivent le même fait (deux rapports de caisse du mois) : jamais additionnées.
const ADDITIVE_KINDS = new Set<DocKind>(["bank", "psp", "delivery", "purchases", "utilities", "rent"]);

/** Une valeur lue dans un document pour un poste — affichée dans l'Audit pour trancher. */
export interface Candidate {
  value: number;          // dans la devise de reporting
  file: string;
  type: SourceType;
  kind?: DocKind;
  loc?: string;           // où la valeur a été lue
  retained: boolean;      // entre dans la valeur retenue
  summed?: boolean;       // additionnée à d'autres documents de même nature
  by?: ReadBy;            // qui l'a lue
}

export interface Reconciled {
  values: Record<string, number>;
  sources: Record<string, string>;
  // arbitrated : les sources divergent, mais celle qui FAIT FOI pour ce poste a été retenue (doctrine).
  // conflict   : les sources divergent et rien ne permet de trancher avec certitude.
  confidence: Record<string, "single" | "corroborated" | "arbitrated" | "conflict">;
  conflicts: { id: string; label: string; severity: "warn" | "info" }[];
  candidates: Record<string, Candidate[]>; // toutes les valeurs lues, par poste (retenues ou gardées en contrôle)
  why: Record<string, string>;             // pourquoi cette valeur est retenue
  /** Qui a lu la valeur retenue : l'IA dès qu'une part vient d'une lecture par l'IA, un connecteur si tout en vient. */
  origin: Record<string, ReadBy>;
  /** Nombre d'autres pièces (toute nature) qui donnent le même montant : la lecture est confirmée par une autre pièce. */
  agree: Record<string, number>;
}

export interface ReconcileOpts {
  factor?: Record<string, number>; // table de conversion devise -> reporting
  monetaryIds?: Set<string>; // postes à convertir (les autres = comptes/ratios, intacts)
  reporting?: string; // devise de reporting (pour les libellés)
  activity?: string | null; // secteur : active la priorité par nature de document quand il a une table
}

const fmtNum = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString("fr-FR") : String(Math.round(n * 100) / 100));
const r2 = (x: number) => Math.round(x * 100) / 100;

export function reconcile(extracts: FileExtract[], labelOf: (id: string) => string, opts: ReconcileOpts = {}): Reconciled {
  const factor = opts.factor ?? {};
  const monetary = opts.monetaryIds;
  const rep = (opts.reporting ?? "").toUpperCase(); // devise du dossier ; jamais l'euro supposé (C21)
  const table = lineSources(opts.activity);

  type Cand = { raw: number; value: number; cur: string; converted: boolean; type: SourceType; kind?: DocKind; file: string; loc?: string; by: ReadBy };
  const cands: Record<string, Cand[]> = {};
  for (const e of extracts) {
    const cur = (e.currency ?? rep).toUpperCase();
    for (const [id, val] of Object.entries(e.values ?? {})) {
      if (typeof val === "number" && isFinite(val)) {
        const isMoney = monetary ? monetary.has(id) : true;
        const value = isMoney ? convert(val, cur, factor) : val;
        (cands[id] ??= []).push({ raw: val, value, cur, converted: isMoney && cur !== rep, type: e.type, kind: e.kind ?? undefined, file: e.file, loc: e.sources?.[id], by: e.by ?? "code" });
      }
    }
  }

  const out: Reconciled = { values: {}, sources: {}, confidence: {}, conflicts: [], candidates: {}, why: {}, origin: {}, agree: {} };
  const tag = (c: Cand) => {
    const where = `${c.file}${c.loc ? ` (${c.loc})` : ""}`;
    return c.converted ? `${where} [${fmtNum(c.raw)} ${c.cur} → ${fmtNum(c.value)} ${rep}]` : where;
  };
  const nameOf = (g: { kind?: DocKind; type: SourceType }) => (g.kind && g.kind !== "other" ? KIND_LABELS[g.kind].toLowerCase() : g.type);
  // Nature d'une pièce pour le recoupement : sa nature de document si elle est connue, sinon son type de source.
  const natureKey = (g: { kind?: DocKind; type: SourceType }) => (g.kind && g.kind !== "other" ? g.kind : g.type);

  for (const [id, list] of Object.entries(cands)) {
    const sector = !!table?.[id];
    // Groupes : un par document, sauf les documents additifs de même nature, cumulés (valeurs identiques comptées
    // une seule fois : le même relevé déposé sous deux noms ne double pas la trésorerie).
    type Group = { value: number; members: Cand[]; kind?: DocKind; type: SourceType; rank: number; authoritative: boolean; summed: boolean; dupes: Cand[] };
    const groups: Group[] = [];
    for (const c of list) {
      const kr = sector ? kindRank(id, c.kind, opts.activity) : null;
      const rank = kr != null ? kr : (sector ? 50 : 0) + rankOf(id, c.type);
      const g = sector && kr != null && c.kind && ADDITIVE_KINDS.has(c.kind) ? groups.find((x) => x.kind === c.kind && x.rank === rank) : undefined;
      if (g) {
        if (g.members.some((m) => Math.abs(m.value - c.value) <= 0.005)) g.dupes.push(c);
        else { g.members.push(c); g.value = r2(g.value + c.value); g.summed = true; }
      } else groups.push({ value: c.value, members: [c], kind: c.kind, type: c.type, rank, authoritative: kr === 0, summed: false, dupes: [] });
    }
    groups.sort((a, b) => a.rank - b.rank);
    const top = groups[0];
    out.values[id] = top.value;

    const tol = Math.max(Math.abs(top.value) * 0.02, 1); // 2% ou 1 unité (sur valeurs converties)
    const others = groups.slice(1);
    const divergent = others.filter((g) => Math.abs(g.value - top.value) > tol);
    const agreeing = others.filter((g) => !divergent.includes(g));
    // Recoupement : seulement par une pièce d'une AUTRE nature (la même source vue deux fois ne prouve rien de plus).
    const independent = agreeing.filter((g) => natureKey(g) !== natureKey(top));
    const by = top.members.map((m) => m.by);
    out.origin[id] = by.includes("ia") ? "ia" : by.every((b) => b === "connecteur") ? "connecteur" : "code";
    out.agree[id] = agreeing.length;
    const where = top.summed ? `${top.members.map(tag).join(" + ")} — additionnés (${top.members.length} documents « ${nameOf(top)} »)` : tag(top.members[0]);

    {
      out.candidates[id] = groups.flatMap((g) => [...g.members, ...g.dupes].map((c) => ({
        value: r2(c.value), file: c.file, type: c.type, ...(c.kind ? { kind: c.kind } : {}), ...(c.loc ? { loc: c.loc } : {}),
        retained: g === top && g.members.includes(c), ...(g.summed && g.members.includes(c) ? { summed: true } : {}), by: c.by,
      })));
      const base = sector ? whyRetained(id, top.kind, opts.activity) : null;
      out.why[id] = [
        base ?? `Source retenue selon l'ordre de priorité général (${top.type}).`,
        top.summed ? `Les ${top.members.length} documents de cette nature sont additionnés : chacun porte des montants distincts.` : "",
        top.dupes.length ? "Une valeur identique lue dans un autre document n'est comptée qu'une fois (probable doublon)." : "",
      ].filter(Boolean).join(" ");
    }

    if (divergent.length) {
      // « Arbitré » : la source qui fait foi existe et les autres sont de rang inférieur — l'écart est souvent
      // attendu par nature (la banque mesure des décaissements, les achats ne sont pas des consommations).
      const arbitrated = sector && top.authoritative && divergent.every((g) => g.rank > top.rank);
      out.confidence[id] = arbitrated ? "arbitrated" : "conflict";
      out.sources[id] = `${where} — retenu (${arbitrated ? "source qui fait foi" : `priorité ${nameOf(top)}`})`;
      out.conflicts.push({
        id,
        severity: arbitrated ? "info" : "warn",
        label: `${arbitrated ? "Écart arbitré" : "Conflit"} sur « ${labelOf(id)} » : ${fmtNum(top.value)} ${rep} [${nameOf(top)}] vs ${divergent.map((d) => `${fmtNum(d.value)} ${rep} [${nameOf(d)}]`).join(", ")} — valeur retenue : ${fmtNum(top.value)} ${rep}.`,
      });
    } else if (independent.length) {
      out.confidence[id] = "corroborated";
      out.sources[id] = `${where} (corroboré par ${independent.length} autre(s) source(s))`;
    } else if (agreeing.length) {
      out.confidence[id] = "single";
      out.sources[id] = `${where} (même montant dans ${agreeing.flatMap((g) => g.members.map((m) => m.file)).join(", ")} : même source, pas un recoupement)`;
      out.why[id] = `${out.why[id]} Le même montant se lit dans ${agreeing.length > 1 ? "d'autres pièces" : "une autre pièce"} de même nature (« ${nameOf(top)} ») : la lecture est confirmée, mais ce n'est pas un recoupement par une source indépendante.`;
    } else {
      out.confidence[id] = "single";
      out.sources[id] = where;
    }
  }

  return out;
}
