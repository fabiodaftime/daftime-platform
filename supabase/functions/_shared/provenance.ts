// Origine des chiffres : relie chaque ligne du mois aux DOCUMENTS qui l'ont donnée (identifiant du fichier, page,
// feuille, ligne), pour que le collaborateur ouvre la pièce d'un clic et vérifie. Logique PURE, testée dans
// __tests__/provenance.test.ts.
//
// Le moteur écrit l'origine en texte (« releve-hsbc.pdf — page 2, ligne Total crédits », « caisse.csv (pos) »,
// « … (contrôle) », « … (remplacé) »). On retrouve le fichier par son nom en tête du texte, et l'emplacement par
// les mots « page », « feuille », « ligne ». Une origine qui n'est pas un document (paramètre de l'établissement,
// estimation, correction du conseiller) n'a pas de référence : elle reste du texte.

export type SourceRole = "retenu" | "controle" | "remplace";
export type SourceRef = {
  file_id: string; file: string; role: SourceRole; value?: number;
  page?: number; sheet?: string; line?: number; loc?: string;
};
export type FileLite = { id: string; original_name: string | null };
type Trace = { src: string; value?: number };
type Candidate = { file?: string; loc?: string; value?: number; retained?: boolean };

/** Page, feuille et ligne lues dans un texte d'origine (« p. 3 », « page 3/5 », « feuille Ventes », « ligne 12 »). */
export function locate(text: string): { page?: number; sheet?: string; line?: number } {
  const t = String(text ?? "");
  const out: { page?: number; sheet?: string; line?: number } = {};
  const p = t.match(/\b(?:page|p\.)\s*(\d{1,4})\b/i);
  if (p) out.page = Number(p[1]);
  const s = t.match(/\b(?:feuille|onglet|sheet)\s*[:«"“]?\s*([^»"”,;()·—\n]{1,60})/i);
  if (s) out.sheet = s[1].trim().replace(/\s+(?:ligne|line|row)\b.*$/i, "").trim() || undefined;
  const l = t.match(/\b(?:ligne|line|row)\s*(?:n°\s*)?(\d{1,6})\b/i);
  if (l) out.line = Number(l[1]);
  return out;
}

const roleOf = (src: string, retained?: boolean): SourceRole =>
  /\(remplacé\)\s*$/.test(src) ? "remplace" : /\(contrôle\)\s*$/.test(src) || retained === false ? "controle" : "retenu";

/** Le fichier d'un texte d'origine : le nom de fichier le plus long par lequel il commence (ou qu'il contient). */
export function fileFor(src: string, files: FileLite[]): FileLite | null {
  const s = String(src ?? "").trim().toLowerCase();
  if (!s) return null;
  let best: FileLite | null = null;
  for (const f of files) {
    const n = (f.original_name ?? "").trim().toLowerCase();
    if (n.length < 3) continue;
    const hit = s.startsWith(n) || s.includes(n);
    if (hit && (!best || n.length > (best.original_name ?? "").length)) best = f;
  }
  return best;
}

/** Références documentaires d'une ligne, depuis ses traces (et ses valeurs candidates quand plusieurs pièces la donnent). */
export function refsFor(traces: Trace[] | undefined, candidates: Candidate[] | undefined, files: FileLite[]): SourceRef[] {
  const out: SourceRef[] = [];
  const seen = new Set<string>();
  const push = (r: SourceRef) => {
    const k = `${r.file_id}|${r.page ?? ""}|${r.sheet ?? ""}|${r.line ?? ""}|${r.role}|${r.value ?? ""}`;
    if (!seen.has(k)) { seen.add(k); out.push(r); }
  };
  for (const c of candidates ?? []) {
    const f = c.file ? fileFor(c.file, files) : null;
    if (!f) continue;
    push({ file_id: f.id, file: f.original_name ?? "", role: c.retained === false ? "controle" : "retenu",
      ...(typeof c.value === "number" ? { value: c.value } : {}), ...(c.loc ? { loc: c.loc } : {}), ...locate(c.loc ?? "") });
  }
  for (const t of traces ?? []) {
    const f = fileFor(t.src, files);
    if (!f) continue;
    const name = f.original_name ?? "";
    let rest = t.src.slice(t.src.toLowerCase().indexOf(name.toLowerCase()) + name.length).replace(/^\s*[—–-]\s*/, "").trim();
    // Suffixes empilés : « (pos) (contrôle) », « (IA) (remplacé) »…
    for (let prev = ""; prev !== rest;) { prev = rest; rest = rest.replace(/\s*\((?:contrôle|remplacé|additionné|IA|[a-z_]+)\)\s*$/i, "").trim(); }
    push({ file_id: f.id, file: name, role: roleOf(t.src), ...(typeof t.value === "number" ? { value: t.value } : {}),
      ...(rest ? { loc: rest.slice(0, 240) } : {}), ...locate(rest) });
  }
  return out;
}

type Row = { trace?: Trace[]; candidates?: Candidate[]; refs?: SourceRef[] } & Record<string, unknown>;
type Data = { sections?: { rows?: Row[] }[] } & Record<string, unknown>;

/** Ajoute à chaque ligne ses références documentaires (rows[].refs). Les lignes sans document n'en ont pas. */
export function attachRefs<T extends Data>(data: T, files: FileLite[]): T {
  for (const s of data.sections ?? []) for (const r of s.rows ?? []) {
    const refs = refsFor(r.trace, r.candidates, files);
    if (refs.length) r.refs = refs; else delete r.refs;
  }
  return data;
}
