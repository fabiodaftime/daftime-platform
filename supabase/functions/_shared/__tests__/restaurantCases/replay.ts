// REJEU D'UN DOSSIER RESTAURANT, SANS IA NI BASE : les étapes de standardize-data puis de generate-dashboard, dans le
// même ordre, à partir de lectures figées (<cas>.base.json : lectures IA en cache et paramètres du dossier ;
// <cas>.texts.json : texte des pièces en tableau). Tout le reste tourne pour de vrai : lecteurs sans IA, faits par
// pièce, fusion, compléments, arbitrage, contrôles, cycles d'audit, fiabilité, couverture, rapport, 3 points.
//
// Ce qui n'est PAS rejoué (IA ou base) :
//  - la qualification IA des débits inconnus (équivaut à no_ai_rules) ;
//  - la lecture des pièces par l'IA : remplacée par la lecture en cache ; une pièce sans lecture en cache est traitée
//    comme une lecture IA vide (seuls ses faits sans IA restent, comme quand l'IA ne répond pas) ;
//  - registre bancaire et connecteurs : ces dossiers n'en ont pas (trésorerie à 13 semaines des relevés absente) ;
//  - la reformulation IA des 3 points et l'adaptation IA du plan (celle du mois, figée, est reprise).
import { auditMonth, completeMerged, finalizeMonth, previousPeriod, type AuditedMonth, type FinalizedMonth } from "../../monthCore.ts";
import { mergeParsed, type CostParams, type Merged } from "../../standardizeCore.ts";
import { parseFile, type ParsedExtract } from "../../parsers.ts";
import type { FileExtract } from "../../reconcile.ts";
import { getCatalog, inputLines } from "../../templates.ts";
import { RESTAURANT_CATALOG } from "../../restaurantCatalog.ts";
import { feedsOf, guessKind, isDocKind, lineSources, type DocKind } from "../../docKinds.ts";
import { ratesToReporting, trackConversions } from "../../fx.ts";
import { sanitizeFlowMap } from "../../flowMap.ts";
import { rulesFromMap, treasuryPerimeter } from "../../flowRules.ts";
import { carriesItemCosts } from "../../materialsCross.ts";
import { itemCostsFromTable } from "../../itemCosts.ts";
import { pieceFacts } from "../../pieceFacts.ts";
import { sectorOf } from "../../sector.ts";
import { prepareReport, type ReportData } from "../../reportData.ts";
import { buildRestaurantPlan } from "../../restaurant.ts";
import { cashOutlook } from "../../cashOutlook.ts";
import { cleanEvents } from "../../cashEvents.ts";
import { countryLex } from "../../countryParams.ts";
import { actualsFromStandardized, forecastLines, monthKey, type ByMonth } from "../../forecast.ts";

type Llm = { kind?: string; type?: string; currency?: string; values?: Record<string, number>; sources?: Record<string, string> };
export type CaseFile = { name: string; role?: string; note?: string; kind?: string; llm?: Llm;
  /** Ce que la prod a lu sans IA (vérification de la relecture locale), facultatif. */
  parsed_values?: { parser: string; values: Record<string, number> } };
export type CaseBase = {
  case: string; currency: string; activity: string; entity: string;
  /** Implantation du dossier (clients.location) ; à défaut, déduite de la devise (HKD → Hong Kong, AED → Émirats). */
  location?: string;
  cost_params: CostParams | Record<string, never>;
  context: { value_overrides?: Record<string, Record<string, { value: number; source: string }>>; custom_ratios?: unknown;
    objectives?: Record<string, number>; bank_rules?: { match: string; category: string; amount?: number; source?: string }[];
    bank_rule_proposals?: { match: string; category: string; confidence: number }[];
    dashboard_tailoring?: Record<string, { kpis?: string[]; extras?: string[] }> };
  global_counterparties: { match: string; category: string }[];
  flow_map: unknown | null;
  forecast_monthly?: Record<string, number>; forecast_months?: [string, string];
  cash_events: unknown[];
  months: Record<string, CaseFile[]>;
};
export type CaseTexts = Record<string, Record<string, string>>;

export type MonthReplay = {
  period: string; merged: Merged; llmExtracts: FileExtract[]; parsedFiles: string[];
  finalized: FinalizedMonth; audited: AuditedMonth;
  /** Données du mois telles que standardize-data les enregistre (hors méta et trésorerie du registre). */
  data: Record<string, unknown>;
};
export type ReportReplay = { period: string; rep: ReportData; plan: ReturnType<typeof buildRestaurantPlan> };

const TEXT = /\.(csv|tsv|txt|md|json|xlsx?)$/i;

