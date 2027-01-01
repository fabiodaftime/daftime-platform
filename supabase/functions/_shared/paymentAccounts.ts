// Comptes professionnels vendus AVEC un terminal de paiement (Viva.com, SumUp, myPOS) — module PUR.
// Les ventes par carte arrivent sur ce compte, puis le client vire l'argent vers sa banque principale. Quand les deux
// comptes sont reliés, le même euro entre deux fois : ce virement est reconnu ici, à son montant et à sa date. Son
// libellé ne suffit pas : un virement venu de son propre compte porte le plus souvent le nom de la société.

/** Nom de compte (« Viva.com EUR ···1234 », « SumUp », « myPOS »). « Viva » seul peut être le nom du restaurant. */
export const VIVA = /\bviva(\s?\.\s?com|[\s.]*(wallet|payments?|bank))\b/i, SUMUP = /\bsum\s?up/i, MYPOS = /\bmy\s?pos\b/i;
export const isPaymentAccount = (account: string | null | undefined): boolean => [VIVA, SUMUP, MYPOS].some((re) => re.test(String(account ?? "")));

/** Commissions prélevées sur un compte de paiement : des frais de paiement, pas des frais bancaires. */
const PAYMENT_FEE = /comm?iss|\bfees?\b|\btaxas?\b/i;
export const isPaymentFee = (account: string | null | undefined, label: string): boolean => isPaymentAccount(account) && PAYMENT_FEE.test(label);

/** Début du libellé d'un virement reconnu. « Virement interne » : le terme que tous les cycles d'audit savent lire. */
const OWN_TRANSFER = "Virement interne (compte de paiement)";
export const isOwnTransfer = (label: string | null | undefined): boolean => String(label ?? "").toLowerCase().startsWith(OWN_TRANSFER.toLowerCase());
/** Libellé d'un mouvement entre deux comptes du client, tel que tous les lecteurs le reconnaissent. */
export const ownTransferLabel = (label: string | null | undefined): string => (isOwnTransfer(label) ? String(label) : `${OWN_TRANSFER} · ${label ?? ""}`);

// Une commission, un remboursement au client ou un achat par carte n'est pas un virement vers la banque.
const NOT_A_TRANSFER = /comm?iss|\bfees?\b|\btaxas?\b|refund|reembols|rembours|devolu|chargeback|purchase|compra\b/i;
const DAY = 86400000;
const EARLY = 1, LATE = 4; // la banque peut dater la veille ; parti un jeudi ou un vendredi, arrivé le lundi ou le mardi

type Move = { tx_date: string; amount: number; label: string | null; account: string; currency?: string | null };
/** Sortie d'un compte de paiement retrouvée en entrée, au centime, sur un autre compte du dossier : les deux mouvements
 *  sont renommés « Virement interne ». Sens unique : une entrée sur le compte de paiement est d'abord une vente. */
export function markPaymentTransfers<T extends Move>(txs: T[]): T[] {
  if (!txs.some((t) => isPaymentAccount(t.account)) || txs.every((t) => isPaymentAccount(t.account))) return txs;
  const cents = (t: T) => Math.round(Math.abs(t.amount) * 100), cur = (t: T) => String(t.currency ?? "").toUpperCase();
  const free = (t: T) => !NOT_A_TRANSFER.test(t.label ?? "") && !isOwnTransfer(t.label);
  const arrivals = new Map<string, T[]>();
  for (const t of txs) if (t.amount > 0 && !isPaymentAccount(t.account) && free(t)) {
    const k = `${cents(t)}|${cur(t)}`; (arrivals.get(k) ?? arrivals.set(k, []).get(k)!).push(t);
  }
  const own = new Set<T>();
  const outs = txs.filter((t) => t.amount < 0 && isPaymentAccount(t.account) && free(t)).sort((a, b) => a.tx_date.localeCompare(b.tx_date));
  for (const out of outs) {
    let best: T | null = null, gap = Infinity;
    for (const x of arrivals.get(`${cents(out)}|${cur(out)}`) ?? []) {
      const days = (Date.parse(x.tx_date) - Date.parse(out.tx_date)) / DAY;
      if (own.has(x) || days < -EARLY || days > LATE || Math.abs(days) >= gap) continue;
      best = x; gap = Math.abs(days);
    }
    if (best) { own.add(out); own.add(best); }
  }
  return own.size ? txs.map((t) => (own.has(t) ? { ...t, label: `${OWN_TRANSFER} · ${t.label ?? ""}` } : t)) : txs;
}
