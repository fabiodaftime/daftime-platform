// Wrapper minimal pour l'API Messages d'Anthropic + extraction de JSON robuste.

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY");

// Paliers de modèle : Sonnet pour l'extraction/standardisation (éco, rapide), Opus pour la
// génération de dashboard / chat / analyse de charte (qualité).
export const MODELS = {
  fast: "claude-sonnet-5-5",
  quality: "claude-opus-5-5",
} as const;

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

// Réglages par modèle (génération 5) :
//  - Opus 5.5 réfléchit TOUJOURS (thinking non désactivable) : on règle la profondeur par l'effort (défaut
//    « medium ») et on ajoute une MARGE à max_tokens, car la réflexion est décomptée du même plafond — sinon
//    une réponse courte (900 jetons) serait tronquée. Il refuse aussi l'appel d'outil forcé (tool_choice « tool »).
//  - Sonnet 5.5 : « disabled » est refusé (400) ; la réflexion se coupe avec « between_tools » (aucun autre champ,
//    effort « high » au plus). Au-delà (xhigh, max) : réflexion adaptative, avec la même marge que l'Opus.
//    Il refuse aussi l'appel d'outil forcé.
//  - Sonnet 5 : réflexion coupée (« disabled »), appel d'outil forcé accepté.
const THINKING_HEADROOM: Record<Effort, number> = { low: 2000, medium: 6000, high: 12000, xhigh: 20000, max: 32000 };
const alwaysThinks = (model: string) => /^claude-(opus-5-5|fable-5)/.test(model);
/** Modèles qui refusent tool_choice « tool » / « any » : on demande l'outil par la consigne (tool_choice « auto »). */
export const refusesForcedTool = (model: string) => /^claude-(opus-5-5|fable-5|sonnet-5-5)/.test(model);
export function modelParams(model: string, maxTokens: number, effort?: Effort): Record<string, unknown> {
  if (alwaysThinks(model)) {
    const e = effort ?? "medium";
    return { max_tokens: maxTokens + THINKING_HEADROOM[e], output_config: { effort: e } };
  }
  if (/^claude-sonnet-5-5/.test(model)) {
    if (effort === "xhigh" || effort === "max") return { max_tokens: maxTokens + THINKING_HEADROOM[effort], thinking: { type: "adaptive" }, output_config: { effort } };
    return { max_tokens: maxTokens, thinking: { type: "between_tools" }, ...(effort ? { output_config: { effort } } : {}) };
  }
  if (/^claude-sonnet-5/.test(model)) return { max_tokens: maxTokens, thinking: { type: "disabled" } };
  return { max_tokens: maxTokens };
}
// Refus des filtres de sécurité (HTTP 200, stop_reason « refusal ») → erreur explicite : les appelants
// ont tous un repli (texte déterministe, structure par défaut…).
function checkStop(data: { stop_reason?: string; stop_details?: { category?: string | null } | null }) {
  if (data.stop_reason === "refusal") throw new Error(`Anthropic refus (${data.stop_details?.category ?? "sans catégorie"})`);
}

