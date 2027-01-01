// REPÈRES DE CHARGES POUR LE PRÉ-DIAGNOSTIC — données, avec leur source et leur date.
//
// Une fiche de prospection estime de l'extérieur ce qu'on ne voit pas : ici, les charges d'un restaurant hors
// matières, personnel et loyer, les frais de carte et la rémunération du patron. Chaque chiffre vient d'une
// publication lue le 02/01/2027 et se cite avec son éditeur et son année, jamais de mémoire. Un repère pose une
// question, il ne rend pas un verdict (doctrine restauration, § 2.4) : le patron le remplace par son chiffre.
//
// CE QUE LES SOURCES PERMETTENT, ET CE QU'ELLES NE PERMETTENT PAS
// - Aucune des trois villes (Lisbonne, Dubaï, Hong Kong) ne publie ces charges poste par poste. Le détail vient
//   donc de repères généraux : des restaurants avec service à table aux États-Unis (Citrin Cooperman) et
//   l'hôtellerie-restauration du Royaume-Uni pour l'énergie (UKHospitality). C'est écrit dans le périmètre de
//   chaque ligne. Recoupement : l'Observatoire FIDUCIAL 2026 (France, 400 points de vente) donne 15 % des
//   produits pour les « autres charges externes » hors loyer ; nos lignes font 12,1 % des ventes, plus la carte.
// - Le poste « Restaurant operations » de Citrin (linge, vaisselle, déchets) n'est pas repris : il contient les
//   commissions des plateformes de livraison et de réservation, que le pré-diagnostic laisse de côté.
// - Frais de carte : un taux publié par ville, appliqué à toutes les ventes (une partie se paie en espèces, le
//   taux réel se négocie : c'est un repère).
// - Rémunération du patron : le salaire publié d'un directeur de restaurant de la ville. Rien de solide n'est
//   publié pour Dubaï (un agrégateur d'annonces sur cinq salaires) : pas de second seuil par défaut là-bas.
//
// À relever une fois par an : changer BENCH_DATE et les lignes concernées, rien d'autre.
import { OTHER_DETAIL_KEYS, type OtherDetailKey, type ProspectHypotheses } from "./prospectAnalysis.ts";

export type BenchMarket = "ae" | "hk" | "pt";

export interface ChargeBench {
  /** Part des ventes, en %. */
  pct: number;
  /** Ce que la source mesure exactement. */
  scope: string;
  /** Nom court, celui qu'on affiche à côté du chiffre. */
  publisher: string;
  source: string;
  url: string;
  date: string;
}

export interface OwnerPayBench {
  /** Par mois, dans la devise du marché. */
  amount: number;
  scope: string;
  publisher: string;
  source: string;
  url: string;
  date: string;
}

/** Date du relevé des repères ci-dessous. */
export const BENCH_DATE = "02/01/2027";

const CITRIN = {
  publisher: "Citrin Cooperman 2025",
  source: "Citrin Cooperman, 2025 Restaurant Industry Benchmarking Report",
  url: "https://files.constantcontact.com/0d5bb3c6be/2dc4503a-6119-41d0-9d43-c14912fac9f5.pdf",
  date: "exercice 2024",
};
const citrin = (line: string, pct: number, what: string): ChargeBench => ({
  pct,
  scope: `États-Unis, restaurants avec service à table, groupe médian, ligne « ${line} » : ${what}`,
  ...CITRIN,
});

/** Les quatre lignes des autres charges fixes, en % des ventes. Les mêmes pour les trois villes, faute de mieux. */
export const OTHER_CHARGE_BENCH: Record<OtherDetailKey, ChargeBench> = {
  energy: {
    pct: 3.4,
    scope: "Royaume-Uni, hôtellerie-restauration : part de l'énergie dans le chiffre d'affaires avant la crise de l'énergie (11,4 % au pic de mars 2023)",
    publisher: "UKHospitality 2023",
    source: "UKHospitality, communiqué du 31 mars 2023",
    url: "https://www.ukhospitality.org.uk/7-3-billion-bill-increase-looms-for-hospitality-as-energy-support-reduces/",
    date: "mars 2023",
  },
  admin: citrin("Administrative", 2.99, "assurance, honoraires, traitement de la paie, frais de bureau (assurance seule : 1,0 à 1,7 %)"),
  upkeep: citrin("Repairs, maintenance, and cleaning", 4.19, "réparations, contrats d'entretien, nettoyage"),
  marketing: citrin("Marketing", 1.52, "publicité, relations presse, promotions"),
};

