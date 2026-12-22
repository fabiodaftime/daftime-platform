// NATURE d'un document déposé (« rapport de caisse », « inventaire », « paie »…) et ce qu'elle implique
// pour la donnée : quels postes le document peut renseigner, et quelle source FAIT FOI quand deux
// documents donnent le même poste. Module PUR, partagé par le navigateur (classement au dépôt, bouton
// « Classer les fichiers ») et par le moteur (lecture ciblée, arbitrage des écarts, onglet Audit).
//
// Doctrine restauration : le mois se lit en ENGAGEMENT. La caisse mesure les ventes, l'inventaire les
// matières consommées, le journal de paie le personnel ; la banque contrôle et prévoit, elle ne mesure
// le résultat qu'en dernier recours.

export type DocKind =
  | "pos" | "pos_detail" | "psp" | "delivery" | "bank" | "purchases" | "inventory" | "payroll"
  | "rent" | "utilities" | "accounting" | "reference" | "other";

export const DOC_KINDS: DocKind[] = ["pos", "pos_detail", "psp", "delivery", "bank", "purchases", "inventory", "payroll", "rent", "utilities", "accounting", "reference", "other"];

export const KIND_LABELS: Record<DocKind, string> = {
  pos: "Rapport de caisse", pos_detail: "Détail des ventes (articles, jours)", psp: "Terminal de paiement",
  delivery: "Plateforme de livraison", bank: "Relevé bancaire", purchases: "Achats et frais généraux",
  inventory: "Inventaire", payroll: "Paie", rent: "Loyer", utilities: "Énergie et fluides",
  accounting: "Comptabilité", reference: "Document de référence", other: "Autre",
};

/** Ce que le moteur fera du document — affiché à côté du fichier avant toute standardisation. */
export const KIND_TREATMENT: Record<DocKind, string> = {
  pos: "Fait foi pour les ventes : CA, remises, offerts, service charge, couverts, jours d'ouverture.",
  pos_detail: "Sert aux ventes par famille, par jour et par article ; contrôle le rapport de caisse.",
  psp: "Fait foi pour les frais de paiement. Les règlements reçus ne sont pas du CA.",
  delivery: "Fait foi pour les commissions de livraison ; contrôle les ventes livrées de la caisse.",
  bank: "Fait foi pour la trésorerie (tous les comptes additionnés). Ne sert aux charges qu'en dernier recours.",
  purchases: "Donne les achats de matières et les frais généraux. Cède la place à l'inventaire pour les matières.",
  inventory: "Fait foi pour les matières consommées (stock de début + achats − stock de fin).",
  payroll: "Fait foi pour le coût du personnel, les heures travaillées et l'effectif.",
  rent: "Fait foi pour le loyer et les charges locatives du mois.",
  utilities: "Fait foi pour l'énergie et les fluides du mois (la facture, pas le prélèvement).",
  accounting: "Compte de résultat ou balance : complète tout poste qu'aucune pièce du mois ne donne.",
  reference: "Contexte, bail, prévisionnel, échéancier : n'est PAS lu comme une donnée du mois.",
  other: "Nature non déterminée : lu par l'IA sans restriction, à vérifier dans l'Audit.",
};

type Sector = "restaurant";
/** Pour chaque poste : les natures de document qui peuvent le renseigner, de la plus fiable à la moins fiable. */
const RESTAURANT_SOURCES: Record<string, DocKind[]> = {
  gross_sales: ["pos", "accounting", "pos_detail"], discounts: ["pos", "accounting", "pos_detail"], comps: ["pos", "accounting", "pos_detail"],
  ca: ["pos", "accounting", "pos_detail"], service_charge: ["pos", "accounting", "pos_detail"],
  food_sales: ["pos", "pos_detail", "accounting"], beverage_sales: ["pos", "pos_detail", "accounting"],
  delivery_sales: ["pos", "delivery", "accounting", "pos_detail"],
  covers: ["pos", "pos_detail"], open_days: ["pos", "pos_detail"], service_hours: ["pos", "pos_detail"], seats: ["pos"],
  food_cost: ["inventory", "accounting", "purchases", "bank"], beverage_cost: ["inventory", "accounting", "purchases"],
  payroll: ["payroll", "accounting", "bank"], labor_hours: ["payroll"], headcount: ["payroll"],
  delivery_fees: ["delivery", "accounting", "bank"], payment_fees: ["psp", "accounting", "bank"],
  energy: ["utilities", "accounting", "purchases", "bank"], rent: ["rent", "accounting", "bank"],
  marketing: ["purchases", "accounting", "bank"], other_opex: ["purchases", "accounting", "bank"],
  cash_start: ["bank", "accounting"], cash_end: ["bank", "accounting"],
};
const SOURCES: Record<Sector, Record<string, DocKind[]>> = { restaurant: RESTAURANT_SOURCES };
const sectorKey = (activity?: string | null): Sector | null => (/^restau/.test(activity ?? "") ? "restaurant" : null);