// ── REPRISE APRÈS SURCHARGE ET DÉLAI ──────────────────────────────────────────────────────────────
// 429 (trop de requêtes), 529 (service surchargé), 500 / 503 (incident passager) : nouvel essai après le délai
// « Retry-After » (ou 2 s puis 6 s), deux fois au plus, jamais au-delà du délai maximal de l'appel (`signal`).
// Toute autre erreur (400, 401…) remonte tout de suite : réessayer ne la corrigerait pas.
export const RETRY_STATUSES = new Set([429, 500, 503, 529]);
export class AnthropicError extends Error {
  constructor(public status: number, raw: string) { super(`Anthropic ${status}: ${raw.slice(0, 500)}`); }
}
/** Attente avant un nouvel essai : « Retry-After » en secondes s'il est donné, sinon 2 s puis 6 s ; 20 s au plus. */
export function overloadDelay(header: string | null, attempt: number): number {
  const s = Number(header);
  return Math.min(20, isFinite(s) && s > 0 ? s : attempt === 0 ? 2 : 6) * 1000;
}
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((ok, ko) => {
  if (signal?.aborted) return ko(signal.reason ?? new DOMException("délai dépassé", "TimeoutError"));
  const t = setTimeout(() => { signal?.removeEventListener("abort", stop); ok(); }, ms);
  const stop = () => { clearTimeout(t); ko(signal!.reason ?? new DOMException("délai dépassé", "TimeoutError")); };
  signal?.addEventListener("abort", stop, { once: true });
});
/** Appel de l'API Messages avec reprise après surcharge. Renvoie la réponse JSON. */
export async function postMessages(body: Record<string, unknown>, signal?: AbortSignal, tries = 2): Promise<Record<string, unknown>> {
  if (!ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY manquante — la définir via `supabase secrets set ANTHROPIC_API_KEY=...`");
  for (let attempt = 0; ; attempt++) {
    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const raw = await resp.text();
    if (resp.ok) return JSON.parse(raw);
    if (!RETRY_STATUSES.has(resp.status) || attempt >= tries) throw new AnthropicError(resp.status, raw);
    console.warn(`Anthropic ${resp.status} : nouvel essai (${attempt + 1}/${tries})`);
    await sleep(overloadDelay(resp.headers.get("retry-after"), attempt), signal);
  }
}
/** Motif d'échec d'un appel, en mots simples : il est montré au conseiller (« fichiers non lus »). */
export function aiFailureReason(e: unknown): string {
  const name = (e as { name?: string } | null)?.name;
  if (name === "TimeoutError" || name === "AbortError") return "délai dépassé";
  if (e instanceof AnthropicError) return RETRY_STATUSES.has(e.status) ? "service de l'IA surchargé" : `erreur du service de l'IA (${e.status})`;
  const msg = e instanceof Error ? e.message : String(e);
  if (/refus/i.test(msg)) return "lecture refusée par l'IA";
  return "erreur de lecture";
}

export interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | unknown[]; // texte simple, ou blocs (image/document/text) pour le multimodal
}

export async function callAnthropic(opts: {
  model: string;
  system: string;
  messages: AnthropicMessage[];
  max_tokens?: number;
  temperature?: number;
  effort?: Effort;
  signal?: AbortSignal;
}): Promise<{ text: string; usage: unknown }> {
  const data = await postMessages({
    model: opts.model,
    ...modelParams(opts.model, opts.max_tokens ?? 4096, opts.effort),
    // `temperature` n'est pas envoyé : refusé par les modèles récents. Paramètre conservé pour compat.
    system: opts.system,
    messages: opts.messages,
  }, opts.signal) as { content?: unknown[]; usage?: unknown; stop_reason?: string };
  checkStop(data);
  const text = ((data.content ?? []) as { type: string; text: string }[])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  return { text, usage: data.usage };
}

