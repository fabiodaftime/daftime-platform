import { describe, expect, it } from "vitest";
import { monthLabel, reportPoints, reportReadyEmail } from "../reportNotice";

describe("reportNotice", () => {
  it("nomme le mois en français", () => {
    expect(monthLabel("2026-11-01")).toBe("novembre 2026");
    expect(monthLabel("2026-08-01")).toBe("août 2026");
    expect(monthLabel("n'importe quoi")).toBe("n'importe quoi");
  });

  it("garde les 3 premiers points qui ont un texte", () => {
    const pts = [{ text: " Un " }, { text: "" }, null, { tone: "info" }, { text: "Deux" }, { text: "Trois" }, { text: "Quatre" }];
    expect(reportPoints(pts)).toEqual(["Un", "Deux", "Trois"]);
    expect(reportPoints(undefined)).toEqual([]);
    expect(reportPoints("texte")).toEqual([]);
  });

  it("tutoie, reprend les 3 points et le lien, échappe le HTML", () => {
    const m = reportReadyEmail({
      firstName: "Clara Martin", establishment: "Le <Colvert>", period: "2026-11-01",
      points: ["Ta marge tient à 12 %", "Tes matières pèsent 34 %", "Ta trésorerie passe le loyer"], link: "https://exemple.test/client/abc?tab=dashboard",
    });
    expect(m.subject).toBe("Ton rapport de novembre 2026 est prêt");
    expect(m.text).toContain("Bonjour Clara,");
    expect(m.text).toContain("1. Ta marge tient à 12 %");
    expect(m.text).toContain("3. Ta trésorerie passe le loyer");
    expect(m.text).toContain("https://exemple.test/client/abc?tab=dashboard");
    expect(m.html).toContain("Le &lt;Colvert&gt;");
    expect(m.html).not.toContain("<Colvert>");
    expect(m.html).toContain("Ouvrir mon rapport");
    expect(m.text).not.toMatch(/\bvous\b|\bvotre\b/i);
  });

  it("sans points, l'e-mail renvoie simplement au rapport", () => {
    const m = reportReadyEmail({ establishment: "Error Paris", period: "2026-07-01", points: [], link: "https://exemple.test" });
    expect(m.text.startsWith("Bonjour,")).toBe(true);
    expect(m.text).not.toContain("Les 3 points du mois");
    expect(m.html).not.toContain("<ol");
  });
});
