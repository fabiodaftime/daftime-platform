import { describe, expect, it } from "vitest";
import { freeFileName, kindsForLabel, MAX_REMINDERS, missingItems, missingRequired, nextReminderAt, postponeAfterUpload, progress, reminderEmail, reminderText } from "../docRequests";

describe("données attendues", () => {
  it("nature de fichier d'après le libellé de l'aide-mémoire", () => {
    expect(kindsForLabel("Rapport de caisse du mois", "Z de clôture mensuel")).toEqual(["pos"]);
    expect(kindsForLabel("Relevés bancaires du mois")).toEqual(["bank"]);
    expect(kindsForLabel("Ventes par famille et par article")).toEqual(["pos_detail"]);
    expect(kindsForLabel("Relevés des plateformes de livraison")).toContain("delivery");
    expect(kindsForLabel("Factures fournisseurs matières")).toEqual(["purchases"]);
    expect(kindsForLabel("Inventaire de fin de mois")).toEqual(["inventory"]);
    expect(kindsForLabel("Journal de paie ou récapitulatif des salaires")).toEqual(["payroll"]);
    expect(kindsForLabel("Bail et dernier avis de loyer")).toEqual(["rent"]);
    expect(kindsForLabel("Relevés du terminal de paiement")).toEqual(["psp"]);
    expect(kindsForLabel("Nombre de couverts")).toEqual([]);
  });

  it("progression et manquants obligatoires", () => {
    const items = [
      { required: true, status: "recu" as const }, { required: true, status: "attendu" as const },
      { required: false, status: "attendu" as const }, { required: true, status: "non_dispo" as const },
    ];
    expect(progress(items)).toEqual({ required: 3, requiredDone: 2, total: 4, done: 2 });
    expect(missingRequired(items)).toHaveLength(1);
  });

  it("une pièce à refaire compte comme manquante et dit pourquoi dans les relances", () => {
    const items = [
      { label: "Relevé bancaire", required: true, status: "a_refaire" as const, redo_reason: "la page 2 manque" },
      { label: "Z de caisse", required: true, status: "recu" as const, redo_reason: null },
      { label: "Inventaire", required: false, status: "attendu" as const, redo_reason: null },
    ];
    expect(progress(items)).toEqual({ required: 2, requiredDone: 1, total: 3, done: 1 });
    expect(missingRequired(items)).toHaveLength(1);
    const missing = missingItems(items);
    expect(missing).toEqual([{ label: "Relevé bancaire", required: true, redo: "la page 2 manque" }, { label: "Inventaire", required: false }]);
    const text = reminderText({ establishment: "Le Pavillon", link: "https://x/depot/t", missing });
    expect(text).toContain("• Relevé bancaire (à refaire : la page 2 manque)");
    expect(text).toContain("• Inventaire");
    expect(reminderEmail({ establishment: "Le Pavillon", link: "https://x/depot/t", missing }).html).toContain("Relevé bancaire (à refaire : la page 2 manque)");
  });

  it("calendrier des relances : J+2, J+5, J+10 puis plus rien", () => {
    const start = new Date("2026-12-05T15:00:00Z");
    expect(nextReminderAt(0, start)).toBe("2026-12-07T08:00:00.000Z");
    expect(nextReminderAt(1, new Date("2026-12-07T08:05:00Z"))).toBe("2026-12-10T08:00:00.000Z");
    expect(nextReminderAt(2, new Date("2026-12-10T08:05:00Z"))).toBe("2026-12-15T08:00:00.000Z");
    expect(nextReminderAt(MAX_REMINDERS, start)).toBeNull();
  });

  it("un dépôt repousse la relance d'au moins deux jours", () => {
    const now = new Date("2026-12-06T10:00:00Z");
    expect(postponeAfterUpload("2026-12-07T08:00:00.000Z", now)).toBe("2026-12-08T08:00:00.000Z");
    expect(postponeAfterUpload("2026-12-12T08:00:00.000Z", now)).toBe("2026-12-12T08:00:00.000Z");
    expect(postponeAfterUpload(null, now)).toBeNull();
  });

  it("messages sans tiret long, avec la liste et le lien", () => {
    const input = { firstName: "Sejourne Guillaume", establishment: "Le colvert", link: "https://x.test/depot/abc",
      missing: [{ label: "Rapport de caisse du mois", required: true }, { label: "Inventaire <fin>", required: false }] };
    const t = reminderText(input);
    expect(t).toContain("Bonjour Sejourne,");
    expect(t).toContain("• Rapport de caisse du mois");
    expect(t).toContain("facultatif");
    expect(t).toContain("https://x.test/depot/abc");
    const m = reminderEmail({ ...input, n: 3 });
    expect(m.subject).toBe("Dernier rappel : tes documents pour Le colvert");
    expect(m.html).toContain("Inventaire &lt;fin&gt;");
    for (const s of [t, m.html, m.subject]) expect(s).not.toContain("—");
  });

  it("nom de fichier libre dans le mois", () => {
    expect(freeFileName("caisse.pdf", [])).toBe("caisse.pdf");
    expect(freeFileName("caisse.pdf", ["Caisse.pdf", "caisse (2).pdf"])).toBe("caisse (3).pdf");
    expect(freeFileName("notes", ["notes"])).toBe("notes (2)");
  });
});
