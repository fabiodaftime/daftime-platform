// Contrôles des edge functions AVANT tout déploiement (utilisé par scripts/deploy-edge-functions.mjs et par la CI).
//  1. compilation : chaque fonction est assemblée avec esbuild (index.ts + _shared), comme le fera Supabase ;
//  2. noms non déclarés : le code assemblé passe au contrôle de TypeScript ; une fonction appelée sans être importée
//     (« Cannot find name ») ferait tomber la fonction en prod. Seuls `Deno` et `EdgeRuntime` sont permis ;
//  3. accord avec supabase/config.toml : chaque fonction y porte le même réglage verify_jwt que la liste blanche, pour
//     qu'un déploiement fait à la main (CLI Supabase) ne coupe jamais une adresse publique.
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// Noms fournis par le runtime des edge functions Supabase (Deno, EdgeRuntime.waitUntil…), absents des déclarations standard.
const RUNTIME_GLOBALS = new Set(["Deno", "EdgeRuntime"]);

/** Fonctions présentes dans supabase/functions (dossiers avec un index.ts, hors _shared). */
export function functionDirs(root) {
  const dir = path.join(root, "supabase", "functions");
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_") && existsSync(path.join(dir, d.name, "index.ts")))
    .map((d) => d.name).sort();
}

/** Réglages `[functions.<slug>] verify_jwt = …` lus dans supabase/config.toml. */
export function configVerifyJwt(root) {
  const txt = readFileSync(path.join(root, "supabase", "config.toml"), "utf8");
  const out = {};
  let cur = null;
  for (const raw of txt.split("\n")) {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) continue;
    const sec = /^\[functions\.([A-Za-z0-9_-]+)\]$/.exec(line);
    if (sec) { cur = sec[1]; continue; }
    if (line.startsWith("[")) { cur = null; continue; }
    const kv = /^verify_jwt\s*=\s*(true|false)$/.exec(line);
    if (cur && kv) out[cur] = kv[1] === "true";
  }
  return out;
}

/** Écarts entre la liste blanche du script, config.toml et les dossiers de fonctions. */
export function configProblems(root, platform, forbidden) {
  const cfg = configVerifyJwt(root);
  const dirs = functionDirs(root);
  const problems = [];
  for (const [slug, jwt] of Object.entries(platform)) {
    if (!(slug in cfg)) problems.push(`${slug} : absente de supabase/config.toml (verify_jwt = ${jwt} attendu)`);
    else if (cfg[slug] !== jwt) problems.push(`${slug} : verify_jwt = ${cfg[slug]} dans config.toml, ${jwt} dans la liste blanche`);
  }
  for (const slug of dirs) {
    if (!(slug in platform) && !forbidden.has(slug)) problems.push(`${slug} : dossier présent mais absente de la liste blanche (ajoute-la avec son réglage verify_jwt)`);
    else if (!(slug in platform) && !(slug in cfg)) problems.push(`${slug} : absente de supabase/config.toml`);
  }
  return problems;
}

/**
 * Compile chaque fonction et cherche les noms non déclarés. Renvoie la liste des échecs ({ slug, why }) : vide = tout va.
 * Les outils (esbuild, typescript) viennent des dépendances du dépôt (`npm ci`).
 */
export async function compileProblems(root, slugs) {
  if (!slugs.length) return [];
  const { build } = await import("esbuild");
  const ts = (await import("typescript")).default;
  const tmp = mkdtempSync(path.join(os.tmpdir(), "edge-check-"));
  const fails = [], built = [];
  try {
    for (const slug of slugs) {
      const outfile = path.join(tmp, `${slug}.js`);
      try {
        await build({
          entryPoints: [path.join(root, "supabase", "functions", slug, "index.ts")],
          bundle: true, format: "esm", platform: "neutral", outfile, logLevel: "silent", write: true,
          external: ["https:*", "npm:*", "jsr:*", "node:*"],
        });
        // Portée de module forcée : deux fonctions vérifiées ensemble ne voient jamais les noms l'une de l'autre.
        appendFileSync(outfile, "\nexport {};\n");
        built.push({ slug, outfile });
      } catch (e) {
        const why = (e?.errors ?? []).slice(0, 5).map((x) => `${x.location ? `${path.relative(root, x.location.file)}:${x.location.line} ` : ""}${x.text}`).join(" ; ");
        fails.push({ slug, why: `ne compile pas — ${why || e?.message || e}` });
      }
    }
    if (built.length) {
      // `types: []` : aucune déclaration de Node (process, Buffer…) ne vient masquer un nom manquant.
      const program = ts.createProgram(built.map((b) => b.outfile), {
        allowJs: true, checkJs: true, noEmit: true, noResolve: true, skipLibCheck: true, types: [],
        target: ts.ScriptTarget.ES2022, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
      });
      for (const b of built) {
        const names = new Set();
        for (const d of program.getSemanticDiagnostics(program.getSourceFile(b.outfile))) {
          if (d.code !== 2304) continue; // « Cannot find name 'x' »
          const name = /'([^']+)'/.exec(ts.flattenDiagnosticMessageText(d.messageText, "\n"))?.[1];
          if (name && !RUNTIME_GLOBALS.has(name)) names.add(name);
        }
        if (names.size) fails.push({ slug: b.slug, why: `noms non déclarés : ${[...names].join(", ")}` });
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return fails;
}