/** Mois du dossier, dans l'ordre : chacun prend le précédent rejoué comme « mois précédent standardisé ». */
export async function replayCase(base: CaseBase, texts: CaseTexts): Promise<{ months: MonthReplay[]; reports: ReportReplay[] }> {
  const months: MonthReplay[] = [];
  for (const period of Object.keys(base.months).sort()) {
    const prev = months.find((m) => m.period === previousPeriod(period)) ?? null;
    // Mois précédents rejoués, du plus récent au plus ancien (recoupements des chiffres : coût horaire, loyer…).
    const before = months.filter((m) => m.period < period).sort((a, b) => (a.period < b.period ? 1 : -1)).slice(0, 3).map((m) => m.data);
    months.push(await replayMonth(base, texts[period] ?? {}, period, prev ? prev.data : null, prev ? before : []));
  }
  const reports = months.map((m) => replayReport(base, months, m));
  return { months, reports };
}

async function replayMonth(base: CaseBase, texts: Record<string, string>, period: string, prev: unknown | null, prevMonths: unknown[] = []): Promise<MonthReplay> {
  const { currency, activity } = base;
  const ctx = base.context ?? {};
  const costParams = (Object.keys(base.cost_params ?? {}).length ? base.cost_params : null) as CostParams | null;
  const tpl = getCatalog(RESTAURANT_CATALOG)!;
  const sectorTable = lineSources(activity);
  const files = base.months[period];
  const kindOf = (f: CaseFile): DocKind | null => {
    if (!sectorTable) return null;
    if (isDocKind(f.kind)) return f.kind;
    return guessKind(f.name)?.kind ?? null;
  };

  // Taux de change : sans réseau, la table de repli du moteur (pièces toutes dans la devise du dossier ici).
  const { factor: monthRates, source: fxSource, day: fxDay } = await ratesToReporting(period, currency);
  const factor = trackConversions(monthRates, currency); // comme standardize-data : le mois dit ce qu'il a converti
  const flowMap = base.flow_map ? sanitizeFlowMap(base.flow_map) : null;
  const perimeter = treasuryPerimeter(flowMap);
  const asRule = (r: { match: string; category: string; amount?: number }) => ({ match: r.match, category: r.category, ...(typeof r.amount === "number" ? { amount: r.amount } : {}) });
  const ctxRules = ctx.bank_rules ?? [];
  const categoryRules = [...ctxRules.filter((r) => r.source !== "ia").map(asRule),
    ...rulesFromMap(flowMap).map(({ match, category, amount }) => ({ match, category, ...(amount != null ? { amount } : {}) })),
    ...ctxRules.filter((r) => r.source === "ia").map(asRule), ...base.global_counterparties];
  const pctx = { reporting: currency, factor, period, activity, categoryRules, bankAnchors: costParams?.bank_anchors, treasuryPerimeter: perimeter };

  // Lecture sans IA de chaque pièce en tableau (le reste part à l'IA).
  const manualByName = new Map<string, { role?: string; note?: string }>();
  for (const f of files) manualByName.set(f.name, { role: f.role, note: f.note });
  const parsed: ParsedExtract[] = [];
  const llmFiles: CaseFile[] = [];
  for (const f of files) {
    const text = TEXT.test(f.name) ? texts[f.name] : undefined;
    if (TEXT.test(f.name) && text == null) throw new Error(`${period} : texte de ${f.name} absent de la fixture`);
    const p = text != null ? parseFile(f.name, text, pctx) : null;
    if (p) { p.file = f.name; if (f.role !== "ignore") parsed.push(p); }
    else if (f.role !== "ignore") llmFiles.push(f);
  }
  const labelOf = (id: string) => tpl.lines.find((l) => l.id === id)?.label ?? id;
  const merged = mergeParsed(parsed, manualByName, labelOf, currency, ctx.bank_rule_proposals ?? []);
  completeMerged(merged, { costParams, currency, period, ctx });

  // Lectures par pièce : celle de l'IA en cache, puis ce que le moteur calcule lui-même sur la pièce (faits par
  // pièce, coût théorique des articles vendus), comme après une vraie lecture.
  const lines = inputLines(tpl);
  const missingIds = lines.filter((l) => merged.values[l.id] == null).map((l) => l.id);
  const references = sectorTable ? llmFiles.filter((f) => kindOf(f) === "reference") : [];
  if (references.length) merged.flags.push({ id: "_reference", severity: "info",
    label: `Documents de référence, non lus comme données du mois (${references.length}) : ${references.map((f) => f.name).join(", ")}. Change leur nature dans l'onglet Données s'ils portent des chiffres du mois.` });
  const readable = llmFiles.filter((f) => !references.includes(f));
  const llmExtracts: FileExtract[] = [];
  if (readable.length && (sectorTable || missingIds.length)) for (const f of readable) {
    const known = kindOf(f);
    const feeds = sectorTable ? feedsOf(known, activity) : null;
    if (sectorTable && feeds && !lines.some((l) => feeds.includes(l.id))) continue;
    const text = TEXT.test(f.name) ? texts[f.name] : undefined;
    const factsOf = (k: DocKind | null) => (sectorTable && text != null ? pieceFacts(k, text) : null);
    if (!f.llm) { const facts = factsOf(known); if (facts) llmExtracts.push({ file: f.name, type: "other", values: {}, sources: {}, ...(known ? { kind: known } : {}), facts }); continue; }
    const values: Record<string, number> = {}; const sources: Record<string, string> = {};
    for (const [id, v] of Object.entries(f.llm.values ?? {})) {
      if (id === "_theoretical_cost" || id === "_theoretical_sales") continue; // recalculés ci-dessous, sans IA
      if (typeof v === "number" && isFinite(v) && f.llm.sources?.[id]?.trim()) { values[id] = v; sources[id] = f.llm.sources[id].trim(); }
    }
    const kind = known && known !== "other" ? known : isDocKind(f.llm.kind) ? f.llm.kind : known;
    if (sectorTable && carriesItemCosts(kind) && text != null && Object.keys(values).length) {
      const ic = itemCostsFromTable(text);
      if (ic) { values._theoretical_cost = ic.cost; sources._theoretical_cost = ic.how; if (ic.sales != null) values._theoretical_sales = ic.sales; }
    }
    const facts = factsOf(kind ?? null);
    llmExtracts.push({ file: f.name, type: (f.llm.type ?? "other") as FileExtract["type"], currency: f.llm.currency, values, sources,
      ...(kind ? { kind } : {}), ...(facts ? { facts } : {}) } as FileExtract);
  }

  const finalized = finalizeMonth({ tpl, customRatios: ctx.custom_ratios, activity, currency, period, entity: base.entity,
    merged, llmExtracts, accountingDocs: [], accountingNotes: [], accountingConn: [], factor, fxSource, fxDay, skipped: [],
    establishment: sectorOf(activity) === "restaurant" ? (costParams as { restaurant?: never } | null)?.restaurant : null,
    expectedBreakdowns: RESTAURANT_CATALOG.expected_breakdowns as { key: string; label: string }[],
    sectorTable: !!sectorTable, files: files.map((f) => ({ id: f.name, original_name: f.name })), prev });
  const audited = auditMonth({ sectorTable: !!sectorTable, activity, currency, period, factor, merged, llmExtracts, finalized,
    controls: finalized.controls, prev, registryTxs: [],
    establishment: (costParams as { restaurant?: { service_charge_pct?: number; rent?: number } } | null)?.restaurant,
    prevMonths, cashEvents: cleanEvents(base.cash_events),
    // Comme standardize-data : les listes du pays du dossier (graines de country_params = repli du code).
    country: countryLex(base.location ?? ({ HKD: "hong_kong", AED: "dubai" } as Record<string, string>)[currency] ?? null) });
  const data = { ...finalized.out.data, meta: { ...(finalized.out.data.meta as Record<string, unknown>), row_checks: true }, controls: audited.controlsOut, reliability: audited.reliability,
    ...(audited.coverage ? { audit_coverage: audited.coverage } : {}), ...(audited.auditCarry ? { audit_carry: audited.auditCarry } : {}) };
  return { period, merged, llmExtracts, parsedFiles: parsed.map((p) => String(p.file)), finalized, audited, data };
}

