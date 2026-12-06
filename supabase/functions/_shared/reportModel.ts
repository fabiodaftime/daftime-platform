// MODÈLE DE RAPPORT DU DOSSIER — la mise en page fixée par l'équipe (pages, blocs, titres), reprise à chaque
// génération à la place de la structure standard. Module PUR, partagé par le cockpit (éditeur), la génération,
// l'assistant et les tests. Le modèle ne contient AUCUN chiffre : les chiffres viennent toujours des données du mois.
//
// Trois règles :
//  1. Un bloc du modèle resté identique au standard suit le standard du mois (titres « N derniers mois », indicateurs
//     disponibles) ; un bloc modifié ou ajouté à la main (`custom`) est repris tel quel.
//  2. Un bloc standard apparu depuis l'enregistrement du modèle (nouvelle donnée : relevés bancaires, prévisionnel…)
//     s'ajoute seul à sa page ; un bloc que l'équipe a retiré reste retiré (`base` garde ce qu'elle avait sous les yeux).
//  3. Les lectures du mois (notes écrites par l'IA) ne font jamais partie du modèle ; une « note fixe » (`keep`) si.
//  4. La largeur d'un bloc (`width`) est gardée telle quelle, y compris sur un bloc qui suit le standard.

/** Largeur d'un bloc à l'écran, choisie par l'équipe (absente = automatique, selon le type de bloc). */
export type BlockWidth = "full" | "half" | "third" | "two_thirds";
export const WIDTHS: { value: BlockWidth | ""; label: string }[] = [
  { value: "", label: "Automatique" }, { value: "full", label: "Toute la largeur" }, { value: "half", label: "La moitié" },
  { value: "third", label: "Un tiers" }, { value: "two_thirds", label: "Deux tiers" },
];
const WIDTH_SET = new Set<string>(["full", "half", "third", "two_thirds"]);

export interface ModelWidget {
  type: string; title?: string; width?: BlockWidth; metrics?: string[]; items?: { metric: string }[]; breakdown?: string; text?: string;
  custom?: boolean; // modifié ou ajouté à la main : repris tel quel, jamais remplacé par le standard du mois
  keep?: boolean;   // note fixe (callout) : fait partie du modèle
  [k: string]: unknown;
}
export interface ModelPage { key?: string; title: string; widgets: ModelWidget[] }
export interface ReportModel { pages: ModelPage[]; base: string[] }
export interface AppliedModel { pages: ModelPage[]; added: { page: string; label: string }[] }

/** Types de blocs que le rendu connaît (tout autre type est écarté). */
export const BLOCK_LABELS: Record<string, string> = {
  kpi_row: "Chiffres clés", line: "Courbe d'évolution", area: "Courbe d'évolution (aire)", bar: "Barres", donut: "Répartition (anneau)",
  waterfall: "Cascade", table: "Tableau de chiffres", callout: "Note", funnel: "Entonnoir", ranking: "Classement", map: "Carte",
  gauge: "Jauge", stacked: "Barres empilées", flow: "Flux du CA au résultat", radar: "Radar", treemap: "Répartition (pavés)",
  calendar: "Calendrier", stacked_area: "Aires empilées", river: "Rivière", combo: "Barres et courbe", slope: "Pentes",
  matrix: "Matrice", rose: "Répartition (rose)", polar: "Répartition (polaire)", sunburst: "Répartition (soleil)",
  pictorial: "Pictogrammes", lollipop: "Sucettes", share: "Répartition (parts)", histogram: "Histogramme", bullet: "Objectifs",
  rings: "Anneaux d'objectifs", gauge_grid: "Jauges", diverging: "Écarts", comparison: "Ce mois face au mois précédent",
  trend_grid: "Tendances", scorecard: "Diagnostic du mois", matrix_table: "Tableau détaillé", scatter: "Nuage de points",
  pnl: "Compte de résultat", points: "Les 3 points du mois", bridge: "Pourquoi le résultat a bougé",
  cash_forecast: "Trésorerie à 13 semaines", payment_levers: "Argent avancé et leviers", scheduled: "Échéances à venir",
  cash_cover: "Ce que couvre la trésorerie", forecast_kpis: "Prévisionnel : écarts et atterrissage",
  forecast_chart: "Prévisionnel : prévu et réalisé", forecast_table: "Prévisionnel : poste par poste",
  forecast_plan: "Prévisionnel : l'exercice mois par mois", forecast_cash: "Trésorerie projetée sur l'exercice",
};

