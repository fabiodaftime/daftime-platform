// @vitest-environment node
import { describe, expect, it } from "vitest";
import { MONTH_MAP_SYSTEM, describeMonthTables, monthMapBaseText, monthTables, monthTablesStructure, monthValues, sanitizeMonthMap, type MonthMap } from "../monthTable.ts";
import { PERFILE_SYSTEM } from "../pieceReading.ts";

// Suivi tenu par le client, tel qu'un classeur le rend en texte : un mois par ligne dans le récapitulatif et les
// feuilles de frais, un mois par colonne dans la feuille des outils. Forme du cas réel du 30 déc. 2026, chiffres inventés.
const SUIVI = [
  "# Feuille: Bilan 2026",
  ",Nombre de Ventes,Ventes Valeur (),Prix Produit (),Total ads (),ROAS,Bénéfice Total (),Marge Net,Litige/Remboursement,Outils/IA,Frais,Team",
  "Janvier,,,,,,0,,,,,",
  "Fevrier,,,,,,0,,,,,",
  "Mars,400,15000,4000,5600,2.68,3900,0.26,30,60,860,450",
  "Avril,1100,40000,11000,18000,2.22,5100,0.13,120,170,2400,4900",
  "Mai,1000,37000,9700,17600,2.1,4600,0.12,150,360,2190,6400",
  "Décembre,,,,,,0,,,,,",
  "Total,2500,92000,24700,41200,2.23,13600,0.15,300,590,5450,11750",
  ",,,,contient total ads + fee applovin,,,,,,,",
  "",
  "# Feuille: Frais",
  ",Shopify,SP,Autres,Somme",
  "2025-12-01,,,,0",
  "Janvier,,,,0",
  "Fevrier,,,,0",
  "Mars,60,800,,860",
  "Avril,200,2200,,2400",
  "Mai,230,1960,,2190",
  "Décembre,,,,0",
  "Total,490,4960,,5450",
  "",
  "# Feuille: Outils",
  ",Janvier,Février,Mars,avril,mai,juin",
  "Notion,,,36,66,80,",
  "Klaviyo,,,24,104,280,",
  "Total,0,0,60,170,360,0",
  "",
  "# Feuille: Team",
  ",Ana,Ben,SOMME,,Name,Salary,Hours/week",
  "Janvier,,,0,,Ana,9.3,40",
  "Fevrier,,,0,,Ben,3.5,40",
  "Mars,450,,450,,,,",
  "Avril,1600,3300,4900,,,,",
  "Mai,1500,4900,6400,,,,",
  "Total,3550,8200,11750,,,,",
].join("\n");
const FILE = "Suivi_P&L_2026-03_2026-11.xlsx";

const tables = monthTables(FILE, SUIVI);
const byLabel = (sheet: string, label: string) => tables.find((t) => t.sheet === sheet)!.series.find((s) => s.label === label)!;

describe("tableau à mois : reconnaissance", () => {
  it("lit un mois par ligne, l'année prise au nom de la feuille", () => {
    const t = tables.find((x) => x.sheet === "Bilan 2026")!;
    expect(t.by).toBe("row");
    expect(t.months).toEqual(["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-12"]);
    expect(byLabel("Bilan 2026", "Total ads ()").values).toEqual({ "2026-03": 5600, "2026-04": 18000, "2026-05": 17600 });
    expect(t.monthLabels["2026-03"]).toBe("Mars");
  });

  it("garde la remarque écrite sous une colonne, et ne prend pas la ligne de total pour un mois", () => {
    expect(byLabel("Bilan 2026", "Total ads ()").note).toBe("contient total ads + fee applovin");
    expect(tables.every((t) => !Object.values(t.monthLabels).includes("Total"))).toBe(true);
  });

  it("enchaîne les mois nommés après un mois daté (décembre 2025, puis janvier 2026)", () => {
    const t = tables.find((x) => x.sheet === "Frais")!;
    expect(t.months).toEqual(["2025-12", "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-12"]);
    expect(byLabel("Frais", "Somme").values["2026-04"]).toBe(2400);
  });

  it("prend l'année au nom du fichier quand ni la feuille ni une date ne la donnent", () => {
    expect(tables.find((x) => x.sheet === "Team")!.months[0]).toBe("2026-01");
  });

  it("lit un mois par colonne", () => {
    const t = tables.find((x) => x.sheet === "Outils")!;
    expect(t.by).toBe("col");
    expect(byLabel("Outils", "Klaviyo").values).toEqual({ "2026-03": 24, "2026-04": 104, "2026-05": 280 });
  });

  it("lit un compte de résultat remis en forme (en-têtes « MARS », « SEPT. », total en fin de ligne)", () => {
    const text = ["Compte de résultat,,,,", "EN USD,MARS,AVRIL,SEPT.,TOTAL 2026", "Chiffre d'affaires,100,200,300,600", "en % du CA,1,1,1,1", "−  Publicité,40,90,150,280"].join("\n");
    const [t] = monthTables("PL.xlsx", text);
    expect(t.by).toBe("col");
    expect(t.corner).toBe("EN USD");
    expect(t.months).toEqual(["2026-03", "2026-04", "2026-09"]);
    expect(t.series.map((s) => s.label)).toEqual(["Chiffre d'affaires", "en % du CA", "− Publicité"]);
    expect(t.series[2].values).toEqual({ "2026-03": 40, "2026-04": 90, "2026-09": 150 });
  });

  it("lit un export par mois (colonne « Month »)", () => {
    const [t] = monthTables("ads.csv", "Month,Spend,Clicks\n2026-01-01,100,10\n2026-02-01,200,20\n2026-03-01,300,30");
    expect(t.by).toBe("row");
    expect(t.series.map((s) => s.label)).toEqual(["Spend", "Clicks"]);
  });

  it("ne prend pas une liste datée pour un tableau à mois", () => {
    expect(monthTables("ventes.csv", "Day,Orders,Net sales\n2026-03-01,3,100\n2026-03-02,4,120\n2026-03-03,5,150\n2026-04-01,2,80")).toEqual([]);
    expect(monthTables("releve.csv", "Date,Libellé,Montant\n2026-01-03,Loyer,-1200\n2026-01-05,Vente,300")).toEqual([]);
  });

  it("ne devine pas l'année de mois nommés sans aucune année", () => {
    expect(monthTables("suivi.csv", ",Ventes\nJanvier,10\nFevrier,20\nMars,30")).toEqual([]);
  });
});