/** Côté rapport (generate-dashboard) : trésorerie estimée, données du livrable, plan restauration et 3 points. */
function replayReport(base: CaseBase, months: MonthReplay[], m: MonthReplay): ReportReplay {
  const { period } = m;
  const past = months.filter((x) => x.period <= period).map((x) => ({ period: x.period, data: x.data as unknown }));
  const hist = past.filter((r) => r.period < period).sort((a, b) => (a.period < b.period ? 1 : -1)).slice(0, 5);
  const fcByMonth: ByMonth = {};
  if (base.forecast_monthly && base.forecast_months) {
    const [from, to] = base.forecast_months;
    for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCMonth(d.getUTCMonth() + 1))
      fcByMonth[monthKey(d.toISOString().slice(0, 10))] = { ...base.forecast_monthly };
  }
  const actualsAll = actualsFromStandardized([...past, { period, data: m.data }]);
  const outlook = cashOutlook(null, { period, lines: forecastLines(base.activity), forecast: fcByMonth, actuals: actualsAll, events: cleanEvents(base.cash_events) });
  const sdData = { ...m.data, cash_forecast: outlook, payment_levers: null };
  const rep = prepareReport({ period, currency: base.currency, activityConfig: RESTAURANT_CATALOG, activity: base.activity, sdData,
    history: hist, objectives: base.context.objectives ?? {}, customRatios: base.context.custom_ratios });
  const t = base.context.dashboard_tailoring?.[period];
  const plan = buildRestaurantPlan(rep, [], t ? { kpis: t.kpis, extras: t.extras } as { kpis?: string[] } : {});
  return { period, rep, plan };
}
