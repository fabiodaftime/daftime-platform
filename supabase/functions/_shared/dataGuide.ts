// GUIDE DU MOIS (page Données du cockpit) : où en est le collaborateur, et quoi faire maintenant, en 4 étapes :
// 1. Rassembler les pièces (complètes pour le secteur, demandes du dossier reçues) ; 2. Classer chaque pièce (sa
// nature décide de ce qu'elle renseigne) ; 3. Lecture par l'IA (à relancer si des pièces sont arrivées depuis,
// questions à traiter) ; 4. Vérifier et valider. Logique PURE, testée dans __tests__/dataGuide.test.ts.
import { isDocKind, KIND_LABELS, lineSources, type DocKind } from "./docKinds.ts";

export type StepState = "done" | "todo" | "warn" | "blocked";
export interface GuideStep {
  key: "gather" | "classify" | "read" | "review"; title: string; state: StepState; detail: string; cta: string;
  /** L'étape reste celle à faire même si une étape suivante est faite (voir currentStep). */
  hold?: boolean;
}

type FileLike = { id: string; original_name?: string | null; created_at?: string | null; updated_at?: string | null; doc_role?: string | null;
  detected?: { kind?: string | null; recognized?: boolean } | null };

/** Ce que le secteur attend pour lire un mois, par grand poste. `lines` : postes du modèle ; le 1er fait foi pour le groupe. */
const RESTAURANT_GROUPS: { key: string; label: string; lines: string[]; essential: boolean; hint: string }[] = [
  { key: "sales", label: "Ventes et couverts", lines: ["ca", "covers"], essential: true, hint: "le rapport de caisse du mois (Z de fin de mois)" },
  { key: "food", label: "Coût matière", lines: ["food_cost"], essential: true, hint: "l'inventaire de fin de mois (à défaut, les factures fournisseurs)" },
  { key: "staff", label: "Personnel", lines: ["payroll"], essential: true, hint: "le journal de paie du mois" },
  { key: "cash", label: "Trésorerie", lines: ["cash_end"], essential: true, hint: "les relevés bancaires de tous les comptes" },
  { key: "rent", label: "Loyer", lines: ["rent"], essential: false, hint: "l'avis de loyer et de charges" },
  { key: "energy", label: "Énergie et fluides", lines: ["energy"], essential: false, hint: "les factures d'électricité, de gaz et d'eau" },
  { key: "fees", label: "Frais de paiement", lines: ["payment_fees"], essential: false, hint: "le relevé du terminal de paiement" },
];

export type CoverState = "ok" | "partial" | "missing";
export interface CoverRow { key: string; label: string; essential: boolean; state: CoverState; from: string | null; best: string; hint: string }

/** Les natures de pièce du mois (fichiers classés, hors pièces écartées et documents de référence). */
export function monthKinds(files: FileLike[]): DocKind[] {
  const out = new Set<DocKind>();
  for (const f of files) {
    if (f.doc_role === "ignore") continue;
    const k = f.detected?.kind;
    if (isDocKind(k) && k !== "reference" && k !== "other") out.add(k);
  }
  return [...out];
}

/** Complétude des pièces pour le secteur : pour chaque grand poste, la meilleure pièce présente (ou l'absence). */
export function sectorCoverage(activity: string | null | undefined, kinds: DocKind[]): CoverRow[] | null {
  const table = lineSources(activity);
  if (!table) return null;
  const have = new Set(kinds);
  return RESTAURANT_GROUPS.map((g) => {
    const order = table[g.lines[0]] ?? [];
    const idx = order.findIndex((k) => have.has(k));
    const best = order[0] ? KIND_LABELS[order[0]] : g.label;
    return { key: g.key, label: g.label, essential: g.essential, best, hint: g.hint,
      state: idx === 0 ? "ok" : idx > 0 ? "partial" : "missing", from: idx >= 0 ? KIND_LABELS[order[idx]] : null };
  });
}

/** Pièces qui n'ont pas encore de nature (à classer avant la lecture). */
export function unclassified(files: FileLike[], hasKinds: boolean): FileLike[] {
  return files.filter((f) => f.doc_role !== "ignore" && (hasKinds ? !isDocKind(f.detected?.kind) : !f.detected?.recognized && !f.doc_role));
}

