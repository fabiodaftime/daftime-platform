// Orchestration front de la standardisation.
// - Les Excel sont convertis ICI (navigateur, CPU illimité) en CSV normalisé, déposé à côté du fichier :
//   l'edge runtime n'a que ~2 s de CPU et un gros Excel en consomme à lui seul ~1 s.
// - Le serveur traite les fichiers PAR LOTS : on relance tant qu'il répond { partial: true }.
import { supabase } from '@/integrations/supabase/client';
import { invokeFn } from '@/lib/genericApi';
import { derivedCsvPath, isExcelName, workbookToText } from '../../supabase/functions/_shared/xlsxText';
import { detectSource, keepKind, withKind, type DetectedSource } from '../../supabase/functions/_shared/detectSource';
import { guessKind, isDocKind, type DocKind } from '../../supabase/functions/_shared/docKinds';
import { decodeXml } from '../../supabase/functions/_shared/saftPt';
import { filenameRange } from '../../supabase/functions/_shared/parsers';

const BUCKET = 'client-files';
type FileRow = { id: string; original_name: string | null; storage_path: string | null; updated_at: string | null; detected?: DetectedSource | null };

export async function prepareExcelFiles(files: FileRow[]): Promise<number> {
  let n = 0;
  for (const f of files.filter((x) => isExcelName(x.original_name) && x.storage_path)) {
    const dp = derivedCsvPath(f);
    if (!dp) continue;
    const folder = dp.slice(0, dp.lastIndexOf('/')), base = dp.slice(dp.lastIndexOf('/') + 1);
    const { data: existing } = await supabase.storage.from(BUCKET).list(folder, { search: base, limit: 1 });
    if (existing?.some((o) => o.name === base)) continue;
    const { data: blob, error } = await supabase.storage.from(BUCKET).download(f.storage_path!);
    if (error || !blob) throw new Error(`Téléchargement impossible : ${f.original_name}`);
    const text = workbookToText(await import('xlsx'), new Uint8Array(await blob.arrayBuffer()));
    const up = await supabase.storage.from(BUCKET).upload(dp, new Blob([text], { type: 'text/csv' }), { upsert: true, contentType: 'text/csv' });
    if (up.error) throw up.error;
    n++;
  }
  return n;
}

// Reconnaissance au DÉPÔT (navigateur) : source, famille, période couverte → files.detected.
// Un Excel est converti au passage (CSV préparé) : la standardisation n'aura plus à le faire.
// Ordre imposé : écrire `detected` AVANT de lire updated_at (le trigger le modifie) puis déposer le CSV.
const TEXTUAL = /\.(csv|tsv|txt|json)$/i;
const XML = /\.xml$/i; // SAF-T portugais : encodage déclaré dans le fichier (souvent Windows-1252)
export async function analyzeFile(blob: Blob, row: { id: string; original_name: string | null; storage_path: string | null; detected?: DetectedSource | null }, activity?: string): Promise<DetectedSource> {
  const name = row.original_name ?? '';
  let text = '';
  if (isExcelName(name)) text = workbookToText(await import('xlsx'), new Uint8Array(await blob.arrayBuffer()));
  else if (TEXTUAL.test(name) && blob.size < 30_000_000) text = await blob.text();
  else if (XML.test(name) && blob.size < 60_000_000) text = decodeXml(new Uint8Array(await blob.arrayBuffer()));
  // Une nature déjà décidée à la main ou par l'IA n'est jamais écrasée par une nouvelle détection.
  const det = keepKind(detectSource(name, text, activity || undefined), row.detected);
  if (!text && !det.kind) det.label = /\.pdf$/i.test(name) ? 'PDF → lu par l\'IA' : /\.(png|jpe?g|webp|gif)$/i.test(name) ? 'Image → lue par l\'IA' : det.label;
  await supabase.from('files' as any).update({ detected: det } as any).eq('id', row.id);
  if (isExcelName(name) && text) {
    const { data: fresh } = await supabase.from('files' as any).select('id, storage_path, updated_at').eq('id', row.id).maybeSingle();
    const dp = fresh ? derivedCsvPath(fresh as any) : null;
    if (dp) await supabase.storage.from(BUCKET).upload(dp, new Blob([text], { type: 'text/csv' }), { upsert: true, contentType: 'text/csv' });
  }
  return det;
}

// Rattrapage : fichiers déjà déposés sans reconnaissance (téléchargés puis analysés).
export async function analyzeStoredFiles(rows: FileRow[], onProgress?: (done: number, total: number) => void, activity?: string): Promise<number> {
  let n = 0;
  for (const r of rows.filter((x) => x.storage_path)) {
    const { data: blob } = await supabase.storage.from(BUCKET).download(r.storage_path!);
    if (blob) { await analyzeFile(blob, r, activity); n++; }
    onProgress?.(n, rows.length);
  }
  return n;
}

