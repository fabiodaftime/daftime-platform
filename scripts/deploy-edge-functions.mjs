#!/usr/bin/env node
// Déploie les edge functions PLATFORM-ONLY via l'API Management Supabase (la CLI n'est pas requise).
//   node scripts/deploy-edge-functions.mjs --changed <base-sha>   → seulement celles touchées depuis <base-sha>
//   node scripts/deploy-edge-functions.mjs --changed <base-sha> a b → celles touchées depuis <base-sha>, plus a et b
//   node scripts/deploy-edge-functions.mjs standardize-data chat-standardize
//   node scripts/deploy-edge-functions.mjs --check       → contrôles seuls (toutes les fonctions), sans rien déployer
//   ajouter --dry pour lister (et compiler) sans déployer.
// Env : SUPABASE_ACCESS_TOKEN (PAT), SUPABASE_PROJECT_REF (défaut : projet partagé).
// La CI passe en <base-sha> le dernier commit DÉPLOYÉ AVEC SUCCÈS (et non le commit précédent) : une exécution annulée
// ou en échec ne fait donc jamais sauter une fonction, la suivante la reprend.
//
// Garde-fous (backend PARTAGÉ avec la prod Lovable) :
//  - liste blanche explicite ; `sync-gsheet-to-inputs` (seule fonction commune avec Lovable) exclue ;
//  - verify_jwt figé par fonction (= config en prod) → un déploiement ne change jamais l'auth ; supabase/config.toml porte
//    les mêmes réglages (vérifié ici) pour qu'un déploiement à la main avec la CLI Supabase ne les change pas non plus ;
//  - une modif de _shared redéploie les fonctions qui l'importent (dépendances suivies transitivement) ;
//  - AVANT tout envoi, chaque fonction à déployer est compilée et ses noms non déclarés cherchés : une seule en échec
//    et rien n'est déployé (scripts/check-edge-functions.mjs) ;
//  - chaque fonction déployée est appelée ensuite : un worker qui ne démarre pas fait échouer le job.
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { compileProblems, configProblems } from "./check-edge-functions.mjs";

const REF = process.env.SUPABASE_PROJECT_REF || "emsixhbnlvnhpfleecln";
const PAT = process.env.SUPABASE_ACCESS_TOKEN;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const FN_DIR = path.join(ROOT, "supabase", "functions");

