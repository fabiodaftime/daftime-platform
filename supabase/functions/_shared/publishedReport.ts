// RAPPORT VU PAR LE CLIENT — module PUR. Pour un mois, le client voit la version PUBLIÉE la plus récente, même si
// une version plus récente est en préparation (brouillon, revue, validation). Régénérer ou modifier un rapport déjà
// publié ne le retire donc pas de l'espace client : l'ancien reste en ligne jusqu'à la publication du nouveau.
// Retirer un rapport de l'espace client est un geste à part (voir otherPublished).

export interface VersionedRow { period: string; version: number }

/** Par mois, la version la plus récente. Entrée : des lignes déjà filtrées sur le statut « publié ».
 *  Sortie : du mois le plus récent au plus ancien. */
export function latestPerPeriod<T extends VersionedRow>(rows: T[] | null | undefined): T[] {
  const best = new Map<string, T>();
  for (const r of rows ?? []) {
    const b = best.get(r.period);
    if (!b || r.version > b.version) best.set(r.period, r);
  }
  return [...best.values()].sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0));
}

/** Versions publiées du mois à dépublier quand le statut de la version `currentId` change : toutes les autres.
 *  Sans cela, dépublier la version courante ferait réapparaître une ancienne version publiée chez le client. */
export function otherPublished<T extends { id: string; status?: string | null }>(rows: T[] | null | undefined, currentId: string | null | undefined): T[] {
  return (rows ?? []).filter((r) => r.status === "publie" && r.id !== currentId);
}