/** Table « poste → natures par ordre de confiance » du secteur, ou null si le secteur n'en a pas (comportement historique). */
export function lineSources(activity?: string | null): Record<string, DocKind[]> | null {
  const s = sectorKey(activity); return s ? SOURCES[s] : null;
}
export const isDocKind = (x: unknown): x is DocKind => typeof x === "string" && (DOC_KINDS as string[]).includes(x);

/** Postes qu'un document de cette nature peut renseigner. null = aucune restriction (nature inconnue ou secteur sans table). */
export function feedsOf(kind: DocKind | null | undefined, activity?: string | null): string[] | null {
  const src = lineSources(activity);
  if (!src || !kind || kind === "other") return null;
  if (kind === "reference") return [];
  return Object.keys(src).filter((id) => src[id].includes(kind));
}
/** Rang de confiance d'une nature pour un poste (0 = fait foi). null = nature inconnue ou poste hors table. */
export function kindRank(id: string, kind: DocKind | null | undefined, activity?: string | null): number | null {
  const list = lineSources(activity)?.[id];
  if (!list || !kind || kind === "other") return null;
  const i = list.indexOf(kind);
  return i < 0 ? null : i;
}
/** Phrase « pourquoi cette source est retenue » pour l'onglet Audit. */
export function whyRetained(id: string, kind: DocKind | null | undefined, activity?: string | null): string | null {
  const list = lineSources(activity)?.[id];
  if (!list || !kind || !list.includes(kind)) return null;
  const order = list.map((k) => KIND_LABELS[k].toLowerCase()).join(" › ");
  return `Pour ce poste, l'ordre de confiance est : ${order}. ${KIND_LABELS[kind]} retenu${list[0] === kind ? " : c'est la source qui fait foi." : ", faute de source mieux placée."}`;
}

/** Consigne de lecture propre à la nature du document, ajoutée au prompt de lecture par fichier. */
export const KIND_READING_HINT: Partial<Record<DocKind, string>> = {
  pos: "C'est le RAPPORT DE CAISSE du mois. CA = ventes nettes + service charge s'il reste à l'établissement (ligne « total revenue »). Les pourboires ne sont pas du CA. Couverts = couverts servis sur place.",
  pos_detail: "C'est un DÉTAIL de ventes (par jour, par article). Ne donne un total que si TOUTES les lignes du mois sont visibles ; si l'extrait est tronqué, value=null.",
  psp: "C'est un RELEVÉ DE TERMINAL DE PAIEMENT. payment_fees = total des commissions et frais du mois (commissions par transaction + location du terminal). Les montants réglés ne sont pas du CA.",
  delivery: "C'est un RELEVÉ DE PLATEFORME DE LIVRAISON. delivery_sales = ventes AVANT commission ; delivery_fees = total des commissions et frais, toutes plateformes confondues.",
  bank: "C'est un RELEVÉ BANCAIRE. cash_start = solde d'ouverture, cash_end = solde de clôture du ou des comptes de CE fichier seulement (additionne-les si le fichier en contient plusieurs ; les autres relevés du mois seront ajoutés ensuite). Les charges lues ici sont des décaissements : ne les donne que si le libellé est sans ambiguïté, et jamais un virement interne, un remboursement d'emprunt, un dividende ou un achat de matériel.",
  purchases: "C'est un GRAND LIVRE D'ACHATS ou de frais généraux. food_cost = TOTAL des achats de matières (nourriture ET boissons), avoirs déduits ; beverage_cost = achats de boissons. Ce sont des ACHATS : dis-le dans la provenance. Les immobilisations (matériel) ne sont pas des charges.",
  inventory: "C'est un INVENTAIRE. food_cost = matières CONSOMMÉES au total, nourriture ET boissons (stock de début + achats − stock de fin) ; beverage_cost = part des boissons. Ne donne jamais la valeur du stock à la place.",
  payroll: "C'est le JOURNAL DE PAIE. payroll = coût TOTAL du personnel du mois (salaires bruts, heures supplémentaires, extras, cotisations employeur, avantages) — pas le net versé.",
  rent: "C'est un AVIS DE LOYER. rent = total dû pour le mois (loyer + charges de l'immeuble + taxes attachées au bail).",
  utilities: "Ce sont des FACTURES D'ÉNERGIE ET DE FLUIDES. energy = total des factures du mois de consommation (électricité, gaz, eau).",
};

