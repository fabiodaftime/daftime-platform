// Génère <cas>.texts.json : le texte de chaque pièce en tableau (CSV, Excel) tel que le moteur le reçoit.
// - CSV / texte : le fichier tel quel ;
// - Excel : workbookToText (même conversion que le navigateur et l'edge, SheetJS 0.18.5).
// Les PDF et images ne sont lus que par l'IA : leur lecture est figée dans <cas>.base.json.
//
//   node supabase/functions/_shared/__tests__/restaurantCases/capture-texts.mjs <cas> <dossier de la simulation>
//   ex. pavillon-demo /Users/fabvi/daftime-simulation-restaurant-hk
//       dar-zefira    /Users/fabvi/daftime-simulation-restaurant-ae/dossier-client
//
// Les dossiers réservés (corrigé, générateur, résultats attendus) ne sont jamais parcourus.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import XLSX from "xlsx";
import { isExcelName, workbookToText } from "../../xlsxText.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [caseName, simDir] = process.argv.slice(2);
if (!caseName || !simDir) { console.error("usage : capture-texts.mjs <cas> <dossier de la simulation>"); process.exit(1); }
const SKIP = /^(_fabio-seulement|_generateur|_attendus)$/;
const TEXT = /\.(csv|tsv|txt|md|json)$/i;

const index = new Map();
const walk = (dir) => {
  for (const e of readdirSync(dir)) {
    if (SKIP.test(e) || e.startsWith(".")) continue;
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) walk(p);
    else (index.get(e) ?? index.set(e, []).get(e)).push(p);
  }
};
walk(simDir);

const base = JSON.parse(readFileSync(path.join(HERE, `${caseName}.base.json`), "utf8"));
const out = {};
for (const [period, files] of Object.entries(base.months)) {
  out[period] = {};
  for (const f of files) {
    if (!TEXT.test(f.name) && !isExcelName(f.name)) continue;
    const hits = index.get(f.name) ?? [];
    // Une pièce du mois est rangée dans le dossier du mois ; à défaut (dossier permanent), le seul fichier de ce nom.
    const p = hits.find((h) => h.includes(`${path.sep}${period.slice(0, 7)}${path.sep}`)) ?? (hits.length === 1 ? hits[0] : null);
    if (!p) { console.error(`introuvable dans la simulation : ${period} ${f.name}`); process.exit(1); }
    const buf = readFileSync(p);
    out[period][f.name] = isExcelName(f.name) ? workbookToText(XLSX, new Uint8Array(buf)) : buf.toString("utf8");
  }
}
const dest = path.join(HERE, `${caseName}.texts.json`);
writeFileSync(dest, JSON.stringify(out, null, 1) + "\n");
console.log(`${dest} : ${Object.values(out).reduce((n, m) => n + Object.keys(m).length, 0)} pièces`);
