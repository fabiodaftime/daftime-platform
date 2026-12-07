// NIVEAU DE PREUVE D'UN CHIFFRE — module PUR, sans dépendance : lu par l'audit approfondi (audit.ts), le verdict du
// mois (verdict.ts) et les marques du rapport (reliability.ts).

/** Ce sur quoi repose un chiffre : deux pièces de nature différente qui concordent, une seule pièce, une source qui
 *  fait foi face à des pièces qui diffèrent, une décision du conseiller appuyée sur des pièces, une lecture de l'IA dans
 *  une seule pièce, des pièces en conflit, une estimation, une saisie sans pièce, ou rien de rattaché. Les cinq
 *  derniers sont des preuves faibles (audit de production C33 : un conflit ou une lecture de l'IA ne comptent plus
 *  comme « une pièce »). */
export type Proof = "recoupe" | "piece" | "arbitre" | "tranche" | "lu_ia" | "conflit" | "estime" | "declare" | "sans_piece";
const WEAK_PROOF = new Set<Proof>(["lu_ia", "conflit", "estime", "declare", "sans_piece"]);
export const isWeakProof = (p: Proof) => WEAK_PROOF.has(p);

export type Row = { id: string; label: string; value: number | string | null; unit?: string; derived?: boolean; confidence?: string; source?: string;
  candidates?: { value: number; file: string; kind?: string; loc?: string }[]; refs?: { file?: string; loc?: string }[];
  trace?: { src?: string; value?: number }[];
  /** Qui a lu le chiffre retenu (standardizeCore) : « ia », « code », « connecteur » ou « saisie ». */
  origin?: string;
  /** Une autre pièce donne le même montant : la lecture de l'IA est confirmée. */
  read_twice?: boolean;
  /** Estimation confirmée par le conseiller : elle reste une estimation, avec sa fourchette. */
  estimate_confirmed?: { by?: string; at?: string } };
/** Les pièces d'un poste (fichier et emplacement) : refs, valeurs candidates, sinon la trace « fichier — emplacement ». */
export function sourcesOf(r: Row): { file: string; loc: string }[] {
  const out = [...(r.refs ?? []).map((x) => ({ file: x.file ?? "", loc: x.loc ?? "" })), ...(r.candidates ?? []).map((c) => ({ file: c.file, loc: c.loc ?? "" }))];
  if (!out.length) for (const t of r.trace ?? []) {
    const [file, ...rest] = String(t.src ?? "").split(" — ");
    if (/\.[a-z0-9]{2,5}\b/i.test(file)) out.push({ file: file.replace(/\s*\(.*\)\s*$/, "").trim(), loc: rest.join(" — ") });
  }
  return out.filter((x) => x.file);
}
const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
/** Niveau de preuve d'un chiffre lu. */
export function proofOf(r: Row | undefined): Proof {
  if (!r || num(r.value) == null) return "sans_piece";
  if (r.confidence === "estimated") return "estime";
  const pieces = sourcesOf(r).length > 0;
  if (r.confidence === "manual") return pieces ? "tranche" : "declare";
  if (r.confidence === "conflict") return "conflit";
  if (r.confidence === "corroborated") return "recoupe";
  // Lu par l'IA dans une seule pièce, sans autre pièce qui donne le même montant : fragile tant que personne ne l'a confirmé.
  if (r.origin === "ia" && !r.read_twice) return "lu_ia";
  if (r.confidence === "arbitrated") return "arbitre";
  // Une confiance donnée par le moteur (lu ligne à ligne, une pièce…) veut dire qu'une pièce a été lue.
  return pieces || r.confidence ? "piece" : "sans_piece";
}
