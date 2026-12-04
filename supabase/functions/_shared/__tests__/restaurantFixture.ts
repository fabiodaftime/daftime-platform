// Restaurant FICTIF (60 places, Hong Kong, devise HKD) — sert aux tests du livrable restauration et au rendu de
// démonstration. Aucun chiffre ne vient d'un client réel.
import { RESTAURANT_CATALOG } from "../restaurantCatalog.ts";
import { buildStandardized, getCatalog } from "../templates.ts";
import { forecastCash, type Tx } from "../cashForecast.ts";

export const CURRENCY = "HKD";
export const PERIOD = "2026-11-01";
export const CATALOG = getCatalog(RESTAURANT_CATALOG)!;

type In = Record<string, number>;
// Entrées lues dans les documents (rapport de caisse, factures, paie, bail, relevés).
export const NOV: In = {
  gross_sales: 1_520_000, discounts: 38_000, comps: 22_000, ca: 1_460_000, service_charge: 132_000,
  food_sales: 1_080_000, beverage_sales: 380_000, delivery_sales: 120_000,
  food_cost: 452_000, beverage_cost: 91_000, payroll: 482_000,
  delivery_fees: 33_600, payment_fees: 21_900, energy: 38_000, marketing: 15_000, other_opex: 62_000, rent: 232_000,
  covers: 3_640, open_days: 26, seats: 60, service_hours: 182, labor_hours: 4_300, headcount: 22,
  cash_start: 742_000, cash_end: 688_000,
};
export const OCT: In = {
  gross_sales: 1_590_000, discounts: 30_000, comps: 20_000, ca: 1_540_000, service_charge: 139_000,
  food_sales: 1_130_000, beverage_sales: 410_000, delivery_sales: 100_000,
  food_cost: 462_000, beverage_cost: 96_000, payroll: 474_000,
  delivery_fees: 27_000, payment_fees: 23_100, energy: 36_000, marketing: 15_000, other_opex: 60_000, rent: 232_000,
  covers: 3_900, open_days: 27, seats: 60, service_hours: 189, labor_hours: 4_350, headcount: 22,
  cash_start: 700_000, cash_end: 742_000,
};
export const SEP: In = { ...OCT, gross_sales: 1_500_000, discounts: 29_000, comps: 19_000, ca: 1_452_000, service_charge: 131_000,
  food_sales: 1_070_000, beverage_sales: 382_000, delivery_sales: 96_000, food_cost: 441_000, beverage_cost: 90_000, payroll: 472_000,
  delivery_fees: 25_900, payment_fees: 21_800, covers: 3_700, open_days: 26, service_hours: 182, cash_start: 668_000, cash_end: 700_000 };
export const AUG: In = { ...OCT, gross_sales: 1_410_000, discounts: 27_000, comps: 18_000, ca: 1_365_000, service_charge: 123_000,
  food_sales: 1_010_000, beverage_sales: 355_000, delivery_sales: 92_000, food_cost: 418_000, beverage_cost: 84_000, payroll: 470_000,
  delivery_fees: 24_800, payment_fees: 20_500, energy: 41_000, covers: 3_480, open_days: 27, cash_start: 655_000, cash_end: 668_000 };

/** Donnée standardisée d'un mois (entrées + dérivés du catalogue), comme la produit standardize-data. */
export const standardized = (inputs: In) => buildStandardized(CATALOG, inputs, {}, CURRENCY).data as { sections: { rows: { id: string; value: number }[] }[] } & Record<string, unknown>;

