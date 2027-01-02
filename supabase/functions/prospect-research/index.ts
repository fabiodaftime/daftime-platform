// prospect-research — la recherche de nouveaux restaurateurs, lancée depuis l'onglet Prospection (phase 96).
// Équipe connectée.
//
//  { action: "start", market, city?, mode: "noms" | "ville", names?, wanted?, precision? }  → { ok, id }
//      Crée la demande et la lance en tâche de fond. « noms » : l'équipe donne les restaurants (un par ligne,
//      5 au plus) ; « ville » : la recherche propose des restaurants indépendants tenus par des francophones,
//      chacun avec sa page de preuve. `city` vide : tout le pays (Portugal, Émirats) ; Hong Kong reste une ville.
//  { action: "resume", id }                                                                  → { ok }
//      Relance une demande arrêtée en route (restaurant resté « en cours » sans nouvelle, suite non partie).
//  { action: "step", id }    appel INTERNE (clé de service) : traite l'étape suivante de la demande.
//
// Une étape par appel : la liste de candidats, puis un restaurant à la fois (lecture du web, fiche, dépôt au
// statut « à valider »). Chaque étape relance la suivante par un appel à cette même fonction, pour rester sous la
// durée maximale d'une tâche de fond. L'avancement vit dans prospect_searches / prospect_search_items, que
// l'écran relit.
//
// Garde-fous : une seule demande à la fois, 5 restaurants par demande, 30 par 24 heures ; un restaurant qui a
// déjà sa fiche n'est pas recherché ; un e-mail ou un nom de patron sans page de preuve n'est pas repris, ni une
// adresse dont le domaine ne reçoit plus de courrier ; la page citée pour l'e-mail est relue ici. Rien n'est
// envoyé à personne : la fiche attend la validation de l'équipe.

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { aiFailureReason, callAnthropicSearch, extractJson, MODELS } from "../_shared/anthropic.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { requireStaff } from "../_shared/guard.ts";
import { PROSPECT_STATUS_LABEL, type ProspectMarket, type ProspectStatus } from "../_shared/prospects.ts";
import {
  buildFiche, candidatesPrompt, cleanCandidates, cleanNames, cleanResearch, DAILY_CAP, depositSummary, findDuplicate, hostOf, isWholeCountry,
  MARKET_PARAMS, MAX_PER_SEARCH, researchPrompt, safePublicUrl, STALE_MS, zoneOf,
  type DuplicateHit, type EmailCheck, type ExistingFiche, type Research, type SearchMode,
} from "../_shared/prospectResearch.ts";
import { serviceClient, SUPABASE_URL } from "../_shared/supabaseClients.ts";

const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
/** Durée laissée à la lecture du web pour un restaurant (la tâche de fond s'arrête à 400 s). */
const ITEM_TIMEOUT_MS = 240_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SearchRow { id: string; market: ProspectMarket; city: string; mode: SearchMode; wanted: number; precision_note: string | null; status: string; requested_by: string | null; step_started_at: string | null }
interface ItemRow { id: string; search_id: string; position: number; name: string; hint: string | null; status: string; started_at: string | null }

/** Appel interne : le porteur est la clé de service elle-même (comparaison sans fuite de durée). */
function isInternal(req: Request): boolean {
  const given = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!SERVICE_ROLE || given.length !== SERVICE_ROLE.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ SERVICE_ROLE.charCodeAt(i);
  return diff === 0;
}

