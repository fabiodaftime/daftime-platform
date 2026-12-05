import { describe, expect, it } from "vitest";
import { chunks, feedbackGuidance, guessKind, matchByTitle, nameTokens, peopleInTitle, toSeconds, transcriptText } from "../calls";

const CLIENTS = [
  { id: "prime", name: "Digit - Prime Circle Group" },
  { id: "colvert", name: "Le Colvert" },
  { id: "pavillon", name: "Le Pavillon Démo" },
  { id: "athletic", name: "Athletic Spot" },
];

describe("rattachement d'un call à son dossier", () => {
  it("reconnaît le dossier nommé dans l'intitulé Plaud", () => {
    expect(matchByTitle("12-03 Flo Prime Circle", CLIENTS).id).toBe("prime");
    expect(matchByTitle("Point mensuel Le Colvert - novembre", CLIENTS).id).toBe("colvert");
    expect(matchByTitle("05-22 Catch up Athletic Spot reporting", CLIENTS).id).toBe("athletic");
  });
  it("ne rattache rien sur un mot générique ou un intitulé sans nom", () => {
    expect(matchByTitle("Intro Call - Daftime Hong Kong (20min)", CLIENTS).id).toBeNull();
    expect(matchByTitle("Réunion : devis mensuel et déclaration de TVA", CLIENTS).id).toBeNull();
    expect(nameTokens("Le Pavillon Démo")).toEqual(["pavillon"]);
  });
  it("laisse à classer quand deux dossiers se valent", () => {
    const r = matchByTitle("Prime Circle", [...CLIENTS, { id: "prime2", name: "Prime Circle Ventures" }]);
    expect(r.id).toBeNull();
    expect(r.candidates).toEqual(expect.arrayContaining(["prime", "prime2"]));
  });
  it("lit les personnes d'un intitulé cal.com", () => {
    expect(peopleInTitle("12-03 Intro Call - Daftime Hong Kong (20min) between Fabio VIEIRA and Mohand Touazi")).toEqual(["Fabio VIEIRA", "Mohand Touazi"]);
  });
});

describe("type de call", () => {
  it("découverte, premier call ou rendu mensuel", () => {
    expect(guessKind("Intro Call - Daftime Hong Kong", { priorCalls: 3, hasPublished: true })).toBe("onboarding");
    expect(guessKind("12-03 Flo Prime Circle", { priorCalls: 0, hasPublished: false })).toBe("onboarding");
    expect(guessKind("12-03 Flo Prime Circle", { priorCalls: 4, hasPublished: true })).toBe("mensuel");
    expect(guessKind("Point mensuel Le Colvert", { priorCalls: 0, hasPublished: false })).toBe("mensuel");
    expect(guessKind("Le Colvert", { priorCalls: 2, hasPublished: false })).toBe("autre");
  });
});

describe("lecture de la transcription", () => {
  it("garde un texte tel quel, entier", () => {
    const t = "Fabio : bonjour\n".repeat(5000);
    expect(transcriptText(t)).toBe(t.trim());
  });
  it("met en forme une liste de répliques (Plaud, Zapier)", () => {
    const u = [
      { speaker: "Fabio", content: "Tu as vu le rapport ?", start_time: 65000 },
      { speaker: "Client", content: "Oui, j'aurais mis le coût matière par semaine.", start_time: 72 },
    ];
    expect(transcriptText(u)).toBe("[1:05] Fabio : Tu as vu le rapport ?\n[1:12] Client : Oui, j'aurais mis le coût matière par semaine.");
    expect(transcriptText({ transcript: JSON.stringify(u) })).toContain("[1:12] Client");
  });
  it("lit les repères de temps", () => {
    expect(toSeconds("12:34")).toBe(754);
    expect(toSeconds("1:02:03")).toBe(3723);
    expect(toSeconds(72)).toBe(72);
    expect(toSeconds(65000)).toBe(65);
    expect(toSeconds("abc")).toBeNull();
  });
  it("découpe un très long call sans rien perdre", () => {
    const t = Array.from({ length: 3000 }, (_, i) => `ligne ${i} : propos du client`).join("\n");
    const parts = chunks(t, 20_000);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.length <= 20_000)).toBe(true);
    expect(parts.join("\n")).toBe(t);
  });
});

describe("retours du client dans la génération", () => {
  it("écrit les retours actifs, le plus récent d'abord, avec les mots du client", () => {
    const g = feedbackGuidance([
      { category: "ajouter", request: "Ajouter le coût matière par semaine", quote: "j'aurais mis le coût matière par semaine", call: { started_at: "2026-12-03T10:00:00Z" } },
      { category: "donnee", request: "Afficher le CA par serveur", quote: null, created_at: "2026-11-02T10:00:00Z" },
    ]);
    expect(g).toContain("[à ajouter] Ajouter le coût matière par semaine (call du 03/12/2026) — le client : « j'aurais mis le coût matière par semaine »");
    expect(g).toContain("[donnée à obtenir] Afficher le CA par serveur (call du 02/11/2026)");
    expect(g.indexOf("coût matière")).toBeLessThan(g.indexOf("CA par serveur"));
    expect(feedbackGuidance([])).toBe("");
  });
});