// Répartitions du mois (rapport de caisse, factures) — la somme des ventes par jour fait le CA du mois.
const DAILY_WEIGHTS = [0, 0.8, 0.85, 0.95, 1.35, 1.6, 1.15]; // dim → sam ; fermé le dimanche (26 jours d'ouverture)
function dailySales(): { label: string; value: number }[] {
  const days = Array.from({ length: 30 }, (_, i) => { const d = new Date(Date.UTC(2026, 10, i + 1)); return { iso: d.toISOString().slice(0, 10), w: DAILY_WEIGHTS[d.getUTCDay()] }; }).filter((d) => d.w > 0);
  const tot = days.reduce((s, d) => s + d.w, 0);
  const rows = days.map((d) => ({ label: d.iso, value: Math.round((NOV.ca * d.w) / tot / 100) * 100 }));
  rows[rows.length - 1].value += NOV.ca - rows.reduce((s, r) => s + r.value, 0);
  return rows;
}
const R = (label: string, value: number) => ({ label, value });
export const BREAKDOWNS = {
  daily_sales: { label: "Ventes par jour", rows: dailySales() },
  sales_by_service: { label: "Ventes par service", rows: [R("Dîner", 846_000), R("Déjeuner", 494_000), R("Livraison", 120_000)] },
  sales_by_category: { label: "Ventes par famille", rows: [R("Plats", 612_000), R("Vins", 214_000), R("Entrées", 268_000), R("Cocktails & spiritueux", 118_000), R("Desserts", 152_000), R("Softs & café", 48_000), R("Menus & formules", 48_000)] },
  top_products: { label: "Meilleures ventes de la carte", rows: [R("Magret de canard", 148_000), R("Côte de bœuf à partager", 121_000), R("Formule déjeuner", 96_000), R("Foie gras maison", 74_000), R("Tarte Tatin", 58_000), R("Bordeaux au verre", 52_000)] },
  sales_by_channel: { label: "Ventes par canal", rows: [R("Sur place", 1_296_000), R("Livraison", 120_000), R("À emporter", 44_000)] },
  payments_by_method: { label: "Encaissements par moyen de paiement", rows: [R("Cartes", 978_000), R("Paiements mobiles", 262_000), R("Plateformes de livraison", 120_000), R("Espèces", 100_000)] },
  purchases_by_supplier: { label: "Achats par fournisseur", rows: [R("Grossiste viandes", 142_000), R("Marée", 86_000), R("Caviste importateur", 78_000), R("Primeur", 64_000), R("Épicerie fine", 52_000), R("Boissons & softs", 30_000)] },
};

// Relevés bancaires fictifs (3 mois) : échéances fixes le même jour chaque mois, fournisseurs et encaissements au fil de l'eau.
export function bankTxs(): Tx[] {
  const txs: Tx[] = [];
  const add = (date: string, amount: number, counterparty: string) => txs.push({ tx_date: date, amount, counterparty, account: "HSBC Business" });
  for (const [ym, days] of [["2026-09", 30], ["2026-10", 31], ["2026-11", 30]] as [string, number][]) {
    const d = (n: number) => `${ym}-${String(n).padStart(2, "0")}`;
    add(d(1), -232_000, "Landlord — loyer et charges");
    add(d(7), -290_000, "Salaires");
    add(d(10), -38_000, "MPF (cotisations retraite)");
    add(d(15), -34_000, "CLP Power");
    add(d(20), -18_500, "Towngas");
    add(d(22), -9_800, "Logiciel de caisse");
    add(d(25), -42_000, "Remboursement emprunt travaux");
    for (let n = 1; n <= days; n++) {
      const dow = new Date(`${d(n)}T00:00:00Z`).getUTCDay();
      if (dow !== 0) add(d(n), 52_000 + (dow >= 5 ? 26_000 : 0), "Règlements cartes");
      if (dow === 2 || dow === 5) add(d(n), -52_000, n % 2 ? "Grossiste viandes" : "Marée");
      if (dow === 3) { add(d(n), -19_000, "Caviste importateur"); add(d(n), 27_000, "Plateforme de livraison"); }
      if (dow === 4) add(d(n), -34_000, "Extras et pourboires reversés");
    }
  }
  return txs;
}
export const cashForecast = () => forecastCash(bankTxs(), "2026-11-30", NOV.cash_end)!;

/** Entrée complète de prepareReport pour le mois de novembre. */
export function reportInput(withCash = true) {
  return {
    period: PERIOD, currency: CURRENCY, activity: "restaurant", activityConfig: RESTAURANT_CATALOG,
    sdData: { ...standardized(NOV), breakdowns: BREAKDOWNS, ...(withCash ? { cash_forecast: cashForecast() } : {}) },
    history: [{ period: "2026-10-01", data: standardized(OCT) }, { period: "2026-09-01", data: standardized(SEP) }, { period: "2026-08-01", data: standardized(AUG) }],
  };
}