// ───────── Classement déterministe (nom du fichier, puis en-têtes et premières lignes) ─────────
// Le nom est normalisé avant test : minuscules, extension retirée, « _ - . » remplacés par des espaces.
const NAME_RULES: [RegExp, DocKind][] = [
  [/budget|forecast|pr[eé]visionnel|cash ?plan|business ?plan|tenancy|lease|\bbail\b|agreement|\bloan\b|emprunt|[eé]ch[eé]ancier|amorti|fact ?sheet|fiche (de )?pr[eé]sentation|contrat|contract|kbis|statuts|contexte|context|transcri/, "reference"],
  [/inventor|inventaire|stock ?(count|take)|\bstock\b/, "inventory"],
  [/payroll|\bpaie\b|salaire|salary|wages|bulletin|\bmpf\b|\bdsn\b/, "payroll"],
  [/deliver|livraison|foodpanda|keeta|deliveroo|uber ?eats|just ?eat|glovo|talabat/, "delivery"],
  // Viva.com, SumUp, myPOS : un compte ET un terminal. Nommé « relevé de compte », c'est la banque ; sinon, le terminal.
  [/(viva ?(com|wallet)|sum ?up|\bmy ?pos\b).*(account statement|relev[eé] de compte|extrato (de |da )?conta)|(account statement|relev[eé] de compte|extrato (de |da )?conta).*(viva ?(com|wallet)|sum ?up|\bmy ?pos\b)/, "bank"],
  [/\bcards?\b|\bcartes? bancaires?\b|terminal|\btp[ea]\b|settlement|acquir|merchant|stripe|adyen|sum ?up|viva ?(com|wallet)|\bmy ?pos\b|octopus/, "psp"],
  [/\bitems?\b|articles?\b|product|produit|menu ?mix|daily|journalier|par jour/, "pos_detail"],
  [/z ?report|\bpos\b|caisse|cl[oô]ture|sales ?summary|\bventes\b|\bsales\b/, "pos"],
  [/utilit|electric|[eé]lectri|\bgas\b|\bgaz\b|water|\beau\b|energy|[eé]nergie|towngas|\bedf\b|engie/, "utilities"],
  [/\brent\b|loyer|quittance|debit ?note/, "rent"],
  [/p&l|\bpnl\b|profit|compte de r[eé]sultat|trial balance|balance g[eé]n[eé]rale|balance sheet|\bbilan\b|\bfec\b|grand ?livre g[eé]n[eé]ral/, "accounting"],
  [/bank|banque|relev[eé]|\bextratos?\b|statement|\bcomptes?\b|\baccounts?\b/, "bank"],
  [/purchase|achat|supplier|fournisseur|invoice|facture|ledger|grand ?livre|overhead|frais/, "purchases"],
];
const CONTENT_RULES: [RegExp, DocKind][] = [
  [/withdrawals?.{0,40}deposits?|d[eé]bit.{0,30}cr[eé]dit.{0,40}(solde|balance)|opening balance|solde (initial|d'ouverture)/, "bank"],
  [/\bmdr\b|net settlement|settlement date|commission acqu/, "psp"],
  [/commission.{0,60}(payout|versement)|payout week|net payout/, "delivery"],
  [/quantity on hand|closing stock|stock de (fin|cl[oô]ture)|cost of goods consumed|mati[eè]res consomm/, "inventory"],
  [/basic salary|net pay|employer mpf|salaire (de base|brut)|net [aà] payer|cotisations patronales/, "payroll"],
  [/quantity sold|menu price|quantit[eé] vendue/, "pos_detail"],
  [/covers?.{0,80}(net sales|gross sales)|z[ -]?report|couverts.{0,80}ventes/, "pos"],
  [/invoice (date|no).{0,80}supplier|supplier.{0,80}invoice|fournisseur.{0,80}facture/, "purchases"],
];

export interface KindGuess { kind: DocKind; by: "nom" | "contenu" }
/** Nature devinée sans IA. null si ni le nom ni le contenu ne tranchent (→ bouton « Classer », lecture par l'IA). */
export function guessKind(name: string, text = ""): KindGuess | null {
  const n = name.toLowerCase().replace(/\.[a-z0-9]+$/, "").replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
  const head = text.slice(0, 4000).toLowerCase().replace(/\s+/g, " ");
  const byName = NAME_RULES.find(([re]) => re.test(n))?.[1];
  // Un document de référence se reconnaît à son nom ; son contenu (tableaux de budget) tromperait.
  if (byName === "reference") return { kind: "reference", by: "nom" };
  const byContent = head ? CONTENT_RULES.find(([re]) => re.test(head))?.[1] : undefined;
  // Le nom distingue ce que le contenu confond (rapport de caisse et détail journalier ont les mêmes colonnes).
  if (byName && byContent && (byName === byContent || (byName === "pos_detail" && byContent === "pos"))) return { kind: byName, by: "nom" };
  if (byContent) return { kind: byContent, by: "contenu" };
  if (byName) return { kind: byName, by: "nom" };
  return null;
}

/** Famille de la grille de couverture pour une nature (cohérent avec detectSource.SourceFamily). */
export const KIND_FAMILY: Record<DocKind, "sales" | "cogs" | "bank" | "payments" | "inventory" | "other"> = {
  pos: "sales", pos_detail: "sales", psp: "payments", delivery: "payments", bank: "bank", purchases: "cogs",
  inventory: "inventory", payroll: "other", rent: "other", utilities: "other", accounting: "other", reference: "other", other: "other",
};

// ───────── Aide à la décision (onglet Audit) : d'où vient l'écart, et comment trancher ─────────
/** Explications à afficher quand plusieurs documents donnent des valeurs différentes pour un même poste. */
export function divergenceHints(id: string, kinds: (DocKind | null | undefined)[], activity?: string | null): string[] {
  const set = new Set(kinds.map((k) => k ?? "other"));
  const out: string[] = [];
  const order = lineSources(activity)?.[id];
  if (set.has("bank") && set.size > 1) out.push(id.startsWith("cash_")
    ? "Le relevé bancaire fait foi pour la trésorerie : un autre document qui donne un solde différent ne couvre sans doute pas tous les comptes, ou pas la même date."
    : "Le relevé bancaire donne ce qui a été PAYÉ dans le mois, pas ce qui a été consommé ou ce qui est dû : un écart avec la pièce du mois est normal (décalage de paiement, net versé au lieu du coût total).");
  if (set.has("purchases") && set.has("inventory")) out.push("Les achats ne sont pas la consommation : la différence est la variation de stock (stock de début + achats − stock de fin). Garde l'inventaire, sauf s'il n'a pas été fait sérieusement ce mois-ci.");
  if (set.has("pos") && set.has("pos_detail")) out.push("Un détail des ventes différent du rapport de caisse est souvent incomplet (export coupé, une famille ou un canal absent) ou ne compte pas le service charge. Garde le rapport de caisse, sauf si c'est lui qui est partiel.");
  if (set.has("pos") && set.has("delivery")) out.push("La plateforme de livraison compte ses propres commandes ; la caisse ne les a peut-être pas toutes saisies. Vérifie que les ventes livrées passent bien par la caisse.");
  if (set.has("accounting") && set.size > 1) out.push("La comptabilité peut classer autrement (périmètre du poste, écritures de régularisation) ou couvrir une autre période que le mois.");
  if (set.has("other")) out.push("Un des documents n'a pas de nature connue : classe-le dans l'onglet Données, sa nature dira s'il fait foi ou s'il sert de contrôle.");
  const known = kinds.filter((k): k is DocKind => !!k && k !== "other");
  if (new Set(known).size < known.length) out.push("Deux documents de même nature se contredisent : vérifie qu'ils couvrent le même mois et le même périmètre (un doublon, une version provisoire, un autre établissement), puis garde le bon.");
  if (!out.length) out.push("Vérifie que les documents couvrent le même mois et le même périmètre, puis garde celui qui mesure directement le poste.");
  if (order && !kinds.some((k) => k === order[0])) out.push(`Aucun document « ${KIND_LABELS[order[0]].toLowerCase()} » n'a donné ce poste : c'est la pièce qui ferait foi. La déposer règle l'écart sans avoir à trancher.`);
  return out;
}
