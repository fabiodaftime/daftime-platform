// ③ generate-dashboard — rapport MULTI-PAGES à partir de la data VALIDÉE.
// (1) le code calcule variations, tendances, 3 points et pont d'écarts ; (2) le code construit la STRUCTURE (pages et
// graphes, fixe d'un mois à l'autre) ; (3) l'IA écrit les textes, sous contrôle des chiffres ; (4) le code REND le HTML.
// Aucun chiffre inventé : le rendu et les graphes utilisent la data, les textes ne citent que des chiffres fournis.
//
// Body: { client_id, period: "YYYY-MM-01", standardized_data_id? }

import { corsHeaders, json } from "../_shared/cors.ts";
import { feedbackGuidance, type FeedbackRow } from "../_shared/calls.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { callAnthropic, extractJson, MODELS } from "../_shared/anthropic.ts";
import { insertVersion } from "../_shared/versioning.ts";
import { writeContext } from "../_shared/contextWrite.ts";
import { busyMessage, engineTrace, generationFailure, standardizedMismatch, tokensOf, type AiCall } from "../_shared/generation.ts";
import { renderDashboardWithFx, type DashPlan, type Widget } from "../_shared/dashboardRender.ts";
import { loadCountryLex } from "../_shared/countryParams.ts";
import { qualifyReading, reliabilityBrief, reportReliability } from "../_shared/reliability.ts";
import { loadDecisions, reviewFrom } from "../_shared/decisions.ts";
import { materialityPct } from "../_shared/materiality.ts";
import { clientCurrency, NO_CURRENCY } from "../_shared/clientProfile.ts";
import type { Bridge } from "../_shared/marginBridge.ts";
import { prepareReport } from "../_shared/reportData.ts";
import { availableExtras, buildReportPlan, hasCascade, tailorFromText, type Tailoring } from "../_shared/reportPlan.ts";
import { numbersPreserved } from "../_shared/monthPoints.ts";
import { checkReading, type DroppedReading, factValues, readingCheckNote } from "../_shared/readingNumbers.ts";
import type { CashForecast } from "../_shared/cashForecast.ts";
import type { PaymentLevers } from "../_shared/paymentLevers.ts";
import { cleanEvents, type CashEvent } from "../_shared/cashEvents.ts";
import { cashOutlook, shiftScenario, type CashOutlook } from "../_shared/cashOutlook.ts";
import { dejargonFor, doctrineFor, sectorOf, voiceFor } from "../_shared/sector.ts";
import { buildRestaurantPlan, isRestaurantReport } from "../_shared/restaurant.ts";
import { briefPages, buildFreePlan, REFERENCE_RULE, referenceLines } from "../_shared/freePlan.ts";
import { applyModel, cleanPages } from "../_shared/reportModel.ts";
import { actualsFromStandardized, applyForecast, forecastLines, forecastView, monthKey, type ByMonth, type ForecastView } from "../_shared/forecast.ts";

