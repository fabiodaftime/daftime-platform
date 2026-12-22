// Mois à lire d'un logiciel qui rend un SAF-T par mois (Vendus, InvoiceXpress) — module PUR.
// `pass` : mois restant à lire dans la passe en cours, du plus récent au plus ancien ; `done` : mois déjà lus une fois ;
// `day` : jour (local) où la passe a commencé ; `notes` : ce que la passe a trouvé à signaler (montré à l'écran jusqu'à la suivante).
export type SaftCursor = { pass: string[]; done: string[]; day: string; notes: string[] };

const list = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string" && /^\d{4}-\d{2}-01$/.test(p)) : []);

/** Mois de `oldest` à `current` compris (YYYY-MM-01), du plus récent au plus ancien. */
export function monthsDown(oldest: string, current: string): string[] {
  const out: string[] = [];
  let [y, m] = current.split("-").map(Number);
  for (let p = current; p >= oldest && out.length < 60; p = `${y}-${String(m).padStart(2, "0")}-01`) { out.push(p); m--; if (!m) { m = 12; y--; } }
  return out;
}

/** Passe à faire : celle laissée en route le même jour, sinon une nouvelle — le mois en cours, le précédent (avoirs et
 *  annulations tardives) et tout mois de la fenêtre jamais lu. Un mois refusé par le logiciel n'est pas « lu » : il est
 *  redemandé à la passe suivante, sans bloquer celle-ci. */
export function chosenMonths(cursor: unknown, oldest: string, today: string): SaftCursor {
  const c = (cursor ?? {}) as { pass?: unknown; done?: unknown; day?: unknown; notes?: unknown };
  const current = `${today.slice(0, 7)}-01`, all = monthsDown(oldest, current);
  const done = list(c.done).filter((p) => p >= oldest && p <= current).sort(), left = new Set(list(c.pass));
  const resumed = c.day === today && left.size > 0;
  return { pass: resumed ? all.filter((p) => left.has(p)) : all.filter((p, i) => i < 2 || !done.includes(p)), done, day: today,
    notes: resumed && Array.isArray(c.notes) ? c.notes.filter((n): n is string => typeof n === "string") : [] };
}