/** Pièces déposées ou remplacées après la dernière lecture : la lecture ne les a pas vues. */
export function filesSinceRead(files: FileLike[], readAt: string | null | undefined): FileLike[] {
  if (!readAt) return [];
  return files.filter((f) => f.doc_role !== "ignore" && (f.updated_at ?? f.created_at ?? "") > readAt);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

export interface GuideInput {
  activity?: string | null; files: FileLike[]; hasKinds: boolean;
  requests?: { required?: boolean | null; status?: string | null; label?: string | null }[];
  sd?: { created_at?: string | null } | null; missingCount: number;
  isTemplate: boolean; validated: boolean; blocking: string[]; gaps: string[]; pendingEdits: number;
  /** Sources connectées actives (banque en direct, logiciel comptable…) : lues sans pièce déposée. */
  liveSources?: string[];
}

/** Les 4 étapes du mois et leur état. La première étape non faite est « à faire maintenant ». */
export function monthGuide(i: GuideInput): GuideStep[] {
  const cov = sectorCoverage(i.activity, monthKinds(i.files));
  const missEss = (cov ?? []).filter((c) => c.essential && c.state === "missing");
  const partial = (cov ?? []).filter((c) => c.state === "partial" || (!c.essential && c.state === "missing"));
  const reqMissing = (i.requests ?? []).filter((r) => r.required && (r.status === "attendu" || r.status === "a_refaire"));
  const live = i.liveSources ?? [];
  let gather: GuideStep;
  if (!i.files.length && live.length) gather = { key: "gather", title: "Rassembler les pièces", state: "done",
    detail: `Aucune pièce déposée · ${live.length > 1 ? "sources connectées" : "source connectée"} : ${live.join(", ")}.`, cta: "Déposer des pièces" };
  else if (!i.files.length) gather = { key: "gather", title: "Rassembler les pièces", state: "todo", detail: "Aucune pièce pour ce mois.", cta: "Déposer les pièces du mois" };
  else if (missEss.length || reqMissing.length) gather = { key: "gather", title: "Rassembler les pièces", state: "warn",
    detail: [missEss.length ? `Manque : ${missEss.map((c) => c.label.toLowerCase()).join(", ")}` : "", reqMissing.length ? `${plural(reqMissing.length, "pièce demandée", "pièces demandées")} au client pas encore ${reqMissing.length > 1 ? "reçues" : "reçue"}` : ""].filter(Boolean).join(" · ") + ".",
    cta: "Compléter les pièces" };
  else gather = { key: "gather", title: "Rassembler les pièces", state: "done",
    detail: `${plural(i.files.length, "pièce")}${partial.length ? ` · à défaut de mieux pour : ${partial.map((c) => c.label.toLowerCase()).join(", ")}` : cov ? " · tout ce que le secteur attend est là" : ""}.`, cta: "Voir les pièces" };

  const unc = unclassified(i.files, i.hasKinds);
  const classify: GuideStep = !i.files.length
    ? live.length
      ? { key: "classify", title: "Classer les pièces", state: "done", detail: "Rien à classer : les sources connectées sont lues directement.", cta: "Classer" }
      : { key: "classify", title: "Classer les pièces", state: "todo", detail: "Après le dépôt.", cta: "Classer" }
    : unc.length
      ? { key: "classify", title: "Classer les pièces", state: "todo", detail: `${plural(unc.length, "pièce")} sans nature : ${unc.slice(0, 3).map((f) => f.original_name).join(", ")}${unc.length > 3 ? "…" : ""}.`, cta: i.hasKinds ? "Classer avec l'IA" : "Préciser le rôle des pièces" }
      : { key: "classify", title: "Classer les pièces", state: "done", detail: "Chaque pièce a sa nature : on sait ce qu'elle renseigne.", cta: "Voir le classement" };

  const fresh = filesSinceRead(i.files, i.sd?.created_at);
  const read: GuideStep = !i.sd
    ? { key: "read", title: "Lecture par l'IA", state: "todo", detail: i.files.length ? "Les pièces sont là : lance la lecture." : live.length ? `Sources connectées (${live.join(", ")}) : lance la lecture.` : "Après le dépôt et le classement.", cta: "Lancer la lecture" }
    : fresh.length
      ? { key: "read", title: "Lecture par l'IA", state: "warn", detail: `${plural(fresh.length, "pièce")} ${fresh.length > 1 ? "arrivées" : "arrivée"} depuis la lecture : relance-la.`, cta: "Relancer la lecture", hold: true }
      : i.missingCount
        ? { key: "read", title: "Lecture par l'IA", state: "warn", detail: `${plural(i.missingCount, "question")} de l'IA à traiter (pièces manquantes, soldes…).`, cta: "Répondre aux questions" }
        : { key: "read", title: "Lecture par l'IA", state: "done", detail: "Chiffres lus, aucune question en attente.", cta: "Voir la lecture" };

  let review: GuideStep;
  if (!i.sd) review = { key: "review", title: "Vérifier et valider", state: "todo", detail: "Après la lecture.", cta: "Relire les chiffres" };
  else if (!i.isTemplate) review = { key: "review", title: "Vérifier et valider", state: "done", detail: "Chiffres enregistrés (dossier sans modèle).", cta: "Relire les chiffres" };
  else if (i.validated) review = { key: "review", title: "Vérifier et valider", state: "done", detail: "Chiffres relus et validés : le rapport peut être généré.", cta: "Générer le rapport" };
  else if (i.pendingEdits) review = { key: "review", title: "Vérifier et valider", state: "warn", detail: `${plural(i.pendingEdits, "correction")} à enregistrer avant de valider.`, cta: "Enregistrer mes corrections" };
  else if (i.blocking.length) review = { key: "review", title: "Vérifier et valider", state: "blocked", detail: `Bloqué : ${i.blocking[0]}${i.blocking.length > 1 ? ` (+${i.blocking.length - 1})` : ""}`, cta: "Régler les points bloquants" };
  else review = { key: "review", title: "Vérifier et valider", state: "todo",
    detail: `Relis chaque chiffre (clic sur la pièce pour vérifier)${i.gaps.length ? `, explique ${i.gaps.length > 1 ? "les écarts" : "l'écart"} : ${i.gaps.join(", ")}` : ""}, puis valide.`, cta: "Relire et valider" };

  return [gather, classify, read, review];
}

/** L'étape à faire maintenant : la première qui n'est pas faite (sinon aucune). Une étape restée ouverte ne retient
 * plus le fil quand une étape suivante est entamée (pièce manquante ou non classée alors que la lecture est faite,
 * questions de l'IA laissées de côté alors que la relecture a commencé ou que le mois est validé) : rien ne bloque
 * faute de pièce, l'alerte reste affichée sur l'étape. Sauf `hold` : des pièces arrivées depuis la lecture la font
 * relancer, même mois validé. */
export const currentStep = (steps: GuideStep[]): GuideStep | null =>
  steps.find((s, k) => s.state !== "done"
    && (s.hold || !steps.slice(k + 1).some((x) => x.state !== "todo" && x.key !== "classify"))) ?? null;

// ── Page Données en 3 vues (refonte du 6 déc. 2026) ─────────────────────────────────────────────────────────────
// Le collaborateur travaille une vue à la fois : Pièces (rassembler et classer), Lecture (questions de l'IA),
// Vérifier (chiffres à côté de leur pièce, puis valider). Les 4 étapes du guide restent la source de vérité.
export type DataViewKey = "pieces" | "read" | "review";
export interface DataView { key: DataViewKey; title: string; state: StepState; detail: string; cta: string; steps: GuideStep[] }

const VIEW_OF: Record<GuideStep["key"], DataViewKey> = { gather: "pieces", classify: "pieces", read: "read", review: "review" };
export const viewOfStep = (k: GuideStep["key"]): DataViewKey => VIEW_OF[k];
const SEVERITY: Record<StepState, number> = { done: 0, todo: 1, warn: 2, blocked: 3 };

/** Les 3 vues et leur état : celui de l'étape la moins avancée qu'elles regroupent. */
export function monthViews(steps: GuideStep[]): DataView[] {
  const titles: Record<DataViewKey, string> = { pieces: "Pièces", read: "Lecture", review: "Vérifier et valider" };
  return (["pieces", "read", "review"] as DataViewKey[]).map((key) => {
    const own = steps.filter((s) => VIEW_OF[s.key] === key);
    const open = own.find((s) => s.state !== "done");
    const worst = own.reduce<StepState>((w, s) => (SEVERITY[s.state] > SEVERITY[w] ? s.state : w), "done");
    const lead = open ?? own[own.length - 1];
    // Une étape « à faire » derrière une étape faite ne rend pas la vue « à reprendre » : on garde l'état du 1er pas ouvert.
    return { key, title: titles[key], state: open ? (worst === "todo" ? "todo" : worst) : "done", detail: lead?.detail ?? "", cta: lead?.cta ?? "", steps: own };
  });
}

/** La vue où ouvrir la page : celle de l'étape à faire maintenant, sinon Vérifier. */
export function defaultView(steps: GuideStep[]): DataViewKey {
  const now = currentStep(steps);
  return now ? VIEW_OF[now.key] : "review";
}

/** Verdict de la relecture avant envoi (Contrôle qualité) : prêt quand la fiabilité atteint 90, sans chiffre à vérifier,
 * contrôle en écart ni point bloquant. Le même verdict sert à l'écran du contrôle et au fil du mois. */
// deno-lint-ignore no-explicit-any
export function qcVerdict(data: any): { ready: boolean; issues: string[] } {
  // deno-lint-ignore no-explicit-any
  const rows = ((data?.sections ?? []) as any[]).flatMap((s) => (s?.rows ?? []) as { derived?: boolean; value?: unknown; confidence?: string | null }[]);
  const score = typeof data?.reliability?.score === "number" ? data.reliability.score as number : null;
  const toCheck = rows.filter(needsCheck).length;
  const gaps = ((data?.controls ?? []) as { status?: string }[]).filter((c) => c.status === "ecart").length;
  const blocking = ((data?.meta?.validation?.blocking ?? []) as string[]).length;
  // Un cycle d'audit qui n'a pas tourné (erreur du moteur, C30) : le mois n'est pas contrôlé en entier.
  const failed = ((data?.audit_coverage?.failed ?? []) as unknown[]).length;
  const issues = [
    failed ? plural(failed, "cycle d'audit non tourné", "cycles d'audit non tournés") : "",
    toCheck ? `${plural(toCheck, "chiffre")} à vérifier` : "",
    gaps ? `${plural(gaps, "contrôle")} en écart` : "",
    score != null && score < 90 ? `fiabilité ${score} sur 100` : "",
    blocking ? plural(blocking, "point bloquant", "points bloquants") : "",
  ].filter(Boolean);
  return { ready: !issues.length, issues };
}

// ── Le fil du mois du dossier (7 déc. 2026) ─────────────────────────────────────────────────────────────────────
// Un seul fil, avec les mêmes mots partout (bandeau du dossier, Accueil du dossier, barre de Données) :
// Pièces → Lecture → Vérifier et valider → Contrôle qualité → Rapport → Publication. Les trois premières étapes sont
// les vues de Données, avec leur état. Le Contrôle qualité est consultatif : il signale, il ne retient jamais le fil.
export type ThreadKey = DataViewKey | "qc" | "report" | "publish";
export interface ThreadStep { key: ThreadKey; title: string; state: StepState; detail: string; cta: string; optional?: boolean }
export interface ThreadInput {
  steps: GuideStep[];
  /** Verdict de la relecture avant envoi ; null tant que rien n'est lu. */
  qc: { ready: boolean; issues: string[] } | null;
  /** Rapport du mois ; `stale` : généré avant la dernière version des chiffres. */
  report: { version: number; stale: boolean } | null;
  published: boolean;
  /** Version encore publiée chez le client pendant qu'une nouvelle se prépare. */
  liveVersion?: number | null;
}
export interface MonthThread { steps: ThreadStep[]; next: ThreadStep | null; dataDone: boolean }

export function monthThread(i: ThreadInput): MonthThread {
  const now = currentStep(i.steps);
  const dataDone = !now;
  const data: ThreadStep[] = monthViews(i.steps).map((v) => ({
    key: v.key, title: v.title, state: v.state, detail: v.steps.find((s) => s.state !== "done")?.detail ?? v.detail,
    cta: now && viewOfStep(now.key) === v.key ? now.cta : v.cta,
  }));
  const qc: ThreadStep = { key: "qc", title: "Contrôle qualité", optional: true, cta: "Ouvrir le contrôle qualité",
    ...(!i.qc ? { state: "todo" as const, detail: "Après la lecture. Consultatif : il ne retient pas le fil." }
      : i.qc.ready ? { state: "done" as const, detail: "Prêt à envoyer au client." }
      : { state: "warn" as const, detail: `Pas encore prêt à envoyer${i.qc.issues.length ? ` : ${i.qc.issues.join(", ")}` : ""}.` }) };
  const report: ThreadStep = !i.report
    ? { key: "report", title: "Rapport", state: "todo", cta: "Générer le rapport",
        detail: dataDone ? "Chiffres prêts : génère le rapport (≈ 1 min)." : "Après la validation des chiffres." }
    : i.report.stale
      ? { key: "report", title: "Rapport", state: "warn", cta: "Régénérer le rapport",
          detail: `Version ${i.report.version} générée avant la dernière version des chiffres : ${dataDone ? "régénère-la" : "à régénérer après la validation"}.` }
      : { key: "report", title: "Rapport", state: "done", cta: "Voir le rapport", detail: `Version ${i.report.version}.` };
  const publish: ThreadStep = i.published
    ? { key: "publish", title: "Publication", state: "done", cta: "Voir le rapport", detail: "Visible par le client dans son espace." }
    : { key: "publish", title: "Publication", state: "todo", cta: "Relire et publier le rapport",
        detail: !i.report ? "Après le rapport."
          : i.liveVersion ? `Le client voit encore la version ${i.liveVersion} ; la nouvelle reste à publier.`
          : "Le client ne voit rien tant que le rapport n'est pas publié." };
  const steps = [...data, qc, report, publish];
  const next = now ? steps.find((s) => s.key === viewOfStep(now.key)) ?? null
    : report.state !== "done" ? report
    : publish.state !== "done" ? publish : null;
  return { steps, next, dataDone };
}

/** Un chiffre à vérifier à l'œil : sources en conflit ou arbitrées, valeur estimée, poste saisi resté vide, ou chiffre
 *  tranché dont le moteur ne retient plus la même valeur qu'au moment de la décision (décision « à revoir »). */
export function needsCheck(row: { derived?: boolean; value?: unknown; confidence?: string | null; decision_stale?: unknown; estimate_confirmed?: unknown }): boolean {
  if (row.derived) return false;
  if (row.value == null || row.value === "") return true;
  if (row.decision_stale) return true;
  if (row.estimate_confirmed) return false; // estimation confirmée : elle reste estimée, mais n'est plus à vérifier
  return row.confidence === "conflict" || row.confidence === "arbitrated" || row.confidence === "estimated";
}

/** Un poste tranché par le conseiller pour ce mois (valeur choisie entre les pièces, confirmée ou corrigée, enregistrée).
 * Il sort des chiffres « à vérifier » et reste visible dans « Tous ». */
export function isDecided(row: { confidence?: string | null; source?: string | null; estimate_confirmed?: unknown }): boolean {
  if (row.estimate_confirmed) return true; // estimation confirmée (elle garde sa confiance « estimée » et sa fourchette)
  return row.confidence === "manual" && /^correction du conseiller/.test(String(row.source ?? ""));
}

/** Variation d'un poste par rapport au mois précédent, jugée inhabituelle. */
export interface Drift {
  id: string; label: string; unit?: string; cur: number | null; prev: number; delta: number | null; pct: number | null;
  gone?: boolean;
  /** Écart à lire en montant : le mois précédent était trop proche de zéro pour un pourcentage. */
  abs?: boolean;
}
const NON_MONEY_UNITS = new Set(["%", "x", "u", "nb", "ratio", "pts", "j", "jours", "mois", "q", "score", "h", "couverts", "places"]);
/** Les postes qui bougent nettement d'un mois sur l'autre (Contrôle qualité) : ±40 % et un écart qui compte (montants :
 * 500 et 2 % du CA du mois ; pourcentages : 10 points), signe inversé, ou poste lu le mois précédent et absent ce mois.
 * Un montant dont le mois précédent est proche de zéro (sous ce seuil, ex. variation de trésorerie de −1 718 sur un CA
 * de 1,46 M) n'a pas de pourcentage qui veuille dire quelque chose : on garde l'écart en montant (pct null), signalé
 * s'il dépasse 5 % du CA (au moins 5 000). Les plus fortes variations d'abord. */
export function monthDrift(
  cur: { id: string; label: string; unit?: string; value: unknown; derived?: boolean }[],
  prev: { id: string; value: unknown }[],
  opts: { ca?: number | null } = {},
): Drift[] {
  const pv = new Map(prev.filter((r) => typeof r.value === "number" && isFinite(r.value as number)).map((r) => [r.id, r.value as number]));
  const floor = Math.max(500, Math.abs(opts.ca ?? 0) * 0.02);
  const out: Drift[] = [];
  for (const r of cur) {
    const b = pv.get(r.id); if (b == null) continue;
    const a = typeof r.value === "number" && isFinite(r.value) ? r.value : null;
    const unit = (r.unit ?? "").trim();
    if (a == null) { if (!r.derived && Math.abs(b) > 0) out.push({ id: r.id, label: r.label, unit, cur: null, prev: b, delta: null, pct: null, gone: true }); continue; }
    const delta = a - b;
    if (unit === "%" || unit === "pts") { if (Math.abs(delta) >= 10) out.push({ id: r.id, label: r.label, unit, cur: a, prev: b, delta, pct: null }); continue; }
    const money = !NON_MONEY_UNITS.has(unit);
    if (money && Math.abs(b) < floor) {
      if (Math.abs(delta) >= Math.max(5000, Math.abs(opts.ca ?? 0) * 0.05)) out.push({ id: r.id, label: r.label, unit, cur: a, prev: b, delta, pct: null, abs: true });
      continue;
    }
    if (b === 0) continue;
    const pct = (delta / Math.abs(b)) * 100;
    const material = money ? Math.abs(delta) >= floor : Math.abs(delta) >= 1;
    if (material && (Math.abs(pct) >= 40 || (Math.sign(a) !== Math.sign(b) && a !== 0))) out.push({ id: r.id, label: r.label, unit, cur: a, prev: b, delta, pct });
  }
  // Écart en montant (base proche de zéro) : classé comme une variation de 100 % par seuil franchi, plafonné.
  const weight = (d: Drift) => (d.gone ? 1e9 : d.pct != null ? Math.abs(d.pct) : d.abs ? Math.min(500, (Math.abs(d.delta ?? 0) / floor) * 20) : Math.abs(d.delta ?? 0) * 4);
  return out.sort((x, y) => weight(y) - weight(x));
}

const FN_WORDS: Record<string, string> = {
  coalesce: "le premier disponible parmi", present: "présent", min: "le plus petit de", max: "le plus grand de",
  abs: "la valeur absolue de", round: "l'arrondi de", sum: "la somme de",
};
/** Une formule écrite en mots : postes par leur libellé, fonctions et opérateurs en français. */
export function formulaInWords(formula: string, labelById: Record<string, string>): string {
  return String(formula ?? "")
    .replace(/[a-zA-Z_][a-zA-Z0-9_]*/g, (tok) => (FN_WORDS[tok] ? `${FN_WORDS[tok]} ` : null) ?? (labelById[tok] ? `« ${labelById[tok]} »` : tok))
    .replace(/\s*\*\s*/g, " × ").replace(/\s*\/\s*/g, " ÷ ").replace(/\s*-\s*/g, " − ").replace(/\s*\+\s*/g, " + ")
    .replace(/\s{2,}/g, " ").trim();
}
