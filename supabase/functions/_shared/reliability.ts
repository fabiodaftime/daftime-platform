// FIABILITÉ DES CHIFFRES DANS LE RAPPORT — module PUR. Les montants du mois qui ne reposent pas sur une pièce
// rapprochée (estimés, saisis à la main, sans pièce) et qui pèsent plus que le seuil de travail de l'audit sont
// signalés au lecteur : une marque sur le chiffre, une note en pied de page. Même règle que la réserve
// automatique de l'audit ; une revue qui justifie le chiffre (« Chiffre justifié ») lève aussi la marque.

import { isWeakFigure, materialityOf, proofOf, type AuditReview, type Proof, type Row } from "./audit.ts";

export type WeakProof = Extract<Proof, "estime" | "declare" | "sans_piece">;
export interface FragileFigure { id: string; label: string; value: number; unit: string; proof: WeakProof; why: string }
export interface Reliability { figures: FragileFigure[]; cash: string[] }

/** Mot court affiché à côté du chiffre. */
export const FRAGILE_TAGS: Record<WeakProof, string> = { estime: "estimé", declare: "déclaré", sans_piece: "à justifier" };

const WHY: Record<WeakProof, string> = {
  estime: "estimé, aucune pièce du mois ne donne ce montant",
  declare: "déclaré, non rapproché d'une pièce",
  sans_piece: "repris sans pièce qui le justifie",
};
// Raisons propres à un poste, quand la raison générale ne dit pas assez.
const WHY_BY_ID: Record<string, Partial<Record<WeakProof, string>>> = {
  cogs: { estime: "estimé, des articles vendus n'ont pas de coût d'achat renseigné" },
  food_cost: { estime: "estimé, faute d'inventaire ou de factures complètes" },
  payment_fees: { estime: "estimés aux tarifs standards, faute de relevés des prestataires de paiement" },
  cash_start: { declare: "déclarée, non rapprochée des relevés bancaires" },
  cash_end: { declare: "déclarée, non rapprochée des relevés bancaires" },
  ads_total: { sans_piece: "repris des plateformes publicitaires, sans facture ni relevé" },
  ads_meta: { sans_piece: "repris de la plateforme publicitaire, sans facture ni relevé" },
  ads_google: { sans_piece: "repris de la plateforme publicitaire, sans facture ni relevé" },
};
// Contrôles de trésorerie en écart : dits au lecteur sur la page qui montre la trésorerie.
const CASH_CONTROLS: Record<string, string> = { cash: "Écart avec les relevés bancaires", psp_payouts: "Encaissements absents des relevés" };
const plain = (s: string) => s.replace(/\s+[—–]\s+/g, " : ").replace(/\s+/g, " ").trim();

type SdData = { sections?: { rows?: Row[] }[]; controls?: { id?: string; status?: string; detail?: string }[] };

/** Chiffres fragiles du mois et notes de trésorerie. `null` quand rien n'est à signaler. */
export function reportReliability(sdData: unknown, currency: string, review?: AuditReview | null): Reliability | null {
  const d = (sdData ?? {}) as SdData;
  const rows = (d.sections ?? []).flatMap((s) => s.rows ?? []).filter((r) => r && r.id);
  const m = materialityOf(rows, currency, review?.materiality);
  const figures: FragileFigure[] = rows
    .filter((r) => !r.derived && isWeakFigure(r, currency, m.performance) && review?.posts?.[r.id]?.status !== "ok")
    .map((r) => {
      const proof = proofOf(r) as WeakProof;
      return { id: r.id, label: r.label ?? r.id, value: r.value as number, unit: r.unit ?? currency, proof, why: WHY_BY_ID[r.id]?.[proof] ?? WHY[proof] };
    })
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const cash = (d.controls ?? []).filter((c) => c.status === "ecart" && c.id && CASH_CONTROLS[c.id] && c.detail)
    .map((c) => `${CASH_CONTROLS[c.id!]} : ${plain(String(c.detail)).replace(/\.$/, "")}.`);
  return figures.length || cash.length ? { figures, cash } : null;
}
