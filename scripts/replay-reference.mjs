#!/usr/bin/env node
// Rejoue les cas de test réels (scripts/reference-cases.json) : chaque mois figé est relu par le moteur en prod SANS
// rien enregistrer (dry_run), puis comparé chiffre par chiffre à sa version de référence.
//   DAFTIME_ACCESS_TOKEN=<jeton de session d'un compte équipe> node scripts/replay-reference.mjs
//   node scripts/replay-reference.mjs 2026-07     → seulement les cas dont le mois ou le libellé contient ce texte
// Env : DAFTIME_ACCESS_TOKEN (obligatoire), SUPABASE_PROJECT_REF (défaut : projet partagé).
// Sortie : une ligne par cas, puis le détail des écarts. Code de sortie 1 s'il y a un écart ou une erreur.
// Le jeton n'est jamais affiché. Rien n'est écrit (essai à blanc, audit C22) : ni version, ni faits du mois, ni registre
// bancaire, ni cache des lectures, ni fiche de contexte, et aucun appel IA. Une pièce pas encore lue par le moteur
// n'est pas relue : elle est listée sous « pas encore lue » (lancer d'abord une vraie lecture du mois).
// Si des pièces sont « pas encore lues », le rejeu ne prouve rien : les lectures gardées sont périmées (leur empreinte
// dépend de la version du moteur et des taux de change du mois). Les chiffres « disparus » viennent alors des pièces
// non relues, pas du moteur. Vu le 30 déc. 2026 : il a fallu une vraie lecture des deux mois, puis leur validation.
import { readFileSync } from "node:fs";
import path from "node:path";

const REF = process.env.SUPABASE_PROJECT_REF || "emsixhbnlvnhpfleecln";
const TOKEN = process.env.DAFTIME_ACCESS_TOKEN;
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
if (!TOKEN) { console.error("DAFTIME_ACCESS_TOKEN manquant : jeton de session d'un compte équipe."); process.exit(2); }

const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const { cases } = JSON.parse(readFileSync(path.join(ROOT, "scripts", "reference-cases.json"), "utf8"));
const picked = cases.filter((c) => !only.length || only.some((o) => c.period.includes(o) || c.label.toLowerCase().includes(o.toLowerCase())));
const fmt = (v) => (typeof v === "number" ? v.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) : v == null ? "vide" : String(v));

let failed = false;
for (const c of picked) {
  let out;
  try {
    // La lecture avance par lots de fichiers : tant que la réponse est « partial », on rappelle.
    for (let step = 0; step < 30; step++) {
      const res = await fetch(`https://${REF}.supabase.co/functions/v1/standardize-data`, {
        method: "POST",
        headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: c.client_id, period: c.period, files_period: c.files_period ?? c.period, dry_run: true, compare_version: c.version, ignore: c.ignore ?? [] }),
      });
      out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `réponse ${res.status}`);
      if (!out.partial) break;
    }
    if (!out.compare) throw new Error(out.partial ? "lecture inachevée après 30 appels" : out.error || "réponse sans comparaison");
  } catch (e) {
    failed = true;
    console.log(`✗ ${c.label} (v${c.version}) : ${e.message}`);
    continue;
  }
  const d = out.compare;
  console.log(`${d.identical ? "✓" : "✗"} ${c.label} (v${c.version}, moteur ${d.engine_ref ?? "?"} → ${d.engine_now}) : ${d.summary}`);
  if (out.dry_run_not_read?.length) console.log(`    NON CONCLUANT : ${out.dry_run_not_read.length} pièce(s) pas encore lue(s), les écarts ci-dessous ne disent rien du moteur. Lance une vraie lecture du mois.`);
  for (const x of out.dry_run_not_read ?? []) console.log(`    pas encore lue  ${x.name}`);
  if (out.dry_run_unqualified_debits) console.log(`    débits non qualifiés (pas d'IA dans un essai) : ${out.dry_run_unqualified_debits}`);
  if (c.ignore?.length) console.log(`    écart connu, non comparé : ${c.ignore.join(", ")}${c.ignore_reason ? ` (${c.ignore_reason})` : ""}`);
  if (d.identical) continue;
  failed = true;
  for (const x of d.changed) console.log(`    modifié   ${x.label} : ${fmt(x.before)} → ${fmt(x.after)}`);
  for (const x of d.removed) console.log(`    disparu   ${x.label} : ${fmt(x.before)}`);
  for (const x of d.added) console.log(`    nouveau   ${x.label} : ${fmt(x.after)}`);
  for (const x of d.proof) console.log(`    preuve    ${x.label} : ${x.before} → ${x.after}`);
  for (const x of d.controls) console.log(`    contrôle  ${x.label} : ${x.before} → ${x.after}`);
}
if (!picked.length) { console.error("Aucun cas ne correspond."); process.exit(2); }
process.exit(failed ? 1 : 0);
