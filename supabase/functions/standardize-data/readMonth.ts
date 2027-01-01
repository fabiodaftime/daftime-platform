// USAGE « LIRE LE MOIS » : cache des lectures, parseurs, connecteurs, registre, qualification des débits, lecture
// des pièces par l'IA, puis calcul et contrôles du mois (_shared/monthCore.ts), trésorerie à 13 semaines et leviers.
// Partagé par les trois issues de la lecture : enregistrer (saveMonth.ts), simuler (simulate.ts), comparer (compare.ts).
// Renvoie la lecture du mois, ou une réponse « partial » quand il reste des pièces à lire (le front relance).
// Essai à blanc (dryRun.on) : rien n'est écrit et aucun appel IA n'est fait (audit C22).

import { aiFailureReason, callAnthropicTool, MODELS, type AnthropicMessage } from "../_shared/anthropic.ts";
import { setKeys, writeContext } from "../_shared/contextWrite.ts";
import { MISSING_CONTENT, readOneFile, filesToContentBlocks, type FileItem } from "../_shared/readFiles.ts";
import { inputLines, type CatalogLine } from "../_shared/templates.ts";
import type { FileExtract } from "../_shared/reconcile.ts";
import { ACCOUNTING_PNL_LABELS, restaurantLinesFromAccounts, type PnlAccount } from "../_shared/accountingPnl.ts";
import { ratesToReporting, trackConversions } from "../_shared/fx.ts";
import { classifyDebit, isBankRows, parseFile, type ParsedExtract } from "../_shared/parsers.ts";
import { combineSaft, SAFT_PARSER, type SaftMonth } from "../_shared/saftPt.ts";
import { API_BANK_LABELS, API_BANK_SOURCES, bankTxsToPennylaneCsv, isApiBankSource, preferDirectBank, type Fact } from "../_shared/registry.ts";
import { markPaymentTransfers } from "../_shared/paymentAccounts.ts";
import { connectorFactsToExtract } from "../_shared/shopifyql.ts";
import { forecastCash, type CashForecast } from "../_shared/cashForecast.ts";
import { leverScenario, paymentLevers, type PaymentLevers } from "../_shared/paymentLevers.ts";
import { sectorOf } from "../_shared/sector.ts";
import { mergeParsed, type AdsSpend, type CostParams } from "../_shared/standardizeCore.ts";
import { auditFailedFlag, auditMonth, completeMerged, finalizeMonth, previousPeriod } from "../_shared/monthCore.ts";
import { carryUsed } from "../_shared/auditPlan.ts";
import { materiality, materialityPct } from "../_shared/materiality.ts";
import type { CashEvent } from "../_shared/cashEvents.ts";
import { loadDecisions, markStaleDecisions, overridesFrom, reviewFrom } from "../_shared/decisions.ts";
import type { Control } from "../_shared/controls.ts";
import { sanitizeFlowMap, type FlowMap } from "../_shared/flowMap.ts";
import { isOutOfTreasury, leverDefsFromMap, mapDiscrepancies, rulesFromMap, treasuryPerimeter } from "../_shared/flowRules.ts";
import { flatValues } from "../_shared/marginBridge.ts";
import { DOC_KINDS, KIND_LABELS, KIND_READING_HINT, feedsOf, isDocKind, type DocKind } from "../_shared/docKinds.ts";
import { carriesItemCosts, materialAuxLines } from "../_shared/materialsCross.ts";
import { PERFILE_SYSTEM, contextText, readingKeyText, readingParams } from "../_shared/pieceReading.ts";
import { sliceForMonth } from "../_shared/monthColumns.ts";
import { MONTH_MAP_SYSTEM, describeMonthTables, monthMapBaseText, monthMapTool, monthTables, monthTablesStructure, monthValues, sanitizeMonthMap } from "../_shared/monthTable.ts";
import { itemCostsFromTable } from "../_shared/itemCosts.ts";
import { FACTS_VERSION, pieceFacts } from "../_shared/pieceFacts.ts";
import { salesAuxLines, type PosTicketCheck } from "../_shared/salesAudit.ts";
import { chargesAuxLines } from "../_shared/chargesAudit.ts";
import { loadCountryLex } from "../_shared/countryParams.ts";
import { aiSharedProposal, CLASSIFY_SYSTEM, CLASSIFY_TOOL, classifyUserText, mergeRules, normMatch, sanitizeClassified, SHARED_APPLIED, splitByConfidence, toClassify,
  CP_CATEGORY_LABELS, type BankRule, type CpCategory, type Proposal } from "../_shared/counterparties.ts";
import { DRY_NOT_READ, ENGINE_VERSION, LLM_CALL_MAX_MS, LLM_MIN_START_MS, LLM_PHASE_END_MS, PARSE_BUDGET_MS, WALL_BUDGET_MS, mapLimit, sha1 } from "./engine.ts";
import type { Dossier, FileRow, MonthFiles, StdRequest } from "./request.ts";
import { registerBankFile, registerFacts } from "./register.ts";
import { monthMapStore, type MonthMapRow } from "./monthMap.ts";
import type { DryRun } from "./simulate.ts";

// Postes de charges saisis du catalogue (section « coûts », hors sous-lignes « dont … » déjà comprises dans un autre
// poste) : leur somme se compare aux charges du compte de résultat de la comptabilité.
// Raison notée sur une pièce qu'aucun lecteur n'a reconnue. L'ancienne formule marque les pièces classées avant les
// lecteurs d'aujourd'hui : elles leur sont représentées une fois (un relevé Wise ou Slash était laissé à l'IA), puis
// prennent la nouvelle. Ajouter un lecteur de plus tard : changer UNKNOWN_FORMAT et ajouter l'ancienne valeur ici.
const UNKNOWN_FORMAT = "format non reconnu par les lecteurs (2) → IA", UNKNOWN_FORMAT_OLD = "format non reconnu → IA";
type CacheRow = { file_id: string; fingerprint: string; status: "parsed" | "llm" | "skipped"; extract: ParsedExtract | null; reason: string | null };
// Caisses dont chaque ticket est contrôlé à la synchro (src_connections.meta.read_checks) → nom affiché.
const TICKET_POS: Record<string, string> = { eats365: "Eats365", loyverse: "Loyverse", vendus: "Vendus", invoicexpress: "InvoiceXpress" };
// Lecture par l'IA mise en cache sur la ligne « llm » du fichier : mêmes fichier, nature, postes demandés et
// contexte → même lecture. Une décision prise dans l'Audit ne fait donc pas relire (ni bouger) les autres chiffres.
// llm_at : date de la lecture (une relecture demandée en plusieurs passages garde celles déjà refaites).
// month_map : la pièce est un tableau à mois, ses valeurs ont été relevées par le code selon le classement gardé pour
// le dossier (base : ce qui fixe le classement hors structure ; key et at : le classement utilisé ; covered : le
// tableau porte ce mois). llm garde alors TOUS les postes classés : seuls ceux qui manquent au mois sont repris.
type LlmCache = { llm_key?: string; llm?: FileExtract; llm_at?: string; month_map?: { base: string; key: string; at: string; covered: boolean } };

export type MonthRead = { dataToSave: unknown; missing: unknown[]; usage: unknown; qualification: { auto: BankRule[]; proposals: Proposal[] } | null };