// Appel OUTILLÉ : réponse via un outil au schéma imposé (JSON Schema) → sortie structurée.
// Modèles qui acceptent l'appel forcé : tool_choice « tool ». Opus 5.5 (appel forcé refusé) : tool_choice
// « auto » + consigne explicite ; s'il répond en texte, on relit le JSON du texte.
export async function callAnthropicTool<T = Record<string, unknown>>(opts: {
  model: string;
  system: string;
  messages: AnthropicMessage[];
  tool: { name: string; description: string; input_schema: Record<string, unknown> };
  max_tokens?: number;
  effort?: Effort;
  signal?: AbortSignal;
}): Promise<{ input: T | null; usage: unknown }> {
  const forced = !refusesForcedTool(opts.model);
  const data = await postMessages({
    model: opts.model,
    ...modelParams(opts.model, opts.max_tokens ?? 1500, opts.effort),
    system: forced ? opts.system : `${opts.system}\n\nRéponds UNIQUEMENT en appelant l'outil « ${opts.tool.name} » (un seul appel, aucun texte).`,
    messages: opts.messages,
    tools: [opts.tool],
    tool_choice: forced ? { type: "tool", name: opts.tool.name } : { type: "auto" },
  }, opts.signal) as { content?: { type: string; name?: string; input?: unknown; text?: string }[]; usage?: unknown; stop_reason?: string };
  checkStop(data);
  const block = (data.content ?? []).find((b) => b.type === "tool_use" && b.name === opts.tool.name);
  if (block) return { input: (block.input ?? null) as T | null, usage: data.usage };
  const text = (data.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  try { return { input: extractJson<T>(text), usage: data.usage }; } catch { return { input: null, usage: data.usage }; }
}

// Appel avec RECHERCHE WEB (outil serveur d'Anthropic : la recherche s'exécute chez Anthropic, rien à boucler ici
// hormis la reprise d'un tour mis en pause). Renvoie le texte final et les pages consultées.
// `fetch` ajoute la LECTURE DE PAGE (outil serveur web_fetch) : le modèle ouvre les pages trouvées (une carte,
// des mentions légales) au lieu de s'en tenir aux extraits de la recherche.
// Peut échouer si la recherche web n'est pas activée pour l'organisation : l'appelant doit prévoir un repli.
export async function callAnthropicSearch(opts: {
  model: string; system: string; user: string; max_uses?: number; max_tokens?: number; effort?: Effort; signal?: AbortSignal;
  fetch?: { max_uses?: number; max_content_tokens?: number };
}): Promise<{ text: string; sources: { url: string; title: string }[]; usage: unknown; stop_reason: string | null }> {
  const messages: AnthropicMessage[] = [{ role: "user", content: opts.user }];
  const sources = new Map<string, string>();
  // Versions des outils : la recherche seule garde celle déjà en service ; avec la lecture de page, les deux
  // outils sont déclarés à la même version (forme donnée par la documentation d'Anthropic).
  const tools: Record<string, unknown>[] = opts.fetch
    ? [
      { type: "web_search_20260318", name: "web_search", max_uses: opts.max_uses ?? 4 },
      { type: "web_fetch_20260318", name: "web_fetch", max_uses: opts.fetch.max_uses ?? 4, max_content_tokens: opts.fetch.max_content_tokens ?? 12000 },
    ]
    : [{ type: "web_search_20260209", name: "web_search", max_uses: opts.max_uses ?? 4 }];
  let text = "", usage: unknown = null, stop: string | null = null, container: string | null = null;
  for (let turn = 0; turn < 5; turn++) {
    const data = await postMessages({
      model: opts.model,
      ...modelParams(opts.model, opts.max_tokens ?? 4000, opts.effort),
      system: opts.system,
      messages,
      tools,
      // Un tour repris après une pause retrouve son espace de travail (filtrage des résultats) par cet identifiant.
      ...(container ? { container } : {}),
    }, opts.signal) as { content?: unknown[]; usage?: unknown; stop_reason?: string; container?: { id?: string } | null };
    checkStop(data);
    usage = data.usage;
    stop = data.stop_reason ?? null;
    container = data.container?.id ?? container;
    for (const b of (data.content ?? []) as { type: string; text?: string; content?: unknown }[]) {
      if (b.type === "text" && b.text) text += b.text;
      // Résultat de recherche : une LISTE en cas de succès, un OBJET d'erreur sinon (jamais d'exception levée).
      if (b.type === "web_search_tool_result" && Array.isArray(b.content))
        for (const r of b.content as { type?: string; url?: string; title?: string }[]) if (r?.type === "web_search_result" && r.url) sources.set(r.url, r.title ?? r.url);
      // Page lue : un objet « web_fetch_result » avec son adresse (un objet d'erreur sinon).
      if (b.type === "web_fetch_tool_result" && b.content && !Array.isArray(b.content)) {
        const f = b.content as { type?: string; url?: string };
        if (f.type === "web_fetch_result" && f.url && !sources.has(f.url)) sources.set(f.url, f.url);
      }
    }
    if (data.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: data.content ?? [] });
  }
  return { text, sources: [...sources].map(([url, title]) => ({ url, title })), usage, stop_reason: stop };
}

// Retire d'éventuelles balises de code ```html ... ``` autour d'une sortie HTML brute.
export function stripCodeFences(s: string): string {
  const m = s.match(/```(?:html)?\s*([\s\S]*?)```/i);
  return (m ? m[1] : s).trim();
}

// Récupère le 1er objet JSON d'une sortie modèle (gère les fences ```json).
export function extractJson<T = Record<string, unknown>>(s: string): T {
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("Aucun objet JSON dans la sortie du modèle");
  return JSON.parse(body.slice(start, end + 1)) as T;
}
