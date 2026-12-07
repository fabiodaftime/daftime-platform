// SUIVI D'UNE GÉNÉRATION DE RAPPORT — module PUR (aucun import Deno : lu par la fonction et par le cockpit).
// La génération tourne en tâche de fond. Elle écrit son état dans `dashboard_generations` : en cours, échouée (avec
// une cause lisible) ou terminée. Une seule génération à la fois par dossier et par mois ; le verrou tombe de lui-même
// au bout de GENERATION_TTL_MIN minutes (fonction arrêtée par la plateforme, par exemple).

/** Durée de vie du verrou de génération, en minutes. Doit rester égale au défaut de `expires_at` en base. */
export const GENERATION_TTL_MIN = 10;
/** Au-delà de cette durée, le cockpit signale une génération plus longue que d'habitude (sans l'arrêter). */
export const GENERATION_SLOW_MIN = 4;

export type GenerationStatus = "en_cours" | "terminee" | "echec";

export interface GenerationRow {
  id: string;
  status: GenerationStatus | string;
  error?: string | null;
  started_at: string;
  expires_at?: string | null;
  finished_at?: string | null;
  dashboard_id?: string | null;
  ai_calls?: AiCall[] | null;
}

/** Trace d'un appel IA de la génération (sans les consignes ni les réponses). */
export interface AiCall {
  pass: string;
  model: string;
  ok: boolean;
  ms: number;
  input_tokens?: number;
  output_tokens?: number;
}

// ---- C39 : les données demandées appartiennent bien au dossier et au mois du rapport -----------------------------

/** Refus à renvoyer si les données standardisées fournies ne sont pas celles de ce dossier ou de ce mois, sinon null.
 *  Un rapport fait des chiffres d'un autre dossier ne doit jamais sortir, même par un appel fait à la main. */
export function standardizedMismatch(
  sd: { client_id?: string | null; period?: string | null } | null | undefined,
  clientId: string,
  period: string,
): { status: number; error: string } | null {
  if (!sd) return null; // absence traitée à part (404)
  if (sd.client_id !== clientId) return { status: 403, error: "Ces données appartiennent à un autre dossier : génération refusée." };
  if (String(sd.period ?? "").slice(0, 7) !== String(period).slice(0, 7)) {
    return { status: 400, error: `Ces données sont celles d'un autre mois (${String(sd.period ?? "").slice(0, 7)}) : génération refusée.` };
  }
  return null;
}

// ---- Causes lisibles ----------------------------------------------------------------------------------------------

/** Cause d'échec lisible par l'équipe (pas de trace technique brute). */
export function generationFailure(e: unknown): string {
  const raw = e instanceof Error ? `${e.name}: ${e.message}` : String(e ?? "");
  const m = raw.toLowerCase();
  if (/aborterror|aborted|timed? ?out|délai/.test(m)) return "L'IA n'a pas répondu à temps. Relance la génération dans quelques minutes.";
  if (/anthropic 529|overloaded/.test(m)) return "L'IA est surchargée en ce moment. Relance la génération dans quelques minutes.";
  if (/anthropic 429|rate.?limit/.test(m)) return "Trop d'appels IA en même temps. Relance la génération dans une minute.";
  if (/credit|billing|anthropic 402/.test(m)) return "Le crédit IA du compte est épuisé : la génération ne peut pas aboutir.";
  if (/anthropic 401|anthropic 403|x-api-key|api_key manquante|anthropic_api_key/.test(m)) return "La clé IA est absente ou refusée : la génération ne peut pas aboutir.";
  if (/anthropic refus/.test(m)) return "L'IA a refusé de répondre sur ce contenu.";
  if (/dashboards_one_published_per_month|duplicate key/.test(m)) return "Enregistrement refusé : une autre version de ce mois est déjà publiée.";
  const msg = e instanceof Error ? e.message : String(e ?? "");
  return `Erreur pendant la génération : ${msg.replace(/\s+/g, " ").trim().slice(0, 300) || "cause inconnue"}.`;
}

