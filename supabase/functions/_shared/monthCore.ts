// CŒUR DU MOIS, sans IA ni base : ce que standardize-data fait des lectures du mois une fois les pièces lues.
//   1. completeMerged : compléments déterministes de la fusion (paramètres de coûts, frais, stock, corrections du
//      conseiller, trésorerie de début, contrôle de trésorerie déclarée) ;
//   2. finalizeMonth  : arbitrage avec les lectures par pièce, calcul du catalogue, contrôles croisés ;
//   3. auditMonth     : programme d'audit par cycle (restauration), indice de fiabilité, couverture et conclusion.
// standardize-data (prod) et les cas de test restauration (rejeu à partir de lectures figées) appellent ces mêmes
// fonctions : un écart de comportement du moteur se voit donc dans les tests. Code déplacé tel quel depuis
// standardize-data/index.ts (7 déc. 2026), sans changement de comportement.
import type { CountryLex } from "./countryParams.ts";
import { attachRefs } from "./provenance.ts";
import type { Candidate, FileExtract } from "./reconcile.ts";
import type { BankMove, ParsedExtract, StatementFacts } from "./parsers.ts";
import { saftDays, SAFT_PARSER, type SaftMonth } from "./saftPt.ts";
import { applyAdsSpend, applyCostParams, channelMargin, cohortMetrics, completeLogistics, estimatePaymentFees, finalize, guardComponents,
  netShippingBilled, returnsByProduct, stockByProduct, type AdsSpend, type CostParams, type EstablishmentParams, type Merged } from "./standardizeCore.ts";
import { costKeysOf, reliabilityIndex, runControls, type Control, type Reliability } from "./controls.ts";
import { flatValues } from "./marginBridge.ts";
import { withCustomRatios } from "./customRatios.ts";
import { materialMeasures, splitMaterialAux, type MaterialMeasures } from "./materialsCross.ts";
import { salesAudit, splitSalesAux, type AuditCarry, type PosTicketCheck } from "./salesAudit.ts";
import { purchasesAudit } from "./purchasesAudit.ts";
import { personnelAudit } from "./personnelAudit.ts";
import { chargesAudit, splitChargesAux } from "./chargesAudit.ts";
import { cashAudit } from "./cashAudit.ts";
import { convertFacts } from "./pieceFacts.ts";
import { convert } from "./fx.ts";
import { auditCoverage, CYCLE_LABELS, CYCLE_ORDER, tagControls, thresholdsOf, type AuditConclusion, type AuditCoverage, type AuditCycle, type FailedCycle, type NotCovered } from "./auditPlan.ts";
import { overallAudit } from "./overallAudit.ts";
import { materiality, materialityBase } from "./materiality.ts";
import { rowChecks } from "./rowChecks.ts";
import { describeControls, monthDocuments, pieceName } from "./controlOrigin.ts";
import type { Row } from "./proof.ts";
import { conclusionOf, gradeControls } from "./verdict.ts";
import type { AuditReview } from "./audit.ts";
import type { CashEvent } from "./cashEvents.ts";
import type { Duplicate } from "./duplicates.ts";
import type { Catalog } from "./templates.ts";

type V = Record<string, number>;

/** Ce que la fiche de contexte du dossier apporte aux compléments de la fusion. */
export type MonthContext = {
  value_overrides?: Record<string, Record<string, { value: number; source: string; by?: string; at?: string }>>;
  ads_spend?: Record<string, AdsSpend>;
};

/** Motif enregistré par « Confirmer ce chiffre » sur une estimation (RowDecision). */
export const ESTIMATE_CONFIRMED = /^estimation confirmée/;

