// PIÈCES EN DOUBLE, PAR CONTENU (audit de production C33) : le même rapport de caisse déposé deux fois sous deux noms
// ne doit ni être lu deux fois, ni « se recouper » avec lui-même. Deux pièces du mois au contenu identique (même
// empreinte du stockage et même taille) n'en font qu'une : on garde celle que le conseiller a classée ou annotée, sinon
// la plus ancienne ; l'autre est dite « en double » dans le mois, jamais lue.
// Le nom ne compte pas : deux noms différents peuvent porter le même contenu, et un même nom (nouveau dépôt) un autre.

/** Une pièce du mois et l'empreinte de son contenu dans le stockage (MD5 « eTag »), si on la connaît. */
export interface PieceHash { id: string; name: string; hash?: string | null; size?: number | null; at?: string | null; classified?: boolean }
export interface Duplicate { id: string; file: string; same_as: string }

/** Pièces au contenu identique à une autre pièce du mois. Une pièce sans empreinte, ou vide, n'est jamais un doublon. */
export function contentDuplicates(files: PieceHash[]): Duplicate[] {
  const groups = new Map<string, PieceHash[]>();
  for (const f of files) {
    if (!f.hash || !(typeof f.size === "number" && f.size > 0)) continue;
    const k = `${f.hash.replace(/"/g, "")}:${f.size}`;
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const out: Duplicate[] = [];
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const [keep, ...rest] = [...g].sort((a, b) => Number(!!b.classified) - Number(!!a.classified)
      || String(a.at ?? "").localeCompare(String(b.at ?? "")) || a.name.localeCompare(b.name));
    for (const d of rest) out.push({ id: d.id, file: d.name, same_as: keep.name });
  }
  return out;
}

type Bucket = { list: (path: string, opts?: { limit?: number; offset?: number }) => Promise<{ data: { name: string; metadata?: Record<string, unknown> | null }[] | null; error: unknown }> };

/** Empreinte et taille de chaque objet du stockage, par chemin (un appel par dossier). Silencieux en cas d'échec. */
export async function storageHashes(bucket: Bucket, paths: string[]): Promise<Map<string, { hash: string; size: number }>> {
  const out = new Map<string, { hash: string; size: number }>();
  const folders = new Map<string, Set<string>>();
  for (const p of paths) {
    const i = p.lastIndexOf("/");
    const dir = i < 0 ? "" : p.slice(0, i);
    folders.set(dir, (folders.get(dir) ?? new Set()).add(p.slice(i + 1)));
  }
  for (const [dir, names] of folders) {
    try {
      const { data } = await bucket.list(dir, { limit: 1000 });
      for (const o of data ?? []) {
        const hash = o.metadata?.eTag, size = o.metadata?.size;
        if (names.has(o.name) && typeof hash === "string" && typeof size === "number") out.set(dir ? `${dir}/${o.name}` : o.name, { hash, size });
      }
    } catch { /* empreintes indisponibles : aucune pièce n'est écartée */ }
  }
  return out;
}
