// ⑥ chat-standardize — applique des RÉPONSES / CORRECTIONS en langage naturel aux données d'un mois.
// Ex. « PayPal = pub Meta, Hanayaka = achats de stock », « solde du compte Error Company au 31/08 :
// 12 400 € », « le CA d'août = 334 526 », « pour le CA prends la colonne Net sales ».
//
// Avant : le modèle RÉÉCRIVAIT tout le jeu de données en JSON libre (fragile : une réponse en prose
// → « Aucun objet JSON », structure abîmée, dérivés faux). Désormais il ne renvoie qu'un PATCH
// structuré (outil) que le code applique et MÉMORISE :
//   - règles bancaires (contrepartie → catégorie) : valent pour TOUS les mois ;
//   - soldes bancaires de référence (onboarding) : reconstituent la trésorerie de tous les mois ;
//   - corrections de valeurs du mois (avec provenance).
// La standardisation est ensuite relancée (déterministe) par le front → dérivés toujours justes.
//
// L'IA PROPOSE, LE CONSEILLER CONFIRME (audit de production C19, _shared/chatProposal.ts) :
//  - appel avec un message : l'IA lit le message (et les pièces citées) et renvoie une PROPOSITION signée, rien n'est
//    enregistré ; chaque chiffre doit se retrouver dans le message du conseiller ou dans une pièce jointe lisible ;
//  - appel « apply » : le conseiller renvoie la proposition signée et les éléments qu'il garde ; ils sont enregistrés
//    signés (auteur) : chiffres du mois → month_decisions, règles et pub → fiche de contexte (versions), soldes et
//    tarifs → paramètres du dossier (versions : client_cost_params_versions).
//
// Body: { client_id, period, message, history?: {role, content}[] }
//    ou { client_id, period, mode: "apply", proposal: { items }, signature, keep: string[] }

import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { callAnthropicTool, MODELS, type AnthropicMessage } from "../_shared/anthropic.ts";
import { writeContext, type ContextOp } from "../_shared/contextWrite.ts";
import { engineValue, recordDecisions, rowOf } from "../_shared/decisions.ts";
import { readClientFiles, filesToContentBlocks } from "../_shared/readFiles.ts";
import { buildProposal, proposalText, sign, type ChatPatch, type ProposalItem } from "../_shared/chatProposal.ts";
import { getCatalog, inputLines } from "../_shared/templates.ts";

const CATEGORIES = ["ads", "stock", "internal", "loan", "payroll", "tools", "logistics", "tax", "vat", "bankfees", "other", "ignore"] as const;

