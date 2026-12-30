// @vitest-environment node
// Gros rapports par jour ou par mois : seules les lignes du mois lu sont chargées.
// (Environnement node : le Blob de jsdom n'a pas de lecture au fil de l'eau, celui de Deno et de Node oui.)
import { describe, expect, it } from "vitest";
import { CsvRecords, fieldAt, monthRowsOfBlob, monthRowsOfText, monthsOfColumn, periodColumn } from "../bigCsv.ts";
import { parseCsv, parseFile } from "../parsers.ts";

const HEAD = `"Month","Sale ID","Order name","Product title at time of sale","Product variant title at time of sale","Cost of goods sold"`;
const line = (m: string, n: number, title = "Korean Scalp Revival Bar", cost = "5.2") => `"${m}",${22400000000000 + n},"#${n}","${title.replace(/"/g, '""')}",,${cost}`;
const ctx = (period: string) => ({ reporting: "USD", factor: { USD: 1 }, period, activity: "ecommerce" });

describe("fieldAt, periodColumn", () => {
  it("lit un champ sans découper la ligne, guillemets et virgules compris", () => {
    const rec = `"2026-05-01",123,"#26054","Bar ""Men"", 2 pack",,5.2`;
    expect(fieldAt(rec, 0)).toBe("2026-05-01");
    expect(fieldAt(rec, 1)).toBe("123");
    expect(fieldAt(rec, 3)).toBe('Bar "Men", 2 pack');
    expect(fieldAt(rec, 4)).toBe("");
    expect(fieldAt(rec, 5)).toBe("5.2");
    expect(fieldAt(rec, 9)).toBe("");
    expect(fieldAt("a,b,", 2)).toBe("");
  });
  it("donne le même champ que la découpe complète", () => {
    const rec = `x,"a,b","c""d",,z`;
    const full = parseCsv(rec)[0];
    for (let k = 0; k < full.length; k++) expect(fieldAt(rec, k)).toBe(full[k]);
  });
  it("ne reconnaît que « Month » et « Day » comme colonne de période", () => {
    expect(periodColumn(HEAD)).toBe(0);
    expect(periodColumn(`"Order name","Day","Net sales"`)).toBe(1);
    expect(periodColumn(`Date,Amount,Balance`)).toBe(-1);
    expect(periodColumn(`"Month (previous_year)","Orders"`)).toBe(-1);
  });
});

describe("CsvRecords", () => {
  it("rend les mêmes enregistrements quel que soit le découpage en morceaux", () => {
    const text = `a,b\r\n1,"x\ny"\r\n2,"p ""q"" r"\n\n3,z`;
    const whole: string[] = [];
    const w = new CsvRecords((r) => whole.push(r)); w.push(text); w.end();
    expect(whole).toEqual(["a,b", `1,"x\ny"`, `2,"p ""q"" r"`, "3,z"]);
    for (const size of [1, 2, 3, 5, 7]) {
      const got: string[] = [];
      const c = new CsvRecords((r) => got.push(r));
      for (let i = 0; i < text.length; i += size) c.push(text.slice(i, i + size));
      c.end();
      // Un retour chariot coupé entre deux morceaux reste dans la ligne : seul ce cas diffère, et il est sans effet
      // sur les champs lus (la date est en tête de ligne).
      expect(got.map((r) => r.replace(/\r/g, ""))).toEqual(whole);
    }
  });
});

