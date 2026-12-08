// dashboard-chat — assistant CONVERSATIONNEL du dashboard. Selon la demande :
//   • RÉPOND à une question sur les chiffres (lecture, écarts, ratios) — sans rien inventer ;
//   • MODIFIE le dashboard (ajoute/retire/réordonne des widgets, change titres/pages, ajuste le thème),
//     puis re-rend et enregistre une nouvelle version.
//
// Body: { dashboard_id: uuid, message: string, history?: {role,content}[] }
//     | { dashboard_id, action: 'set_points', points: {text, tone}[] }   ← 3 points réécrits À LA MAIN (sans IA)
//     | { dashboard_id, action: 'reset_points' }                         ← retour aux points calculés par le moteur
// Réponse: { action:'answer', answer } | { action:'edit', dashboard, summary }

import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { callAnthropic, extractJson, MODELS, type AnthropicMessage } from "../_shared/anthropic.ts";
import { saveEditedDashboard } from "../_shared/versioning.ts";
import { planPages } from "../_shared/reportModel.ts";
import { renderDashboardWithFx, type Metric, type DashPlan } from "../_shared/dashboardRender.ts";
import { loadCountryLex } from "../_shared/countryParams.ts";
import { type Theme } from "../_shared/dashboardTheme.ts";
import { reliabilityBrief, type Reliability } from "../_shared/reliability.ts";
import { clientCurrency } from "../_shared/clientProfile.ts";

const SYSTEM = `Tu es l'assistant d'un DASHBOARD FINANCIER déjà généré pour un client. Tu fais DEUX choses selon la demande :

1) RÉPONDRE à une question sur les chiffres (lecture du mois, écart vs M-1, ratio, "pourquoi", "combien", "quelle marge", etc.).
   - Utilise UNIQUEMENT les données fournies (métriques, variations, breakdowns). N'INVENTE AUCUN chiffre.
   - Tu peux calculer des ratios/écarts simples à partir des valeurs fournies. Réponse claire, concise, en français, avec les chiffres cités.
   - Si l'info n'est pas dans les données, dis-le honnêtement.

2) MODIFIER le dashboard quand on te le demande (présentation, structure, contenu) :
   - ajouter / retirer / réordonner des widgets, renommer des titres, créer/supprimer/renommer des pages, mettre un KPI en avant, changer un type de graphe, ajuster le thème (mood, fond, en-tête, icônes).
   - Tu RENVOIES alors le PLAN COMPLET mis à jour (toutes les pages/widgets, pas seulement le changement) pour qu'il soit ré-affiché.
   - N'utilise QUE des ids de métriques / clés de breakdowns / ids de cibles fournis. Pas de widget qui resterait vide.
   - COULEURS & POLICE : elles viennent de la marque — ne les change QUE si on le demande explicitement.

WIDGETS DISPONIBLES :
- kpi_row {items:[{metric:id}]} · line/area/stacked/stacked_area/river/combo{metrics,line}/slope/matrix {metrics} (séries temporelles, besoin d'historique ≥2-3 mois)
- bar/donut/radar/diverging/comparison/bullet/rings/gauge_grid/gauge/trend_grid/waterfall {metrics} · funnel {metrics ordonnés}
- ranking/map/treemap/rose/polar/sunburst/pictorial/lollipop/share/histogram/calendar {breakdown:clé}
- table {metrics} · callout {text,tone:info|warn|good} · flow (sankey P&L)
- pnl {metrics ordonnés, totals:[ids des sous-totaux], details:[ids des lignes « dont »]} : compte de résultat complet (montant, % du CA, mois précédent, écart). Les lignes hors totals/details sont des charges, affichées en négatif. Quand on demande « le compte de résultat » ou « le P&L », c'est ce widget ; s'il existe déjà dans le plan, garde ses champs tels quels.
- points · bridge · cash_forecast · scheduled · payment_levers · cash_cover (sans champ : blocs calculés, à conserver tels quels s'ils sont dans le plan)
- forecast_kpis · forecast_table · forecast_plan · forecast_cash (sans champ) · forecast_chart {metrics:[id d'un poste, ou "result" pour le résultat]} : blocs du PRÉVISIONNEL saisi dans le cockpit (prévu face au réalisé, atterrissage, trésorerie projetée). Les chiffres prévus ne se modifient pas ici : ils se corrigent dans l'onglet Prévisionnel du cockpit.
Règle : 4 à 8 graphes variés par page ; si historique < 3 mois, évite les graphes temporels.
LARGEUR : tout widget accepte width ∈ full|half|third|two_thirds (sa place sur l'écran ; absent = automatique). Des widgets qui se suivent avec half+half, third+third+third ou third+two_thirds se partagent une ligne. Garde la width d'un widget telle quelle sauf si on te demande de la changer.

THÈME : mood ∈ vivid|aurora|ocean|sunset|forest|noir|neon|royal|slate|corporate|pastel|editorial|glass|minimal|dark ; background soft|plain|gradient|dark|mesh|glass ; header gradient|solid|dark|minimal|band ; kpi icon|accent|gradient|plain|glass ; icons {id:nom}.

RÉPONDS UNIQUEMENT EN JSON :
- Question → {"action":"answer","answer":"…"}
- Modification → {"action":"edit","plan":{"pages":[{"title":"…","widgets":[…]}]},"theme":{…optionnel…},"summary":"ce qui a changé en une phrase"}
Si la demande mélange question + modif, choisis "edit" et résume aussi la réponse dans "summary".`;