/** Message de refus quand une génération du même mois tourne déjà. */
export function busyMessage(running: { started_at: string; expires_at?: string | null }, now = Date.now()): string {
  const since = Math.max(0, Math.round((now - new Date(running.started_at).getTime()) / 60000));
  const left = running.expires_at ? Math.max(1, Math.ceil((new Date(running.expires_at).getTime() - now) / 60000)) : GENERATION_TTL_MIN;
  return `Une génération de ce mois est déjà en cours (lancée ${since < 1 ? "il y a moins d'une minute" : `il y a ${since} min`}). ` +
    `Attends qu'elle se termine : sans réponse, elle sera abandonnée d'elle-même dans ${left} min au plus.`;
}

// ---- Lecture de l'état par le cockpit -----------------------------------------------------------------------------

export type GenerationView =
  | { state: "running"; text: string }
  | { state: "slow"; text: string }
  | { state: "done"; text: string; dashboardId: string | null }
  | { state: "failed"; text: string };

/** Ce que le cockpit affiche pour une génération. `now` en millisecondes. */
export function generationView(row: GenerationRow, now = Date.now()): GenerationView {
  if (row.status === "terminee") {
    const failed = (row.ai_calls ?? []).filter((c) => !c.ok).length;
    return { state: "done", dashboardId: row.dashboard_id ?? null,
      text: failed ? `Génération du dashboard terminée (${failed} passe${failed > 1 ? "s" : ""} IA sans réponse : texte de repli à relire).` : "Génération du dashboard terminée." };
  }
  if (row.status === "echec") return { state: "failed", text: `La génération a échoué. ${row.error?.trim() || "Cause non enregistrée."}` };
  const started = new Date(row.started_at).getTime();
  const expires = row.expires_at ? new Date(row.expires_at).getTime() : started + GENERATION_TTL_MIN * 60000;
  if (now >= expires) return { state: "failed", text: `La génération ne s'est pas terminée en ${GENERATION_TTL_MIN} minutes : elle a été interrompue. Relance-la.` };
  if (now - started > GENERATION_SLOW_MIN * 60000) return { state: "slow", text: "La génération est plus longue que d'habitude, elle continue en arrière-plan…" };
  return { state: "running", text: "Génération du dashboard en cours en arrière-plan (≈ 1 min) — tu peux quitter la page." };
}

// ---- Trace du moteur dans le rapport (C40) ------------------------------------------------------------------------

/** Usage renvoyé par l'API (jetons), lu sans confiance. */
export function tokensOf(usage: unknown): { input_tokens?: number; output_tokens?: number } {
  const u = (usage ?? {}) as { input_tokens?: unknown; output_tokens?: unknown };
  return {
    ...(typeof u.input_tokens === "number" ? { input_tokens: u.input_tokens } : {}),
    ...(typeof u.output_tokens === "number" ? { output_tokens: u.output_tokens } : {}),
  };
}

export interface EngineTrace {
  /** Version du moteur de lecture qui a produit les données du mois (meta.engine des données standardisées). */
  version: string | null;
  /** Modèles IA configurés pour la génération. */
  models: Record<string, string>;
  /** Appels IA réellement faits pour ce rapport. */
  ai_calls: AiCall[];
  standardized_data_id: string | null;
  standardized_version: number | null;
  generation_id: string | null;
  generated_at: string;
}

/** Ce qui est figé dans le rapport : avec quel moteur, quelles données et quels modèles IA il a été fait. */
export function engineTrace(opts: {
  sd: { id?: string | null; version?: number | null; data?: unknown } | null;
  models: Record<string, string>;
  aiCalls: AiCall[];
  generationId?: string | null;
  at?: Date;
}): EngineTrace {
  const meta = ((opts.sd?.data ?? {}) as { meta?: { engine?: unknown } }).meta;
  return {
    version: typeof meta?.engine === "string" ? meta.engine : null,
    models: { ...opts.models },
    ai_calls: opts.aiCalls.map((c) => ({ ...c })),
    standardized_data_id: opts.sd?.id ?? null,
    standardized_version: typeof opts.sd?.version === "number" ? opts.sd.version : null,
    generation_id: opts.generationId ?? null,
    generated_at: (opts.at ?? new Date()).toISOString(),
  };
}