// DOCTRINE : docs/Doctrine_Pilotage_Econamy_Daftime.md (e-commerce) et docs/Doctrine_Pilotage_Restauration_Daftime.md
// (restauration) — font autorité sur toute convention générale. Le texte injecté dans les prompts, le vocabulaire et
// le filet anti-jargon dépendent du secteur du dossier : voir _shared/sector.ts.
// STRUCTURE DU RAPPORT : toujours construite par le code (aucun tirage, aucun graphe vide) — cascade e-commerce
// (reportPlan.ts), cascade restauration (restaurant.ts), ou dossier hors cascade (freePlan.ts, audit C37). L'IA n'écrit
// que les textes (3 points, lectures de page), sous contrôle des chiffres (readingNumbers.ts, monthPoints.ts).

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin, user } = guard;

    const body = await req.json().catch(() => ({}));
    const client_id: string | undefined = body.client_id;
    const period: string | undefined = body.period;
    if (!client_id || !period) return json({ error: "client_id et period (YYYY-MM-01) requis" }, 400);
    const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden;

    const { data: sd } = body.standardized_data_id
      ? await admin.from("standardized_data").select("*").eq("id", body.standardized_data_id).maybeSingle()
      : await admin.from("standardized_data").select("*").eq("client_id", client_id).eq("period", period).eq("is_current", true).maybeSingle();
    if (!sd) return json({ error: "aucune donnée standardisée pour ce client/mois (lance d'abord standardize-data)" }, 404);
    // C39 : des données fournies par identifiant doivent être celles de ce dossier et de ce mois.
    const mismatch = standardizedMismatch(sd as { client_id?: string; period?: string }, client_id, period);
    if (mismatch) return json({ error: mismatch.error }, mismatch.status);

    const { data: client } = await admin.from("clients")
      .select("name, currency, location, brand, dashboard_guidance, benchmarks, forced_widgets, cost_params, activity_types:activity_type_id(slug, config)").eq("id", client_id).maybeSingle();
    const clientBench = ((client as { benchmarks?: Record<string, unknown> } | null)?.benchmarks ?? {}) as Record<string, import("../_shared/benchmarks.ts").BenchOverride>;
    // Devise du rapport = devise du dossier, jamais supposée (audit C21) : sans elle, pas de rapport.
    const reporting = clientCurrency(client as { currency?: string | null } | null);
    if (!reporting) return json({ error: NO_CURRENCY, code: "no_currency" }, 409);

    const meta = (sd.data as { meta?: { template?: string; validated?: boolean; validation?: { ok?: boolean; blocking?: string[] } } })?.meta;
    if (meta?.template && !meta?.validated) {
      return json({ error: "Validez d'abord les données (cockpit → Valider) avant de générer le dashboard." }, 409);
    }
    // Validation automatique bloquante : champ clé manquant ou incohérence → pas de génération.
    if (meta?.validation && meta.validation.ok === false) {
      return json({ error: `Données incomplètes/incohérentes — dashboard bloqué : ${(meta.validation.blocking ?? []).join(" · ")}` }, 409);
    }

    // DONNÉES DU LIVRABLE (module partagé _shared/reportData.ts, identique au banc de rendu local).
    // Mois réalisés du dossier (36 au plus, mois du rapport compris) : l'historique du rapport, le réalisé du
    // prévisionnel et la base de la trésorerie estimée depuis la comptabilité viennent de cette même lecture.
    const { data: pastRows } = await admin.from("standardized_data").select("period, data")
      .eq("client_id", client_id).eq("is_current", true).lte("period", period).order("period", { ascending: false }).limit(36);
    const past = (pastRows ?? []) as { period: string; data: unknown }[];
    const hist = past.filter((r) => r.period < period!).slice(0, 5);
    const { data: ctxRow } = await admin.from("contexts").select("data").eq("client_id", client_id).eq("is_current", true).maybeSingle();
    const objectives = ((ctxRow?.data as { objectives?: Record<string, number> } | null)?.objectives) ?? {};
    const activitySlug = (client as { activity_types?: { slug?: string } } | null)?.activity_types?.slug;
    const fcLines = forecastLines(activitySlug);

    // PRÉVISIONNEL du dossier (saisi à la main dans le cockpit) et ÉCHÉANCES notées (loyer annuel, impôt, matériel…).
    // Sans l'un, sans l'autre, ou sans leurs tables, le rapport sort comme avant.
    const fcByMonth: ByMonth = {};
    let cashEvents: CashEvent[] = [];
    try {
      const { data: fcRows, error: fcErr } = await admin.from("client_forecasts").select("period, values").eq("client_id", client_id);
      if (!fcErr) for (const r of (fcRows ?? []) as { period: string; values: Record<string, number> }[]) fcByMonth[monthKey(r.period)] = r.values ?? {};
    } catch (e) { console.warn("prévisionnel ignoré", e instanceof Error ? e.message : String(e)); }
    try {
      const { data: evRows, error: evErr } = await admin.from("client_cash_events")
        .select("id, label, amount, direction, first_date, every_months, until_date, spread_months, note").eq("client_id", client_id);
      if (!evErr) cashEvents = cleanEvents(evRows);
    } catch (e) { console.warn("échéances ignorées", e instanceof Error ? e.message : String(e)); }
    // Le mois du rapport fait foi tel qu'il est standardisé ici (version demandée), posé en dernier.
    const actualsAll = actualsFromStandardized([...past, { period: period!, data: sd.data }]);

    // TRÉSORERIE À 13 SEMAINES : celle des relevés bancaires (calculée à la standardisation) complétée des échéances
    // notées ; sans relevés, une estimation depuis la comptabilité et le prévisionnel. Posée dans les données du mois
    // avant la préparation du rapport : les 3 points, la page Trésorerie et les blocs lisent la même courbe.
    const sdBase = (sd.data ?? {}) as { cash_forecast?: CashForecast | null; payment_levers?: PaymentLevers | null };
    let outlook: CashOutlook | null = sdBase.cash_forecast ?? null;
    try {
      outlook = cashOutlook(sdBase.cash_forecast, { period: period!, lines: fcLines, forecast: fcByMonth, actuals: actualsAll, events: cashEvents });
    } catch (e) { console.warn("trésorerie à 13 semaines : échéances ignorées", e instanceof Error ? e.message : String(e)); }
    const levers = sdBase.payment_levers?.scenario && outlook
      ? { ...sdBase.payment_levers, scenario: shiftScenario(sdBase.payment_levers.scenario, outlook) } : sdBase.payment_levers;
    const sdData = { ...sdBase, cash_forecast: outlook, payment_levers: levers ?? null };

    const rep = prepareReport({ period: period!, currency: reporting,
      activityConfig: (client as { activity_types?: { config?: unknown } } | null)?.activity_types?.config,
      activity: activitySlug, sdData, history: hist, objectives, customRatios: (ctxRow?.data as { custom_ratios?: unknown } | null)?.custom_ratios,
      pct: materialityPct((client as { cost_params?: unknown } | null)?.cost_params), benchmarks: clientBench }); // seuil et repères du dossier (C35)
    const { sections, metrics, history, breakdowns, targets, bridgePrev, bridgeAvg, mainBridge, pointFacts, cashForecast, paymentLevers } = rep;
    // FIABILITÉ : montants estimés, déclarés ou sans pièce au-dessus du seuil de travail, signalés au lecteur. Une revue
    // d'audit qui justifie le chiffre lève la marque. Sans rien à signaler, le rapport sort comme avant.
    let reliability: ReturnType<typeof reportReliability> = null;
    try {
      // Revues du mois : journal des décisions (month_decisions). Une revue dont le chiffre a changé depuis ne lève plus la marque.
      const review = reviewFrom(await loadDecisions(admin, client_id, [period!]), period!);
      // Seuil unique du dossier (C29) : le même que le Contrôle qualité et l'audit approfondi.
      reliability = reportReliability(sd.data, reporting, review, materialityPct((client as { cost_params?: unknown } | null)?.cost_params));
    } catch (e) { console.warn("fiabilité des chiffres ignorée", e instanceof Error ? e.message : String(e)); }
    const relBrief = reliabilityBrief(reliability); // consigne pour les textes de l'IA : mêmes montants que les marques du rapport

    // Vue du prévisionnel : prévu face au réalisé, atterrissage, trésorerie projetée (échéances notées comprises).
    let forecast: ForecastView | null = null;
    try {
      if (Object.keys(fcByMonth).length) {
        // Le mois du rapport : exactement les chiffres affichés ailleurs dans le rapport.
        const actuals: ByMonth = { ...actualsAll, [monthKey(period!)]: { ...(actualsAll[monthKey(period!)] ?? {}),
          ...Object.fromEntries(Object.entries(metrics).filter(([, m]) => typeof m.value === "number" && isFinite(m.value)).map(([k, m]) => [k, m.value as number])) } };
        forecast = forecastView({ lines: fcLines, forecast: fcByMonth, actuals, period: period!, events: cashEvents });
      }
    } catch (e) { console.warn("prévisionnel ignoré", e instanceof Error ? e.message : String(e)); }
    const fmtE = (x: number) => Math.round(x).toLocaleString("fr-FR");
    const bridgeText = (b: Bridge | null) => b ? `${b.levelLabel ?? b.level.toUpperCase()} ${fmtE(b.from)} (${b.base}) → ${fmtE(b.to)} ce mois (${b.delta >= 0 ? "+" : ""}${fmtE(b.delta)}) : ${b.effects.map((e) => `${e.label} ${e.value >= 0 ? "+" : ""}${fmtE(e.value)}`).join(" ; ")}${b.missing ? ` [${b.missing}]` : ""}` : "";

    // CONSIGNES DURABLES (retours de call). La forme du rapport ne dépend plus du mois précédent : elle est fixe (C37).
    // Consignes = celles écrites par l'équipe + les retours du client relevés dans ses calls (phase 57), actifs tant que
    // l'équipe ne les écarte pas. Les retours passent en premier : ce sont les demandes du client, les plus précises.
    const { data: fbRows } = await admin.from("client_call_feedback").select("category, request, quote, created_at, call:call_id(started_at, title)")
      .eq("client_id", client_id).eq("status", "actif").order("created_at", { ascending: false }).limit(60);
    const callFeedback = feedbackGuidance((fbRows ?? []) as FeedbackRow[]);
    const guidance = [callFeedback, ((client as { dashboard_guidance?: string } | null)?.dashboard_guidance ?? "").trim()].filter(Boolean).join("\n\n");
    // CONTEXTE DU DOSSIER (résumé + champs structurés : objectifs, vigilance, saisonnalité…) — nourrit l'adaptation et les lectures.
    const ctxD = (ctxRow?.data ?? {}) as { summary?: unknown; fields?: unknown; site?: { summary?: unknown } };
    // Paramètres de l'établissement saisis par le conseiller (dont ses champs libres) et ce que dit le site du client.
    const establishment = ((client as { cost_params?: { restaurant?: Record<string, unknown> } } | null)?.cost_params?.restaurant) ?? null;
    const ctxText = [typeof ctxD.summary === "string" ? ctxD.summary.slice(0, 2500) : "",
      ctxD.fields && typeof ctxD.fields === "object" ? JSON.stringify(ctxD.fields).slice(0, 3500) : "",
      establishment && Object.keys(establishment).length ? `PARAMÈTRES DE L'ÉTABLISSEMENT (saisis par le conseiller) : ${JSON.stringify(establishment).slice(0, 1500)}` : "",
      typeof ctxD.site?.summary === "string" ? `SITE DU CLIENT : ${ctxD.site.summary.slice(0, 800)}` : ""].filter(Boolean).join("\n");

    // Graphiques OBLIGATOIRES du client (config `forced_widgets`) — nettoyés en Widget[] sûrs.
    const forcedRaw = ((client as { forced_widgets?: unknown } | null)?.forced_widgets ?? []) as Array<Record<string, unknown>>;
    const forcedWidgets: Widget[] = Array.isArray(forcedRaw)
      ? forcedRaw.filter((w) => w && typeof w.type === "string").map((w) => ({
          type: w.type as Widget["type"],
          title: typeof w.title === "string" && w.title.trim() ? (w.title as string) : undefined,
          breakdown: typeof w.breakdown === "string" ? (w.breakdown as string) : undefined,
          metrics: Array.isArray(w.metrics) ? (w.metrics as unknown[]).filter((x) => typeof x === "string") as string[] : undefined,
          line: typeof w.line === "string" ? (w.line as string) : undefined,
        }))
      : [];

    const activity = (client as { activity_types?: { slug?: string } })?.activity_types?.slug ?? "inconnu";
    // Profil sectoriel : doctrine injectée dans les prompts, vocabulaire, filet anti-jargon.
    const sector = sectorOf(activity);
    const DOCTRINE = doctrineFor(sector), voice = voiceFor(sector), dejargon = dejargonFor(sector);

    // Chiffres du mois tels que fournis à l'IA : la seule source de chiffres permise dans ses textes (C36, C37).
    const metricsText = sections.map((s) =>
      `[${s.label}]\n` + s.rows.filter((r) => typeof r.value === "number").map((r) =>
        `- ${r.id} (${r.label}): ${r.value}${r.unit ? " " + r.unit : ""}` + (r.change_pct != null ? ` (${(r.change_pct as number) >= 0 ? "+" : ""}${r.change_pct}% vs M-1)` : "")).join("\n")).join("\n");

    // Travail LOURD (2 passes IA + rendu + sauvegarde) — exécuté en TÂCHE DE FOND pour ne pas
    // dépasser le délai de la passerelle. La fonction répond tout de suite ; le cockpit recharge
    // dès que la nouvelle version apparaît en base.
    // VERROU ET ÉTAT DE LA GÉNÉRATION : une seule génération à la fois par dossier et par mois (le verrou tombe seul au bout
    // de 10 min). L'état (en cours, échouée avec sa cause, terminée) est écrit dans dashboard_generations, lu par le cockpit.
    const engineVersion = ((sd.data as { meta?: { engine?: unknown } } | null)?.meta?.engine);
    const { data: lock, error: lockErr } = await admin.rpc("start_dashboard_generation", {
      _client_id: client_id, _period: period, _user_id: user.id, _standardized_data_id: sd.id,
      _engine_version: typeof engineVersion === "string" ? engineVersion : null, _models: MODELS,
    });
    if (lockErr) return json({ error: `Suivi de la génération indisponible : ${lockErr.message}` }, 500);
    const lk = lock as { ok?: boolean; id?: string; running?: { started_at: string; expires_at?: string } } | null;
    if (!lk?.ok || !lk.id) return json({ error: lk?.running ? busyMessage(lk.running) : "Une génération de ce mois est déjà en cours.", running: lk?.running ?? null }, 409);
    const generationId = lk.id;
    const aiCalls: AiCall[] = [];
    const finishGeneration = async (patch: Record<string, unknown>) => {
      const { error } = await admin.from("dashboard_generations").update({ ...patch, ai_calls: aiCalls, finished_at: new Date().toISOString() }).eq("id", generationId);
      if (error) console.error("dashboard_generations :", error.message);
    };
    // Appel IA tracé (passe, modèle, durée, jetons) : la trace est figée dans le rapport et dans l'état de la génération.
    const ai = async (pass: string, opts: Parameters<typeof callAnthropic>[0]) => {
      const t0 = Date.now();
      try {
        const r = await callAnthropic(opts);
        aiCalls.push({ pass, model: opts.model, ok: true, ms: Date.now() - t0, ...tokensOf(r.usage) });
        return r;
      } catch (e) {
        aiCalls.push({ pass, model: opts.model, ok: false, ms: Date.now() - t0 });
        throw e;
      }
    };

    const produce = async () => {
      // Livrable à structure fixe : cascade CM (e-commerce) ou cascade restaurant (CA → matières → personnel → loyer).
      const restoReport = isRestaurantReport(rep);
      const doctrinal = hasCascade(rep) || restoReport;
      // ADAPTATION AU DOSSIER (livrable doctrinal) : indicateurs de tête + blocs optionnels choisis d'après les
      // consignes et le contexte, UNIQUEMENT parmi ce qui a de la donnée ; demandes non servies notées pour l'équipe.
      let tailoring: Tailoring & { unmet?: { demande: string; raison: string }[]; source: string } = { source: "aucune" };
      if (doctrinal && (guidance || ctxText)) {
        // Les blocs optionnels (par commande, brut → net…) sont ceux de l'e-commerce : sans objet pour un restaurant.
        const kw = restoReport ? {} as Tailoring : tailorFromText(guidance, rep);
        tailoring = { ...kw, source: "mots-clés" };
        const extras = restoReport ? [] : availableExtras(rep);
        try {
          const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 30_000);
          let raw: string;
          try {
            raw = (await ai("adaptation au dossier", { model: MODELS.quality, max_tokens: 900, signal: ctrl.signal,
              system: `${DOCTRINE}\nTu ADAPTES un rapport mensuel à structure fixe aux demandes d'un client. Tu choisis : (1) jusqu'à 5 indicateurs de tête (ids EXACTS de la liste), les plus demandés d'abord, en gardant ${restoReport ? "le résultat d'exploitation, le prime cost et la trésorerie" : "la marge après pub et la trésorerie"} si possible ; (2) les blocs optionnels utiles (ids EXACTS de la liste) ; (3) les demandes du client que les données ne permettent PAS encore de servir (demande courte + raison factuelle : donnée absente, source à brancher…). N'invente aucun id. Réponds UNIQUEMENT en JSON : {"kpis":["…"],"extras":["…"],"unmet":[{"demande":"…","raison":"…"}]}`,
              messages: [{ role: "user", content: `CONSIGNES DU CONSEILLER :\n${guidance.slice(0, 9000) || "—"}\n\nCONTEXTE DU DOSSIER :\n${ctxText || "—"}\n\nINDICATEURS DISPONIBLES (id — libellé) :\n${Object.entries(metrics).map(([id, m]) => `${id} — ${m.label}`).join("\n")}\n\nBLOCS OPTIONNELS DISPONIBLES :\n${extras.map((x) => `${x.id} — ${x.label}`).join("\n") || "aucun"}\n\nDÉJÀ PRÉSENT PAR DÉFAUT : ${voice.defaults}.` }] })).text;
          } finally { clearTimeout(timer); }
          const ia = extractJson<{ kpis?: unknown[]; extras?: unknown[]; unmet?: { demande?: unknown; raison?: unknown }[] }>(raw);
          const kpis = (ia.kpis ?? []).filter((x): x is string => typeof x === "string" && !!metrics[x]).slice(0, 5);
          const ex = (ia.extras ?? []).filter((x): x is string => typeof x === "string" && extras.some((e) => e.id === x));
          const unmet = (ia.unmet ?? []).filter((u) => typeof u?.demande === "string" && u.demande.trim())
            .slice(0, 8).map((u) => ({ demande: String(u.demande).slice(0, 200), raison: String(u.raison ?? "").slice(0, 200) }));
          tailoring = { kpis: kpis.length ? kpis : kw.kpis, extras: [...new Set([...ex, ...(kw.extras ?? [])])], unmet, source: "ia" };
        } catch (e) { console.warn("adaptation IA ignorée (repli mots-clés)", e instanceof Error ? e.message : String(e)); }
      }
      // STRUCTURE FIXE, construite par le code : cascade restauration, cascade e-commerce, ou dossier HORS CASCADE (C37) —
      // les pages du catalogue de l'activité, mêmes pages chaque mois, aucun tirage au hasard, aucun verdict.
      let plan: DashPlan = restoReport ? buildRestaurantPlan(rep, forcedWidgets, tailoring)
        : doctrinal ? buildReportPlan(rep, forcedWidgets, tailoring)
        : buildFreePlan(rep, briefPages((client as { activity_types?: { config?: unknown } } | null)?.activity_types?.config), forcedWidgets);
      // Thème : le système « rapport » (clair, marque) s'applique à tous.
      const theme: Record<string, unknown> = {};
      // Repères du dossier pour les lectures hors cascade : une question, jamais un verdict (doctrine § 2.5).
      const references = doctrinal ? [] : referenceLines(metrics, activity, clientBench);

      // LIVRABLE CENTRAL : les 3 points du mois en tête de la 1re page, puis le pont d'écarts.
      // Reformulation IA (ton de la doctrine) sous garde-fou : un point dont un chiffre change garde le fait brut.
      let points = pointFacts;
      if (pointFacts.length) {
        try {
          const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 25_000);
          let raw: string;
          try {
            raw = (await ai("3 points", { model: MODELS.fast, max_tokens: 800, signal: ctrl.signal,
              system: `${DOCTRINE}\nTu reformules les « 3 points du mois » d'un ${voice.advisor} : UNE ligne chacun (${restoReport ? "45" : "30"} mots max), tutoiement, direct, concret. Tu ne changes, n'ajoutes ni n'arrondis AUCUN chiffre (recopie-les à l'identique) et tu gardes l'ordre. Tu gardes le vocabulaire (${voice.keep}). Tu n'ajoutes AUCUNE recommandation ni conclusion absente du fait : c'est un constat, le conseiller recommandera. Réponds UNIQUEMENT en JSON : {"points":["…","…","…"]}`,
              messages: [{ role: "user", content: pointFacts.map((p, i) => `${i + 1}. ${p.text}`).join("\n") }] })).text;
          } finally { clearTimeout(timer); }
          const out = extractJson<{ points?: string[] }>(raw).points ?? [];
          points = pointFacts.map((p, i) => (typeof out[i] === "string" && out[i].trim() && numbersPreserved(p.text, out[i]) ? { ...p, text: out[i].trim() } : p));
        } catch (e) { console.warn("3 points : reformulation IA ignorée", e instanceof Error ? e.message : String(e)); }
      }
      points = points.map((p) => ({ ...p, text: dejargon(p.text)! }));
      const readingsDropped: DroppedReading[] = []; let readingsTotal = 0;
      {
        // LECTURES de page — tous les livrables, hors cascade compris (C37) : l'IA n'écrit que ces textes.
        const readable = plan.pages.map((pg, i) => ({ i, title: pg.title })).filter((x) => x.title !== "Les chiffres");
        // Données fournies à l'IA : la seule source de chiffres permise dans une lecture (contrôle ci-dessous, C36).
        const lecturesInput = `Client : ${client?.name ?? ""} — ${period}\nPAGES : ${readable.map((x) => `${x.i}. ${x.title}`).join(" · ")}\n\nCHIFFRES :\n${metricsText}${references.length ? `\n\nREPÈRES (une question à poser, jamais un verdict) :\n${references.join("\n")}` : ""}${relBrief ? `\n\n${relBrief}` : ""}\n\nPONT D'ÉCARTS : ${bridgeText(mainBridge) || "—"}\nLES 3 POINTS : ${points.map((x) => x.text).join(" | ")}${cashForecast ? `\nTRÉSORERIE 13 SEMAINES : point bas ${fmtE(cashForecast.low.balance)} le ${cashForecast.low.date}${cashForecast.below_zero ? ` (sous zéro le ${cashForecast.below_zero})` : ""}` : ""}${guidance ? `\n\nCONSIGNES DU CONSEILLER (à respecter : angles, indicateurs et vocabulaire demandés) :\n${guidance.slice(0, 9000)}` : ""}${ctxText ? `\n\nCONTEXTE DU DOSSIER (enjeux, objectifs, points de vigilance — relie tes lectures à ces enjeux) :\n${ctxText}` : ""}${cashForecast?.oneoffs?.length ? `\nSORTIES PONCTUELLES NON RECONDUITES dans la projection : ${cashForecast.oneoffs.map((o) => `${o.counterparty} ${fmtE(o.amount)}`).join(", ")}` : ""}${paymentLevers ? `
ARGENT AVANCÉ CE MOIS (fait) ET LEVIERS DE DÉCALAGE (hypothèse : +30 j de délai obtenus) : ${paymentLevers.items.map((i) => `${i.label} ${fmtE(i.monthly)} (${i.how} ; levier : ${i.lever})`).join(" ; ")} — gain total une fois ${fmtE(paymentLevers.total)}${paymentLevers.scenario ? `, point bas projeté ${fmtE(paymentLevers.scenario.low.balance)} le ${paymentLevers.scenario.low.date}` : ""}` : ""}${cashForecast?.plan ? `\nSCÉNARIO « ${cashForecast.plan.label} » : point bas ${fmtE(cashForecast.plan.low.balance)} le ${cashForecast.plan.low.date}` : ""}`;
        try {
          const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 60_000);
          let raw: string;
          try {
            raw = (await ai("lectures", { model: MODELS.quality, max_tokens: 1500, signal: ctrl.signal,
              system: `${DOCTRINE}\nTu écris la LECTURE de chaque page d'un ${voice.report} (le rapport, ses graphes et « les 3 points du mois » existent déjà). Pour chaque page : 2 à 3 phrases, tutoiement, concret — le constat chiffré le plus important de la page, sa cause probable, et quoi regarder. N'invente AUCUN chiffre (uniquement ceux fournis), ne répète pas les 3 points mot pour mot. Si une rubrique FIABILITÉ DES CHIFFRES est fournie, applique ses règles.${references.length ? ` ${REFERENCE_RULE}` : ""} Réponds UNIQUEMENT en JSON : {"insights":[{"page":0,"text":"…","tone":"good|warn|info"}]}`,
              messages: [{ role: "user", content: lecturesInput }] })).text;
          } finally { clearTimeout(timer); }
          const ins = extractJson<{ insights?: { page: number; text: string; tone?: string }[] }>(raw).insights ?? [];
          const facts = factValues(lecturesInput);
          for (const x of ins) {
            const pg = plan.pages[x.page]; if (!pg || !x.text?.trim() || pg.title === "Les chiffres") continue;
            // Contrôle des chiffres (C36) : une phrase qui cite un chiffre absent des données fournies (calculé ou inventé
            // par l'IA) est retirée ; s'il ne reste rien, la lecture est écartée. L'équipe le voit dans l'historique.
            readingsTotal++;
            const checked = checkReading(x.text, facts);
            if (checked.removed.length) readingsDropped.push({ page: pg.title, numbers: checked.removed, whole: checked.text == null });
            if (checked.text == null) continue;
            // Garde-fou : une lecture qui cite un montant fragile le dit, et ne sort pas en ton « bon ».
            const q = qualifyReading(checked.text, ["good", "warn", "info"].includes(String(x.tone)) ? String(x.tone) : "info", reliability);
            pg.widgets.push({ type: "callout", title: "Lecture", text: dejargon(q.text)!, tone: q.tone as Widget["tone"] });
          }
        } catch (e) { console.warn("lectures IA ignorées", e instanceof Error ? e.message : String(e)); }
      }
      for (const p of plan.pages) {
        p.title = dejargon(p.title) ?? p.title;
        p.widgets = p.widgets.map((w) => ({ ...w, ...(w.title ? { title: dejargon(w.title) } : {}), ...(w.text ? { text: dejargon(w.text) } : {}) }));
      }
      plan = applyForecast(plan, forecast); // page « Prévisionnel » + trésorerie projetée, pour tous les modèles de rapport

      // MODÈLE DU DOSSIER : si l'équipe a fixé la mise en page (cockpit → Dashboard → Mise en page), elle remplace la
      // structure standard du mois. Les blocs restés standard suivent le standard ; ce qui est nouveau depuis le modèle
      // (nouvelle donnée) s'ajoute seul ; ce qui a été retiré le reste. Sans modèle (ou sans la table) : plan standard.
      const standardPages = JSON.parse(JSON.stringify(plan.pages)) as DashPlan["pages"];
      let modelInfo: { applied: true; updated_at: string | null; added: { page: string; label: string }[] } | null = null;
      try {
        const { data: mrow, error: mErr } = await admin.from("client_report_models").select("pages, base, updated_at").eq("client_id", client_id).maybeSingle();
        const mPages = !mErr && mrow ? cleanPages((mrow as { pages?: unknown }).pages) : [];
        if (mPages.some((p) => p.widgets.length)) {
          const base = Array.isArray((mrow as { base?: unknown }).base) ? ((mrow as { base: unknown[] }).base).map(String) : [];
          const names = { ...(history.labels ?? {}), ...Object.fromEntries(Object.entries(breakdowns ?? {}).map(([k, v]) => [k, (v as { label?: string })?.label ?? k])) };
          const r = applyModel({ pages: mPages, base }, standardPages, names);
          if (r.pages.length) {
            plan = { ...plan, pages: r.pages as DashPlan["pages"] };
            modelInfo = { applied: true, updated_at: (mrow as { updated_at?: string }).updated_at ?? null, added: r.added };
          }
        }
      } catch (e) { console.warn("modèle du dossier ignoré", e instanceof Error ? e.message : String(e)); }
      // Bascule de devise : la paire du pays du dossier (country_params, repli sur le code), jamais supposée (C41).
      const { fxPair } = await loadCountryLex(admin, (client as { location?: string | null } | null)?.location);
      const html = await renderDashboardWithFx(
        { client: client?.name ?? "", period, currency: reporting, activity, benchmarks: clientBench, brand: client?.brand as any, theme: theme as any, metrics, history, breakdowns, targets, bridge: mainBridge, points, cashForecast, paymentLevers, forecast, reliability, fxPair },
        plan,
      );
      const clientData = { client: client?.name ?? "", period, currency: reporting, activity, benchmarks: clientBench, sections, history, plan, theme, breakdowns, targets,
        points, bridge: { vs_prev: bridgePrev, vs_avg3: bridgeAvg }, cash_forecast: cashForecast, payment_levers: paymentLevers, forecast, reliability, standard_plan: { pages: standardPages }, model: modelInfo, tailoring: { kpis: tailoring.kpis, extras: tailoring.extras },
        // C40 : avec quel moteur, quelles données et quels modèles IA ce rapport a été fait.
        engine: engineTrace({ sd, models: MODELS, aiCalls, generationId }) };
      const saved = await insertVersion(admin, "dashboards", { client_id, period }, {
        standardized_data_id: sd.id, html, data_json: clientData, status: "draft_ia", created_by: user.id,
      });
      // Adaptation au dossier (dont les demandes NON servies) : note ÉQUIPE dans le contexte du dossier —
      // jamais dans data_json, que l'espace client peut lire. Seule la note de ce mois est écrite, sur la fiche relue
      // au moment d'écrire (contextWrite.ts) : une nouvelle version, le reste de la fiche intact.
      if (tailoring.source !== "aucune") {
        try {
          await writeContext(admin, client_id, (fresh) => (Object.keys(fresh).length
            ? [{ path: ["dashboard_tailoring", period!], value: { ...tailoring, at: new Date().toISOString() } }] : null), { createdBy: user.id });
        } catch (e) { console.warn("note d'adaptation non enregistrée", e instanceof Error ? e.message : String(e)); }
      }
      await admin.from("dashboard_status_history").insert({
        dashboard_id: saved.id, from_status: null, to_status: "draft_ia", changed_by: user.id,
        note: [doctrinal ? "Généré (rapport doctrinal, textes IA)" : "Généré (rapport hors cascade : structure fixe, textes IA)", readingCheckNote(readingsDropped, readingsTotal)].filter(Boolean).join(" · "),
      });
      await finishGeneration({ status: "terminee", dashboard_id: saved.id, error: null });
      return saved;
    };
    // Un échec laisse sa cause lisible en base (le cockpit l'affiche) : plus d'attente muette.
    const run = () => produce().catch(async (e) => {
      console.error("generate-dashboard (fond):", e);
      await finishGeneration({ status: "echec", error: generationFailure(e) });
      throw e;
    });

    const ER = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
    if (ER && typeof ER.waitUntil === "function") {
      ER.waitUntil(run().catch(() => undefined));
      return json({ status: "processing", generation_id: generationId });
    }
    const saved = await run(); // fallback (dev local sans EdgeRuntime) : synchrone
    return json({ ok: true, dashboard: saved, generation_id: generationId });
  } catch (e) {
    console.error("generate-dashboard:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
