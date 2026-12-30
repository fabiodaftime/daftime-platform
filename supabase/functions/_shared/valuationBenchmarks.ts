// REPÈRES SECTORIELS DE VALORISATION — données, avec leur source et leur date.
// Chaque chiffre vient d'une publication lue (rapport de courtier, table de marché) : il se cite avec sa source, sa
// date et son périmètre exact, jamais de mémoire. À relever au moins une fois par an (les tables de marché sortent
// en janvier) : changer BENCH_DATE et les lignes concernées, rien d'autre.
import type { Sector } from "./sector.ts";

export interface Bench { low: number; mid: number; high: number; scope: string; source: string; url: string; date: string }
export interface SectorBench {
  sector: Sector; label: string;
  /** Multiple du résultat des transactions de sociétés non cotées. basis : EBITDA retraité, ou résultat avant
   *  rémunération du dirigeant (SDE) quand c'est ce que la source mesure. */
  resultMultiple?: Bench & { basis: "EBITDA" | "SDE";
    /** Autres publications lues qui recoupent la fourchette : citées avec elle, sans entrer dans le calcul. */
    also?: Bench[] };
  revenueMultiple?: Bench;
  /** Hôtellerie : prix par chambre des transactions publiées, dans la devise dite. */
  perRoom?: Bench & { currency?: string };
  /** Coût du capital du secteur (%), prime pour une société non cotée de petite taille (points), croissance à long terme (%). */
  discountRate?: Bench; sizePremium?: Bench; terminalGrowth?: Bench;
  /** Marge de résultat d'exploitation du secteur (%), pour situer le dossier. */
  margin?: Bench;
}

/** Date du relevé des repères ci-dessous. */
export const BENCH_DATE = "30/12/2026";

// SOURCES (toutes lues le 30/12/2026). Les multiples de transactions de petites sociétés non cotées viennent de
// ventes conclues aux ÉTATS-UNIS : aucune source publique ne donne de multiple par secteur pour la France, le
// Portugal, les Émirats ou Hong Kong (la France ne publie que des prix de fonds de commerce). C'est écrit dans le
// périmètre de chaque repère, donc affiché à l'écran et dans la synthèse.
const DAMODARAN = "https://pages.stern.nyu.edu/~adamodar/pc/datasets/";
const BBS = "https://www.bizbuysell.com/learning-center/valuation-benchmarks/";
// E-commerce : les multiples viennent des courtiers qui vendent des boutiques en ligne (Shopify, marques vendues en
// direct), désignés par Fabio le 30/12/2026 : c'est ce type de dossier que le cabinet valorise. ExitFlow et
// 44 Advisory, désignés aussi, ne publient aucun multiple exploitable à cette date.
const QUIETLIGHT = "https://quietlight.com/what-are-the-current-market-multiples-for-ecommerce-businesses-in-the-us-to-estimate-a-sale-price/";
const FEI = "https://www.feinternational.com/blog/value-and-sell-an-e-commerce-business";
const ECOMSWAP = "https://ecomswap.io/blog/";
const KPMG = "https://assets.kpmg.com/content/dam/kpmgsites/ch/pdf/cost-of-capital-study-2026.pdf.coredownload.inline.pdf";

const bizbuysell = (page: string, scope: string, low: number, mid: number, high: number): Bench => ({ low, mid, high, scope,
  source: "BizBuySell, Valuation Benchmarks (ventes conclues)", url: `${BBS}${page}/`, date: "ventes 2021 à 2025" });
const wacc = (industry: string, low: number, mid: number, high: number, where: string): Bench => ({ low, mid, high,
  scope: `Coût moyen pondéré du capital des sociétés cotées « ${industry} », en dollars : ${where}`,
  source: "Damodaran (NYU Stern), Cost of Capital by Industry (fichiers wacc, waccEurope et waccGlobal)", url: `${DAMODARAN}waccGlobal.xls`, date: "janvier 2026" });
const opMargin = (industry: string, low: number, mid: number, high: number, where: string): Bench => ({ low, mid, high,
  scope: `Marge d'exploitation (après amortissements) des sociétés cotées « ${industry} » : ${where}`,
  source: "Damodaran (NYU Stern), Revenue Multiples by Sector (fichiers psdata, psEurope et psGlobal)", url: `${DAMODARAN}psGlobal.xls`, date: "janvier 2026" });
const growth = (mid: number, sector: string): Bench => ({ low: 1.0, mid, high: 1.9,
  scope: `Croissance à long terme retenue par 319 sociétés d'Allemagne, d'Autriche et de Suisse dans leurs tests de valeur : ${String(mid).replace(".", ",")} % (${sector}), de 1,0 % à 1,9 % selon le secteur`,
  source: "KPMG, Cost of Capital Study 2026", url: KPMG, date: "2025/26" });