// ── CLASSEMENT PRÉALABLE (bouton « Classer les fichiers ») ─────────────────────────────────────
// Donne à chaque fichier sa NATURE (rapport de caisse, inventaire, paie…) avant toute lecture de chiffres :
//  1) par le nom, sans rien télécharger ; 2) par le contenu, pour les CSV et Excel au nom neutre ;
//  3) par l'IA, pour ce qui reste (PDF, images). Un classement fait à la main n'est jamais modifié.
export type ClassifySummary = { total: number; byRule: number; byAi: number; unknown: number };
const UNRECOGNIZED: DetectedSource = { recognized: false, family: 'other', label: 'Non reconnu → lu par l\'IA' };

export async function classifyFiles(
  clientId: string, period: string, rows: FileRow[], activity: string | undefined,
  onProgress?: (step: string) => void,
): Promise<ClassifySummary> {
  const todo = rows.filter((f) => f.storage_path && f.detected?.kind_by !== 'manuel' && f.detected?.kind_by !== 'ia');
  const forAi: FileRow[] = [];
  let i = 0;
  for (const f of todo) {
    onProgress?.(`Classement des fichiers (${++i}/${todo.length})…`);
    const name = f.original_name ?? '';
    // Un SAF-T portugais reconnu à son contenu le reste, quel que soit son nom (« Facturas_marco.xml »…).
    const byName = f.detected?.parser === 'saft_pt' ? null : guessKind(name);
    if (byName && f.detected) {
      if (f.detected.kind !== byName.kind || f.detected.kind_by !== byName.by)
        await supabase.from('files' as any).update({ detected: withKind(f.detected, byName.kind, byName.by) } as any).eq('id', f.id);
      continue;
    }
    // Pas encore reconnu, ou nom neutre : le contenu est lu dans le navigateur quand c'est du texte ou de l'Excel.
    if (!f.detected || isExcelName(name) || TEXTUAL.test(name) || XML.test(name)) {
      const { data: blob } = await supabase.storage.from(BUCKET).download(f.storage_path!);
      const det = blob ? await analyzeFile(blob, f, activity) : null;
      if (det?.kind) continue;
    }
    forAi.push(f);
  }
  let byAi = 0;
  if (forAi.length) {
    // Le classement a pu changer la date de mise à jour des Excel : leur CSV préparé est refait avant l'appel.
    const { data: fresh } = await supabase.from('files' as any).select('id, original_name, storage_path, updated_at').in('id', forAi.map((f) => f.id));
    await prepareExcelFiles(((fresh as any[]) ?? []) as FileRow[]);
    let left = forAi.map((f) => f.id);
    for (let pass = 0; pass < 12 && left.length; pass++) {
      onProgress?.(`Classement par l'IA (${forAi.length - left.length}/${forAi.length})…`);
      const batch = left.slice(0, 8);
      const res = await invokeFn<any>('standardize-data', { client_id: clientId, period, files_period: period, mode: 'classify', file_ids: batch });
      byAi += ((res?.classified ?? []) as unknown[]).length;
      left = left.slice(batch.length);
    }
  }
  const { data: after } = await supabase.from('files' as any).select('id, detected').in('id', todo.map((f) => f.id));
  const kinds = (((after as any[]) ?? []) as { detected?: DetectedSource | null }[]).map((r) => r.detected);
  const classed = kinds.filter((d) => isDocKind(d?.kind)).length;
  return { total: todo.length, byRule: classed - byAi, byAi, unknown: todo.length - classed };
}

/** Nature imposée par le conseiller (ou retirée : on revient alors à ce que dit le nom du fichier). */
export async function setFileKind(row: { id: string; original_name: string | null; detected?: DetectedSource | null }, kind: DocKind | null): Promise<void> {
  const base = row.detected ?? UNRECOGNIZED;
  let det: DetectedSource;
  if (kind) det = withKind(base, kind, 'manuel');
  else {
    const { kind: _k, kind_by: _b, kind_note: _n, ...rest } = base;
    const g = guessKind(row.original_name ?? '');
    det = g ? withKind(rest, g.kind, g.by) : { ...rest, ...(rest.recognized ? {} : { family: 'other' as const, label: UNRECOGNIZED.label }) };
  }
  const { error } = await supabase.from('files' as any).update({ detected: det } as any).eq('id', row.id);
  if (error) throw error;
}

export type StdProgress = { done: number; total: number; step: string };