/** Blocs que l'éditeur sait créer de zéro (les autres se reprennent depuis le modèle standard). */
export const ADDABLE: { type: string; label: string; needs: "metrics" | "breakdown" | "text"; min?: number; max?: number; hint: string }[] = [
  { type: "kpi_row", label: "Chiffres clés", needs: "metrics", min: 1, max: 6, hint: "1 à 6 tuiles, avec l'écart au mois précédent" },
  { type: "line", label: "Courbe d'évolution", needs: "metrics", min: 1, max: 4, hint: "mois par mois (il faut au moins 2 mois d'historique)" },
  { type: "bar", label: "Barres", needs: "metrics", min: 2, max: 6, hint: "les chiffres du mois, côte à côte" },
  { type: "comparison", label: "Ce mois face au mois précédent", needs: "metrics", min: 1, max: 6, hint: "deux barres par indicateur" },
  { type: "donut", label: "Répartition (anneau)", needs: "metrics", min: 2, max: 8, hint: "la part de chaque poste" },
  { type: "ranking", label: "Classement", needs: "breakdown", hint: "une ventilation, du plus grand au plus petit" },
  { type: "share", label: "Répartition (parts)", needs: "breakdown", hint: "une ventilation, en parts d'un tout" },
  { type: "table", label: "Tableau de chiffres", needs: "metrics", min: 1, max: 30, hint: "les chiffres exacts, ligne par ligne" },
  { type: "callout", label: "Note fixe", needs: "text", hint: "un texte repris chaque mois (rappel d'objectif, définition…)" },
];

const str = (x: unknown, max: number) => String(x ?? "").slice(0, max);
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();
const firstId = (w: ModelWidget) => w.items?.[0]?.metric ?? w.metrics?.[0] ?? "";
/** Lecture du mois : note écrite par l'IA, jamais reprise d'un mois sur l'autre. */
const isNote = (w: ModelWidget) => w.type === "callout" && !w.keep;
const pageKey = (title: unknown) => `@${norm(title)}`;

/** Identité d'un bloc d'un mois sur l'autre : type + titre (chiffres ignorés) + ventilation ; sans titre, 1er indicateur. */
export const widgetKey = (w: ModelWidget): string => [w.type, norm(w.title), w.breakdown ?? "", w.title ? "" : firstId(w)].join("|");

const OWN_LABELS: Record<string, string> = { ca: "Chiffre d'affaires", result: "Résultat", cash: "Trésorerie" };
/** Libellé d'un bloc pour l'éditeur : son titre, sinon son type et ses premiers indicateurs. */
export function blockLabel(w: ModelWidget, labels: Record<string, string> = {}): string {
  if (w.title) return w.title;
  const ids = (w.items?.map((i) => i.metric) ?? w.metrics ?? []).slice(0, 3).map((id) => labels[id] ?? OWN_LABELS[id] ?? id);
  const more = (w.items?.length ?? w.metrics?.length ?? 0) - ids.length;
  const what = w.breakdown ? labels[w.breakdown] ?? w.breakdown : ids.join(", ") + (more > 0 ? `, +${more}` : "");
  return `${BLOCK_LABELS[w.type] ?? w.type}${what ? ` : ${what}` : ""}`;
}

/** Pages sûres à partir d'une saisie (cockpit, base, IA) : types connus, tailles bornées, champs texte tronqués. */
export function cleanPages(input: unknown): ModelPage[] {
  return (Array.isArray(input) ? input : []).slice(0, 12).map((pg) => {
    const p = (pg ?? {}) as { key?: unknown; title?: unknown; widgets?: unknown };
    const widgets = (Array.isArray(p.widgets) ? p.widgets : [])
      .filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && typeof (x as { type?: unknown }).type === "string" && !!BLOCK_LABELS[(x as { type: string }).type])
      .slice(0, 40)
      .map((o) => {
        const w: ModelWidget = { ...o, type: String(o.type) };
        if (o.title != null && String(o.title).trim()) w.title = str(o.title, 200).trim(); else delete w.title;
        if (o.text != null) w.text = str(o.text, 2000);
        if (Array.isArray(o.metrics)) w.metrics = o.metrics.filter((m) => typeof m === "string").slice(0, 40) as string[];
        if (Array.isArray(o.items)) w.items = (o.items as unknown[]).filter((i) => typeof (i as { metric?: unknown })?.metric === "string").slice(0, 12).map((i) => ({ metric: (i as { metric: string }).metric }));
        if (o.breakdown != null) w.breakdown = str(o.breakdown, 80);
        if (o.custom !== true) delete w.custom;
        if (o.keep !== true) delete w.keep;
        if (typeof o.width === "string" && WIDTH_SET.has(o.width)) w.width = o.width as BlockWidth; else delete w.width;
        return w;
      });
    return { ...(typeof p.key === "string" && p.key ? { key: str(p.key, 40) } : {}), title: str(p.title, 200).trim() || "Page", widgets };
  });
}