describe("lignes du mois d'un gros rapport", () => {
  const text = [HEAD, `"2026-01-01",,,,,`, line("2026-05-01", 1), line("2026-05-01", 2, "Korean Scalp Repair Bar for Men", "10.4"),
    line("2026-06-01", 3), line("2026-06-01", 4, 'Bar "Duo", 2 pack', "2.6"), `,999,"#sans date","Ligne sans date",,1`, line("2026-07-01", 5)].join("\n") + "\n";

  it("garde l'en-tête, les lignes du mois et les lignes sans date", () => {
    const m = monthRowsOfText(text, "2026-06")!;
    expect(m.total).toBe(7);
    expect(m.kept).toBe(3);
    const rows = parseCsv(m.text);
    expect(rows[0][0]).toBe("Month");
    expect(rows.slice(1).map((r) => r[2])).toEqual(["#3", "#4", "#sans date"]);
    expect(rows[2][3]).toBe('Bar "Duo", 2 pack');
  });
  it("donne au lecteur Shopify le même coût du mois que le fichier entier", () => {
    for (const ym of ["2026-05", "2026-06", "2026-07", "2026-09"]) {
      const whole = parseFile("Cost of goods sold by order - 2026-01-01 - 2026-12-29.csv", text, ctx(`${ym}-01`));
      const cut = parseFile("Cost of goods sold by order - 2026-01-01 - 2026-12-29.csv", monthRowsOfText(text, ym)!.text, ctx(`${ym}-01`));
      expect(cut?.parser).toBe("shopify");
      expect(cut?.values).toEqual(whole?.values);
      expect(cut?.aux?.cogsLines).toBe(whole?.aux?.cogsLines);
    }
  });
  it("ne filtre pas un fichier sans colonne « Month » ou « Day » (relevé, liste de commandes)", () => {
    expect(monthRowsOfText(`Date,Label,Amount,Balance\n2026-05-02,Loyer,-1200,3400\n2026-06-02,Loyer,-1200,2200\n`, "2026-06")).toBeNull();
  });
  it("retire la marque d'ordre d'octets en tête de fichier", () => {
    expect(monthRowsOfText("\ufeff" + text, "2026-07")!.kept).toBe(2);
  });
  it("lit un fichier au fil de l'eau : même résultat que le texte entier", async () => {
    const m = await monthRowsOfBlob(new Blob([text]), "2026-05");
    expect(m).toEqual(monthRowsOfText(text, "2026-05"));
    expect(await monthRowsOfBlob(new Blob(["Date,Amount\n2026-05-02,1\n"]), "2026-05")).toBeNull();
  });
  it("tient un export de 400 000 ventes sans le découper en entier", async () => {
    const months = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];
    const parts = [HEAD];
    for (let i = 0; i < 400_000; i++) parts.push(line(`2026-${months[Math.floor(i / 33_334)]}-01`, i));
    const big = parts.join("\n") + "\n";
    expect(big.length).toBeGreaterThan(25_000_000);
    const t0 = performance.now();
    const m = (await monthRowsOfBlob(new Blob([big]), "2026-11"))!;
    const ms = performance.now() - t0;
    expect(m.total).toBe(400_000);
    expect(m.kept).toBe(33_334);
    expect(m.text.length).toBeLessThan(3_000_000);
    expect(ms).toBeLessThan(3000);
    const p = parseFile("Yoracare_COGS_by_order_2026-01-01_2026-12-29.csv", m.text, ctx("2026-11-01"));
    expect(p?.values.cogs).toBeCloseTo(33_334 * 5.2, 1);
    console.log(`400 000 lignes (${(big.length / 1e6).toFixed(1)} Mo) filtrées en ${Math.round(ms)} ms`);
  });
});

describe("mois couverts par un grand fichier", () => {
  it("compte les lignes de chaque mois sur toute la colonne", () => {
    const text = ["Day,Orders", "2026-01-03,4", "2026-01-28,2", "15/02/2026,1", "n/a,0", "2026-03-09,7"].join("\n");
    const m = monthsOfColumn(text, 0);
    expect([...m.keys()].sort()).toEqual(["2026-01", "2026-02", "2026-03"]);
    expect(m.get("2026-01")).toEqual({ n: 2, min: "2026-01-03", max: "2026-01-28" });
    expect(m.get("2026-02")).toEqual({ n: 1, min: "2026-02-15", max: "2026-02-15" });
  });
});