export async function runStandardize(
  clientId: string, period: string,
  opts: { filesPeriod?: string; onProgress?: (p: StdProgress) => void; refresh?: boolean } = {},
): Promise<{ demoted?: boolean; warning?: string }> {
  const filesPeriod = opts.filesPeriod ?? period;
  const { data: rows } = await supabase.from('files' as any).select('id, original_name, storage_path, updated_at').eq('client_id', clientId).eq('period', filesPeriod);
  const files = ((rows as any[]) ?? []) as FileRow[];
  if (files.some((f) => isExcelName(f.original_name))) {
    opts.onProgress?.({ done: 0, total: files.length, step: 'Préparation des fichiers Excel' });
    await prepareExcelFiles(files);
  }
  const prepared = new Set<string>();
  // refresh : fait relire les fichiers par l'IA au lieu de reprendre sa lecture précédente (même fichier → même lecture).
  // La relecture peut prendre plusieurs passages : le serveur renvoie l'heure de son début (refresh_since), repassée
  // aux passages suivants pour garder les lectures déjà refaites.
  let refreshSince: string | null = null;
  for (let i = 0; i < 60; i++) {
    const res = await invokeFn<any>('standardize-data', { client_id: clientId, period, files_period: filesPeriod,
      ...(opts.refresh ? { refresh: true, ...(refreshSince ? { refresh_since: refreshSince } : {}) } : {}) });
    if (typeof res?.refresh_since === 'string') refreshSince = res.refresh_since;
    if (!res?.partial) return res ?? {};
    opts.onProgress?.({ done: res.done ?? 0, total: res.total ?? files.length, step: res.step ?? 'Lecture des fichiers' });
    const need = ((res.needs_preparation ?? []) as { id: string; name: string }[]).filter((x) => !prepared.has(x.id));
    if (need.length) {
      await prepareExcelFiles(files.filter((f) => need.some((x) => x.id === f.id)));
      need.forEach((x) => prepared.add(x.id));
    } else if ((res.needs_preparation ?? []).length && !(res.pending ?? []).length) {
      throw new Error(`Conversion Excel impossible : ${(res.needs_preparation as { name: string }[]).map((x) => x.name).join(', ')}`);
    }
  }
  throw new Error('Standardisation interrompue : trop de passages (réessaie, le travail déjà fait est conservé).');
}

// Mois couverts par les pièces déposées. Deux façons de le savoir :
//  - la plage « AAAA-MM-JJ - AAAA-MM-JJ » ou « AAAAMMJJ-AAAAMMJJ » du nom (exports Shopify, Bigblue), tiret bas accepté ;
//  - le contenu, pour une pièce ventilée mois par mois (compte de résultat annuel à un mois par colonne, export à
//    colonne « Mois ») : plage relevée au dépôt dans `detected` (by_month). Un relevé ou une liste datée n'ouvre pas
//    la lecture multi-mois : seule une pièce ventilée par mois se lit pour chacun de ses mois.
// Résultat : tous les mois du plus ancien au plus récent (36 au plus).
export type CoveringFile = string | null | undefined | { original_name?: string | null; detected?: { from?: string; to?: string; by_month?: boolean } | null };
const plausible = (d: string) => /^20\d{2}-(0[1-9]|1[0-2])/.test(d);
export function coveredMonths(files: CoveringFile[]): string[] {
  let from = '', to = '';
  const widen = (a: string, b: string) => { if (!from || a < from) from = a; if (!to || b > to) to = b; };
  for (const f of files) {
    const s = String((f && typeof f === 'object' ? f.original_name : f) ?? '');
    const range = filenameRange(s);
    if (range) widen(range.from.slice(0, 7), range.to.slice(0, 7));
    const d = f && typeof f === 'object' ? f.detected : null;
    // Plage plausible seulement : une reconnaissance fautive (montant pris pour un mois, « février 1212 ») n'ouvre aucun mois.
    if (d?.by_month && d.from && d.to && plausible(d.from) && plausible(d.to) && d.from <= d.to) widen(d.from.slice(0, 7), d.to.slice(0, 7));
  }
  if (!from || !to || from === to) return from ? [`${from}-01`] : [];
  const out: string[] = []; let [y, mo] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while ((y < ty || (y === ty && mo <= tm)) && out.length < 36) { out.push(`${y}-${String(mo).padStart(2, '0')}-01`); mo++; if (mo > 12) { mo = 1; y++; } }
  return out;
}

// Mois d'origine des pièces d'un mois qui n'en a aucune à lui (export multi-mois déposé une seule fois, sur un autre mois) :
// celui de la dernière lecture ; pour un mois jamais lu, le mois le plus récent dont un export couvre ce mois. null si aucun.
export function lendingPeriod(period: string, others: { period?: string | null; original_name?: string | null; detected?: { from?: string; to?: string; by_month?: boolean } | null }[], lastOrigin?: string | null): string | null {
  const same = (a: string, b: string) => a.slice(0, 7) === b.slice(0, 7);
  if (lastOrigin && !same(lastOrigin, period)) return lastOrigin;
  return others.filter((f) => f.period && !same(f.period, period) && coveredMonths([f]).some((m) => same(m, period)))
    .map((f) => f.period as string).sort().pop() ?? null;
}