/** Pages d'un rapport du mois (plan) : nettoyées, sans les marques propres au modèle. */
export const planPages = (input: unknown): ModelPage[] =>
  cleanPages(input).map((p) => ({ ...p, widgets: p.widgets.map(({ custom: _c, ...w }) => w as ModelWidget) })).filter((p) => p.widgets.length);

const same = (a: ModelWidget, b: ModelWidget) => {
  // La largeur est de la mise en page : un bloc standard rétréci reste standard (il suit le standard du mois).
  const flat = ({ custom: _c, width: _w, title, ...w }: ModelWidget) => { const o: Record<string, unknown> = { ...w, title: norm(title) }; return JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]])); };
  return flat(a) === flat(b);
};

const standardByKey = (std: ModelPage[]) => {
  const byKey = new Map<string, ModelWidget>();
  for (const p of std) for (const w of p.widgets) if (!isNote(w)) byKey.set(widgetKey(w), w);
  return byKey;
};

/** Dit si un bloc est « personnalisé » : absent du standard du mois, ou modifié (il sera repris tel quel chaque mois). */
export function customCheck(standard: unknown): (w: ModelWidget) => boolean {
  const byKey = standardByKey(cleanPages(standard));
  return (w) => { if (isNote(w)) return false; const s = byKey.get(widgetKey(w)); return !(s && same(s, w)); };
}

/** Le modèle à enregistrer : la mise en page voulue, comparée au standard du mois (ce qui en diffère devient `custom`). */
export function modelFromPlan(pages: unknown, standard: unknown): ReportModel {
  const std = cleanPages(standard);
  const byKey = standardByKey(std);
  const isCustom = customCheck(std);
  const out = cleanPages(pages).map((p) => ({ ...p, widgets: p.widgets.filter((w) => !isNote(w)).map((w) => {
    const { custom: _c, ...rest } = w;
    return (isCustom(rest) ? { ...rest, custom: true } : rest) as ModelWidget;
  }) })).filter((p) => p.widgets.length);
  return { pages: out, base: [...new Set([...byKey.keys(), ...std.map((p) => pageKey(p.title))])] };
}