export async function readMonth(r: StdRequest, d: Dossier, m: MonthFiles & { tpl: NonNullable<MonthFiles["tpl"]> }, dryRun: DryRun): Promise<Response | MonthRead> {
  const { admin, user, body, client_id, period, filesPeriod, tStart, refreshSince, partialOf } = r;
  const { client, ctx } = d;
  const { files, duplicates, at, activity, currency, shopCurrency, tpl, sectorTable, kindOf } = m;
  const dry = dryRun.on;
  const dryNotRead = dryRun.notRead;
  const manualByName = new Map<string, { role?: string; note?: string }>();
  for (const f of files) if (f.original_name) manualByName.set(f.original_name, { role: f.doc_role ?? undefined, note: f.doc_note ?? undefined });

  let qualification: { auto: BankRule[]; proposals: Proposal[] } | null = null;

  const costParams = ((client as { cost_params?: CostParams }).cost_params ?? null) as CostParams | null;
  const ctxData = (ctx?.data ?? {}) as { bank_rules?: BankRule[]; playbook?: { bank_rules?: { match: string; category: string }[] };
    value_overrides?: Record<string, Record<string, { value: number; source: string }>>;
    bank_rule_proposals?: Proposal[]; bank_rules_rejected?: string[]; objectives?: Record<string, number>;
    ads_spend?: Record<string, AdsSpend> };
  // Taux de change : BCE (ou repli) seulement. L'ancienne clé `fx_rates` de la fiche de contexte, lue ici sans
  // que rien ne l'écrive (absente des 85 fiches le 7 déc. 2026), a été retirée (audit de production C54).
  const { factor: monthRates, source: fxSource, day: fxDay } = await ratesToReporting(period, currency);
  // Table suivie : chaque conversion faite par les lecteurs et l'arbitrage est notée, le mois dit ce qu'il a converti
  // (audit C8). Mêmes clés, même empreinte du cache des lectures (le suivi n'est pas une clé).
  const factor = trackConversions(monthRates, currency);
  // CARTE DES FLUX publiée (relue par le conseiller) : périmètre de trésorerie, règles, leviers, contrôle.
  const { data: fmRow } = await admin.from("client_flow_maps").select("data").eq("client_id", client_id).eq("status", "published").maybeSingle();
  const flowMap: FlowMap | null = fmRow?.data ? sanitizeFlowMap(fmRow.data) : null;
  const perimeter = treasuryPerimeter(flowMap);
  // Priorité : décisions du conseiller > carte des flux > hypothèses de l'IA > playbook > dictionnaire global (> classement intégré).
  // Dictionnaire commun : seules les entrées VALIDÉES par l'équipe s'appliquent (une proposition de l'IA, non ; C18).
  const { data: globalCp } = await admin.from("std_counterparties").select("match, category").eq("status", SHARED_APPLIED).order("match");
  const asRule = (r: BankRule) => ({ match: r.match, category: r.category, ...(typeof r.amount === "number" ? { amount: r.amount } : {}) });
  const ctxRules = ctxData.bank_rules ?? [];
  const categoryRules = [...ctxRules.filter((r) => r.source !== "ia").map(asRule),
    ...rulesFromMap(flowMap).map(({ match, category, amount }) => ({ match, category, ...(amount != null ? { amount } : {}) })),
    ...ctxRules.filter((r) => r.source === "ia").map(asRule),
    ...(ctxData.playbook?.bank_rules ?? []), ...((globalCp ?? []) as { match: string; category: string }[])];
  const bankAnchors = costParams?.bank_anchors;
  const pctx = { reporting: currency, factor, period, activity, categoryRules, bankAnchors, treasuryPerimeter: perimeter, shopCurrency };
  // Empreinte à 2 niveaux : les règles bancaires / soldes de référence n'invalident QUE les relevés
  // bancaires (une nouvelle règle « paypal → pub » ne relit pas les 34 fichiers).
  // Devise de la boutique : dans l'empreinte seulement si elle est réglée (les autres dossiers gardent leurs lectures).
  const baseHash = await sha1(JSON.stringify({ ENGINE_VERSION, currency, factor: monthRates, ...(shopCurrency ? { shop: shopCurrency } : {}) }));
  // bankParser : version du lecteur de relevés (nouvelles données extraites → relecture des seuls relevés).
  const bankHash = await sha1(JSON.stringify({ baseHash, categoryRules, bankAnchors: bankAnchors ?? null, perimeter: perimeter ?? null, bankParser: "moves-2" }));
  const fpOf = (f: FileRow, bank = false) => `${f.updated_at ?? ""}|${bank ? bankHash : baseHash}`;
  const isBank = (e: ParsedExtract | null | undefined) => e?.role === "bank";

  // 1) CACHE : extractions déjà faites pour ce mois avec la même empreinte.
  const cache = new Map<string, CacheRow>();
  const retry = new Map<string, CacheRow>();
  if (files.length) {
    const { data: rows } = await admin.from("std_file_extracts")
      .select("file_id, fingerprint, status, extract, reason").eq("client_id", client_id).eq("period", period).in("file_id", files.map((f) => f.id));
    for (const r of (rows ?? []) as CacheRow[]) {
      const f = files.find((x) => x.id === r.file_id);
      if (!f || r.fingerprint !== fpOf(f, isBank(r.extract))) continue;
      // Pièce laissée à l'IA par une version des lecteurs plus ancienne : représentée UNE fois aux lecteurs d'aujourd'hui.
      if (r.status === "llm" && r.reason === UNKNOWN_FORMAT_OLD) retry.set(r.file_id, r); else cache.set(r.file_id, r);
    }
  }

  // 2) LOT : lecture + parsing des fichiers pas encore en cache, dans la limite du budget.
  const todo = files.filter((f) => !cache.has(f.id));
  const pending: string[] = [], toPrepare: { id: string; name: string }[] = [];
  const missingContent = new Set<string>(); // contenu absent du stockage : signalé, JAMAIS mis en cache
  let spent = 0, doneNow = 0;
  for (const f of todo) {
    const name = f.original_name ?? f.id;
    // Pièce déjà lue par l'IA, seulement représentée aux lecteurs : si ce passage n'a pas le temps ou ne peut pas la
    // rouvrir, sa lecture d'avant sert encore (elle sera représentée à la lecture suivante), rien n'attend après elle.
    const kept = retry.get(f.id);
    if ((spent >= PARSE_BUDGET_MS || Date.now() - tStart > WALL_BUDGET_MS) && doneNow > 0) {
      if (kept) cache.set(f.id, kept);
      else if (dry) dryNotRead.push({ name, reason: DRY_NOT_READ });
      else pending.push(name);
      continue;
    }
    // Essai à blanc : un Excel sans CSV préparé n'est pas converti ici (la conversion dépose le CSV dans le stockage).
    const r = await readOneFile(admin, f, { allowEdgeXlsx: !dry && doneNow === 0 && !kept, period });
    if ("kind" in r) {
      if (kept) cache.set(f.id, kept);
      else if (dry) dryNotRead.push({ name, reason: DRY_NOT_READ });
      else if (r.kind === "prepare") toPrepare.push({ id: f.id, name }); else pending.push(name);
      continue;
    }
    if (kept && r.item.kind !== "text") { cache.set(f.id, kept); continue; }
    if (r.item.kind === "skipped" && r.item.reason === MISSING_CONTENT) { missingContent.add(f.id); continue; }
    const t0 = performance.now();
    let row: CacheRow;
    if (r.item.kind === "skipped") row = { file_id: f.id, fingerprint: fpOf(f), status: "skipped", extract: null, reason: r.item.reason };
    else if (r.item.kind === "text") {
      const p = parseFile(name, r.item.content, pctx);
      if (p) {
        p.file = name; row = { file_id: f.id, fingerprint: fpOf(f, isBank(p)), status: "parsed", extract: p, reason: null };
        // REGISTRE (double écriture) : transactions bancaires BRUTES, une seule fois par version du fichier.
        if (isBankRows(p.parser) && !dry) await registerBankFile(admin, client_id, f, r.item.content);
        // Toujours pas reconnue : sa lecture par l'IA, déjà faite, est gardée telle quelle.
      } else row = { file_id: f.id, fingerprint: fpOf(f), status: "llm", extract: retry.get(f.id)?.extract ?? null, reason: UNKNOWN_FORMAT };
    } else row = { file_id: f.id, fingerprint: fpOf(f), status: "llm", extract: null, reason: "PDF/image → IA" };
    spent += performance.now() - t0 + r.cpuMs; doneNow++;
    if (!dry) {
      await admin.from("std_file_extracts").delete().eq("file_id", f.id).eq("period", period).neq("fingerprint", row.fingerprint);
      await admin.from("std_file_extracts").upsert({ client_id, period, ...row }, { onConflict: "file_id,period,fingerprint" });
    }
    cache.set(f.id, row);
  }
  if (pending.length || toPrepare.length) {
    return partialOf({ total: files.length, done: cache.size, pending, needs_preparation: toPrepare });
  }

  // 3) AGRÉGATION déterministe + onboarding.
  const lines = inputLines(tpl);
  const labelOf = (id: string) => tpl.lines.find((l) => l.id === id)?.label ?? id;
  const parsed: ParsedExtract[] = [];
  const llmFiles: FileRow[] = [];
  const skipped: { name: string; reason: string }[] = [];
  const accountingNotes: string[] = [];
  for (const f of files) {
    const c = cache.get(f.id); const name = f.original_name ?? f.id;
    if (!c) { skipped.push({ name, reason: missingContent.has(f.id) ? MISSING_CONTENT : dryNotRead.find((x) => x.name === name)?.reason ?? "non lu" }); continue; }
    if (c.status === "parsed" && c.extract) { c.extract.file = name; if (manualByName.get(name)?.role !== "ignore") parsed.push(c.extract); }
    else if (c.status === "llm") { if (manualByName.get(name)?.role !== "ignore") llmFiles.push(f); }
    else skipped.push({ name, reason: c.reason ?? "non lu" });
  }
  // CONNECTEURS : faits du mois déposés par les connecteurs (API Shopify…) → une source de plus pour la
  // fusion, prioritaire sur l'export équivalent. L'écart API vs export est mesuré (validation au centime).
  const { data: connRaw } = await admin.from("std_facts").select("*").eq("client_id", client_id).eq("period", period).is("file_id", null);
  const connFacts = ((connRaw ?? []) as Fact[]).map((f) => ({ ...f, amount: Number(f.amount), priority: Number(f.priority) })); // numeric → nombre
  const connectorExtracts = connectorFactsToExtract((connFacts ?? []) as Fact[]) as unknown as ParsedExtract[];
  // COMPTABILITÉ connectée (compte de résultat du mois). Secteur à table des sources (restauration) : elle n'entre
  // pas dans la fusion déterministe ; ses comptes sont rangés par poste et arbitrés par NATURE avec les autres
  // documents du mois (rapport de caisse, paie, inventaire, banque). Ailleurs : son CA est un candidat de plus.
  const accountingConn = connectorExtracts.filter((e) => e.aux?.accounting);
  const accountingDocs: FileExtract[] = [];
  if (sectorTable) for (const e of accountingConn) {
    connectorExtracts.splice(connectorExtracts.indexOf(e), 1);
    const al = restaurantLinesFromAccounts((e.aux?.accounts ?? []) as PnlAccount[], { revenue: e.revenueCandidate ?? null });
    if (Object.keys(al.values).length) accountingDocs.push({ file: String(e.file ?? "Comptabilité").split(" · ")[0], type: "pnl", kind: "accounting", currency, values: al.values, sources: al.sources });
    if (al.excluded.length) accountingNotes.push(`${String(e.file ?? "Comptabilité").split(" · ")[0]} : ${al.excluded.map((a) => a.name).slice(0, 6).join(", ")} laissés hors des charges du mois (amortissements, provisions, change).`);
  }
  // BANQUE via un connecteur (Pennylane, Xero, QuickBooks, Zoho Books, Lean et Airwallex en direct — préféré au relevé déposé,
  // jamais les deux) : transactions du registre depuis le mois précédent (soldes de début) jusqu'à la
  // dernière connue (soldes de référence).
  try {
    const [y0, m0] = period.slice(0, 7).split("-").map(Number);
    const since = new Date(Date.UTC(y0, m0 - 2, 1)).toISOString().slice(0, 10);
    let apiTx: { tx_date: string; amount: number; label: string | null; account: string; currency: string | null; source: string }[] = [];
    for (let off = 0; off < 60000; off += 1000) {
      const { data: pg } = await admin.from("src_bank_transactions").select("tx_date, amount, label, account, currency, source")
        .eq("client_id", client_id).in("source", [...API_BANK_SOURCES]).gte("tx_date", since).order("tx_date").range(off, off + 999);
      apiTx.push(...((pg ?? []) as typeof apiTx).map((t) => ({ ...t, amount: Number(t.amount) })));
      if (!pg || pg.length < 1000) break;
    }
    // Compte Viva.com ou SumUp relié en plus de la banque : l'argent viré de l'un à l'autre n'est compté qu'une fois.
    apiTx = markPaymentTransfers(preferDirectBank(apiTx));
    if (apiTx.length) {
      // Le lecteur est celui des exports Pennylane ; la provenance affichée est celle de la source réellement lue.
      const via = [...new Set(apiTx.map((t) => API_BANK_LABELS[t.source] ?? t.source))].join(", ");
      const p = parseFile("API Pennylane.csv", bankTxsToPennylaneCsv(apiTx), { ...pctx, bankLabel: via });
      if (p) {
        p.file = `API ${via} (connecteur)`; p.aux = { ...(p.aux ?? {}), connector: true };
        for (let i = parsed.length - 1; i >= 0; i--) if (isBankRows(parsed[i].parser)) parsed.splice(i, 1);
        connectorExtracts.push(p);
      }
    }
  } catch (e) { console.warn("banque via connecteur comptable ignorée :", e instanceof Error ? e.message : String(e)); }
  const fileParsed = [...parsed];
  parsed.push(...connectorExtracts);
  // SAF-T (Portugal) : deux caisses ou deux exports partiels du mois ne font qu'une pièce, sans double comptage, et un
  // fichier coupé, partiel ou de comptabilité le dit.
  const saft = combineSaft(parsed, pctx, (e) => !manualByName.get(e.file ?? "")?.role);
  let proposals = ctxData.bank_rule_proposals ?? [];
  const fuse = () => {
    const m = mergeParsed(saft.parsed, manualByName, labelOf, currency, proposals);
    m.flags.push(...saft.warnings.map((w) => ({ ...w, severity: "warn" as const })));
    return m;
  };
  let merged = fuse();
  // REGISTRE (double écriture) : faits du mois + contrôle « lecture du registre = fusion » au centime.
  const registryCheck = await registerFacts(admin, client_id, period, fileParsed, files, merged.values,
    ((connFacts ?? []) as Fact[]).filter((f) => !(sectorTable && ACCOUNTING_PNL_LABELS[f.source])), !dry);
  // Rattrapage : relevé déjà en cache (lu avant le registre) → ses transactions sont enregistrées une fois.
  if (!dry) for (const f of files) {
    if (!isBankRows(cache.get(f.id)?.extract?.parser)) continue;
    await registerBankFile(admin, client_id, f, async () => {
      const r = await readOneFile(admin, f, { allowEdgeXlsx: false });
      return "kind" in r || r.item.kind !== "text" ? null : r.item.content;
    });
  }

  // 3b) QUALIFICATION IA des débits bancaires encore inconnus (contrepartie + montant seulement).
  //  ≥ 90 % → règle du dossier « IA » (appliquée, révocable) puis re-lecture du relevé ; sinon proposition.
  const unq = merged.kept.flatMap((e) => (e.aux?.unqualifiedDebits as { label: string; value: number }[] | undefined) ?? []);
  const asked = toClassify(unq, [...categoryRules.map((r) => r.match), ...proposals.map((p) => p.match), ...(ctxData.bank_rules_rejected ?? [])]).slice(0, 40);
  if (dry) dryRun.unqualified = asked.length;
  if (asked.length && body.no_ai_rules !== true && !dry) {
    try {
      const { input } = await callAnthropicTool({ model: MODELS.fast, system: CLASSIFY_SYSTEM(activity),
        messages: [{ role: "user", content: classifyUserText(asked, currency) }], tool: CLASSIFY_TOOL, max_tokens: 4000, signal: AbortSignal.timeout(60_000) });
      const cls = sanitizeClassified(input, asked);
      const split = splitByConfidence(cls, new Map(asked.map((a) => [a.label, a.value])), period);
      // Contreparties que l'IA n'a pas su qualifier : mémorisées (confiance 0) pour ne pas être redemandées.
      const got = new Set(cls.map((c) => c.counterparty));
      const unknown: Proposal[] = asked.filter((a) => !got.has(a.label)).map((a) => ({ match: a.label.toLowerCase().replace(/\s+/g, " ").trim(),
        category: "other" as CpCategory, label: a.label, confidence: 0, amount: a.value, period, reason: "non qualifiable automatiquement" }));
      qualification = { auto: split.auto, proposals: [...split.proposals, ...unknown] };
      // Fiche relue au moment d'écrire (la qualification a pris du temps) : une règle validée ou une proposition
      // écartée pendant ce temps est gardée ; seules les règles et propositions changent (contextWrite.ts).
      const newProps = qualification.proposals;
      await writeContext(admin, client_id, (fresh) => {
        const rules = (fresh.bank_rules as BankRule[] | undefined) ?? [];
        const props = (fresh.bank_rule_proposals as Proposal[] | undefined) ?? [];
        const known = new Set([...rules.map((r) => normMatch(r.match)), ...props.map((p) => normMatch(p.match)),
          ...((fresh.bank_rules_rejected as string[] | undefined) ?? []).map(normMatch)]);
        return setKeys({ bank_rules: mergeRules(rules, split.auto), bank_rule_proposals: [...props, ...newProps.filter((p) => !known.has(normMatch(p.match)))] });
      }, { createdBy: user.id });
      // Contrepartie universelle selon l'IA : PROPOSÉE au dictionnaire commun, appliquée nulle part avant
      // validation par l'équipe (le dossier garde sa propre règle « IA » ci-dessus). Déjà connue → simple compteur.
      for (const u of split.universal) {
        const row = aiSharedProposal(u);
        const { data: cur } = await admin.from("std_counterparties").select("id, hits").eq("match", row.match).maybeSingle();
        if (cur) await admin.from("std_counterparties").update({ hits: ((cur as { hits: number }).hits ?? 0) + 1, updated_at: new Date().toISOString() }).eq("id", (cur as { id: string }).id);
        else await admin.from("std_counterparties").insert(row);
      }
      // Nouvelles règles → le relevé doit être relu (empreinte bancaire changée) : on rend la main au front.
      if (split.auto.length) {
        const bankNames = files.filter((f) => isBank(cache.get(f.id)?.extract)).map((f) => f.original_name ?? f.id);
        return partialOf({ total: files.length, done: files.length - bankNames.length, pending: bankNames,
          step: `Débits qualifiés par l'IA : ${split.auto.length}`, auto_rules: split.auto.length });
      }
      proposals = [...proposals, ...qualification.proposals];
      merged = fuse();
    } catch (e) { console.warn("standardize-data: qualification IA ignorée", e); }
  }
  // Traçabilité fait / hypothèse : les règles posées par l'IA restent visibles tant qu'un humain ne les a pas validées.
  const iaRules = (ctxData.bank_rules ?? []).filter((r) => r.source === "ia");
  if (iaRules.length) merged.flags.push({ id: "_ia_rules", severity: "info",
    label: `Débits qualifiés automatiquement par l'IA (hypothèse, à vérifier dans « Contreparties ») : ${iaRules.slice(0, 8).map((r) => `${r.label ?? r.match} → ${CP_CATEGORY_LABELS[r.category as CpCategory] ?? r.category}${r.confidence ? ` (${Math.round(r.confidence * 100)} %)` : ""}`).join(" · ")}${iaRules.length > 8 ? ` · +${iaRules.length - 8}` : ""}.` });
  // Compléments déterministes de la fusion (coûts, frais, stock, corrections du conseiller, trésorerie) : _shared/monthCore.ts.
  // Chiffres tranchés par l'équipe (month_decisions) pour ce mois et le précédent (trésorerie de début) : ils
  // remplacent la copie figée de la fiche de contexte. Une lecture impossible arrête tout : sans elles, le mois
  // sortirait faux sans le dire.
  const decisionsNow = await loadDecisions(admin, client_id, [period, previousPeriod(period)]);
  const overrides = overridesFrom(decisionsNow);
  completeMerged(merged, { costParams, currency, period, ctx: { ...ctxData, value_overrides: overrides } });
  const prevP = previousPeriod(period);

  // 4) IA DE SECOURS : fichiers non reconnus, postes encore manquants, MOIS CIBLE explicite.
  const missingLines = lines.filter((l) => merged.values[l.id] == null);
  const missingIds = missingLines.map((l) => l.id);
  const fileNotes = [...manualByName.entries()].filter(([, m]) => m.note).map(([n, m]) => `${n} : ${m.note}`).join(" | ");
  const establishment = sectorTable ? (costParams?.restaurant as Record<string, unknown> | undefined) : null;
  const ctxText = [contextText(ctx?.data as Record<string, unknown> | null, establishment),
    fileNotes ? `NOTES PAR FICHIER (contexte imposé) : ${fileNotes}` : ""].filter(Boolean).join("\n");
  // Mémoire des lectures (C17) : seuls les paramètres qui changent la lecture d'une pièce entrent dans sa clé.
  const keyParams = readingParams(ctx?.data as Record<string, unknown> | null, establishment);
  // Secteur avec table des sources : chaque document est lu pour les postes que SA nature peut renseigner (même déjà
  // lus ailleurs — c'est ce qui permet de recouper et de retenir la source qui fait foi). Les documents de
  // référence (bail, prévisionnel, contexte) ne sont pas lus comme des données du mois.
  const references = sectorTable ? llmFiles.filter((f) => kindOf(f) === "reference") : [];
  if (references.length) merged.flags.push({ id: "_reference", severity: "info",
    label: `Documents de référence, non lus comme données du mois (${references.length}) : ${references.map((f) => f.original_name ?? f.id).join(", ")}. Change leur nature dans l'onglet Données s'ils portent des chiffres du mois.` });
  const readable = llmFiles.filter((f) => !references.includes(f));
  const linesFor = (f: FileRow): CatalogLine[] => {
    if (!sectorTable) return missingLines;
    const feeds = feedsOf(kindOf(f), activity);
    return feeds ? lines.filter((l) => feeds.includes(l.id)) : lines;
  };
  const natureFor = (f: FileRow): string => {
    if (!sectorTable) return "";
    const k = kindOf(f);
    return k && k !== "other"
      ? `NATURE DU DOCUMENT (classée avant lecture) : ${KIND_LABELS[k]}. ${KIND_READING_HINT[k] ?? ""}`
      : `NATURE DU DOCUMENT : non classée. Renseigne "doc_kind" parmi : ${DOC_KINDS.filter((x) => x !== "reference").map((x) => `${x} (${KIND_LABELS[x]})`).join(", ")}.`;
  };
  const extractTool = (ids: string[], askKind: boolean) => ({
    name: "emit_extraction",
    description: "Renvoie les postes que CE fichier permet de renseigner POUR LE MOIS CIBLE. N'invente jamais : si un poste est introuvable ou seulement disponible en cumul multi-mois, value=null avec la raison.",
    input_schema: {
      type: "object",
      properties: {
        source_type: { type: "string", enum: ["sales_export", "ads_dashboard", "bank_statement", "invoice", "payroll", "pnl", "other"] },
        ...(askKind ? { doc_kind: { type: "string", enum: DOC_KINDS.filter((x) => x !== "reference"), description: "Nature du document." } } : {}),
        currency: { type: "string", description: "Code ISO de la devise principale des montants (EUR, AED, HKD, USD, GBP…)" },
        period_covered: { type: "string", description: "Plage de dates couverte par le document, telle qu'affichée (ex. 2026-01-01 → 2026-08-31)" },
        fields: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string", enum: ids.length ? ids : ["_none"] },
              value: { type: ["number", "null"], description: "Montant brut DANS la devise du fichier, pour le MOIS CIBLE uniquement, ou null." },
              provenance: { type: "string", description: "Où trouvé si value≠null ; sinon raison de l'absence." },
            },
            required: ["id", "value", "provenance"],
            additionalProperties: false,
          },
        },
      },
      required: ["currency", "fields"],
      additionalProperties: false,
    },
  });
  type ToolOut = { source_type?: string; doc_kind?: string; currency?: string; period_covered?: string; fields?: { id: string; value: number | null; provenance: string }[] };
  const deferred: string[] = [];                          // reprises au passage suivant (temps du passage écoulé)
  const notCovering: string[] = [];                       // tableaux à mois qui ne portent pas le mois lu
  // Tableaux à mois (compte de résultat ou suivi tenu par le client, un mois par ligne ou par colonne) : classés UNE
  // fois pour le dossier, puis relevés par le code à chaque mois. Une relecture du mois reprend le même classement ;
  // seul « remap » (avec « refresh ») le fait refaire. Pas encore pour les secteurs à table des sources.
  const maps = monthMapStore(admin, client_id);
  const remap = body.remap === true && !!refreshSince;
  const mapUsable = (row: MonthMapRow | null): row is MonthMapRow => !!row && (!remap || Date.parse(row.read_at) >= Date.parse(refreshSince!));
  const fromTable = (name: string, ex: FileExtract, covered: boolean, ids: Set<string>): FileExtract | null => {
    if (!covered) { notCovering.push(name); return null; }
    const pick = <T,>(o: Record<string, T> | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => ids.has(k)));
    return { ...ex, values: pick(ex.values), sources: pick(ex.sources) };
  };
  const aiFailed: { name: string; reason: string }[] = []; // lecture impossible : signalées comme fichiers non lus
  const llmExtracts: FileExtract[] = (readable.length && (sectorTable || missingIds.length))
    ? (await mapLimit(readable, 3, async (f) => {
        const catalogWant = linesFor(f); const known = kindOf(f);
        if (!catalogWant.length) return null;
        // Restauration : en plus des postes, les repères qui servent à croiser les matières (coût théorique des
        // articles vendus, valeurs de stock, achats repris dans l'inventaire). Ils ne deviennent jamais des postes.
        const want = sectorTable ? [...catalogWant, ...materialAuxLines(known), ...salesAuxLines(known), ...chargesAuxLines(known)] : catalogWant;
        const name = f.original_name ?? f.id;
        const llmKey = await sha1(readingKeyText({ activity, lines: want, period, nature: natureFor(f), kind: known, params: keyParams,
          piece: manualByName.get(name) ?? {}, facts: sectorTable ? FACTS_VERSION : null }));
        const hit = cache.get(f.id)?.extract as LlmCache | null | undefined;
        const fresh = !refreshSince || (hit?.llm_at ?? "") >= refreshSince;
        if (hit?.llm && fresh && hit.llm_key === llmKey) return hit.llm;
        // Lecture gardée sous l'ancienne clé (qui comprenait tout le contexte du dossier) et toujours valable : reprise
        // et rangée sous la nouvelle clé, pour qu'une retouche du contexte ne la fasse plus relire.
        if (hit?.llm && fresh && hit.llm_key === await sha1(JSON.stringify({ v: 1, ids: want.map((l) => l.id), kind: known, ctx: ctxText, period, ...(sectorTable ? { facts: FACTS_VERSION } : {}) }))) {
          if (!dry) await admin.from("std_file_extracts").update({ extract: { ...hit, llm_key: llmKey } as LlmCache }).eq("file_id", f.id).eq("period", period).eq("fingerprint", fpOf(f));
          return hit.llm;
        }
        // Tableau à mois déjà relevé pour ce mois : repris tant que le classement du dossier est le même.
        const wantIds = new Set(want.map((l) => l.id));
        const mapBase = sectorTable ? null : await sha1(monthMapBaseText({ activity, lines, params: keyParams, piece: manualByName.get(name) ?? {} }));
        if (mapBase && hit?.llm && hit.month_map?.base === mapBase) {
          const row = await maps.get(hit.month_map.key);
          if (mapUsable(row) && row.read_at === hit.month_map.at) return fromTable(name, hit.llm, hit.month_map.covered, wantIds);
        }
        // Essai à blanc : pas de lecture par l'IA (payante, et sans cache elle serait à repayer à chaque essai).
        if (dry) { dryNotRead.push({ name, reason: DRY_NOT_READ }); aiFailed.push({ name, reason: DRY_NOT_READ }); return null; }
        // Temps qu'il reste au passage : sous le minimum, la lecture attend le passage suivant (rien n'est perdu).
        const left = tStart + LLM_PHASE_END_MS - Date.now();
        if (left < LLM_MIN_START_MS) { deferred.push(name); return null; }
        const cap = Math.min(LLM_CALL_MAX_MS, left);
        const r = await readOneFile(admin, f, { allowEdgeXlsx: false, period });
        // Pièce introuvable ou illisible au moment de la lecture : dite, jamais tue.
        if ("kind" in r) { aiFailed.push({ name, reason: r.reason }); return null; }
        if (r.item.kind === "skipped") { aiFailed.push({ name, reason: r.item.reason }); return null; }
        // Tableau à mois : classement du dossier (demandé à l'IA la première fois seulement), valeurs du mois relevées
        // dans les cellules. Tous les postes classés sont gardés ; le mois ne reprend que ceux qui lui manquent.
        const tables = mapBase && r.item.kind === "text" ? monthTables(name, r.item.content) : [];
        if (mapBase && tables.length) {
          const key = await sha1(mapBase + monthTablesStructure(tables));
          const kept = await maps.get(key);
          let row: MonthMapRow | null = mapUsable(kept) ? kept : null;
          if (!row) {
            try {
              const ids = lines.map((l) => l.id);
              const { input } = await callAnthropicTool<unknown>({ model: MODELS.fast, system: MONTH_MAP_SYSTEM(activity, lines, ctxText),
                messages: [{ role: "user", content: [{ type: "text", text: `${describeMonthTables(name, tables)}\n\nClasse les séries de ce document, via l'outil.` }] } as AnthropicMessage],
                tool: monthMapTool(ids), max_tokens: 3000, signal: AbortSignal.timeout(cap) });
              if (!input) { aiFailed.push({ name, reason: "lecture par l'IA impossible (réponse vide)" }); return null; }
              const map = sanitizeMonthMap(input, tables, ids);
              // Classement non enregistré (base injoignable) : il sert quand même à ce mois, et sera redemandé ensuite.
              row = await maps.save(key, map, name, kept?.read_at ?? null) ?? { key, map, read_at: "" };
            } catch (e) {
              const reason = aiFailureReason(e);
              console.warn("classement d'un tableau à mois :", name, reason, e instanceof Error ? e.message : String(e));
              if (reason === "délai dépassé" && cap < LLM_CALL_MAX_MS) { deferred.push(name); return null; }
              aiFailed.push({ name, reason: `lecture par l'IA impossible (${reason === "délai dépassé" ? `délai de ${LLM_CALL_MAX_MS / 1000} s dépassé` : reason})` });
              return null;
            }
          }
          const mv = monthValues(tables, row.map, period);
          const ex = { file: r.item.name, type: row.map.source_type, ...(row.map.currency ? { currency: row.map.currency } : {}), values: mv.values, sources: mv.sources } as FileExtract;
          if (row.read_at) await admin.from("std_file_extracts").update({ extract: { llm_key: `mois:${key}`, llm: ex, llm_at: new Date().toISOString(),
            month_map: { base: mapBase, key, at: row.read_at, covered: mv.covered } } as LlmCache }).eq("file_id", f.id).eq("period", period).eq("fingerprint", fpOf(f));
          return fromTable(name, ex, mv.covered, wantIds);
        }
        // Tableau à colonnes mensuelles (compte de résultat annuel) : l'IA ne reçoit que la colonne du mois lu. S'il ne
        // porte pas ce mois, il n'est pas lu du tout pour lui (dit dans les alertes, sans appel à l'IA).
        const slice = r.item.kind === "text" ? sliceForMonth(name, r.item.content, period) : null;
        if (slice && !slice.covered) { notCovering.push(name); return null; }
        const doc: FileItem = r.item;
        // Les faits lus sans IA (lignes de vente, coûts des articles) restent pris sur la pièce entière.
        const forAi: FileItem = slice && doc.kind === "text" ? { ...doc, content: slice.text } : doc;
        // Pièce en tableau : ses lignes (jours de vente, terminal, plateformes) sont lues ici, sans IA, et gardées
        // pour le programme d'audit. Si l'IA ne répond pas, la pièce reste lue pour l'audit mais rejoint les fichiers
        // non lus (rien n'est alors mis en cache : la lecture par l'IA sera retentée la fois suivante).
        const factsOf = (k: DocKind | null) => (sectorTable && doc.kind === "text" ? pieceFacts(k, doc.content) : null);
        const factsOnly = (): FileExtract | null => { const facts = factsOf(known);
          return facts ? { file: doc.name, type: "other", values: {}, sources: {}, ...(known ? { kind: known } : {}), facts } : null; };
        const failed = (reason: string) => { aiFailed.push({ name, reason: `lecture par l'IA impossible (${reason})` }); return factsOnly(); };
        const content: unknown[] = [...filesToContentBlocks([forAi]), { type: "text", text: `Classe ce fichier et renseigne UNIQUEMENT les postes présents pour ${period.slice(0, 7)}, via l'outil.` }];
        try {
          const askKind = !!sectorTable && (!known || known === "other");
          const { input } = await callAnthropicTool<ToolOut>({ model: MODELS.fast, system: PERFILE_SYSTEM(activity, want, ctxText, period, natureFor(f)),
            messages: [{ role: "user", content } as AnthropicMessage], tool: extractTool(want.map((l) => l.id), askKind), max_tokens: sectorTable ? 3000 : 1500,
            signal: AbortSignal.timeout(cap) });
          if (!input) return failed("réponse vide");
          const values: Record<string, number> = {}; const sources: Record<string, string> = {};
          for (const x of input.fields ?? []) {
            if (typeof x.value === "number" && isFinite(x.value) && x.provenance && x.provenance.trim())
              { values[x.id] = x.value; sources[x.id] = x.provenance.trim(); }
          }
          const kind = known && known !== "other" ? known : isDocKind(input.doc_kind) ? input.doc_kind : known;
          // Détail des ventes en tableau : le coût théorique est additionné ligne à ligne ici, pas par l'IA.
          // Seulement si la lecture a retenu la pièce pour ce mois (au moins un poste donné).
          if (sectorTable && carriesItemCosts(kind) && doc.kind === "text" && Object.keys(values).length) {
            const ic = itemCostsFromTable(doc.content);
            if (ic) {
              values._theoretical_cost = ic.cost; sources._theoretical_cost = ic.how;
              if (ic.sales != null) values._theoretical_sales = ic.sales;
            }
          }
          const facts = factsOf(kind ?? null);
          const ex = { file: doc.name, type: (input.source_type ?? "other") as FileExtract["type"], currency: input.currency, values, sources, ...(kind ? { kind } : {}), ...(facts ? { facts } : {}) } as FileExtract;
          await admin.from("std_file_extracts").update({ extract: { llm_key: llmKey, llm: ex, llm_at: new Date().toISOString() } as LlmCache }).eq("file_id", f.id).eq("period", period).eq("fingerprint", fpOf(f));
          return ex;
        } catch (e) {
          const reason = aiFailureReason(e);
          console.warn("lecture par fichier :", doc.name, reason, e instanceof Error ? e.message : String(e));
          // Coupée par la fin du passage (et non par le délai maximal d'une lecture) : reprise au passage suivant.
          if (reason === "délai dépassé" && cap < LLM_CALL_MAX_MS) { deferred.push(name); return null; }
          return failed(reason === "délai dépassé" ? `délai de ${LLM_CALL_MAX_MS / 1000} s dépassé` : reason);
        }
      })).filter((x): x is FileExtract => !!x)
    : [];
  // Lectures renvoyées au passage suivant : rien n'est calculé ni enregistré, le front relance (lectures faites en cache).
  if (deferred.length) {
    return partialOf({ total: files.length, done: files.length - deferred.length, pending: deferred,
      step: `Lecture par l'IA : ${deferred.length} pièce${deferred.length > 1 ? "s" : ""} restante${deferred.length > 1 ? "s" : ""}` });
  }
  skipped.push(...aiFailed);
  if (notCovering.length) merged.flags.push({ id: "_not_covering", severity: "info",
    label: `Tableau${notCovering.length > 1 ? "x" : ""} à mois sans montant pour ${period.slice(0, 7)}, non lu${notCovering.length > 1 ? "s" : ""} pour ce mois : ${notCovering.join(", ")}.` });

  // 5) FINALISATION (calcul, contrôles, tri des absences) et 6) CONTRÔLES CROISÉS : _shared/monthCore.ts, sans IA ni base,
  // rejoué tel quel par les cas de test restauration. Comparés au mois précédent standardisé.
  // Mois précédent, relu à chaque lecture (version courante) : trésorerie de début et report d'audit. Le report utilisé
  // est noté avec le mois (meta.audit_carry_used) : si le mois précédent est relu et que son report change, le
  // cockpit propose de relire celui-ci (C27).
  const { data: prevSd } = await admin.from("standardized_data").select("id, data").eq("client_id", client_id).eq("period", prevP).eq("is_current", true).maybeSingle();
  const finalized = finalizeMonth({ tpl, customRatios: (ctx?.data as { custom_ratios?: unknown } | null)?.custom_ratios, activity, currency, period,
    entity: (client as { name?: string }).name ?? null, merged, llmExtracts, accountingDocs, accountingNotes, accountingConn, factor, fxSource, fxDay, skipped, duplicates,
    establishment: sectorOf(activity) === "restaurant" ? costParams?.restaurant : null,
    expectedBreakdowns: (at?.config as { expected_breakdowns?: { key: string; label: string }[] })?.expected_breakdowns,
    sectorTable: !!sectorTable, files: files.map((f) => ({ id: f.id, original_name: f.original_name })), prev: prevSd ? prevSd.data : null,
    pct: materialityPct(costParams) });
  const { out, cur, controls, bankAccounts } = finalized;
  // Transactions brutes des 90 derniers jours (registre) : projection de trésorerie, leviers, contrôle de la carte.
  const [y, mo] = period.slice(0, 7).split("-").map(Number);
  const asOf = new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10);
  type RegTx = { tx_date: string; amount: number; counterparty: string | null; label: string | null; account?: string | null; currency?: string | null; source?: string };
  let txsUsed: RegTx[] = [];
  if (typeof cur.cash_end === "number" || flowMap) {
    try {
      const since = new Date(Date.UTC(y, mo, 0) - 90 * 86400000).toISOString().slice(0, 10);
      const txs: RegTx[] = [];
      for (let off = 0; off < 20000; off += 1000) {
        const { data: page } = await admin.from("src_bank_transactions").select("tx_date, amount, counterparty, label, account, currency, source")
          .eq("client_id", client_id).gte("tx_date", since).lte("tx_date", asOf).order("tx_date").range(off, off + 999);
        // Devise d'origine conservée dans le registre : un compte tenu dans une autre devise (compte USD d'un
        // dossier en HKD, par exemple) est converti au taux du mois ; sans taux connu, ses flux restent écartés.
        txs.push(...((page ?? []) as RegTx[]).flatMap((t) => {
          const c = (t.currency ?? "").toUpperCase();
          if (!c || c === currency.toUpperCase()) return [{ ...t, amount: Number(t.amount) }];
          return typeof factor[c] === "number" ? [{ ...t, amount: Number(t.amount) * factor[c] }] : [];
        }));
        if (!page || page.length < 1000) break;
      }
      // Connecteur comptable préféré au relevé déposé (jamais les deux : pas de double comptage).
      // Banque reliée en direct (Lean, Airwallex) : préférée aussi aux mêmes comptes lus dans un logiciel comptable.
      txsUsed = preferDirectBank(txs.some((t) => isApiBankSource(t.source)) ? txs.filter((t) => t.source !== "pennylane_file") : txs);
    } catch (e) { console.warn("registre bancaire :", e instanceof Error ? e.message : String(e)); }
  }
  const classOf = (t: RegTx) => classifyDebit(`${t.label ?? ""} ${t.counterparty ?? ""}`, categoryRules, t.amount);
  // CONTRÔLE CARTE ↔ CLASSEMENT : un coût mal classé fausse la cascade (doctrine) — tous comptes, mois du rapport.
  if (flowMap?.outflows?.length && txsUsed.length) {
    const ym = period.slice(0, 7);
    const monthDebits = txsUsed.filter((t) => t.amount < 0 && t.tx_date.slice(0, 7) === ym).map((t) => ({ amount: t.amount, cat: classOf(t).cat, text: `${t.label ?? ""} ${t.counterparty ?? ""}` }));
    const gaps = mapDiscrepancies(flowMap, monthDebits);
    const catFr: Record<string, string> = { ...CP_CATEGORY_LABELS, unknown: "non classé", social: "charges sociales", refund: "remboursements" };
    const fe = (x: number) => Math.round(x).toLocaleString("fr-FR");
    const ctl: Control = gaps.length
      ? { id: "carte_flux", label: "Carte des flux ↔ classement du relevé", status: "ecart",
          detail: gaps.slice(0, 6).map((g) => `« ${g.payee} » : ${fe(g.amount)} ${currency} classés « ${catFr[g.found] ?? g.found} » alors que la carte dit « ${g.expected} » (${g.count} débit${g.count > 1 ? "s" : ""})`).join(" · "),
          action: "Corrige la règle dans « Contreparties », ou mets à jour la carte des flux si c'est elle qui est fausse." }
      : { id: "carte_flux", label: "Carte des flux ↔ classement du relevé", status: "ok", detail: `Les dépenses du mois sont classées comme le décrit la carte des flux (${flowMap.outflows.length} postes de sortie).` };
    controls.push(ctl);
  }
  // PROGRAMME D'AUDIT (restauration), cycle par cycle, puis fiabilité et couverture : _shared/monthCore.ts.
  // Verdict unique (C28, C29) : seuil du dossier, notes du mois, deux mois de plus pour les recoupements des chiffres
  // (coût horaire, loyer) et échéances du dossier (loyer payé d'avance). Une lecture impossible ne fait que les priver.
  const older: unknown[] = [];
  try {
    const p2 = previousPeriod(prevP), p3 = previousPeriod(p2);
    const { data: olderRows } = await admin.from("standardized_data").select("period, sections:data->sections").eq("client_id", client_id).in("period", [p2, p3]).eq("is_current", true);
    for (const p of [p2, p3]) { const r = (olderRows ?? []).find((x) => String(x.period).slice(0, 7) === p.slice(0, 7)); if (r) older.push({ sections: r.sections }); else break; }
  } catch (e) { console.warn("mois précédents (recoupements) :", e instanceof Error ? e.message : String(e)); }
  let cashEvents: CashEvent[] = [];
  try {
    const { data: ev } = await admin.from("client_cash_events").select("label, amount, direction, first_date, every_months, until_date, spread_months").eq("client_id", client_id);
    cashEvents = ((ev ?? []) as CashEvent[]).map((e) => ({ ...e, amount: Number(e.amount) }));
  } catch (e) { console.warn("échéances du dossier (recoupements) :", e instanceof Error ? e.message : String(e)); }
  // Caisses lues ticket par ticket (Eats365, Loyverse, Vendus…) : le contrôle des tickets du mois, gardé sur la connexion à chaque
  // synchro, entre dans les tests des ventes (C10). Une lecture impossible ne fait que le priver.
  const posChecks: PosTicketCheck[] = [];
  if (sectorTable) try {
    const { data: pc } = await admin.from("src_connections").select("provider, meta").eq("client_id", client_id).in("provider", Object.keys(TICKET_POS)).eq("status", "active");
    for (const c of pc ?? []) {
      const ch = ((c.meta as { read_checks?: Record<string, Omit<PosTicketCheck, "source">> } | null)?.read_checks ?? {})[`${period.slice(0, 7)}-01`];
      if (ch && Number(ch.lus) > 0) posChecks.push({ source: TICKET_POS[c.provider] ?? c.provider, lus: Number(ch.lus), ecarts: Number(ch.ecarts) || 0, sans_lignes: Number(ch.sans_lignes) || 0, exemples: Array.isArray(ch.exemples) ? ch.exemples.map(String) : [] });
    }
  } catch (e) { console.warn("contrôle des tickets de caisse :", e instanceof Error ? e.message : String(e)); }
  // Même contrôle, document par document, pour un SAF-T déposé.
  if (sectorTable) for (const e of merged.kept) if (e.parser === SAFT_PARSER && typeof e.revenueCandidate === "number") posChecks.push({ source: "SAF-T", ...(e.aux!.saft as SaftMonth).checks });
  const { controlsOut, auditCarry, reliability, coverage, failed: auditFailed } = auditMonth({ sectorTable: !!sectorTable, activity, currency, period, factor,
    merged, llmExtracts, finalized, controls, prev: prevSd ? prevSd.data : null, registryTxs: txsUsed,
    establishment: costParams?.restaurant as { service_charge_pct?: number; rent?: number } | undefined,
    pct: materialityPct(costParams), review: reviewFrom(decisionsNow, period),
    prevMonths: prevSd ? [prevSd.data, ...older] : [], cashEvents, posChecks,
    country: sectorTable ? await loadCountryLex(admin, (client as { location?: string | null }).location) : undefined });
  // Un cycle d'audit qui a planté (C30) : les autres sont gardés, et le mois le dit en clair.
  if (auditFailed.length) (out.data as { flags?: unknown[] }).flags = [...(((out.data as { flags?: unknown[] }).flags) ?? []), auditFailedFlag(auditFailed)];
  // 7) TRÉSORERIE À 13 SEMAINES (registre : flux au jour) — seulement si la trésorerie de fin de mois est connue.
  let cashForecast: unknown = null;
  let paymentLv: PaymentLevers | null = null;
  if (typeof cur.cash_end === "number") {
    try {
      // Neutralisés : débits qualifiés « interne » par les règles du dossier (virements entre comptes, interco).
      // Un virement « interne » vers un compte HORS trésorerie (carte des flux) sort bien de la trésorerie suivie.
      const exclude = (t: { amount: number; label?: string | null; counterparty?: string | null }) =>
        t.amount < 0 && classifyDebit(`${t.label ?? ""} ${t.counterparty ?? ""}`, categoryRules, t.amount).cat === "internal"
        && !isOutOfTreasury(`${t.label ?? ""} ${t.counterparty ?? ""}`, perimeter);
      // Scénario PLAN : objectif de CA annuel (même base que le CA du dashboard) → CA mensuel nécessaire
      // d'ici décembre, rapporté au rythme des 2 derniers mois → facteur appliqué aux flux variables.
      // L'objectif peut être donné tel que le client le dit : ca_annual = CA net (base du dashboard) ;
      // ca_annual_gross = CA HT AVANT retours et remises → converti en net au ratio net / brut de l'année.
      let plan: { label: string; factor: (ym: string) => number } | undefined;
      const caNetObj = Number(ctxData.objectives?.ca_annual), caGrossObj = Number(ctxData.objectives?.ca_annual_gross);
      if ((caNetObj > 0 || caGrossObj > 0) && typeof cur.ca === "number" && cur.ca > 0) {
        const { data: ytd } = await admin.from("standardized_data").select("period, data").eq("client_id", client_id).eq("is_current", true)
          .gte("period", `${y}-01-01`).lt("period", period);
        const valOf = (d: unknown, k: string) => { const v = flatValues(d as never)[k]; return typeof v === "number" ? v : 0; };
        const done = (ytd ?? []).reduce((s, r) => s + valOf(r.data, "ca"), 0) + cur.ca;
        const doneGross = (ytd ?? []).reduce((s, r) => s + valOf(r.data, "gross_sales"), 0) + (typeof cur.gross_sales === "number" ? cur.gross_sales : 0);
        const netRatio = doneGross > 0 ? done / doneGross : null;
        const caAnnual = caNetObj > 0 ? caNetObj : netRatio ? caGrossObj * netRatio : 0;
        const M = (x: number) => `${(Math.round(x / 1e4) / 100).toLocaleString("fr-FR")} M`;
        const prevCa = prevSd ? valOf(prevSd.data, "ca") : 0;
        const recentMonthly = prevCa > 0 ? (cur.ca + prevCa) / 2 : cur.ca;
        const left = 12 - mo;
        if (left > 0 && caAnnual > 0) {
          const need = Math.max(0, caAnnual - done) / left;
          const k = Math.min(3, Math.max(0.3, need / recentMonthly));
          plan = { label: caNetObj > 0 ? `plan ${M(caAnnual)}` : `plan ${M(caGrossObj)} HT avant retours (≈ ${M(caAnnual)} net)`,
            factor: (ym) => (ym.startsWith(String(y)) ? k : 1) };
        }
      }
      // Périmètre (carte des flux) : un compte hors trésorerie ne pèse ni sur la projection ni sur les leviers.
      const inScope = txsUsed.filter((t) => !isOutOfTreasury(t.account, perimeter));
      const outAccounts = [...new Set(txsUsed.filter((t) => isOutOfTreasury(t.account, perimeter)).map((t) => t.account as string))];
      cashForecast = forecastCash(inScope, asOf, cur.cash_end, { exclude, plan });
      if (cashForecast && outAccounts.length) {
        const outMonthly = -txsUsed.filter((t) => t.amount < 0 && outAccounts.includes(t.account as string)).reduce((s, t) => s + t.amount, 0) / 3;
        (cashForecast as CashForecast).hypotheses.push(`Hors trésorerie (carte des flux) : ${outAccounts.join(", ")} — ses paiements (≈ ${Math.round(outMonthly).toLocaleString("fr-FR")} ${currency}/mois) ne sont pas projetés sur ta trésorerie ; s'ils doivent être remboursés par le shop, c'est une dette à prévoir.`);
      }
      // LEVIERS DE DÉCALAGE : argent avancé dans le mois par poste (débits classés par les règles du dossier)
      // + scénario de projection si 30 jours de délai sont obtenus.
      const debits = inScope.filter((t) => t.amount < 0).map((t) => {
        const c = classOf(t);
        return { tx_date: t.tx_date, amount: t.amount, cat: c.cat, platform: c.platform, counterparty: t.counterparty, label: t.label };
      });
      // Leviers décrits par la carte (un par poste pub / stock / logistique payé depuis la trésorerie) ; à défaut, postes par défaut.
      const lv = paymentLevers(debits, period, ((cashForecast as CashForecast | null)?.oneoffs ?? []).map((o) => o.counterparty), leverDefsFromMap(flowMap),
        reliability.base ? materiality(reliability.base, reliability.pct)?.overall ?? null : null); // seuil du dossier (C35)
      if (lv) { if (cashForecast) lv.scenario = leverScenario(cashForecast as CashForecast, lv.total); paymentLv = lv; }
    } catch (e) { console.warn("trésorerie 13 semaines :", e instanceof Error ? e.message : String(e)); }
  }
  const dataToSave: unknown = { ...out.data, controls: controlsOut, reliability, ...(coverage ? { audit_coverage: coverage } : {}), ...(auditCarry ? { audit_carry: auditCarry } : {}), ...(cashForecast ? { cash_forecast: cashForecast } : {}), ...(paymentLv ? { payment_levers: paymentLv } : {}), meta: { ...(out.data.meta as Record<string, unknown>), engine: ENGINE_VERSION, files_period: filesPeriod, registry_check: registryCheck, audit_carry_used: carryUsed(prevP, prevSd ?? null), row_checks: true,
    ...(merged.cogsMissingProducts?.length ? { cogs_missing_products: merged.cogsMissingProducts.slice(0, 60) } : {}),
    ...(bankAccounts.length ? { bank_accounts: bankAccounts } : {}) } };
  // Chiffres tranchés dont le moteur, seul, ne retient plus la même valeur qu'au moment de la décision : « à revoir ».
  markStaleDecisions(dataToSave, overrides[period]);
  const missing: unknown[] = out.missing;
  const usage: unknown = { parsers: merged.kept.length, llm: llmExtracts.length, files: files.length };
  return { dataToSave, missing, usage, qualification };
}
