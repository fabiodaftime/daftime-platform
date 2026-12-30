import { describe, expect, it } from "vitest";
import { monthColumnsRange, sliceForMonth } from "../monthColumns.ts";
import { detectSource } from "../detectSource.ts";
import * as XLSX from "xlsx";
import { workbookToText } from "../xlsxText.ts";

// Compte de résultat annuel : postes en lignes, un mois par colonne, total en dernière colonne.
const PNL = [
  "Compte de résultat,,,,,",
  ",2025-01-31,2025-02-28,2025-03-31,2025-04-30,Total",
  "Chiffre d'affaires,1000,2000,3000,4000,10000",
  "Achats de marchandises,-400,-800,-1200,-1600,-4000",
  "Salaires,-300,-300,-300,-300,-1200",
  "Résultat,300,900,1500,2100,4800",
].join("\n");

describe("tableau à colonnes mensuelles", () => {
  it("dit les mois couverts", () => {
    expect(monthColumnsRange("P&L.xlsx", PNL)).toEqual({ from: "2025-01-01", to: "2025-04-30" });
  });

  it("ne garde que la colonne du mois lu, sans le total ni les autres mois", () => {
    const s = sliceForMonth("P&L.xlsx", PNL, "2025-03-01")!;
    expect(s.covered).toBe(true);
    expect(s.text).toContain("Chiffre d'affaires,3000");
    expect(s.text).toContain("Salaires,-300");
    expect(s.text).not.toContain("10000");
    expect(s.text).not.toContain("2000");
    expect(s.text).not.toContain("4800");
    expect(s.months).toEqual(["2025-01-01", "2025-02-01", "2025-03-01", "2025-04-01"]);
  });

  it("dit quand le document ne porte pas le mois", () => {
    const s = sliceForMonth("P&L.xlsx", PNL, "2025-09-01")!;
    expect(s.covered).toBe(false);
    expect(s.text).toBe("");
  });

  it("laisse intact un document sans colonnes mensuelles", () => {
    expect(sliceForMonth("releve.csv", "Date,Libellé,Montant\n2025-01-03,Loyer,-1200\n2025-01-05,Vente,300", "2025-01-01")).toBeNull();
    expect(monthColumnsRange("releve.csv", "Date,Libellé,Montant\n2025-01-03,Loyer,-1200")).toBeNull();
  });

  it("lit les en-têtes « Jan 2025 », « févr. 25 »", () => {
    const t = "Poste,Jan 2025,Feb 2025,Mar 2025\nSales,10,20,30";
    expect(sliceForMonth("pnl.csv", t, "2025-02-01")!.text).toContain("Sales,20");
  });

  it("en-têtes sans année : année prise dans le nom du fichier, sinon rien n'est découpé", () => {
    const t = "Poste,Jan,Feb,Mar,Apr\nSales,10,20,30,40";
    expect(sliceForMonth("PNL 2025.csv", t, "2025-03-01")!.text).toContain("Sales,30");
    expect(monthColumnsRange("PNL 2025.csv", t)).toEqual({ from: "2025-01-01", to: "2025-04-30" });
    expect(sliceForMonth("PNL.csv", t, "2025-03-01")).toBeNull();
    // Deux années dans le nom : laquelle ? Rien n'est découpé.
    expect(sliceForMonth("PNL 2024 2025.csv", t, "2025-03-01")).toBeNull();
  });

  it("en-têtes sans année : année écrite au-dessus des en-têtes", () => {
    const t = "Exercice 2025,,,\nPoste,Janv,Févr,Mars\nVentes,10,20,30";
    expect(sliceForMonth("pnl.csv", t, "2025-01-01")!.text).toContain("Ventes,10");
  });

  it("exercice à cheval sans année : pas de découpage", () => {
    const t = "Poste,Nov,Dec,Jan,Feb\nSales,10,20,30,40";
    expect(sliceForMonth("PNL 2025.csv", t, "2025-01-01")).toBeNull();
  });

  it("colonnes de jours ou blocs réel / budget côte à côte : pas de découpage", () => {
    const days = "Article,2025-01-01,2025-01-02,2025-01-03\nCafé,3,4,5";
    expect(sliceForMonth("ventes.csv", days, "2025-01-01")).toBeNull();
    const twice = "Poste,Jan 2025,Feb 2025,Mar 2025,Jan 2025,Feb 2025,Mar 2025\nCA,1,2,3,4,5,6";
    expect(sliceForMonth("budget.csv", twice, "2025-01-01")).toBeNull();
  });

  it("garde les sous-colonnes du mois (réel, %)", () => {
    const t = "Poste,2025-01,,2025-02,,2025-03,\n,Réel,%,Réel,%,Réel,%\nCA,100,1,200,1,300,1\nPub,-20,0.2,-50,0.25,-90,0.3";
    const s = sliceForMonth("pnl.csv", t, "2025-02-01")!;
    expect(s.text).toContain("Pub,-50,0.25");
    expect(s.text).not.toContain("-90");
  });

  it("classeur à plusieurs feuilles : la feuille du mois d'abord, les autres feuilles gardées", () => {
    const wb = `# Feuille: Notes\nHypothèse,Valeur\nTaux de TVA,20\n\n# Feuille: P&L\n${PNL}`;
    const s = sliceForMonth("classeur.xlsx", wb, "2025-02-01")!;
    expect(s.covered).toBe(true);
    expect(s.text.indexOf("# Feuille: P&L")).toBeLessThan(s.text.indexOf("# Feuille: Notes"));
    expect(s.text).toContain("Taux de TVA,20");
    // Le mois n'est dans aucune feuille, mais une autre feuille reste à lire : le document n'est pas écarté.
    expect(sliceForMonth("classeur.xlsx", wb, "2026-02-01")!.text).toContain("Taux de TVA,20");
  });

  it("au dépôt : la plage couverte est reconnue et marquée « par mois »", () => {
    const d = detectSource("P&L annuel.xlsx", PNL);
    expect(d.from).toBe("2025-01-01");
    expect(d.to).toBe("2025-04-30");
    expect(d.by_month).toBe(true);
    expect(detectSource("releve.csv", "Date,Libellé,Montant\n2025-01-03,Loyer,-1200").by_month).toBeUndefined();
  });

  it("classeur Excel réel : en-têtes en dates de fin de mois, 12 mois et un total", () => {
    const head: unknown[] = ["P&L 2025"];
    for (let m = 0; m < 12; m++) head.push(new Date(Date.UTC(2025, m + 1, 0, 12)));
    head.push("Total");
    const line = (label: string, f: (m: number) => number) => { const v = Array.from({ length: 12 }, (_, m) => f(m)); return [label, ...v, v.reduce((a, b) => a + b, 0)]; };
    const ws = XLSX.utils.aoa_to_sheet([head, line("Net sales", (m) => 10000 + m * 1000), line("Advertising", (m) => -(2000 + m * 100)), line("Payroll", () => -1500)], { cellDates: true });
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "P&L");
    const text = workbookToText(XLSX, new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" })));
    expect(monthColumnsRange("pnl.xlsx", text)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
    const s = sliceForMonth("pnl.xlsx", text, "2025-07-01")!;
    expect(s.months).toHaveLength(12);
    expect(s.text).toContain("Net sales,16000");
    expect(s.text).toContain("Advertising,-2600");
    expect(s.text).not.toContain("186000"); // total annuel du CA
  });
});

// Compte de résultat à UN MOIS PAR LIGNE (forme du classeur lu le 30 déc. 2026) : ses montants à décimales
// (« 1212.2 », « 9697.6 ») ont la forme « AAAA.MM ». Ils étaient pris pour des en-têtes de mois : la pièce passait
// pour couvrir « février 1212 → juin 9697 », et sa feuille principale n'était plus lue pour aucun vrai mois.
describe("montants pris pour des mois", () => {
  const BY_ROW = [
    "# Feuille: Bilan 2026",
    ",Nombre de Ventes,Ventes Valeur (),Total ads (),Marwen,Sylvain,Bénéfice après Marwen ()",
    "2025-12-01,,,,,,",
    "Juillet,695,29231,13529,1579.6,789.8,6318.4",
    "Aout,1738,71537,37396,2424.4,1212.2,9697.6",
    "Septembre,4413,172339,83042,4859.8,2429.9,19439.2",
    "Total,6846,273107,133967,8863.8,4431.9,35455.2",
    "",
    "# Feuille: Outils",
    ",Janvier,Février,Mars,avril,mai,juin,juillet,août,septembre,octobre,novembre,décembre",
    "Klaviyo,,,,,,,20,70,130,220,375,",
    "Total,0,0,0,0,0,0,76,120,180,270,425,0",
  ].join("\n");
  const NAME = "Shop_P&L_2026-07_2026-11_en_USD.xlsx";

  it("ne prend plus une ligne de montants pour des en-têtes de mois", () => {
    expect(monthColumnsRange(NAME, BY_ROW)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(monthColumnsRange("pnl.xlsx", BY_ROW.split("\n\n")[0])).toBeNull();
  });
  it("garde la feuille à un mois par ligne entière pour le mois lu, et la colonne du mois de l'autre feuille", () => {
    const s = sliceForMonth(NAME, BY_ROW, "2026-08-01")!;
    expect(s.covered).toBe(true);
    expect(s.months).toHaveLength(12);
    expect(s.text).toContain("Aout,1738,71537,37396");
    expect(s.text).toContain("Klaviyo,70");
    expect(s.text).not.toContain("Klaviyo,,,,,,,20");
  });
  it("refuse des en-têtes de mois rangés dans le désordre", () => {
    const messy = ["Poste,2026-03,2026-01,2026-02,Total", "CA,3,1,2,6"].join("\n");
    expect(monthColumnsRange("x.csv", messy)).toBeNull();
    const desc = ["Poste,2026-03,2026-02,2026-01,Total", "CA,3,2,1,6"].join("\n");
    expect(monthColumnsRange("x.csv", desc)).toEqual({ from: "2026-01-01", to: "2026-03-31" });
  });
});