const SYSTEM = `Tu traduis les réponses / corrections d'un conseiller financier en MODIFICATIONS STRUCTURÉES des données d'un client e-commerce, via l'outil. Tu ne réécris jamais les données toi-même : le moteur recalcule tout.

Trois types de modifications :
1) bank_rules — qualification d'une contrepartie bancaire (valable pour tous les mois). « match » = un fragment DISTINCTIF du libellé bancaire tel qu'il apparaît dans la liste (ex. « paypal », « hanayaka », « bp rives de paris », « zaoui »), en minuscules. Catégories :
   ads (publicité), stock (achats de marchandises / fournisseurs de stock / emballages), internal (virement entre ses propres comptes, apport, transfert vers une autre société du dirigeant), loan (remboursement d'emprunt — capital), payroll (salaires, rémunération du dirigeant, freelances récurrents), tools (logiciels/abonnements), logistics (transport, 3PL), tax (impôts), vat (TVA), bankfees (frais bancaires), other (autre charge d'exploitation), ignore (à exclure).
2) bank_anchors — solde CONNU d'UN compte NOMMÉ à une date (nom du compte tel qu'il apparaît dans les données, date ISO YYYY-MM-DD, solde en devise).
4) psp_rates — TARIF RÉEL d'un prestataire de paiement donné par le conseiller (contrat) : « Klarna 3,29 % + 0,35 € » → { psp: "Klarna", pct: 3.29, fixed: 0.35 }. Noms : Shopify Payments, Stripe, PayPal, Klarna, Scalapay, Alma, Oney, Floa, Adyen, Mollie, Checkout.com, SumUp, Viva.com, myPOS, PayPlug, Amazon Pay. Valable pour tous les mois ; jamais d'override de payment_fees dans ce cas.
5) ads_spend — (avec « attributed_revenue » si le conseiller donne la valeur attribuée / CV de la plateforme) DÉPENSE PUB PAR PLATEFORME d'un mois (Triple Whale, gestionnaire de pub) donnée par le conseiller : une entrée par plateforme { period, platform, amount, source } (ex. « juillet Triple Whale : Meta 44 019, TikTok 27 146 » → deux entrées). Jamais d'override de ads_total dans ce cas : le moteur somme les plateformes.
3) overrides — UNIQUEMENT si le conseiller donne un CHIFFRE explicite pour un poste, ou demande explicitement de prendre une autre source/colonne (tu reprends alors un montant écrit TEL QUEL dans le fichier fourni, provenance précise : un total que tu calculerais toi-même sera refusé). Chaque override porte le mois concerné dans « period » (YYYY-MM-01) : « juillet = 139 675 » → period du mois de juillet de l'année en cours ; sans mois précisé → le MOIS de la conversation.
   - TRÉSORERIE : une trésorerie TOTALE de fin de mois donnée par le conseiller (« trésorerie de juillet = … », ou un chiffre par mois en réponse à la question sur la trésorerie) → override cash_end de CE mois. En revanche le solde d'UN compte nommé → bank_anchors (ce n'est pas la trésorerie totale).
   JAMAIS d'override :
   - pour « confirmer » une valeur que le moteur calcule déjà (une valeur figée ne suivrait plus les fichiers) ;
   - pour une remarque ou une réclamation sans chiffre (« tu as les fichiers qui donnent le CA… » n'est PAS une correction : le moteur relit les fichiers) ;
   - pour un poste qu'une règle bancaire de ce même patch vient de qualifier.
   N'invente jamais un chiffre : chaque chiffre que tu proposes doit être écrit tel quel dans le message du conseiller ou dans un fichier joint, sinon il est refusé.

Réponse qui dit OÙ se trouve un chiffre sans le donner (« sur le relevé bancaire », « dans le compte de résultat ») : ne réponds pas seulement qu'il manque un chiffre. Regarde « PIÈCES DU MOIS » et les alertes, puis dis en clair : quelle pièce déposée correspond (son nom), si elle a été lue par un lecteur dédié ou par l'IA, si elle couvre bien le mois (une alerte le dit quand un tableau à mois ne porte pas ce mois), et quoi faire : « Relire » le mois si la pièce vient d'être déposée, déposer la pièce du mois si aucune ne le couvre, ou donner le montant ici. N'affirme rien sur le contenu d'une pièce qui ne t'est pas jointe.

Si une réponse est ambiguë, ne crée rien pour elle et explique-le dans « summary ». « summary » = une phrase en français, tutoiement, qui dit ce que tu as compris et ce que tu PROPOSES (rien n'est appliqué avant que le conseiller confirme ; pour une simple remarque, dis que le moteur relira les fichiers).`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);
    const { admin, user } = guard;

    const body = await req.json().catch(() => ({}));
    const client_id: string | undefined = body.client_id;
    const period: string | undefined = body.period;
    const message: string | undefined = body.message;
    const history: AnthropicMessage[] = Array.isArray(body.history) ? body.history : [];
    const applying = body.mode === "apply";
    if (!client_id || !period || (!message && !applying)) return json({ error: "client_id, period et message requis" }, 400);
    const forbidden = await forbidClient(guard, client_id); if (forbidden) return forbidden;
    const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

    // APPLIQUER ce que le conseiller a confirmé : la proposition doit être celle que le serveur a contrôlée et signée.
    if (applying) {
      const items = (Array.isArray(body.proposal?.items) ? body.proposal.items : []) as ProposalItem[];
      if (!items.length || typeof body.signature !== "string" || await sign(proposalText(client_id, period, items), secret) !== body.signature)
        return json({ error: "Proposition introuvable ou modifiée : renvoie ton message à l'assistant." }, 400);
      const keep = new Set((Array.isArray(body.keep) ? body.keep : []).map(String));
      const chosen = items.filter((x) => keep.has(x.key) && !x.refused);
      if (!chosen.length) return json({ ok: true, rerun: false, rerun_periods: [], summary: "Rien n'a été appliqué.", applied: { rules: 0, anchors: 0, overrides: 0 } });
      const of = (k: ProposalItem["kind"]): unknown[] => chosen.filter((x) => x.kind === k).map((x) => x.data);
      type P = Required<ChatPatch>;
      return json(await applyPatch(admin, user.id, client_id, period, {
        bank_rules: of("bank_rule") as P["bank_rules"], bank_anchors: of("anchor") as P["bank_anchors"], psp_rates: of("psp_rate") as P["psp_rates"],
        ads_spend: of("ads_spend") as P["ads_spend"], overrides: of("override") as P["overrides"],
      }));
    }

    const { data: client } = await admin
      .from("clients").select("id, cost_params, activity_types:activity_type_id(slug, config)").eq("id", client_id).maybeSingle();
    if (!client) return json({ error: "client introuvable" }, 404);
    const tpl = getCatalog((client as { activity_types?: { config?: unknown } }).activity_types?.config);
    const inputIds = tpl ? inputLines(tpl).map((l) => l.id) : [];

    const { data: ctx } = await admin.from("contexts").select("data").eq("client_id", client_id).eq("is_current", true).maybeSingle();
    const { data: sd } = await admin.from("standardized_data").select("data, missing_items").eq("client_id", client_id).eq("period", period).eq("is_current", true).maybeSingle();
    const { data: files } = await admin.from("files").select("id, client_id, original_name, storage_path, updated_at, detected, doc_role").eq("client_id", client_id).eq("period", period);

    // Données actuelles, compactes (id, libellé, valeur, provenance) — pas de ré-écriture demandée.
    const rows: string[] = [];
    for (const s of ((sd?.data as { sections?: { rows?: Record<string, unknown>[] }[] })?.sections ?? []))
      for (const r of s.rows ?? []) rows.push(`${r.id} | ${r.label} | ${r.value ?? "—"}${r.derived ? " (calculé)" : ""}${r.source ? ` | ${String(r.source).slice(0, 120)}` : ""}`);
    const meta = (sd?.data as { meta?: { bank_accounts?: string[] } })?.meta;
    const allFlags = (sd?.data as { flags?: { id?: string; severity: string; label: string }[] })?.flags ?? [];
    const flags = allFlags.filter((f) => f.severity !== "info").map((f) => `- ${f.label}`);
    // Pièces du mois : nom, nature reconnue au dépôt, lecteur dédié ou IA. Avec les notes de lecture du mois (pièces
    // classées, tableaux qui ne portent pas ce mois), l'IA peut dire où un chiffre est attendu et pourquoi il manque.
    type Piece = { original_name?: string | null; doc_role?: string | null; detected?: { label?: string; recognized?: boolean; from?: string; to?: string } | null };
    const pieces = ((files ?? []) as Piece[]).map((f) => `- ${f.original_name ?? "?"} | ${f.detected?.label ?? "nature inconnue"}${f.detected?.from ? ` | du ${f.detected.from} au ${f.detected.to ?? "?"}` : ""} | ${f.doc_role === "ignore" ? "ignorée" : f.detected?.recognized ? "lecteur dédié" : "lue par l'IA"}`);
    const readingNotes = allFlags.filter((f) => f.id === "_classif" || f.id === "_not_covering").map((f) => `- ${f.label.slice(0, 600)}`);

    // Fichiers : contenu joint uniquement pour ceux que le message cite (re-extraction à la demande).
    const msgL = message.toLowerCase();
    const cited = (files ?? []).filter((f: { original_name?: string | null }) => {
      const n = String(f.original_name ?? "").toLowerCase().replace(/\.[a-z0-9]+$/, "");
      return n && (msgL.includes(n) || n.split(/[\s_-]+/).filter((w) => w.length > 5).some((w) => msgL.includes(w)));
    }).slice(0, 3);
    const docs = cited.length ? await readClientFiles(admin, cited) : [];

    const TOOL = {
      name: "apply_changes",
      description: "Modifications structurées à appliquer (règles bancaires, soldes de référence, corrections de valeurs du mois).",
      input_schema: {
        type: "object",
        properties: {
          bank_rules: { type: "array", items: { type: "object", properties: {
            match: { type: "string", description: "fragment distinctif du libellé bancaire, en minuscules" },
            category: { type: "string", enum: [...CATEGORIES] },
            label: { type: "string", description: "ce que c'est, en clair (ex. « pub Meta via PayPal »)" },
          }, required: ["match", "category"], additionalProperties: false } },
          bank_anchors: { type: "array", items: { type: "object", properties: {
            account: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD" }, balance: { type: "number" },
          }, required: ["account", "date", "balance"], additionalProperties: false } },
          ads_spend: { type: "array", items: { type: "object", properties: {
            period: { type: "string", description: "mois concerné, YYYY-MM-01" }, platform: { type: "string", description: "Meta, TikTok, Snapchat, Google, Pinterest…" },
            amount: { type: "number" }, source: { type: "string", description: "ex. Triple Whale, Meta Ads Manager" },
            attributed_revenue: { type: "number", description: "valeur attribuée à la plateforme (colonne CV / Conversion value), si donnée" },
          }, required: ["period", "platform", "amount"], additionalProperties: false } },
          psp_rates: { type: "array", items: { type: "object", properties: {
            psp: { type: "string", description: "nom du prestataire (ex. Klarna)" }, pct: { type: "number", description: "pourcentage, ex. 3.29" },
            fixed: { type: "number", description: "part fixe par transaction en devise, ex. 0.35" },
          }, required: ["psp", "pct"], additionalProperties: false } },
          overrides: { type: "array", items: { type: "object", properties: {
            id: { type: "string", enum: inputIds.length ? inputIds : ["_none"] }, value: { type: "number" },
            period: { type: "string", description: "mois concerné, YYYY-MM-01 (défaut : le mois de la conversation)" },
            source: { type: "string", description: "d'où vient la valeur (réponse du conseiller, fichier + colonne…)" },
          }, required: ["id", "value", "source"], additionalProperties: false } },
          summary: { type: "string" },
        },
        required: ["summary"],
        additionalProperties: false,
      },
    };
    const content: unknown[] = [
      { type: "text", text:
        `MOIS DE LA CONVERSATION : ${period.slice(0, 7)} (année par défaut pour « juillet », « août »… : ${period.slice(0, 4)})\n\nDONNÉES ACTUELLES (id | libellé | valeur | provenance) :\n${rows.join("\n") || "(aucune)"}\n\n` +
        `COMPTES BANCAIRES DÉTECTÉS : ${(meta?.bank_accounts ?? []).join(" ; ") || "(inconnus)"}\n\n` +
        `ALERTES / QUESTIONS EN COURS :\n${[...flags, ...((sd?.missing_items as string[] | null) ?? []).map((m) => `- ${m}`)].join("\n") || "(aucune)"}\n\n` +
        `PIÈCES DU MOIS (nom | nature | période couverte | lecture) :\n${pieces.slice(0, 60).join("\n") || "(aucune)"}\n${readingNotes.length ? `Notes de lecture :\n${readingNotes.join("\n")}\n` : ""}\n` +
        `RÈGLES BANCAIRES DÉJÀ CONNUES : ${JSON.stringify((ctx?.data as { bank_rules?: unknown })?.bank_rules ?? [])}` },
      ...filesToContentBlocks(docs),
      { type: "text", text: `RÉPONSES / INSTRUCTION DU CONSEILLER :\n${message}` },
    ];
    const { input, usage } = await callAnthropicTool<{
      bank_rules?: { match: string; category: string; label?: string }[];
      bank_anchors?: { account: string; date: string; balance: number }[];
      psp_rates?: { psp: string; pct: number; fixed?: number }[];
      ads_spend?: { period: string; platform: string; amount: number; source?: string; attributed_revenue?: number }[];
      overrides?: { id: string; value: number; source: string; period?: string }[];
      summary?: string;
    }>({ model: MODELS.quality, system: SYSTEM, messages: [...history, { role: "user", content } as AnthropicMessage], tool: TOOL, max_tokens: 2000, signal: AbortSignal.timeout(120_000) });
    if (!input) return json({ error: "Réponse du modèle inexploitable — reformule ta réponse." }, 502);

    const rules = (input.bank_rules ?? []).filter((r) => r.match?.trim() && (CATEGORIES as readonly string[]).includes(r.category))
      .map((r) => ({ match: r.match.trim().toLowerCase(), category: r.category, ...(r.label ? { label: r.label } : {}) }));
    const anchors = (input.bank_anchors ?? []).filter((a) => a.account?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && isFinite(a.balance));
    // Chaque correction vise un mois (défaut : celui de la conversation). Garde-fou ciblé : une
    // « trésorerie » égale au solde d'un compte posé dans ce même patch est un solde de COMPTE recopié,
    // pas la trésorerie totale → ignorée (le solde de référence suffit).
    const anchorBalances = new Set(anchors.map((a) => Math.round(a.balance * 100)));
    const overrides = (input.overrides ?? [])
      .map((o) => ({ ...o, period: /^\d{4}-\d{2}-01$/.test(o.period ?? "") ? o.period! : period }))
      .filter((o) => inputIds.includes(o.id) && typeof o.value === "number" && isFinite(o.value)
        && !(["cash_end", "cash_start"].includes(o.id) && anchorBalances.has(Math.round(o.value * 100))));
    const pspRates = (input.psp_rates ?? []).filter((r) => r.psp?.trim() && typeof r.pct === "number" && r.pct >= 0 && r.pct < 20 && (r.fixed == null || (r.fixed >= 0 && r.fixed < 5)));
    const adsSpend = (input.ads_spend ?? []).filter((a) => /^\d{4}-\d{2}-01$/.test(a.period) && a.platform?.trim() && typeof a.amount === "number" && isFinite(a.amount) && a.amount >= 0);
    // Diagnostic : renvoie le patch compris SANS l'enregistrer.
    if (body.dry_run) return json({ ok: true, dry_run: true, summary: input.summary ?? "", rules, anchors, psp_rates: pspRates, ads_spend: adsSpend, overrides, usage });

    // PROPOSITION : chaque chiffre doit se retrouver dans ce que le conseiller a écrit (ce message et les précédents)
    // ou dans une pièce jointe lisible. Rien n'est enregistré avant sa confirmation.
    const said = [...history.filter((h) => h.role === "user").map((h) => (typeof h.content === "string" ? h.content : "")), message!].join("\n");
    const labelOf = (lid: string) => (tpl ? inputLines(tpl).find((l) => l.id === lid)?.label : null) ?? lid;
    const items = buildProposal({ bank_rules: rules, bank_anchors: anchors, psp_rates: pspRates, ads_spend: adsSpend, overrides } as ChatPatch, said,
      docs.map((d) => ({ name: d.name, text: d.kind === "text" ? d.content : null })), labelOf);
    const signature = items.length ? await sign(proposalText(client_id, period, items), secret) : null;
    const refused = items.filter((x) => x.refused).length;
    return json({ ok: true, proposal: { items }, signature, usage,
      summary: `${input.summary ?? ""}${items.length ? ` ${items.length - refused ? `Vérifie ${items.length - refused > 1 ? "les propositions" : "la proposition"} et confirme ce que tu gardes : rien n'est enregistré avant.` : ""}${refused ? ` ${refused} proposition${refused > 1 ? "s" : ""} écartée${refused > 1 ? "s" : ""} : chiffre introuvable dans ton message ou dans les pièces.` : ""}` : ""}`.trim() });
  } catch (e) {
    console.error("chat-standardize:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});

// Enregistre ce que le conseiller a confirmé, signé : règles et dépenses pub → fiche de contexte (une version, clé par
// clé : contextWrite.ts) ; chiffres du mois → une décision par chiffre (month_decisions) ; soldes et tarifs → paramètres
// du dossier, versionnés (assistant_apply_cost_params → client_cost_params_versions).
// deno-lint-ignore no-explicit-any
async function applyPatch(admin: any, userId: string, client_id: string, period: string, patch: Required<ChatPatch>) {
  const { bank_rules: rules, bank_anchors: anchors, psp_rates: pspRates, ads_spend: adsSpend, overrides } = patch;
  const { data: prof } = await admin.from("profiles").select("full_name, email").eq("id", userId).maybeSingle();
  const author = String((prof as { full_name?: string | null } | null)?.full_name || ((prof as { email?: string | null } | null)?.email ?? "").split("@")[0] || "").slice(0, 80) || null;
  if (rules.length || adsSpend.length) {
    type Rule = { match: string; category: string; label?: string; source?: string; amount?: number };
    type Ads = { platforms: Record<string, number>; source: string; cv?: Record<string, number> };
    await writeContext(admin, client_id, (fresh) => {
      const ops: ContextOp[] = [];
      if (adsSpend.length) {
        // Dépense publicitaire : un mois à la fois, ajoutée à ce que la fiche contient déjà pour ce mois.
        const cur = { ...((fresh.ads_spend as Record<string, Ads> | undefined) ?? {}) };
        for (const a of adsSpend) {
          const e = cur[a.period] ?? { platforms: {}, source: a.source?.trim() || "dépense des plateformes" };
          const cv = typeof a.attributed_revenue === "number" && a.attributed_revenue > 0 ? { ...(e.cv ?? {}), [a.platform.trim()]: a.attributed_revenue } : e.cv;
          cur[a.period] = { platforms: { ...e.platforms, [a.platform.trim()]: a.amount }, source: a.source?.trim() || e.source, ...(cv ? { cv } : {}) };
        }
        for (const p of new Set(adsSpend.map((a) => a.period))) ops.push({ path: ["ads_spend", p], value: cur[p] });
      }
      if (rules.length) {
        // Décision du conseiller → règle « staff » (prime sur une règle IA) ; la proposition IA couverte disparaît.
        // Clé = libellé + montant éventuel : une règle « au montant » n'est pas écrasée par la règle générale.
        const byMatch = new Map(((fresh.bank_rules as Rule[] | undefined) ?? []).map((r) => [`${r.match.toLowerCase()}|${r.amount ?? ""}`, r]));
        for (const r of rules) byMatch.set(`${r.match}|`, { ...r, source: "staff" });
        ops.push({ path: ["bank_rules"], value: [...byMatch.values()] });
        const props = fresh.bank_rule_proposals as { match: string }[] | undefined;
        if (props?.length) ops.push({ path: ["bank_rule_proposals"], value: props.filter((p) => !rules.some((r) => p.match.includes(r.match) || r.match.includes(p.match))) });
      }
      return ops;
    }, { createdBy: userId });
  }
  if (overrides.length) {
    // Une décision par chiffre, signée, avec la valeur que le moteur retenait seul pour ce mois à cet instant : si une
    // nouvelle pièce la change, le chiffre revient « à vérifier » (decisions.ts). Origine « assistant ».
    const months = new Map<string, unknown>();
    for (const o of overrides) if (!months.has(o.period)) months.set(o.period,
      (await admin.from("standardized_data").select("data").eq("client_id", client_id).eq("period", o.period).eq("is_current", true).maybeSingle()).data?.data ?? null);
    await recordDecisions(admin, client_id, overrides.map((o) => ({ period: o.period, scope: "value" as const, target: o.id, kind: "trancher" as const,
      value: o.value, seen_value: engineValue(rowOf(months.get(o.period), o.id)), note: `confirmé depuis l'assistant : ${String(o.source ?? "chiffre du conseiller")}`.slice(0, 240),
      author_id: userId, author_name: author, origin: "assistant" as const })));
  }
  if (anchors.length || pspRates.length) {
    const m = new Map(anchors.map((a) => [`${a.account.trim()}|${a.date}`, { account: a.account.trim(), date: a.date, balance: a.balance }]));
    const { error } = await admin.rpc("assistant_apply_cost_params", { _client_id: client_id, _anchors: [...m.values()],
      _psp_rates: Object.fromEntries(pspRates.map((r) => [r.psp.trim(), { pct: r.pct, ...(r.fixed != null ? { fixed: r.fixed } : {}) }])),
      _author_id: userId, _author_name: author });
    if (error) throw new Error(`paramètres du dossier : ${error.message}`);
  }

  // Mois à re-standardiser : celui de la conversation (règles / soldes valent pour tous les mois, dont
  // celui-ci) + chaque mois visé par une correction (ex. trésorerie de juillet donnée depuis août ;
  // le mois suivant aussi, sa trésorerie de début en dépend).
  const next = (p: string) => { const [y, mo] = p.slice(0, 7).split("-").map(Number); const d = new Date(Date.UTC(y, mo, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`; };
  const touched = new Set<string>();
  if (rules.length || anchors.length || pspRates.length) touched.add(period);
  for (const a of adsSpend) touched.add(a.period);
  for (const o of overrides) { touched.add(o.period); if (o.id === "cash_end") touched.add(next(o.period)); }
  const n = rules.length + anchors.length + pspRates.length + adsSpend.length + overrides.length;
  return { ok: true, rerun: touched.size > 0, rerun_periods: [...touched].sort(),
    summary: `${n} modification${n > 1 ? "s" : ""} enregistrée${n > 1 ? "s" : ""} à ton nom.`,
    applied: { rules: rules.length, anchors: anchors.length, overrides: overrides.length } };
}