// slug → verify_jwt (relevé en prod). Absent = jamais déployé par ce script.
const PLATFORM = {
  "generate-dashboard": true, "standardize-data": true, "chat-standardize": true,
  "extract-context": true, "extract-brand": true, "client-chat": true,
  "restyle-dashboard": true, "dashboard-chat": true, "map-sku-costs": true, "bank-rules": true, "shopify-sync": true,
  "pennylane-sync": true, "client-access": true, "shopify-install": false, "shopify-compliance": false, // appels Shopify / marchand sans compte Daftime : signature Shopify vérifiée dans le code
  "nango-connect-session": true, "nango-webhook": false, "flow-map": true,
  "client-invite-accept": false, // lien d'invitation client ouvert SANS session : jeton Daftime vérifié dans le code
  "lead-intake": false, // rendez-vous cal.com transmis par Make au suivi commercial : jeton d'intégration vérifié dans le code
  "hk-lead-intake": false, // rendez-vous cal.com Hong Kong transmis par Make au hub Hong Kong : jeton d'intégration vérifié dans le code (phase 72)
  "meta-ads-sync": true, // suivi des publicités Meta (équipe connectée, super admin pour le jeton) : phase 56
  "accounting-bank-sync": true, // banque via le logiciel comptable du client (Xero, QuickBooks, Zoho Books) par Nango
  "call-intake": false, // transcriptions de calls envoyées par Zapier (Plaud) : jeton personnel de l'équipe vérifié dans le code (phase 57)
  "calls": true, // actions de l'équipe sur les calls clients (phase 57)
  "prospect-intake": false, // formulaire public de la landing /restauration (prospect sans compte) : validation, limite d'envois et jeton par envoi dans le code
  "ebook-intake": false, // formulaire public des landings e-books (/ebook/…) : validation, champ piège et limite d'envois dans le code (phase 71)
  "ebook-sheet-sync": true, // synchro du Google Sheet des leads e-books avec le suivi commercial : équipe connectée, ou tâche pg_cron (clé publique + jeton x-sync-token vérifié dans le code) : phase 76
  "lead-calendar-sync": true, // rendez-vous de nos leads d'après l'agenda de Clément : équipe connectée, ou tâche pg_cron (clé publique + jeton x-sync-token vérifié dans le code) : phase 84
  "lead-morning-digest": true, // mail du matin à la personne qui suit les leads : tâche pg_cron seulement (clé publique + jeton x-digest-token vérifié dans le code) : phase 85
  "ads-weekly-report": true, // point pubs du samedi : tâche pg_cron seulement (clé publique + jeton x-report-token vérifié dans le code) : phase 88
  "prospect-trial": true, // « Préparer le dashboard test » depuis la fiche d'un prospect (équipe connectée) : phase 58
  "client-upload": false, // page publique /depot/<jeton> : dépôt de documents sans compte, jeton du lien vérifié dans le code (phase 59)
  "doc-reminders": false, // relances des documents manquants et e-mails de bienvenue, appelée par Make : jeton d'intégration vérifié dans le code (phases 59-60)
  "eats365-connect": true, "eats365-sync": true, // caisse Eats365 (Hong Kong), appli Daftime en client_credentials, ventes rangées dans src_pos_sales : phase 63
  "loyverse-connect": true, "loyverse-sync": true, // caisse Loyverse, jeton d'accès personnel du restaurant rangé dans Vault, reçus rangés dans src_pos_sales (pas de migration)
  "lean-connect": true, "lean-sync": true, // banques des Émirats en direct par Lean (open finance), équipe ou client du dossier : phase 64
  "lean-webhook": false, // avis de Lean (banque reliée, données prêtes) : signature lean-signature (HMAC-SHA512) vérifiée dans le code (phase 64)
  "airwallex-connect": true, "airwallex-sync": true, // compte Airwallex en direct (OAuth partenaire, lecture seule), jeton de renouvellement dans Vault, banque rangée dans src_bank_transactions (pas de migration)
  "finverse-connect": true, "finverse-sync": true, // banques de Hong Kong en direct par Finverse (open banking), jetons dans Vault, banque rangée dans src_bank_transactions (pas de migration)
  "finverse-callback": false, // retour du navigateur depuis Finverse Link (POST de formulaire, sans jeton) : renvoie seulement vers /connect/finverse/callback de la plateforme
  "vendus-connect": true, "vendus-sync": true, // caisse Vendus (Portugal), clé API du client dans Vault, SAF-T de chaque mois rangé dans src_pos_sales : phase 79
  "invoicexpress-connect": true, "invoicexpress-sync": true, // facturation InvoiceXpress (Portugal), même lecture SAF-T : phase 79
  "qonto-connect": true, "qonto-sync": true, // compte Qonto en direct, clé du client dans Vault, banque rangée dans src_bank_transactions : phase 79
  "enablebanking-connect": true, "enablebanking-sync": true, // banques du Portugal en direct par Enable Banking (open banking), accès dans Vault : phase 79
  "cloudbeds-connect": true, "cloudbeds-sync": true, // logiciel hôtelier Cloudbeds en direct (clé API livrée automatiquement, gardée dans Vault), journées rangées dans src_pms_days : phase 69
  "cloudbeds-callback": false, // retour du navigateur depuis Cloudbeds (code et state, sans session) : code échangé ici, puis renvoi vers /connect/cloudbeds/callback de la plateforme
  "foodics-connect": true, "foodics-sync": true, // caisse Foodics branchée en direct (hors Nango), jeton dans Supabase Vault : phase 62
  "mail-sequences": true, // séquences de mails Advisory par Brevo : équipe connectée, ou passage horaire pg_cron (clé publique + jeton x-mail-token vérifié dans le code) : phase 73
  "mail-unsubscribe": false, // page publique /desinscription (lecteur sans compte) : jeton du lien de désinscription vérifié dans le code (phase 73)
  "stripe-advisory-webhook": false, // paiements Stripe du compte Daftime Advisory : signature Stripe-Signature vérifiée dans le code (phase 60)
  "prospect-analysis": false, // page publique d'analyse d'un prospect, protégée par son jeton
  "prospect-research": true, // recherche de nouveaux restaurateurs depuis l'onglet Prospection (phase 96) : équipe connectée ; se relance elle-même d'une étape à l'autre avec la clé de service
};
// Retirées du dépôt le 7 déc. 2026 (chantier « ménage », audit de production C54) : chat-iterate, distill-feedback,
// template-recompute, ingest-records. Plus aucun écran ni scénario ne les appelait. Leur déploiement est resté en
// place en prod (on ne supprime jamais une fonction déployée sans l'accord de Fabio) : ce script ne les touche plus.
const FORBIDDEN = new Set(["sync-gsheet-to-inputs"]);