// Prime de taille : la seule étude en accès libre est ancienne (2014). Les tables à jour (Kroll, par décile) sont
// payantes : à remplacer dès qu'on y a accès.
const SIZE_PREMIUM: Bench = { low: 1.31, mid: 6.45, high: 11.1,
  scope: "Supplément de rendement des plus petites sociétés cotées d'Europe (dixième décile, capitalisation jusqu'à 8 M€), 2 537 sociétés, 1990 à 2013 : 6,45 points ; 1,31 point toutes tailles ; 11,10 points pour le dixième décile des sociétés peu endettées",
  source: "Duff & Phelps (Kroll), Differences in Returns Between Large and Small Companies in Europe",
  url: "https://edge.sitecorecloud.io/krollllc17bf0-kroll6fee-proda464-0e9b/media/Assets/PDFs/Publications/Valuation/COC/differences-in-returns-between-small-and-large-companies-in-europe.pdf",
  date: "septembre 2014" };

export const BENCHMARKS: Record<Sector, SectorBench> = {
  ecommerce: { sector: "ecommerce", label: "E-commerce",
    resultMultiple: { basis: "SDE", low: 1.8, mid: 2.6, high: 3.2,
      scope: "Prix de vente, stock en sus, rapporté au résultat avant rémunération du dirigeant, ventes de boutiques en ligne conclues par le courtier sur 12 mois aux États-Unis : la moitié centrale des ventes va de 1,8x à 3,2x ; moyenne 2,6x hors boutiques Amazon (3,0x toutes boutiques ; près de 4x au-delà de 1 M$ de résultat, 2x à 3x pour un résultat à six chiffres). Nombre de ventes non publié",
      source: "Quiet Light, Ecommerce Valuation Multiples and Market Trends (ventes conclues)", url: QUIETLIGHT, date: "mise à jour du 10/07/2026",
      also: [
        { low: 2.0, mid: 3.0, high: 4.0,
          scope: "Marques en ligne tenues par leur dirigeant : 2,0x à 4,0x le résultat avant rémunération du dirigeant, près de 3,0x pour une boutique type, 2,0x à 3,0x chez les repreneurs individuels. Fourchettes données pour au moins deux ans d'activité : une boutique de moins de douze mois trouve rarement un financement",
          source: "FE International, Ecommerce Valuation Multiples in 2026 et Shopify Ecommerce Brand Valuation 2026", url: FEI, date: "22/09/2026 et 15/07/2026" },
        { low: 3.0, mid: 4.2, high: 5.5,
          scope: "Marques Shopify vendues par le courtier : 3x à 5,5x le résultat, 4,2x en moyenne pour une marque saine de 1 à 5 M$ de résultat. Boutique dont le CA baisse : 2,4x à 3,0x pour 5 à 10 % de baisse, 2,0x à 2,6x pour 10 à 20 %, 1,5x à 2,2x au-delà de 20 % ; encore 0,2x à 0,5x de moins quand la baisse vient d'un canal payant. Plus de 60 % des nouveaux clients par Meta sans relais : décote",
          source: "Ecomswap, Ecommerce Multiples in 2026 et How to Value a Declining Ecommerce Business", url: `${ECOMSWAP}ecommerce-multiples-in-2026/`, date: "15/04/2026 et 15/05/2026" },
      ] },
    // Ni Quiet Light ni FE International ne publient de multiple du CA pour une petite boutique ; Ecomswap ne s'en
    // sert que faute de résultat. Le milieu (0,4x) est le centre de la fourchette publiée, pas un chiffre publié.
    revenueMultiple: { low: 0.3, mid: 0.4, high: 0.5,
      scope: "Prix rapporté au CA annuel des e-commerces en forte croissance à résultat faible ou négatif : 0,3x à 0,5x (exemple du courtier : 0,45x ; le milieu de 0,4x est calculé). Les courtiers ne s'en servent que faute de résultat à valoriser",
      source: "Ecomswap, How to Value an Ecommerce Business", url: `${ECOMSWAP}how-to-value-an-ecommerce-business/`, date: "10/03/2025" },
    // « Retail (Online) » n'est plus publié par Damodaran (absent en janvier 2025 et 2026) : commerce spécialisé.
    discountRate: wacc("Retail (Special Lines)", 8.01, 8.58, 9.07, "États-Unis 8,01 %, Monde 8,58 %, Europe 9,07 % (le secteur « Retail (Online) » n'est plus publié)"),
    terminalGrowth: growth(1.3, "biens de consommation"),
    margin: opMargin("Retail", 4.31, 7.58, 7.94, "commerce généraliste Europe 4,31 %, commerce spécialisé Monde 7,58 % et Europe 7,94 %") },
  restaurant: { sector: "restaurant", label: "Restauration",
    resultMultiple: { basis: "SDE", ...bizbuysell("restaurants",
      "Prix de vente rapporté au résultat avant rémunération du dirigeant : quartile bas, médiane, quartile haut de 8 692 ventes de restaurants aux États-Unis (prix médian 220 000 $, CA médian 718 271 $)", 1.34, 1.85, 2.53) },
    revenueMultiple: bizbuysell("restaurants",
      "Prix de vente rapporté au CA : quartile bas, médiane, quartile haut de 8 692 ventes de restaurants aux États-Unis", 0.23, 0.33, 0.46),
    discountRate: wacc("Restaurant/Dining", 6.69, 7.16, 7.4, "Europe 6,69 %, États-Unis 7,16 %, Monde 7,40 %"),
    margin: opMargin("Restaurant/Dining", 5.56, 8.74, 13.79, "Europe 5,56 %, Monde 8,74 %, États-Unis 13,79 %") },
  hotel: { sector: "hotel", label: "Hôtellerie",
    resultMultiple: { basis: "SDE", ...bizbuysell("hotel-motel",
      "Prix de vente rapporté au résultat avant rémunération du dirigeant : quartile bas, médiane, quartile haut des ventes d'hôtels et de motels aux États-Unis (petits établissements : prix médian 425 000 $, CA médian 308 291 $ ; taille du panel non publiée)", 2.66, 5.17, 6.54) },
    revenueMultiple: bizbuysell("hotel-motel",
      "Prix de vente rapporté au CA : quartile bas, médiane, quartile haut des ventes d'hôtels et de motels aux États-Unis (petits établissements, taille du panel non publiée)", 0.9, 1.79, 2.95),
    perRoom: { low: 134000, mid: 268000, high: 514000, currency: "EUR",
      scope: "Prix moyen par chambre de 183 transactions hôtelières en Europe au 1er semestre 2026, murs compris, opérations de plus de 7,5 M€ : 134 000 € en économique, 268 000 € toutes catégories, 514 000 € en luxe",
      source: "HVS, H1 2026 European Hotel Transactions", url: "https://hvs.com/article/10537-h1-2026-european-hotel-transactions", date: "20/08/2026" },
    discountRate: wacc("Hotel/Gaming", 7.26, 7.36, 7.49, "Monde 7,26 %, États-Unis 7,36 %, Europe 7,49 %"),
    terminalGrowth: growth(1.3, "transport et loisirs"),
    margin: opMargin("Hotel/Gaming", 13.96, 15.18, 16.44, "Europe 13,96 %, Monde 15,18 %, États-Unis 16,44 %") },
  generic: { sector: "generic", label: "Toutes activités",
    resultMultiple: { basis: "SDE", low: 2.0, mid: 2.8, high: 3.1,
      scope: "Multiple du résultat avant rémunération du dirigeant selon le prix de vente, 181 transactions aux États-Unis, toutes activités : 2,0 sous 500 000 $, 2,8 de 500 000 $ à 1 M$, 3,1 de 1 à 2 M$ (au-delà, en multiple d'EBITDA : 4,0 de 2 à 5 M$, 5,8 de 5 à 50 M$)",
      source: "IBBA et M&A Source, Market Pulse, 2e trimestre 2026", url: "https://www.ibba.org/wp-content/uploads/2026/08/mp-executive-courtesy-q2-2026.pdf", date: "juillet 2026" },
    revenueMultiple: { low: 0.53, mid: 0.57, high: 0.62,
      scope: "Médiane trimestrielle du prix de vente rapporté au CA, sociétés non cotées toutes activités (base DealStats) : 0,60 puis 0,57, 0,53 et 0,62 aux quatre trimestres de 2025",
      source: "Kreischer Miller, d'après DealStats Value Index", url: "https://www.kmco.com/insights/private-company-ma-valuation-trends-through-q4-2025", date: "08/04/2026" },
    discountRate: wacc("marché total hors sociétés financières", 7.64, 7.72, 8.84, "Europe 7,64 %, États-Unis 7,72 %, Monde 8,84 %"),
    sizePremium: SIZE_PREMIUM,
    terminalGrowth: growth(1.2, "tous secteurs"),
    margin: opMargin("marché total hors sociétés financières", 10.73, 12.08, 13.06, "Monde 10,73 %, Europe 12,08 %, États-Unis 13,06 %") },
};

/** Repères d'un secteur ; ce qui manque est repris du repli « toutes activités ». */
export function benchFor(sector: Sector): SectorBench {
  return { ...BENCHMARKS.generic, ...BENCHMARKS[sector] };
}