/** Mois précédent (« AAAA-MM-01 ») d'une période « AAAA-MM-01 ». */
export const previousPeriod = (period: string): string => {
  const [y, m] = period.slice(0, 7).split("-").map(Number); const d = new Date(Date.UTC(y, m - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
};

/** 1) Compléments déterministes de la fusion (après la fusion des pièces lues sans IA et la qualification des débits). */
export function completeMerged(merged: Merged, inp: { costParams: CostParams | null; currency: string; period: string; ctx: MonthContext }): void {
  const { costParams, currency, period, ctx: ctxData } = inp;
  applyCostParams(merged, costParams, currency);
  completeLogistics(merged, period, currency);
  netShippingBilled(merged, currency);
  estimatePaymentFees(merged, currency, costParams?.psp_rates);
  returnsByProduct(merged);
  stockByProduct(merged, period, currency);
  cohortMetrics(merged);
  applyAdsSpend(merged, ctxData.ads_spend?.[period], currency); // dépense des plateformes (engagement) si fournie
  channelMargin(merged, ctxData.ads_spend?.[period], currency);  // marge par canal si la valeur attribuée est fournie
  // Corrections explicites du conseiller pour ce mois (réponses aux pièces manquantes / audit) : priment.
  for (const [id, o] of Object.entries(ctxData.value_overrides?.[period] ?? {})) {
    if (typeof o?.value !== "number" || !isFinite(o.value)) continue;
    // Estimation confirmée (« Confirmer ce chiffre ») : le chiffre reste une ESTIMATION, avec sa marque et sa fourchette
    // dans le rapport (doctrine : une hypothèse ne devient pas un fait parce qu'on l'accepte). La confirmation est
    // notée sur la ligne (finalize) et ne vaut que tant que l'estimation donne le même montant (audit C33).
    if (ESTIMATE_CONFIRMED.test(o.source ?? "")) {
      (merged.confirmed ??= {})[id] = { value: o.value, ...(o.by ? { by: o.by } : {}), ...(o.at ? { at: o.at } : {}) };
      continue;
    }
    if (merged.values[id] != null) (merged.replaced ??= {})[id] = { value: merged.values[id], source: merged.sources[id] ?? "" };
    merged.values[id] = o.value; merged.sources[id] = `correction du conseiller : ${o.source}`;
    merged.traces[id] = [{ src: merged.sources[id], value: o.value }, ...(merged.traces[id] ?? []).map((t) => ({ ...t, src: `${t.src} (remplacé)` }))];
    merged.confidence[id] = "manual";
  }
  // Trésorerie de DÉBUT = trésorerie de fin du mois précédent, si le conseiller l'a déclarée.
  const prevP = previousPeriod(period);
  const prevEnd = ctxData.value_overrides?.[prevP]?.cash_end;
  if (!ctxData.value_overrides?.[period]?.cash_start && typeof prevEnd?.value === "number" && isFinite(prevEnd.value)) {
    merged.values.cash_start = prevEnd.value;
    merged.sources.cash_start = `trésorerie de fin ${prevP.slice(0, 7)} déclarée par le conseiller`;
    merged.traces.cash_start = [{ src: merged.sources.cash_start, value: prevEnd.value }];
    merged.confidence.cash_start = "manual";
  }
  // Trésorerie déclarée face au flux du relevé : un seul affichage, le contrôle (C34). E-commerce : « cash » (controls.ts) ;
  // restauration : « bank_roll », ou « cash » quand les relevés n'ont pas de soldes (cycle trésorerie, cashAudit.ts).
}

export type OutRow = { id: string; value?: unknown; source?: unknown; candidates?: Candidate[] };

export interface FinalizeMonthInput {
  tpl: Catalog; customRatios?: unknown; activity: string; currency: string; period: string; entity: string | null;
  merged: Merged;
  /** Lectures par pièce (IA), avec les repères des matières, des ventes et du loyer encore dedans. */
  llmExtracts: FileExtract[];
  /** Comptabilité connectée rangée par poste (restauration), ses notes, et les extraits de connecteur comptable. */
  accountingDocs: FileExtract[]; accountingNotes: string[]; accountingConn: ParsedExtract[];
  /** Table des taux du mois, suivie par trackConversions (fx.ts) : le mois dit ce qu'il a converti. */
  factor: Record<string, number>; fxSource: string; fxDay?: string; skipped: { name: string; reason: string }[];
  /** Pièces au contenu identique à une autre pièce du mois : écartées avant lecture (duplicates.ts). */
  duplicates?: Duplicate[];
  establishment?: EstablishmentParams | null; expectedBreakdowns?: { key: string; label: string }[];
  /** Secteur à table des sources (restauration) : arbitrage par nature de document et programme d'audit. */
  sectorTable: boolean;
  /** Fichiers du mois, pour l'origine des chiffres (identifiant + nom). */
  files: { id: string; original_name: string | null }[];
  /** Données standardisées du mois précédent (version courante), ou null. */
  prev: unknown | null;
  /** Seuil du dossier en % du CA (clients.cost_params.materiality.pct) : 1 % sans réglage. Les tolérances en montant
   *  des contrôles du mois s'y rapportent (C35). */
  pct?: number;
}
export interface FinalizedMonth {
  out: { data: Record<string, unknown>; missing: string[]; blocking: string[] };
  cur: V; outRows: OutRow[]; controls: Control[]; materials: MaterialMeasures | null;
  tenders: ReturnType<typeof splitSalesAux>["tenders"]; rentParts: ReturnType<typeof splitChargesAux>["rentParts"];
  bankAccounts: string[];
}

/** 2) Finalisation du mois : arbitrage avec les lectures par pièce, calcul, origine des chiffres, contrôles croisés. */
export function finalizeMonth(inp: FinalizeMonthInput): FinalizedMonth {
  const { tpl, activity, currency, period, merged, llmExtracts, accountingDocs, accountingNotes, accountingConn, factor, sectorTable } = inp;
  // Garde-fou de cohérence sur les valeurs lues par l'IA : une composante ne dépasse pas son total du mois
  // (ex. une capture Triple Whale non datée, cumul janv.→août, lue comme « pub Meta de juillet »).
  // Les pièces lues par l'IA et la comptabilité connectée passent ensemble dans l'arbitrage par nature de document.
  // Les repères des matières (stock, coût théorique) sont retirés des pièces : ils ne servent qu'au contrôle croisé.
  const { docs: matDocs, aux: materialAux } = splitMaterialAux(llmExtracts);
  const { docs: salesDocs, tenders } = splitSalesAux(matDocs, factor);
  const { docs: llmDocs, rentParts } = splitChargesAux(salesDocs, factor);
  // Qui a lu : la comptabilité connectée vient d'un connecteur, les pièces lues ici de l'IA (audit C33).
  const docExtracts: FileExtract[] = [...accountingDocs.map((d) => ({ ...d, by: d.by ?? "connecteur" as const })), ...llmDocs.map((d) => ({ ...d, by: d.by ?? "ia" as const }))];
  for (const n of accountingNotes) merged.flags.push({ id: "_accounting_excluded", severity: "info", label: n });
  guardComponents(docExtracts, merged.values, merged.flags, currency);
  const out = finalize({ tpl: withCustomRatios(tpl, inp.customRatios)!, activity, currency, period, entity: inp.entity,
    merged, llmExtracts: docExtracts, factor, fxSource: inp.fxSource, fxDay: inp.fxDay, skipped: inp.skipped, duplicates: inp.duplicates,
    establishment: inp.establishment ?? null,
    expectedBreakdowns: inp.expectedBreakdowns });
  // Origine des chiffres : chaque ligne garde le fichier (identifiant), la page, la feuille ou la ligne qui l'ont donnée.
  attachRefs(out.data as Parameters<typeof attachRefs>[0], inp.files.map((f) => ({ id: f.id, original_name: f.original_name })));
  const bankAccounts = [...new Set(merged.kept.flatMap((e) => (e.aux?.bankAccounts as string[] | undefined) ?? []))];
  // 6) CONTRÔLES CROISÉS + INDICE DE FIABILITÉ (onglet Audit, accueil) — comparés au mois précédent standardisé.
  const cur = flatValues(out.data as never);
  // Sources du CA posées côte à côte : candidats de l'arbitrage par nature (restauration) ou pièces au rôle « CA ».
  const outRows = (out.data as { sections?: { rows: OutRow[] }[] }).sections?.flatMap((x) => x.rows) ?? [];
  const caRow = outRows.find((r) => r.id === "ca");
  // Charges dont la valeur retenue vient de la comptabilité elle-même : elles ne peuvent pas servir à la contrôler.
  const fromAccounting = (r: OutRow) => { const ret = (r.candidates ?? []).filter((c) => c.retained);
    return ret.length ? ret.every((c) => c.kind === "accounting") : accountingDocs.some((d) => String(r.source ?? "").startsWith(d.file)); };
  const costKeys = costKeysOf(tpl.lines);
  const costsFromAccounting = outRows.filter((r) => costKeys.includes(r.id) && typeof r.value === "number" && fromAccounting(r)).reduce((t, r) => t + (r.value as number), 0);
  const caSources = sectorTable ? (caRow?.candidates ?? []).map((c) => ({ label: c.file, value: c.value, retained: c.retained, accounting: c.kind === "accounting" })) : undefined;
  // Matières : ce que chaque source en dit (caisse, inventaire, achats, comptabilité), la banque en repère.
  const bankMaterials = merged.confidence.food_cost !== "manual" ? merged.values.food_cost : merged.replaced?.food_cost?.value;
  const materials = sectorTable ? materialMeasures(docExtracts, materialAux, factor,
    typeof bankMaterials === "number" ? { value: bankMaterials, file: "relevé bancaire" } : null) : null;
  // Seuil du dossier sur les chiffres du mois (même calcul que l'audit du mois) : tolérance des contrôles en montant.
  const mt = materiality(materialityBase(outRows.map((r) => ({ id: r.id, value: r.value, unit: (r as { unit?: string }).unit, derived: (r as { derived?: boolean }).derived })), currency), inp.pct);
  const controls = runControls(cur, inp.prev ? flatValues(inp.prev as never) : null, sectorTable ? [...merged.kept, ...accountingConn] : merged.kept, currency,
    { cogsMissing: merged.cogsMissing, activity, costKeys, revenueDocs: merged.revenueDocs, caSources, costsFromAccounting, materials, threshold: mt?.overall ?? null });
  return { out, cur, outRows, controls, materials, tenders, rentParts, bankAccounts };
}

/** Transaction du registre bancaire (src_bank_transactions), déjà convertie dans la devise du dossier. */
export type RegistryTx = { tx_date: string; amount: number; counterparty: string | null; label: string | null; account?: string | null; currency?: string | null; source?: string };

export interface AuditMonthInput {
  sectorTable: boolean; activity: string; currency: string; period: string; factor: Record<string, number>;
  merged: Merged; llmExtracts: FileExtract[]; finalized: FinalizedMonth;
  /** Contrôles du mois à compléter : ceux de finalizeMonth, plus ceux ajoutés entre-temps (carte des flux). */
  controls: Control[];
  /** Données standardisées du mois précédent (version courante), ou null. */
  prev: unknown | null;
  /** Transactions du registre (banques connectées) : mouvements du mois quand aucun relevé n'est déposé. */
  registryTxs: RegistryTx[];
  establishment?: { service_charge_pct?: number; rent?: number } | null;
  /** Seuil du dossier en % du CA (clients.cost_params.materiality.pct) : 1 % sans réglage. */
  pct?: number;
  /** Notes et décisions du mois au moment de la lecture (month_decisions) : elles comptent dans le score rangé. */
  review?: AuditReview | null;
  /** Mois précédents (données standardisées, du plus récent au plus ancien, 3 au plus) et échéances du dossier : pour
   *  les recoupements des chiffres (coût horaire, loyer, trésorerie d'ouverture). Sans eux : le seul mois précédent. */
  prevMonths?: unknown[];
  /** Caisses lues ticket par ticket (Eats365, Loyverse) : contrôle de lecture des tickets du mois (C10). */
  posChecks?: PosTicketCheck[];
  cashEvents?: CashEvent[];
  /** Paramètres du pays du dossier (acquéreurs de cartes, organismes sociaux, impôts) : table country_params, repli
   *  sur le code ; sans eux, les termes de tous les pays (chantier P7, lot 4). */
  country?: CountryLex;
}
export interface AuditedMonth {
  controls: Control[]; controlsOut: Control[]; notCovered: NotCovered[]; auditCarry: AuditCarry | null;
  reliability: Reliability; coverage: AuditCoverage | null;
  /** Cycles d'audit qui n'ont pas tourné (erreur du moteur) : les autres restent, et le mois dit lesquels manquent
   *  (audit de production C30). Vide quand tout a tourné. */
  failed: FailedCycle[];
}

/** Alerte du mois quand un cycle d'audit n'a pas tourné : quel cycle, et l'erreur. */
export function auditFailedFlag(failed: FailedCycle[]): { id: string; severity: "warn"; label: string } {
  const cycles = [...new Set(failed.map((f) => f.cycle))];
  const names = cycles.map((c) => `« ${CYCLE_LABELS[c]} »`).join(", ");
  return { id: "_audit_failed", severity: "warn", label: `Programme d'audit : ${cycles.length > 1 ? `les cycles ${names} n'ont` : `le cycle ${names} n'a`} pas tourné (erreur du moteur : ${failed[0].error}). Les autres cycles sont là ; relance la lecture du mois, et signale l'erreur si elle revient.` };
}

/** Lance un cycle d'audit sous son propre garde-fou : s'il plante, il est noté et les autres cycles continuent. */
function guarded<T>(cycle: AuditCycle, failed: FailedCycle[], run: () => T): T | null {
  try { return run(); } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
    console.warn(`programme d'audit, cycle « ${CYCLE_LABELS[cycle]} » :`, error);
    failed.push({ cycle, error });
    return null;
  }
}

/** 3) Programme d'audit (restauration), cycle par cycle, puis fiabilité, couverture et conclusion. */
export function auditMonth(inp: AuditMonthInput): AuditedMonth {
  const { sectorTable, activity, currency, period, factor, merged, llmExtracts, controls } = inp;
  const { cur, outRows, materials, tenders, rentParts } = inp.finalized;
  // PROGRAMME D'AUDIT (restauration), cycle par cycle : chaque test ne tourne que si ses pièces sont là ; ceux qui
  // n'ont pas pu tourner sont listés à part avec la pièce qui manque, sans peser sur la fiabilité.
  // Un garde-fou par cycle (C30) : un cycle qui plante est noté (cycle, message) et les autres restent, avec leurs
  // tests non couverts et la conclusion, qui dit quel cycle manque.
  const notCovered: NotCovered[] = [];
  const failed: FailedCycle[] = [];
  // Seuil unique du dossier (C29) : le pourcentage réglé par l'équipe, pris sur le CA net du mois (à défaut, les charges).
  const rowsNow = outRows.map((r) => ({ id: r.id, value: r.value, unit: (r as { unit?: string }).unit, derived: (r as { derived?: boolean }).derived, label: (r as { label?: string }).label }));
  const base = materialityBase(rowsNow, currency);
  const m = materiality(base, inp.pct);
  // Une pièce lue par l'IA (PDF, photo) : les repères qu'elle donne aux croisements sont à confirmer, le contrôle le dit (C33).
  const aiRead = (file: string) => llmExtracts.some((e) => pieceName(e.file) === pieceName(file) && (e.by ?? "ia") === "ia");
  let auditCarry: AuditCarry | null = null;
  let conclude: ((cs: Control[]) => AuditConclusion) | null = null;
  if (sectorTable) {
    const ymA = period.slice(0, 7);
    const money = (x: number) => { try { return new Intl.NumberFormat("fr-FR", { style: "currency", currency, maximumFractionDigits: 0 }).format(x); } catch { return `${Math.round(x).toLocaleString("fr-FR")} ${currency}`; } };
    // Ce que tous les cycles lisent : mouvements bancaires du mois (relevés déposés, sinon banques connectées), faits
    // des pièces, mois précédent. S'il ne se prépare pas, aucun cycle ne peut tourner : tous sont dits en échec.
    const common = guarded("ensemble", failed, () => {
      const fileMoves = merged.kept.flatMap((e) => (e.aux?.moves as BankMove[] | undefined) ?? []);
      const moves: BankMove[] = fileMoves.length ? fileMoves
        : inp.registryTxs.filter((t) => t.tx_date.slice(0, 7) === ymA).map((t): BankMove => [t.tx_date, t.amount, `${t.label ?? ""} ${t.counterparty ?? ""}`.trim(), t.account ?? ""]);
      const pieces = llmExtracts.filter((e) => e.facts).map((e) => ({ file: e.file, facts: convertFacts(e.facts!, (x) => convert(x, e.currency, factor)) }));
      // SAF-T (Portugal) : ses ventes par jour servent aux tests des ventes comme celles d'un rapport de caisse en tableau.
      for (const e of merged.kept) if (e.parser === SAFT_PARSER && typeof e.revenueCandidate === "number") {
        const s = e.aux?.saft as SaftMonth;
        pieces.push({ file: e.file ?? "SAF-T", facts: convertFacts({ days: saftDays(s) }, (x) => convert(x, s.header.currency, factor)) });
      }
      const prevV = inp.prev ? flatValues(inp.prev as never) : null, carry = (inp.prev as { audit_carry?: AuditCarry } | null)?.audit_carry ?? null;
      return { v: cur, prev: prevV, period, pieces, moves, hasBank: moves.length > 0, carry, money, t: thresholdsOf(cur.ca, inp.pct), country: inp.country };
    });
    if (!common) { const error = failed[0].error; failed.length = 0; for (const cycle of CYCLE_ORDER) failed.push({ cycle, error }); }
    else {
      const sales = guarded("ventes", failed, () => salesAudit({ ...common, tenders: tenders ? { ...tenders, ai: aiRead(tenders.file) } : null, establishment: inp.establishment as { service_charge_pct?: number } | undefined, posChecks: inp.posChecks }));
      const purchases = guarded("achats", failed, () => purchasesAudit({ ...common, materials }));
      const personnel = guarded("personnel", failed, () => personnelAudit(common));
      const rentSource = String(outRows.find((r) => r.id === "rent")?.source ?? "");
      const charges = guarded("charges", failed, () => chargesAudit({ ...common, rentParts: rentParts ? { ...rentParts, ai: aiRead(rentParts.file) } : null, establishment: inp.establishment as { rent?: number } | undefined, rentFromDossier: rentSource.startsWith("paramètres de l'établissement") }));
      const statements = merged.kept.flatMap((e) => (e.aux?.statement ? [e.aux.statement as StatementFacts] : []));
      const cash = guarded("tresorerie", failed, () => cashAudit({ ...common, statements }));
      // Report au mois suivant : ce que les cycles qui ont tourné ont établi.
      auditCarry = { ...sales?.carry, ...purchases?.carry, ...personnel?.carry, ...charges?.carry, ...cash?.carry } as AuditCarry;
      // Revue d'ensemble : du résultat à la trésorerie, avec ce que les cycles viennent d'établir. Sans le cycle
      // trésorerie, les flux hors exploitation sont inconnus (le passage le dit).
      const overall = guarded("ensemble", failed, () => overallAudit({ ...common, flows: cash?.flows ?? null, now: auditCarry! }));
      for (const part of [sales, purchases, personnel, charges, cash, overall]) if (part) { controls.push(...part.controls); notCovered.push(...part.notCovered); }
      conclude = (cs) => conclusionOf(gradeControls(cs, m, inp.review), notCovered, cur, m, money, failed);
    }
  }
  // Recoupements des chiffres du mois (pont du CA, loyer, trésorerie d'ouverture, ratios) : rangés avec les autres
  // contrôles, pour que le Contrôle qualité, la conclusion et l'audit approfondi lisent la même liste (C28).
  const prevRows = (inp.prevMonths ?? (inp.prev ? [inp.prev] : [])).map((d) => ((d as { sections?: { rows?: { id: string; value: unknown }[] }[] } | null)?.sections ?? []).flatMap((x) => x.rows ?? []));
  try {
    controls.push(...rowChecks({ rows: rowsNow, period, prev: prevRows, currency, cashEvents: inp.cashEvents, t: m ? { overall: m.overall, trivial: m.trivial } : null, engine: controls }));
  } catch (e) { console.warn("recoupements des chiffres du mois :", e instanceof Error ? e.message : String(e)); }
  // Score rangé avec le mois : le verdict unique, avec le seuil du dossier et les notes du moment (C28, C29). Une pièce
  // absente ne le baisse plus ; la complétude reste dite à part.
  const reliability: Reliability = { ...reliabilityIndex(cur, controls, merged.kept, activity, { m, review: inp.review }), base, pct: m?.pct ?? inp.pct ?? 1 };
  // Règle (b) côté serveur (C31) : chaque contrôle rangé dit ce qu'il prouve, les pièces qu'il lit, les chiffres qu'il met
  // en jeu et le geste attendu (demander la pièce, trancher, expliquer). Le Contrôle qualité et l'audit approfondi le lisent.
  const controlsOut = describeControls(sectorTable ? tagControls(controls) : controls,
    { rows: outRows as unknown as Row[], documents: monthDocuments(llmExtracts, merged.kept) });
  let conclusion: AuditConclusion | null = null;
  if (conclude) {
    const c = conclude;
    conclusion = guarded("ensemble", failed, () => c(controlsOut));
  }
  const coverage = sectorTable ? auditCoverage(controlsOut, notCovered, conclusion, failed) : null;
  return { controls, controlsOut, notCovered, auditCarry, reliability, coverage, failed };
}