const args = process.argv.slice(2);
const dry = args.includes("--dry");
const ci = args.indexOf("--changed");

// Accord liste blanche ↔ supabase/config.toml ↔ dossiers de fonctions : vérifié à chaque appel.
const cfgIssues = configProblems(ROOT, PLATFORM, FORBIDDEN);
if (cfgIssues.length) {
  console.error(`REFUS : liste blanche et supabase/config.toml en désaccord :\n  - ${cfgIssues.join("\n  - ")}`);
  process.exit(1);
}
const compileOrExit = async (list) => {
  const fails = await compileProblems(ROOT, list);
  if (fails.length) {
    console.error(`REFUS : ${fails.length} fonction(s) cassée(s), rien n'est déployé :\n  - ${fails.map((f) => `${f.slug} : ${f.why}`).join("\n  - ")}`);
    process.exit(1);
  }
  console.log(`Compilation et noms déclarés : ${list.length} fonction(s) OK.`);
};
if (args.includes("--check")) {
  await compileOrExit(Object.keys(PLATFORM).filter((s) => existsSync(path.join(FN_DIR, s, "index.ts"))));
  process.exit(0);
}

const importsOf = (file) => {
  const src = readFileSync(file, "utf8");
  return [...src.matchAll(/from\s+["'](\.{1,2}\/[^"']+\.ts)["']/g)].map((m) => path.resolve(path.dirname(file), m[1]));
};
// Fichiers locaux dont dépend une fonction (index.ts + _shared, transitivement).
const depsOf = (slug) => {
  const seen = new Set(), stack = [path.join(FN_DIR, slug, "index.ts")];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f) || !existsSync(f)) continue;
    seen.add(f); stack.push(...importsOf(f));
  }
  return seen;
};

