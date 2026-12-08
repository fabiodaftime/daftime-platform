// MOTEUR DE LECTURE DU MOIS (standardize-data) — version du moteur, budgets d'un passage et petits outils communs.
// ENGINE_VERSION entre dans l'empreinte du cache des lectures (baseHash, readMonth.ts) : la changer fait tout relire,
// donc repayer les lectures par l'IA. Ne la change qu'avec une vraie évolution des lecteurs.

// Changer cette version invalide tout le cache d'extraction (nouveaux parsers → re-lecture).
export const ENGINE_VERSION = "2026-12-06.2"; // heures de service estimées (jours × heures par jour) ; relevés « retraits / dépôts / solde » lus par le code ; Sonnet 5.5
// Temps de lecture+parsing (≈ CPU) par appel : marge confortable sous la limite ~2 s de l'edge.
export const PARSE_BUDGET_MS = 800;
// Temps RÉEL par appel pour les téléchargements (limite edge ~150 s, agrégation + IA à garder derrière).
export const WALL_BUDGET_MS = 45_000;
// LECTURE IA PAR PIÈCE, encadrée (audit de production C15, C16) : la fonction est coupée vers 150 s.
//  - une lecture a au plus LLM_CALL_MAX_MS (journal du 7 déc. 2026 : 20 s en moyenne, 68 s au plus) ;
//  - aucune lecture ne se termine après LLM_PHASE_END_MS (calcul du mois et enregistrement derrière) ;
//  - une lecture qui n'a plus le temps de démarrer, ou coupée par la fin du passage, est reprise au passage suivant
//    (réponse « partial », le front relance ; les lectures faites sont en cache) ;
//  - une lecture qui échoue (délai plein, surcharge persistante, réponse vide) rejoint les « fichiers non lus ».
export const LLM_CALL_MAX_MS = 90_000;
export const LLM_PHASE_END_MS = 130_000;
export const LLM_MIN_START_MS = 30_000;
// Essai à blanc : une pièce que le moteur n'a pas encore lue n'est pas lue (rien n'est écrit, aucun appel IA).
export const DRY_NOT_READ = "pas encore lue : un essai à blanc ne relit que les pièces déjà lues (lance une vraie lecture d'abord)";

export async function mapLimit<T, R>(arr: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(arr.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, arr.length || 1) }, async () => {
    while (i < arr.length) { const idx = i++; out[idx] = await fn(arr[idx]); }
  });
  await Promise.all(workers);
  return out;
}

export async function sha1(s: string): Promise<string> {
  const h = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 16);
}
