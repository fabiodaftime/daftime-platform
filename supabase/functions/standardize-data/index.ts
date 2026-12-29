// ② standardize-data — agrège fichiers du mois + contexte courant + type d'activité,
// et produit des DONNÉES STANDARDISÉES (source de vérité) pour un client/mois.
// Signale explicitement les pièces manquantes au lieu d'inventer.
//
// INCRÉMENTAL : l'edge runtime plafonne le CPU (~2 s) et la mémoire (256 Mo). Les fichiers sont donc
// lus/parsés PAR LOTS (budget par appel) et chaque extraction est mise en cache (std_file_extracts,
// par fichier × mois × version). Tant qu'il reste des fichiers, la réponse est { partial: true } et
// le front relance ; le dernier appel agrège, complète par l'IA et enregistre.
//
// Body: { client_id: uuid, period: "YYYY-MM-01", files_period?: "YYYY-MM-01" }
//   files_period (optionnel) : mois où sont déposés les fichiers, si différent du mois standardisé
//   (ex. exports janv.→août déposés sur août, standardisation de juillet).
//
// AIGUILLAGE SEULEMENT (audit de production P9b, C14) : ce fichier lit la demande et le dossier, puis passe la main
// à l'usage demandé. Un module par usage, dans ce dossier :
//   audit.ts      mode « audit »    : notes de l'Audit approfondi (seuil, revues de postes, explications, avis)
//   decide.ts     mode « decide »   : trancher un chiffre du mois (ou revenir au choix automatique)
//   ratios.ts     mode « ratios »   : ratios propres au dossier, rangés dans la fiche de contexte
//   classify.ts   mode « classify » : nature des pièces que ni le nom ni le contenu n'ont permis de classer (IA)
//   readMonth.ts  lire le mois (cache, parseurs, connecteurs, registre, qualification, IA par pièce, calcul, contrôles)
//   saveMonth.ts  enregistrer la lecture : nouvelle version du mois
//   simulate.ts   essai à blanc (dry_run) : rien n'est écrit, aucun appel IA
//   compare.ts    essai à blanc comparé à une version figée (cas de test réel)
//   consolidate.ts dossier « groupe » : le mois est la somme des mois de ses dossiers membres (aucune pièce, aucune IA)
// Communs : request.ts (demande, dossier, pièces du mois, profil), register.ts (registre : faits et banque),
// engine.ts (ENGINE_VERSION, budgets d'un passage). Le calcul du mois lui-même est dans _shared/monthCore.ts.
// Ajouter un usage : un module qui exporte `xxxMode(r, dossier, month?)`, puis une ligne d'aiguillage ci-dessous.

import { corsHeaders, json } from "../_shared/cors.ts";
import { forbidClient, requireStaff } from "../_shared/guard.ts";
import { NO_ACTIVITY, NO_CURRENCY } from "../_shared/clientProfile.ts";
import { loadDossier, loadMonthFiles, parseRequest } from "./request.ts";
import { auditMode } from "./audit.ts";
import { decideMode } from "./decide.ts";
import { ratiosMode } from "./ratios.ts";
import { classifyMode } from "./classify.ts";
import { readMonth } from "./readMonth.ts";
import { saveMonth } from "./saveMonth.ts";
import { dryRunOf, simulated } from "./simulate.ts";
import { compareToCase } from "./compare.ts";
import { consolidateMode } from "./consolidate.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  const tStart = Date.now();
  try {
    const guard = await requireStaff(req);
    if (!guard.ok) return json({ error: guard.error }, guard.status);

    const body = await req.json().catch(() => ({}));
    const r = parseRequest(guard, body, tStart);
    if (r instanceof Response) return r;
    const dry = dryRunOf(body); // essai à blanc : simulate.ts
    const forbidden = await forbidClient(guard, r.client_id); if (forbidden) return forbidden;

    const dossier = await loadDossier(r);
    if (!dossier) return json({ error: "client introuvable" }, 404);
    // L'audit ne lit aucune pièce : il passe avant leur chargement.
    if (body.mode === "audit") return await auditMode(r, dossier);

    const month = await loadMonthFiles(r, dossier);
    if (body.mode === "decide") return await decideMode(r, dossier, month);
    if (body.mode === "ratios") return await ratiosMode(r);
    if (body.mode === "classify") return await classifyMode(r, month);
    // Sans devise du dossier, rien n'est lu : les montants ne pourraient être ni convertis ni additionnés, et une lecture
    // faite quand même serait à refaire (donc à repayer) une fois la devise choisie. Le mois en base ne bouge pas.
    if (!month.reporting) return json({ error: NO_CURRENCY, code: "no_currency" }, 409);
    // Sans type d'activité (ou sans catalogue d'indicateurs), rien n'est lu (audit C20) : l'ancien chemin « générique »
    // laissait l'IA écrire seule tout le compte de résultat, sans calcul ni contrôle. Le mois en base ne bouge pas.
    if (!month.tpl) return json({ error: NO_ACTIVITY, code: "no_activity_type" }, 409);
    // Dossier « groupe » : son mois est la somme de ses dossiers membres, pas une lecture de pièces (consolidate.ts).
    // Lu à part, et sans faire échouer la lecture si la colonne n'existe pas encore (migration appliquée après le code).
    const { data: grp } = await r.admin.from("clients").select("is_group").eq("id", r.client_id).maybeSingle();
    if ((grp as { is_group?: boolean } | null)?.is_group) return await consolidateMode(r, dossier, { tpl: month.tpl, currency: month.reporting }, dry.on);

    const read = await readMonth(r, dossier, { ...month, tpl: month.tpl }, dry);
    if (read instanceof Response) return read; // passage partiel : le front relance
    if (dry.on && body.compare_version != null) return await compareToCase(r, read, dry);
    if (dry.on) return simulated(read, dry);
    return await saveMonth(r, dossier, read);
  } catch (e) {
    console.error("standardize-data:", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