const idVal = (sections: { rows?: { id?: string; label?: string; value?: unknown; unit?: string; change_pct?: number }[] }[]): Record<string, Metric> => {
  const m: Record<string, Metric> = {};
  for (const s of sections ?? []) for (const r of s.rows ?? []) if (typeof r.value === "number" && r.id) m[r.id] = { value: r.value, label: r.label ?? r.id, unit: r.unit ?? "", change_pct: r.change_pct ?? null };
  return m;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin, user } = guard;

    const body = await req.json().catch(() => ({}));
    const dashboard_id: string | undefined = body.dashboard_id;
    const message: string = (body.message ?? "").toString();
    const history: AnthropicMessage[] = Array.isArray(body.history) ? body.history.slice(-6) : [];
    const manual = body.action === "set_points" || body.action === "reset_points" || body.action === "set_plan";
    if (!dashboard_id || (!manual && !message.trim())) return json({ error: "dashboard_id et message requis" }, 400);

    const { data: dash } = await admin.from("dashboards").select("*").eq("id", dashboard_id).maybeSingle();
    if (!dash) return json({ error: "dashboard introuvable" }, 404);
    const forbidden = await forbidClient(guard, (dash as any).client_id); if (forbidden) return forbidden;
    const dj = ((dash as any).data_json ?? {}) as {
      client?: string; period?: string; currency?: string; activity?: string; sections?: any[]; history?: any; plan?: DashPlan; theme?: Theme; breakdowns?: Record<string, { label: string; rows: unknown[] }>; targets?: Record<string, number>;
    };

    const { data: client } = await admin.from("clients").select("name, currency, location, brand, benchmarks").eq("id", (dash as any).client_id).maybeSingle();
    const benchmarks = ((client as { benchmarks?: any } | null)?.benchmarks) ?? (dj as { benchmarks?: any }).benchmarks ?? {};
    // Bascule de devise du rapport : la paire du pays du dossier (country_params, repli sur le code ; C41).
    const { fxPair } = await loadCountryLex(admin, (client as { location?: string | null } | null)?.location);

    const metrics = idVal(dj.sections ?? []);

    // MISE EN PAGE modifiée à la main dans le cockpit (pages, blocs, titres) : re-rendu sans IA, mêmes chiffres, même thème.
    // Re-rendu sans IA d'un rapport retouché à la main : mêmes chiffres, même thème, seuls les pages ou les points changent.
    const rerender = (pages: unknown, points: unknown) => renderDashboardWithFx(
      { client: dj.client ?? client?.name ?? "", period: dj.period ?? (dash as any).period, currency: dj.currency || clientCurrency(client) || "", activity: dj.activity, benchmarks, fxPair,
        brand: client?.brand as any, theme: dj.theme ?? {}, metrics, history: dj.history ?? { months: [], series: {}, labels: {} }, breakdowns: dj.breakdowns as any, targets: dj.targets,
        points: points as any, bridge: (dj as any).bridge?.vs_prev ?? (dj as any).bridge?.vs_avg3 ?? null, cashForecast: (dj as any).cash_forecast ?? null, paymentLevers: (dj as any).payment_levers ?? null, forecast: (dj as any).forecast ?? null, reliability: (dj as any).reliability ?? null },
      { pages: pages as any, theme: dj.theme ?? {} },
    );
    if (body.action === "set_plan") {
      const pages = planPages(body.pages);
      if (!pages.length) return json({ error: "La mise en page est vide : garde au moins un bloc." }, 400);
      const html = await rerender(pages, (dj as { points?: unknown }).points ?? null);
      // Rapport d'avant le modèle par dossier : la structure d'avant la 1re retouche sert de « standard du mois ».
      const standard_plan = (dj as { standard_plan?: unknown }).standard_plan ?? { pages: dj.plan?.pages ?? [] };
      // Édition humaine : jamais en ligne sans revalidation (un rapport publié repasse en revue).
      const { saved, notice } = await saveEditedDashboard(admin, dash as any, { html, data_json: { ...dj, plan: { ...(dj.plan ?? {}), pages }, standard_plan } }, user.id, "Mise en page modifiée à la main");
      return json({ action: "edit", dashboard: saved, summary: "Mise en page appliquée au rapport de ce mois." + notice });
    }
    // 3 POINTS DU MOIS réécrits par le conseiller (ou remis aux points calculés) : re-rendu sans IA, même plan/thème.
    if (manual) {
      const auto = (dj as { points_auto?: unknown[]; points?: unknown[] }).points_auto ?? (dj as { points?: unknown[] }).points ?? [];
      const TONES = ["good", "warn", "info"];
      const points = body.action === "reset_points" ? auto
        : (Array.isArray(body.points) ? body.points : []).slice(0, 3)
          .map((x: { text?: unknown; tone?: unknown }, i: number) => ({ key: `manuel_${i + 1}`, tone: TONES.includes(String(x?.tone)) ? String(x.tone) : "info", text: String(x?.text ?? "").trim().slice(0, 600), manual: true }))
          .filter((x: { text: string }) => x.text);
      if (body.action === "set_points" && !points.length) return json({ error: "Écris au moins un point." }, 400);
      // Rapport antérieur au bloc « 3 points » : le bloc est ajouté en tête de la 1re page (sinon rien ne s'afficherait).
      const pages = JSON.parse(JSON.stringify(dj.plan?.pages ?? [])) as { title?: string; widgets: { type: string; title?: string }[] }[];
      if ((points as unknown[]).length && pages.length && !pages.some((pg) => pg.widgets?.some((w) => w.type === "points")))
        pages[0].widgets = [{ type: "points", title: "Les 3 points du mois" }, ...(pages[0].widgets ?? [])];
      // Rapport sans mise en page enregistrée (ancienne génération) : on ne re-rend PAS son HTML (il serait vidé) —
      // seuls les points de l'espace client changent.
      const html = !pages.length ? (dash as { html?: string }).html ?? "" : await rerender(pages, points);
      const data_json = { ...dj, plan: { ...(dj.plan ?? {}), pages }, points, points_auto: auto, points_manual: body.action === "set_points" };
      // Édition humaine : jamais en ligne sans revalidation (un rapport publié repasse en revue).
      const { saved, notice } = await saveEditedDashboard(admin, dash as any, { html, data_json }, user.id,
        body.action === "reset_points" ? "3 points remis aux points calculés" : "3 points réécrits par le conseiller");
      return json({ action: "edit", dashboard: saved, summary: (body.action === "reset_points" ? "Points calculés remis en place." : "Les 3 points du mois ont été mis à jour.") + notice });
    }
    const metricsText = Object.entries(metrics).map(([id, m]) =>
      `- ${id} (${m.label}) : ${m.value}${m.unit ? " " + m.unit : ""}${m.change_pct != null ? ` (${m.change_pct >= 0 ? "+" : ""}${m.change_pct}% vs M-1)` : ""}`).join("\n");
    const bkText = dj.breakdowns && Object.keys(dj.breakdowns).length ? Object.entries(dj.breakdowns).map(([k, v]) => `${k} — ${v.label}`).join(" ; ") : "aucun";
    const tgText = dj.targets && Object.keys(dj.targets).length ? Object.keys(dj.targets).join(", ") : "aucune";
    const monthsText = (dj.history?.months ?? []).join(", ") || "aucun";

    // Montants fragiles du mois : l'assistant en parle comme le rapport les marque (réponses et textes réécrits).
    const relBrief = reliabilityBrief((dj as { reliability?: Reliability | null }).reliability);
    const ctxMsg = `Client : ${dj.client ?? client?.name ?? ""}. Mois : ${dj.period ?? (dash as any).period} (devise ${dj.currency || clientCurrency(client) || ""}).\n\n` +
      `MÉTRIQUES (id, libellé, valeur, variation) :\n${metricsText || "—"}\n\n` +
      `BREAKDOWNS (clés) : ${bkText}\n` +
      `CIBLES : ${tgText}\n` +
      `HISTORIQUE (mois) : ${monthsText}\n\n` +
      (relBrief ? `${relBrief}\n\n` : "") +
      `PLAN ACTUEL (à reprendre/ajuster en cas de modification) :\n${JSON.stringify(dj.plan ?? { pages: [] })}\n\n` +
      `THÈME ACTUEL : ${JSON.stringify(dj.theme ?? {})}\n\n` +
      `DEMANDE : ${message}`;

    const msgs: AnthropicMessage[] = [...history, { role: "user", content: ctxMsg }];
    const res = await callAnthropic({ model: MODELS.quality, system: SYSTEM, messages: msgs, max_tokens: 4000, temperature: 0.4 });
    const parsed = extractJson<{ action?: string; answer?: string; plan?: DashPlan; theme?: Theme; summary?: string }>(res.text);

    // Mode RÉPONSE (par défaut) : pas de nouvelle version.
    if (parsed.action !== "edit" || !parsed.plan?.pages?.length) {
      return json({ action: "answer", answer: parsed.answer ?? parsed.summary ?? "Je n'ai pas de réponse à partir des données disponibles." });
    }

    // Mode MODIFICATION : on VALIDE/borne le plan IA (anti-injection / blob arbitraire) avant rendu + sauvegarde.
    const cleanPlan = (p: { pages?: unknown[] } | undefined) => ({
      pages: (Array.isArray(p?.pages) ? p!.pages : []).slice(0, 12).map((pg) => {
        const w = pg as { title?: unknown; widgets?: unknown[] };
        return {
          title: String(w?.title ?? "Page").slice(0, 200),
          widgets: (Array.isArray(w?.widgets) ? w.widgets : [])
            .filter((x) => x && typeof x === "object" && typeof (x as { type?: unknown }).type === "string")
            .slice(0, 40)
            .map((x) => {
              const o = x as Record<string, unknown>;
              return { ...o, type: String(o.type).slice(0, 40), ...(o.text != null ? { text: String(o.text).slice(0, 2000) } : {}), ...(o.title != null ? { title: String(o.title).slice(0, 200) } : {}) };
            }),
        };
      }).filter((pg) => pg.widgets.length),
    });
    const plan = cleanPlan(parsed.plan);
    if (!plan.pages.length) return json({ action: "answer", answer: parsed.summary ?? "Aucune modification valide à appliquer." });

    const theme: Theme = { ...(dj.theme ?? {}), ...(parsed.theme ?? {}), icons: { ...((dj.theme ?? {}).icons ?? {}), ...((parsed.theme ?? {}).icons ?? {}) } };
    const html = await renderDashboardWithFx(
      { client: dj.client ?? client?.name ?? "", period: dj.period ?? (dash as any).period, currency: dj.currency || clientCurrency(client) || "", activity: dj.activity, benchmarks, fxPair,
        brand: client?.brand as any, theme, metrics, history: dj.history ?? { months: [], series: {}, labels: {} }, breakdowns: dj.breakdowns as any, targets: dj.targets,
        points: (dj as any).points ?? null, bridge: (dj as any).bridge?.vs_prev ?? (dj as any).bridge?.vs_avg3 ?? null, cashForecast: (dj as any).cash_forecast ?? null, paymentLevers: (dj as any).payment_levers ?? null, forecast: (dj as any).forecast ?? null, reliability: (dj as any).reliability ?? null },
      { pages: plan.pages as any, theme },
    );

    // Édition par chat (plan/thème/callouts IA) : jamais en ligne sans revalidation (un rapport publié repasse en revue).
    const { saved, notice } = await saveEditedDashboard(admin, dash as any, { html, data_json: { ...dj, plan, theme, benchmarks } }, user.id,
      "Mise en page modifiée par chat conseiller");

    return json({ action: "edit", dashboard: saved, summary: (parsed.summary ?? "Dashboard mis à jour.") + notice });
  } catch (e) {
    console.error("dashboard-chat:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