/** Frais de carte par ville, en % des ventes. */
export const CARD_FEE_BENCH: Record<BenchMarket, ChargeBench> = {
  pt: {
    pct: 1.5,
    scope: "Portugal, paiement en présence du client, offre Reduniq Easy (adhésions depuis le 1er octobre 2022) : 1,50 % en crédit comme en débit, Visa et Mastercard",
    publisher: "UNICRE 2026",
    source: "UNICRE, préçário déposé au Banco de Portugal (Portal do Cliente Bancário), section 15.3",
    url: "https://clientebancario.bportugal.pt/sites/default/files/precario/0698_/0698_PRE_20260526002225.pdf",
    date: "en vigueur au 1er mars 2026",
  },
  hk: {
    pct: 1.5,
    scope: "Hong Kong, commission commerçant d'Octopus au tarif normal (1,3 % en offre d'ouverture). Les cartes bancaires coûtent souvent plus",
    publisher: "Octopus 2027",
    source: "Octopus Cards Limited, page « Business »",
    url: "https://www.octopus.com.hk/en/business/index.html",
    date: "lu le 2 janvier 2027",
  },
  ae: {
    pct: 1.87,
    scope: "Émirats, encaissement sur terminal d'une carte standard émise aux Émirats, versement le lendemain (1,67 % à cinq jours ; cartes premium 2,27 à 2,47 %)",
    publisher: "Nomod 2027",
    source: "Nomod, grille tarifaire « Standard plans »",
    url: "https://nomod.com/docs/standard-plans",
    date: "lu le 2 janvier 2027",
  },
};

/** Ce qu'un directeur de restaurant gagne dans la ville : le montant par défaut du second seuil. */
export const OWNER_PAY_BENCH: Record<BenchMarket, OwnerPayBench | null> = {
  pt: {
    amount: 2500,
    scope: "Lisbonne, « F&B Outlets Manager » : 25 000 à 35 000 € brut par an hors bonus ; milieu de la fourchette, sur douze mois",
    publisher: "Michael Page 2020",
    source: "Michael Page Portugal, Estudo de Remuneração 2020, Hospitality & Leisure",
    url: "https://www.michaelpage.pt/sites/michaelpage.pt/files/hospitality_leisure_2020.pdf",
    date: "édition 2020",
  },
  hk: {
    amount: 27500,
    scope: "Hong Kong, « Restaurant Manager; Banquet Manager », 5 364 postes : tranche la plus fréquente 25 001 à 30 000 HKD par mois (40,6 %) ; milieu de la tranche",
    publisher: "VTC 2022",
    source: "Vocational Training Council, 2022 Manpower Survey of the Catering Industry",
    url: "https://vpet.vtc.edu.hk/wiki/images/b/b1/2022_Catering_Industry_Manpower_Survey_Report.pdf",
    date: "enquête d'octobre à décembre 2022",
  },
  ae: null,
};

const fr = (n: number) => String(n).replace(".", ",");
/** Note courte affichée à côté d'une ligne : « 3,4 % des ventes, UKHospitality 2023 ». */
export const benchNote = (b: ChargeBench) => `${fr(Math.round(b.pct * 10) / 10)} % des ventes, ${b.publisher}`;

export interface BenchInput {
  market: BenchMarket;
  staff: number;
  rent: number;
  foodCostPct: number;
  /** Arrondi des montants, dans la devise du marché (100 €, 500 AED, 1 000 HKD). */
  roundTo?: number;
}

export type BenchSource = { kind: "repere"; note: string };
export interface BenchOutput {
  /** À fusionner dans les hypothèses de la fiche. */
  hypotheses: Pick<ProspectHypotheses, "otherFixed" | "energy" | "admin" | "upkeep" | "marketing" | "paymentPct" | "ownerPay">;
  /** À fusionner dans ses sources. */
  sources: Record<string, BenchSource>;
  /** Ventes du mois au point mort qui ont servi à chiffrer les lignes, avant arrondi. */
  breakEvenRevenue: number;
}

/**
 * Les repères, chiffrés pour une fiche.
 *
 * Les lignes sont des parts des ventes ; la fiche veut des montants par mois. On les rapporte donc aux ventes qui
 * couvrent tout juste les charges : ventes = (salaires + loyer) ÷ (1 − matières − carte − autres charges), puis
 * chaque ligne = sa part × ces ventes. Rend null quand ces parts mangent tout le ticket (calcul impossible).
 */
export function benchmarkCharges(input: BenchInput): BenchOutput | null {
  const { market, staff, rent, foodCostPct } = input;
  const step = input.roundTo && input.roundTo > 0 ? input.roundTo : 1;
  const card = CARD_FEE_BENCH[market];
  const otherPct = OTHER_DETAIL_KEYS.reduce((s, k) => s + OTHER_CHARGE_BENCH[k].pct, 0);
  const left = 1 - (foodCostPct + card.pct + otherPct) / 100;
  if (!(left > 0) || !(staff + rent > 0)) return null;
  const revenue = (staff + rent) / left;

  const hypotheses: BenchOutput["hypotheses"] = { otherFixed: 0, paymentPct: card.pct };
  const sources: Record<string, BenchSource> = { paymentPct: { kind: "repere", note: card.publisher } };
  let total = 0;
  for (const k of OTHER_DETAIL_KEYS) {
    const b = OTHER_CHARGE_BENCH[k];
    const amount = Math.max(step, Math.round((b.pct / 100) * revenue / step) * step);
    hypotheses[k] = amount;
    sources[k] = { kind: "repere", note: benchNote(b) };
    total += amount;
  }
  hypotheses.otherFixed = total;
  sources.otherFixed = { kind: "repere", note: "détail page 2" };

  const pay = OWNER_PAY_BENCH[market];
  if (pay) {
    hypotheses.ownerPay = pay.amount;
    sources.ownerPay = { kind: "repere", note: `salaire d'un directeur de restaurant, ${pay.publisher}` };
  }
  return { hypotheses, sources, breakEvenRevenue: revenue };
}