// Classement tel que l'IA le rend (repères des séries), avec ses erreurs possibles.
const sid = (sheet: string, label: string) => byLabel(sheet, label).id;
const IDS = ["ca", "cogs", "ads_total", "payment_fees", "other_opex", "payroll", "orders", "refunds"];
const RAW = {
  source_type: "pnl", currency: "usd",
  fields: [
    { id: "orders", series: [sid("Bilan 2026", "Nombre de Ventes")], reason: "" },
    { id: "cogs", series: [sid("Bilan 2026", "Prix Produit ()")], reason: "" },
    { id: "ads_total", series: [sid("Bilan 2026", "Total ads ()")], reason: "" },
    { id: "payment_fees", series: [sid("Bilan 2026", "Frais"), sid("Frais", "Somme")], reason: "le total, vu deux fois" },
    { id: "other_opex", series: [sid("Outils", "Notion"), sid("Outils", "Klaviyo")], reason: "détail additionné" },
    { id: "payroll", series: [sid("Team", "SOMME")], reason: "" },
    { id: "refunds", series: [sid("Bilan 2026", "Total ads ()")], reason: "série déjà prise" },
    { id: "cogs", series: [sid("Bilan 2026", "Ventes Valeur ()")], reason: "poste déjà alimenté" },
    { id: "ebitda", series: [sid("Bilan 2026", "Bénéfice Total ()")], reason: "poste inconnu" },
    { id: "ca", series: ["T9.S9"], reason: "série inconnue" },
  ],
};
const map = sanitizeMonthMap(RAW, tables, IDS);

describe("tableau à mois : classement", () => {
  it("ne garde que des postes et des séries connus, chacun une seule fois", () => {
    expect(map.fields.map((f) => f.id)).toEqual(["orders", "cogs", "ads_total", "payment_fees", "other_opex", "payroll"]);
    expect(map.fields.find((f) => f.id === "cogs")!.labels).toEqual(["Prix Produit ()"]);
    expect(map.currency).toBe("USD");
    expect(map.source_type).toBe("pnl");
  });

  it("n'additionne pas le total d'une feuille et sa reprise dans le récapitulatif", () => {
    expect(map.fields.find((f) => f.id === "payment_fees")!.labels).toEqual(["Frais"]);
  });

  it("rend un classement vide, sans erreur, pour une réponse inutilisable", () => {
    expect(sanitizeMonthMap(null, tables, IDS)).toEqual({ source_type: "other", currency: null, fields: [] });
    expect(sanitizeMonthMap({ currency: "dollars", fields: "x" }, tables, IDS).currency).toBeNull();
  });

  it("décrit chaque série à l'IA avec son repère, sa remarque et ses valeurs", () => {
    const d = describeMonthTables(FILE, tables);
    expect(d).toContain(`FICHIER : ${FILE}`);
    expect(d).toContain("feuille « Bilan 2026 » : un mois par ligne, de 2026-01 à 2026-12");
    expect(d).toContain("« Total ads () » [note du fichier : contient total ads + fee applovin] : 2026-03 5600 ; 2026-04 18000 ; 2026-05 17600");
  });
});