let slugs;
if (ci >= 0) {
  const base = args[ci + 1];
  let changed = [];
  try {
    changed = execSync(`git diff --name-only ${base} HEAD -- supabase/functions`, { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
  } catch {
    // Jamais silencieux : une base introuvable ferait sauter des fonctions sans que personne ne le voie.
    console.error(`Base ${base} introuvable dans l'historique : impossible de savoir quoi déployer. Relance avec la liste des fonctions (workflow_dispatch).`);
    process.exit(1);
  }
  const abs = new Set(changed.map((f) => path.resolve(ROOT, f)));
  const touched = Object.keys(PLATFORM).filter((s) => existsSync(path.join(FN_DIR, s, "index.ts")) && [...depsOf(s)].some((f) => abs.has(f)));
  // Noms donnés en plus de --changed (lancement manuel) : ajoutés aux fonctions touchées, jamais à leur place.
  const asked = args.filter((a, i) => !a.startsWith("--") && i !== ci + 1);
  slugs = [...new Set([...touched, ...asked])];
  console.log(`Fichiers modifiés : ${changed.length} → fonctions à déployer : ${slugs.join(", ") || "aucune"}`);
} else {
  slugs = args.filter((a) => !a.startsWith("--"));
}
for (const s of slugs) {
  if (FORBIDDEN.has(s)) { console.error(`REFUS : ${s} est partagée avec la prod Lovable.`); process.exit(1); }
  if (!(s in PLATFORM)) { console.error(`REFUS : ${s} n'est pas dans la liste blanche platform-only.`); process.exit(1); }
}
if (!slugs.length) process.exit(0);
await compileOrExit(slugs);
if (dry) { console.log("--dry : aucun déploiement."); process.exit(0); }
if (!PAT) { console.log("SUPABASE_ACCESS_TOKEN absent → déploiement ignoré."); process.exit(0); }

const api = (p, init = {}) => fetch(`https://api.supabase.com/v1/projects/${REF}${p}`, { ...init, headers: { Authorization: `Bearer ${PAT}`, ...(init.headers ?? {}) } });
const sharedFiles = readdirSync(path.join(FN_DIR, "_shared")).filter((f) => f.endsWith(".ts"));
// Clé anon : sert seulement à vérifier que le worker démarre. Si l'API ne rend pas la liste des clés (jeton sans
// ce droit, réponse d'erreur), on déploie quand même et le démarrage est marqué « non vérifié ».
const keysRes = await api("/api-keys");
const keys = await keysRes.json().catch(() => null);
const anon = Array.isArray(keys) ? keys.find((k) => k.name === "anon")?.api_key : undefined;
if (!anon) console.log(`Clé anon indisponible (/api-keys → ${keysRes.status}${keys?.message ? ` ${String(keys.message).slice(0, 120)}` : ""}) : démarrage des fonctions non vérifié.`);

let failed = 0;
for (const slug of slugs) {
  const fd = new FormData();
  fd.append("metadata", new Blob([JSON.stringify({ entrypoint_path: `supabase/functions/${slug}/index.ts`, name: slug, verify_jwt: PLATFORM[slug] })], { type: "application/json" }));
  const add = (rel) => fd.append("file", new Blob([readFileSync(path.join(ROOT, rel))], { type: "application/typescript" }), rel.replace(/\\/g, "/"));
  for (const f of readdirSync(path.join(FN_DIR, slug)).filter((f) => f.endsWith(".ts"))) add(`supabase/functions/${slug}/${f}`);
  for (const f of sharedFiles) add(`supabase/functions/_shared/${f}`);
  const r = await api(`/functions/deploy?slug=${slug}`, { method: "POST", body: fd });
  const body = await r.text();
  if (!r.ok) { console.error(`✗ ${slug} : déploiement ${r.status} ${body.slice(0, 300)}`); failed++; continue; }
  // Démarrage du worker : un 401/400 de NOTRE code = OK ; 5xx / BOOT_ERROR = code cassé.
  let boot = "non vérifié";
  if (anon) {
    const t = await fetch(`https://${REF}.supabase.co/functions/v1/${slug}`, { method: "POST", headers: { Authorization: `Bearer ${anon}`, apikey: anon, "Content-Type": "application/json" }, body: "{}" });
    const tb = await t.text();
    if (t.status >= 500 || /BOOT_ERROR|WORKER_ERROR/.test(tb)) { console.error(`✗ ${slug} : déployé mais ne démarre pas (${t.status} ${tb.slice(0, 200)})`); failed++; continue; }
    boot = `${t.status}`;
  }
  console.log(`✓ ${slug} déployé (démarrage : ${boot})`);
}
process.exit(failed ? 1 : 0);