/** Le plan du mois à partir du modèle du dossier et du plan standard du mois (`labels` : noms des indicateurs, pour le compte rendu). */
export function applyModel(model: ReportModel, standardInput: unknown, labels: Record<string, string> = {}): AppliedModel {
  const standard = cleanPages(standardInput);
  const std = new Map<string, ModelWidget>();
  for (const p of standard) for (const w of p.widgets) if (!isNote(w) && !std.has(widgetKey(w))) std.set(widgetKey(w), w);
  const base = new Set(model.base ?? []);
  const inModel = new Set<string>();
  const pages: ModelPage[] = cleanPages(model.pages).map((p) => ({ ...p, widgets: p.widgets.filter((w) => !isNote(w)).map((w) => {
    const k = widgetKey(w); inModel.add(k);
    const { custom, ...rest } = w; const s = std.get(k);
    return (!custom && s ? { ...s, ...(rest.width ? { width: rest.width } : {}) } : rest) as ModelWidget;
  }) }));
  // Repères de placement : les blocs que l'équipe a rangés elle-même (jamais ceux ajoutés ici pour une autre page).
  const placed = new Set<ModelWidget>(pages.flatMap((p) => p.widgets));

  const added: AppliedModel["added"] = [];
  standard.forEach((sp, si) => {
    const keys = sp.widgets.map((w) => (isNote(w) ? "" : widgetKey(w)));
    const mine = new Set<ModelWidget>();
    const holds = (p: ModelPage, k: string) => p.widgets.findIndex((x) => (placed.has(x) || mine.has(x)) && widgetKey(x) === k);
    // La page du modèle qui correspond à cette page standard : même clé, même titre, sinon celle qui en porte le plus de blocs
    // (une page renommée ou fusionnée dans une autre continue ainsi de recevoir ce qui arrive).
    let home = pages.find((p) => !!sp.key && p.key === sp.key) ?? pages.find((p) => norm(p.title) === norm(sp.title));
    if (!home) {
      let best = 0;
      for (const p of pages) { const n = keys.filter((k) => k && holds(p, k) >= 0).length; if (n > best) { best = n; home = p; } }
    }
    const locate = (k: string) => {
      for (const p of home ? [home, ...pages.filter((x) => x !== home)] : pages) { const at = holds(p, k); if (at >= 0) return { p, at }; }
      return null;
    };
    // Blocs standard apparus depuis l'enregistrement du modèle : ajoutés à côté de leur voisin standard.
    sp.widgets.forEach((w, idx) => {
      const k = keys[idx];
      if (!k || base.has(k) || inModel.has(k)) return;
      let spot: { p: ModelPage; at: number } | null = null;
      for (let j = idx - 1; j >= 0 && !spot; j--) { const f = keys[j] ? locate(keys[j]) : null; if (f) spot = { p: f.p, at: f.at + 1 }; }
      for (let j = idx + 1; j < keys.length && !spot; j++) { const f = keys[j] ? locate(keys[j]) : null; if (f) spot = f; }
      if (!spot) {
        if (!home) {
          if (base.has(pageKey(sp.title))) return; // page que l'équipe avait sous les yeux et a retirée en entier : on ne la recrée pas
          const after = standard.slice(si + 1).map((x) => pages.findIndex((p) => norm(p.title) === norm(x.title))).find((i) => i >= 0);
          home = { ...(sp.key ? { key: sp.key } : {}), title: sp.title, widgets: [] };
          pages.splice(after ?? pages.length, 0, home);
        }
        spot = { p: home, at: home.widgets.length };
      }
      const copy = { ...w };
      spot.p.widgets.splice(spot.at, 0, copy); mine.add(copy);
      added.push({ page: spot.p.title, label: blockLabel(w, labels) });
    });
    // Lectures du mois : reprises sur la page correspondante.
    const notes = sp.widgets.filter(isNote);
    if (notes.length && home) home.widgets.push(...notes.map((n) => ({ ...n })));
  });
  return { pages: pages.filter((p) => p.widgets.length), added };
}

/** Blocs du modèle standard du mois absents de la mise en page (à proposer dans l'éditeur). */
export function unusedStandard(pages: unknown, standard: unknown): { page: string; widget: ModelWidget }[] {
  const used = new Set(cleanPages(pages).flatMap((p) => p.widgets.map(widgetKey)));
  const out: { page: string; widget: ModelWidget }[] = []; const seen = new Set<string>();
  for (const p of cleanPages(standard)) for (const w of p.widgets) {
    const k = widgetKey(w);
    if (isNote(w) || used.has(k) || seen.has(k)) continue;
    seen.add(k); out.push({ page: p.title, widget: w });
  }
  return out;
}

/** Un bloc créé dans l'éditeur. */
export function newBlock(type: string, o: { title?: string; metrics?: string[]; breakdown?: string; text?: string }): ModelWidget | null {
  const a = ADDABLE.find((x) => x.type === type); if (!a) return null;
  const title = o.title?.trim() ? { title: o.title.trim() } : {};
  if (a.needs === "text") return o.text?.trim() ? { type, title: o.title?.trim() || "À retenir", text: o.text.trim(), tone: "info", keep: true, custom: true } : null;
  if (a.needs === "breakdown") return o.breakdown ? { type, ...title, breakdown: o.breakdown, custom: true } : null;
  const ids = [...new Set(o.metrics ?? [])].slice(0, a.max ?? 6);
  if (ids.length < (a.min ?? 1)) return null;
  return type === "kpi_row" ? { type, ...title, items: ids.map((metric) => ({ metric })), custom: true } : { type, ...title, metrics: ids, custom: true };
}