describe("tableau à mois : valeurs d'un mois", () => {
  it("relève les cellules du mois, avec l'endroit exact", () => {
    const v = monthValues(tables, map, "2026-04-01");
    expect(v.covered).toBe(true);
    expect(v.values).toEqual({ orders: 1100, cogs: 11000, ads_total: 18000, payment_fees: 2400, other_opex: 170, payroll: 4900 });
    expect(v.sources.ads_total).toBe("feuille « Bilan 2026 », ligne « Avril », colonne « Total ads () »");
    expect(v.sources.other_opex).toBe("feuille « Outils », ligne « Notion », colonne « avril » + feuille « Outils », ligne « Klaviyo », colonne « avril » (additionnées)");
  });

  it("donne le même classement à tous les mois", () => {
    const months = ["2026-03-01", "2026-04-01", "2026-05-01"].map((p) => monthValues(tables, map, p));
    expect(months.map((v) => Object.keys(v.values))).toEqual(Array(3).fill(["orders", "cogs", "ads_total", "payment_fees", "other_opex", "payroll"]));
    expect(months.map((v) => v.values.ads_total)).toEqual([5600, 18000, 17600]);
  });

  it("ne prend pas pour un mois à zéro une ligne laissée vide dont les formules affichent 0", () => {
    for (const p of ["2026-01-01", "2026-12-01", "2025-12-01"]) expect(monthValues(tables, map, p)).toEqual({ covered: false, values: {}, sources: {} });
  });

  it("dit non couvert un mois absent du document", () => {
    expect(monthValues(tables, map, "2027-03-01").covered).toBe(false);
  });

  it("garde un vrai zéro dans un mois qui porte des montants", () => {
    const [t] = monthTables("ads.csv", "Month,Spend,Refunds\n2026-01-01,100,0\n2026-02-01,200,5\n2026-03-01,300,");
    const m: MonthMap = { source_type: "other", currency: null, fields: [
      { id: "ads_total", series: [t.series[0].id], labels: ["Spend"] }, { id: "refunds", series: [t.series[1].id], labels: ["Refunds"] }] };
    expect(monthValues([t], m, "2026-01-01").values).toEqual({ ads_total: 100, refunds: 0 });
    expect(monthValues([t], m, "2026-03-01").values).toEqual({ ads_total: 300 });
  });
});

describe("tableau à mois : mémoire du classement", () => {
  const lines = [{ id: "ca", label: "Chiffre d'affaires net", section: "revenue" }, { id: "ads_total", label: "Dépense publicitaire totale", section: "costs" }];

  it("garde la même structure quand le même tableau revient avec un mois de plus", () => {
    const next = SUIVI.replace("Décembre,,,,,,0,,,,,", "Juin,1200,46000,11700,22000,2.1,4500,0.1,185,346,2580,5500\nDécembre,,,,,,0,,,,,");
    expect(monthTablesStructure(monthTables(FILE, next))).toBe(monthTablesStructure(tables));
  });

  it("change de structure quand une série est ajoutée ou renommée", () => {
    expect(monthTablesStructure(monthTables(FILE, SUIVI.replace("Total ads ()", "Pub Meta")))).not.toBe(monthTablesStructure(tables));
  });

  it("ne dépend ni du mois lu ni du résumé du dossier, mais des postes, des règles de lecture et de la note de la pièce", () => {
    const base = { activity: "ecommerce", lines, params: {}, piece: {} };
    const k = monthMapBaseText(base);
    expect(monthMapBaseText({ ...base })).toBe(k);
    expect(monthMapBaseText({ ...base, lines: lines.slice(0, 1) })).not.toBe(k);
    expect(monthMapBaseText({ ...base, params: { reading_rules: "x" } })).not.toBe(k);
    expect(monthMapBaseText({ ...base, piece: { note: "les ventes sont TTC" } })).not.toBe(k);
  });

  it("ne demande aucun montant à l'IA et laisse intacte la consigne de lecture d'une pièce", () => {
    const sys = MONTH_MAP_SYSTEM("ecommerce", lines, "");
    expect(sys).toContain("Tu ne recopies AUCUN montant");
    expect(sys).toContain("- ads_total : Dépense publicitaire totale");
    // La consigne de lecture mois par mois sert de clé aux lectures déjà gardées : elle ne doit pas bouger.
    expect(PERFILE_SYSTEM("ecommerce", lines, "", "2026-03-01")).toContain("MOIS CIBLE : 2026-03");
  });
});