const background = (job: Promise<unknown>) => {
  const ER = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  const safe = job.catch((e) => console.error("prospect-research (fond):", e));
  if (ER && typeof ER.waitUntil === "function") ER.waitUntil(safe);
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action ?? "");

    if (action === "step") {
      if (!isInternal(req)) return json({ error: "Non autorisé." }, 401);
      const id = String(body.id ?? "");
      if (!UUID.test(id)) return json({ error: "id requis" }, 400);
      background(work(serviceClient(), id, Date.now()));
      return json({ ok: true });
    }

    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const admin = guard.admin;

    if (action === "resume") {
      const id = String(body.id ?? "");
      if (!UUID.test(id)) return json({ error: "id requis" }, 400);
      const { data: search } = await admin.from("prospect_searches").select("id, status, step_started_at").eq("id", id).maybeSingle();
      if (!search) return json({ error: "Demande introuvable." }, 404);
      if (search.status === "terminee") return json({ error: "Cette demande est terminée." }, 409);
      // Une autre demande tourne : on ne relance pas celle-ci par-dessus.
      const { data: others } = await admin.from("prospect_searches").select("id").in("status", ["recherche", "en_cours"]).neq("id", id).limit(1);
      if (others?.length) return json({ error: "Une autre recherche est en cours : attends qu'elle se termine avant de reprendre celle-ci." }, 409);
      // La liste de candidats est encore en train de se faire : rien à reprendre.
      if (search.status === "recherche" && search.step_started_at && Date.now() - new Date(search.step_started_at).getTime() < STALE_MS)
        return json({ error: "Cette recherche tourne encore : laisse-lui quelques minutes." }, 409);
      // Un restaurant resté « en cours » sans nouvelle est remis à faire ; une recherche de candidats aussi.
      const stale = new Date(Date.now() - STALE_MS).toISOString();
      await admin.from("prospect_search_items").update({ status: "a_faire", started_at: null }).eq("search_id", id).eq("status", "en_cours").lt("started_at", stale);
      const { count } = await admin.from("prospect_search_items").select("id", { count: "exact", head: true }).eq("search_id", id);
      await admin.from("prospect_searches").update({ status: count ? "en_cours" : "recherche", error: null, finished_at: null, step_started_at: null }).eq("id", id);
      background(work(admin, id, Date.now()));
      return json({ ok: true });
    }

    if (action !== "start") return json({ error: "action inconnue" }, 400);
    const market = String(body.market ?? "") as ProspectMarket;
    if (!MARKET_PARAMS[market]) return json({ error: "Marché inconnu." }, 400);
    const mode: SearchMode | null = body.mode === "noms" ? "noms" : body.mode === "ville" ? "ville" : null;
    if (!mode) return json({ error: "Mode inconnu." }, 400);
    const zone = zoneOf(market, body.city);
    const names = mode === "noms" ? cleanNames(body.names) : [];
    if (mode === "noms" && !names.length) return json({ error: "Donne au moins un nom de restaurant." }, 400);
    if (names.length > MAX_PER_SEARCH) return json({ error: `${MAX_PER_SEARCH} restaurants au plus par demande.` }, 400);
    const wanted = mode === "noms" ? names.length : Math.min(MAX_PER_SEARCH, Math.max(1, Math.round(Number(body.wanted) || 3)));
    const precision = typeof body.precision === "string" ? body.precision.replace(/\s+/g, " ").trim().slice(0, 160) || null : null;

    const { data: running } = await admin.from("prospect_searches").select("id").in("status", ["recherche", "en_cours"]).limit(1);
    if (running?.length) return json({ error: "Une recherche est déjà en cours : attends qu'elle se termine, ou reprends-la si elle s'est arrêtée." }, 409);
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data: recent } = await admin.from("prospect_searches").select("wanted").gte("created_at", since);
    const asked = (recent ?? []).reduce((s: number, r: { wanted: number }) => s + r.wanted, 0);
    if (asked + wanted > DAILY_CAP) return json({ error: `Plafond atteint : ${DAILY_CAP} restaurants par 24 heures (${asked} déjà demandés). Réessaie demain, ou demande-en moins.` }, 429);

    const { data: created, error } = await admin.from("prospect_searches").insert({
      requested_by: guard.user.id, market, city: zone, mode, wanted, precision_note: precision, status: mode === "ville" ? "recherche" : "en_cours",
    }).select("id").single();
    if (error || !created) return json({ error: `Demande non enregistrée : ${error?.message ?? "raison inconnue"}` }, 500);
    if (mode === "noms") {
      const { error: itemsError } = await admin.from("prospect_search_items").insert(names.map((name, i) => ({ search_id: created.id, position: i + 1, name })));
      if (itemsError) {
        await admin.from("prospect_searches").update({ status: "echec", error: `Restaurants non enregistrés : ${itemsError.message}`, finished_at: new Date().toISOString() }).eq("id", created.id);
        return json({ error: `Demande non enregistrée : ${itemsError.message}` }, 500);
      }
    }
    background(work(admin, created.id, Date.now()));
    return json({ ok: true, id: created.id });
  } catch (e) {
    console.error("prospect-research:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

// ───────── Enchaînement des étapes ─────────

/** Traite une étape, puis lance la suivante par un nouvel appel (à défaut, ici même tant que le temps le permet). */
async function work(admin: SupabaseClient, id: string, startedAt: number): Promise<void> {
  const more = await runStep(admin, id);
  if (!more) return;
  let chained = false;
  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/prospect-research`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SERVICE_ROLE}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "step", id }),
    });
    chained = r.ok;
    if (!r.ok) console.warn(`prospect-research : étape suivante refusée (${r.status})`);
    await r.body?.cancel();
  } catch (e) {
    console.warn("prospect-research : étape suivante non lancée", e instanceof Error ? e.message : String(e));
  }
  if (chained) return;
  // Pas de relais : une étape de plus tient encore dans cet appel s'il vient de commencer ; sinon l'écran propose
  // « Reprendre ».
  if (Date.now() - startedAt < 120_000) return work(admin, id, startedAt);
  await admin.from("prospect_searches").update({ error: "La suite ne s'est pas lancée toute seule : clique sur « Reprendre »." }).eq("id", id);
}

/** Une étape de la demande. Rend vrai s'il reste du travail à enchaîner. */
async function runStep(admin: SupabaseClient, id: string): Promise<boolean> {
  const { data } = await admin.from("prospect_searches").select("id, market, city, mode, wanted, precision_note, status, requested_by, step_started_at").eq("id", id).maybeSingle();
  const search = data as SearchRow | null;
  if (!search || search.status === "terminee" || search.status === "echec") return false;

  if (search.status === "recherche") return await findCandidates(admin, search);

  const { data: rows } = await admin.from("prospect_search_items").select("id, search_id, position, name, hint, status, started_at").eq("search_id", id).order("position");
  const items = (rows ?? []) as ItemRow[];
  const stale = Date.now() - STALE_MS;
  // Un restaurant est déjà en cours de lecture : on ne lance rien en parallèle.
  if (items.some((i) => i.status === "en_cours" && i.started_at && new Date(i.started_at).getTime() > stale)) return false;
  const next = items.find((i) => i.status === "a_faire");
  if (!next) {
    if (!items.some((i) => i.status === "en_cours")) await admin.from("prospect_searches").update({ status: "terminee", finished_at: new Date().toISOString(), error: null }).eq("id", id);
    return false;
  }
  // Prise du restaurant : un seul appel l'obtient.
  const { data: claimed } = await admin.from("prospect_search_items").update({ status: "en_cours", started_at: new Date().toISOString() })
    .eq("id", next.id).eq("status", "a_faire").select("id");
  if (!claimed?.length) return false;
  await admin.from("prospect_searches").update({ error: null }).eq("id", id);   // marque aussi l'heure du dernier mouvement

  let outcome: Outcome;
  try { outcome = await researchOne(admin, search, next); }
  catch (e) {
    console.error(`prospect-research : ${next.name}`, e);
    outcome = { status: "echec", detail: failure(e) };
  }
  await admin.from("prospect_search_items").update({ ...outcome, finished_at: new Date().toISOString() }).eq("id", next.id);

  const left = items.some((i) => i.id !== next.id && i.status === "a_faire");
  if (!left) await admin.from("prospect_searches").update({ status: "terminee", finished_at: new Date().toISOString(), error: null }).eq("id", id);
  return left;
}

const failure = (e: unknown) => {
  const why = aiFailureReason(e);
  if (why === "erreur de lecture") return `Recherche interrompue : ${(e instanceof Error ? e.message : String(e)).slice(0, 200)}`;
  return `Recherche interrompue : ${why}.`;
};

async function existingFiches(admin: SupabaseClient): Promise<ExistingFiche[]> {
  const { data, error } = await admin.from("prospects").select("id, restaurant, city, website, email, market, status").limit(5000);
  if (error) throw new Error(`Lecture des fiches impossible : ${error.message}`);
  return (data ?? []) as ExistingFiche[];
}
const duplicateLine = (d: DuplicateHit) =>
  `Déjà une fiche : ${d.fiche.restaurant} (${PROSPECT_STATUS_LABEL[d.fiche.status as ProspectStatus] ?? d.fiche.status}), reconnue par ${d.on === "nom" ? "son nom" : d.on === "site" ? "son site" : "son e-mail"}.`;

// ───────── Étape « candidats » (demande par ville ou par pays) ─────────

async function findCandidates(admin: SupabaseClient, search: SearchRow): Promise<boolean> {
  // Prise de l'étape : une seule recherche de candidats à la fois pour cette demande.
  const stale = new Date(Date.now() - STALE_MS).toISOString();
  const { data: claimed } = await admin.from("prospect_searches").update({ step_started_at: new Date().toISOString() })
    .eq("id", search.id).eq("status", "recherche").or(`step_started_at.is.null,step_started_at.lt."${stale}"`).select("id");
  if (!claimed?.length) return false;
  const fail = async (error: string) => { await admin.from("prospect_searches").update({ status: "echec", error, finished_at: new Date().toISOString() }).eq("id", search.id); return false; };
  try {
    const existing = await existingFiches(admin);
    const exclude = existing.filter((f) => f.market === search.market).map((f) => f.restaurant).slice(0, 150);
    // Quelques candidats de réserve : certains auront déjà leur fiche.
    const prompt = candidatesPrompt(search.market, search.city, search.wanted + 3, exclude, search.precision_note);
    const res = await callAnthropicSearch({ model: MODELS.quality, ...prompt, max_uses: 10, max_tokens: 4000, fetch: { max_uses: 4, max_content_tokens: 8000 }, signal: AbortSignal.timeout(ITEM_TIMEOUT_MS) });
    let parsed: unknown;
    try { parsed = extractJson(res.text); } catch { return await fail("La recherche de candidats a rendu une réponse illisible. Relance-la avec « Reprendre »."); }
    const fresh = cleanCandidates(parsed).filter((c) => !findDuplicate({ restaurant: c.restaurant, city: c.city, website: c.website }, search.market, existing)).slice(0, search.wanted);
    if (!fresh.length) return await fail(`Aucun restaurant solide trouvé ${isWholeCountry(search.market, search.city) ? "dans le pays" : `à ${search.city}`} en dehors des fiches déjà préparées. Précise un quartier ou un type de lieu, ou donne des noms.`);
    const { error } = await admin.from("prospect_search_items").insert(fresh.map((c, i) => ({
      search_id: search.id, position: i + 1, name: c.restaurant,
      hint: [c.city ? `ville ${c.city}` : "", c.owner_name ? `patron ${c.owner_name}` : "", `« ${c.evidence.quote ?? "preuve"} » lu sur ${c.evidence.url}`].filter(Boolean).join(" ; ").slice(0, 600),
    })));
    if (error) return await fail(`Candidats non enregistrés : ${error.message}`);
    await admin.from("prospect_searches").update({ status: "en_cours", error: null }).eq("id", search.id);
    return true;
  } catch (e) {
    console.error("prospect-research : candidats", e);
    return await fail(`${failure(e)} Relance-la avec « Reprendre ».`);
  }
}

// ───────── Étape « un restaurant » ─────────

type Outcome = { status: "deposee" | "ecartee" | "echec"; detail: string; prospect_id?: string; research?: Research; pages?: string[] };

async function researchOne(admin: SupabaseClient, search: SearchRow, item: ItemRow): Promise<Outcome> {
  // 1. Déjà une fiche à ce nom : inutile de lire le web.
  const zoneCity = isWholeCountry(search.market, search.city) ? null : search.city;
  const before = findDuplicate({ restaurant: item.name, city: zoneCity }, search.market, await existingFiches(admin));
  if (before) return { status: "ecartee", detail: duplicateLine(before) };

  // 2. Lecture du web.
  const prompt = researchPrompt(item.name, search.market, search.city, item.hint);
  const res = await callAnthropicSearch({ model: MODELS.quality, ...prompt, max_uses: 8, max_tokens: 6000, fetch: { max_uses: 6, max_content_tokens: 12000 }, signal: AbortSignal.timeout(ITEM_TIMEOUT_MS) });
  const pages = res.sources.map((s) => s.url).slice(0, 80);
  let research: Research;
  try { research = cleanResearch(extractJson(res.text)); }
  catch { return { status: "echec", detail: res.stop_reason === "max_tokens" ? "Recherche interrompue : réponse trop longue, coupée avant la fin." : "Recherche interrompue : réponse illisible.", pages }; }

  // 3. Relecture de la page citée pour l'e-mail, puis la fiche.
  const withEmail = !!(research.email && research.email_url);
  const emailCheck = withEmail ? await emailOnPage(research.email!, research.email_url!) : null;
  const emailDomainOk = withEmail ? await mailDomainOk(research.email!) : null;
  const built = buildFiche(research, { market: search.market, mode: search.mode, zone: search.city, asked: item.name, today: new Date(), emailCheck, emailDomainOk });
  if (!built.ok) return { status: "ecartee", detail: built.reason, research, pages };

  // 4. Déjà une fiche, reconnue cette fois par le site ou l'e-mail relevés.
  const after = findDuplicate({ restaurant: built.row.restaurant, city: built.row.city, website: built.row.website, email: built.row.email }, search.market, await existingFiches(admin));
  if (after) return { status: "ecartee", detail: duplicateLine(after), research, pages };

  // 5. Dépôt « à valider ».
  const { data: created, error } = await admin.from("prospects").insert(built.row).select("id").single();
  if (error || !created) return { status: "echec", detail: `Fiche non enregistrée : ${error?.message ?? "raison inconnue"}`, research, pages };
  const { error: eventError } = await admin.from("prospect_events").insert({ prospect_id: created.id, kind: "preparee", detail: { recherche: search.id, pages: pages.length }, author_id: search.requested_by });
  if (eventError) console.warn("prospect-research : historique non noté", eventError.message);
  return { status: "deposee", detail: depositSummary(built.controls), prospect_id: created.id, research, pages };
}

/**
 * Le domaine de l'adresse a-t-il un serveur de mail (enregistrement MX) ? Faux : le mail reviendrait. Nul : la
 * question n'a pas pu être posée (panne ou recherche DNS indisponible), l'adresse est alors gardée telle quelle.
 */
async function mailDomainOk(email: string): Promise<boolean | null> {
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  try {
    const records = await Deno.resolveDns(domain, "MX", { signal: AbortSignal.timeout(5000) });
    // Un MX « . » (RFC 7505) dit explicitement que le domaine ne reçoit pas de courrier.
    return records.some((m) => m.exchange && m.exchange !== ".");
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return false;   // domaine sans MX, ou domaine disparu
    console.warn(`prospect-research : MX de ${domain} non lu`, e instanceof Error ? e.message : String(e));
    return null;
  }
}

/**
 * La page citée pour l'e-mail porte-t-elle bien cette adresse ? Lecture simple de la page (8 s, 1,5 Mo au plus,
 * trois redirections au plus, adresses publiques seulement). « absent » ne prouve pas que l'adresse est fausse :
 * beaucoup de sites la masquent ; la fiche le dit.
 */
async function emailOnPage(email: string, pageUrl: string): Promise<EmailCheck> {
  try {
    let target = safePublicUrl(pageUrl);
    let resp: Response | null = null;
    for (let hop = 0; target && hop < 4; hop++) {
      resp = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Mozilla/5.0 (compatible; page-check)", Accept: "text/html,*/*;q=0.5" } });
      if (resp.status < 300 || resp.status >= 400) break;
      const location = resp.headers.get("location");
      await resp.body?.cancel();
      target = location ? safePublicUrl(new URL(location, target).toString()) : null;
      resp = null;
    }
    if (!resp || !resp.ok || !resp.body) { await resp?.body?.cancel(); return "illisible"; }
    const reader = resp.body.getReader(), decoder = new TextDecoder();
    let html = "", size = 0;
    while (size < 1_500_000) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      html += decoder.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => undefined);
    const plainHtml = html.toLowerCase().replace(/&#0*64;|&#x0*40;|%40|&commat;/g, "@").replace(/&#0*46;|&#x0*2e;|&period;/g, ".");
    return plainHtml.includes(email.toLowerCase()) ? "lu" : "absent";
  } catch (e) {
    console.warn(`prospect-research : page ${hostOf(pageUrl)} non relue`, e instanceof Error ? e.message : String(e));
    return "illisible";
  }
}
