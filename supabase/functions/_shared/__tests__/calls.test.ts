import { describe, expect, it } from "vitest";
import { chunks, feedbackGuidance, geminiParts, guessKind, guestsInTitle, leadForSlot, matchByTitle, nameTokens, parseGeminiTitle, peopleInTitle, samePerson, toSeconds, transcriptText } from "../calls";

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
  it("reconnaît un dossier par son premier mot distinctif", () => {
    const all = [...CLIENTS, { id: "skalis", name: "Skalis Middle East" }, { id: "cw", name: "CW Partners" }];
    expect(matchByTitle("Dashboard Skalis Dubaï - Présentation mensuelle", all).id).toBe("skalis");
    expect(matchByTitle("Intro Call - Daftime Group (Yann Bourrel)", all).id).toBeNull();
    expect(matchByTitle("Daftime X Mango SSL : Catch-up projet JV HK", all).id).toBeNull();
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

describe("rendez-vous à la même heure que le call", () => {
  const TEAM = ["Fabio Vieira"];
  const andre = { id: "andre", name: "André Martin" };

  it("ne rattache pas le call d'une autre personne au seul rendez-vous du créneau", () => {
    expect(leadForSlot("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Loïs", [andre], TEAM)).toBeNull();
    expect(leadForSlot("Intro Call - Daftime Group (Sabrina FILALI)", [{ id: "autre", name: "Karim Benali" }], TEAM)).toBeNull();
    // Même sans connaître l'équipe : ni l'hôte ni l'invité ne sont ce prospect.
    expect(leadForSlot("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Loïs", [andre])).toBeNull();
  });
  it("rattache quand l'intitulé nomme bien le prospect du rendez-vous", () => {
    const ayme = { id: "ayme", name: "Ayme" };
    expect(leadForSlot("Intro Call - Daftime Advisory between Fabio VIEIRA and Ayme", [ayme], TEAM)).toBe(ayme);
    expect(leadForSlot("Intro Call - Daftime Advisory between Fabio VIEIRA and Ayme", [andre, ayme], TEAM)).toBe(ayme);
    const sabrina = { id: "sabrina", name: "Filali Sabrina" };
    expect(leadForSlot("Intro Call - Daftime Group (Sabrina FILALI)", [sabrina], TEAM)).toBe(sabrina);
  });
  it("compare les noms avec souplesse : casse, accents, prénom seul ou nom complet, ordre", () => {
    expect(samePerson("Loïs", "lois MARTIN")).toBe(true);
    expect(samePerson("Sabrina FILALI", "Filali Sabrina")).toBe(true);
    expect(samePerson("Niamke rose Miezan", "Niamke Miezan")).toBe(true);
    expect(samePerson("Alika De lepine", "Alika Delépine")).toBe(true);
    expect(samePerson("Adam D", "Adam Dubois")).toBe(true);
    expect(samePerson("Sabrina FILALI", "Sabrina Martin")).toBe(false);
    expect(samePerson("Loïs", "André")).toBe(false);
    expect(samePerson("", "André")).toBe(false);
  });
  it("lit l'interlocuteur dans l'intitulé, sans le membre de l'équipe ni la durée", () => {
    expect(guestsInTitle("Intro Call - Daftime Hong Kong (20min) between Fabio VIEIRA and Mohand Touazi", TEAM)).toEqual(["Mohand Touazi"]);
    expect(guestsInTitle("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Fabio", TEAM)).toEqual(["Fabio"]);
    expect(guestsInTitle("Intro Call - Daftime Group (Axelle Alibert )")).toEqual(["Axelle Alibert"]);
    expect(guestsInTitle("Daftime X M&C - Introduction meeting - Fabio (20min) (Nino Besson)", TEAM)).toEqual(["Nino Besson"]);
    expect(guestsInTitle("Intro Call - Daftime Hong Kong (20min)")).toEqual([]);
    expect(guestsInTitle("Dashboard Skalis Dubaï - Présentation mensuelle")).toEqual([]);
  });
  it("ne prend pas le membre de l'équipe pour le prospect", () => {
    const fabio = { id: "test", name: "Fabio" };
    expect(leadForSlot("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Loïs", [fabio], TEAM)).toBeNull();
  });
  it("garde la règle d'avant quand l'intitulé ne nomme personne", () => {
    expect(leadForSlot("Intro Call - Daftime Hong Kong (20min)", [andre])).toBe(andre);
    expect(leadForSlot("Point André Martin", [andre, { id: "lois", name: "Loïs Durand" }])).toBe(andre);
    expect(leadForSlot("Intro Call - Daftime Hong Kong (20min)", [andre, { id: "lois", name: "Loïs Durand" }])).toBeNull();
    expect(leadForSlot("Intro Call - Daftime Hong Kong (20min)", [])).toBeNull();
  });
  it("ne compte pas un rendez-vous annulé", () => {
    const annule = { id: "andre", name: "André Martin", booking_status: "cancelled" };
    const lois = { id: "lois", name: "Loïs Durand", booking_status: "active" };
    expect(leadForSlot("Intro Call - Daftime Hong Kong (20min)", [annule])).toBeNull();
    expect(leadForSlot("Intro Call - Daftime Hong Kong (20min)", [annule, lois])).toBe(lois);
    expect(leadForSlot("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and André Martin", [annule], TEAM)).toBeNull();
    // Un statut absent (lead saisi à la main) n'est pas une annulation.
    expect(leadForSlot("Intro Call - Daftime Hong Kong (20min)", [{ id: "andre", name: "André Martin", booking_status: null }])).not.toBeNull();
  });
});

describe("type de call", () => {
  it("découverte, premier call ou rendu mensuel", () => {
    expect(guessKind("Intro Call - Daftime Hong Kong", { priorCalls: 3, hasPublished: true })).toBe("onboarding");
    expect(guessKind("12-03 Flo Prime Circle", { priorCalls: 0, hasPublished: false })).toBe("onboarding");
    expect(guessKind("12-03 Flo Prime Circle", { priorCalls: 4, hasPublished: true })).toBe("mensuel");
    expect(guessKind("Point mensuel Le Colvert", { priorCalls: 0, hasPublished: false })).toBe("mensuel");
    expect(guessKind("Le Colvert", { priorCalls: 2, hasPublished: false })).toBe("autre");
    expect(guessKind("Dashboard Skalis Dubaï - Présentation mensuelle", { priorCalls: 0, hasPublished: false })).toBe("mensuel");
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

describe("notes Gemini (Google Meet)", () => {
  const NOTES = [
    "📝 Notes", "nov. 27, 2026", "Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Niamke rose Miezan",
    "Invité <mniamke54@gmail.com> Fabio VIEIRA", "Pièces jointes Intro Call - Daftime Portugal (20min)", "Enregistrements de réunions Transcription",
    "Résumé", "Demande d'accompagnement artistique et gestion comptable discutée.", "", "Demande d'accompagnement au Portugal",
    "Services de gestion demandés pour artiste établi au Portugal.", "Décisions", "En accord", "Étapes suivantes", "[Le groupe] Planifier réunion",
    "Détails", "Demande d'accompagnement pour artiste au Portugal : Niamke contacte Fabio (00:00:38).",
    "Nous vous conseillons d’examiner les notes de Gemini pour vérifier qu'elles ne contiennent pas d'erreur.",
  ].join("\n");
  const TRANSCRIPT = [
    "📖 Transcription", "nov. 27, 2026", "Intro Call - Transcription", "00:00:38",
    "Fabio VIEIRA: Bonjour Niamke, vous allez bien ?", "Niamke rose Miezan: Oui, merci.",
    "Fabio VIEIRA: Dites-moi comment je peux vous aider.", "00:03:49", "Niamke rose Miezan: Moi je suis une artiste, je chante.",
    "Transcription terminée après 00:07:26", "Cette transcription modifiable a été générée par ordinateur et peut contenir des erreurs.",
  ].join("\n");

  it("lit l'intitulé et l'heure du call dans le nom du document", () => {
    expect(parseGeminiTitle("Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Niamke rose Miezan - 2026/11/27 17:30 GMT+04:00 - Notes par Gemini"))
      .toEqual({ title: "Intro Call - Daftime Portugal (20min) between Fabio VIEIRA and Niamke rose Miezan", started_at: "2026-11-27T13:30:00.000Z" });
    expect(parseGeminiTitle("Point mensuel Le Colvert - 2026/12/03 10:00 GMT+08:00 - Notes by Gemini").started_at).toBe("2026-12-03T02:00:00.000Z");
    expect(parseGeminiTitle("Weekly sync - 2026/12/03 10:00 GMT - Notes by Gemini")).toEqual({ title: "Weekly sync", started_at: "2026-12-03T10:00:00.000Z" });
    expect(parseGeminiTitle("Intro Call - Daftime Group (Gérald Ghislain) - 2026/11/18 08:57 CET - Notes de Gemini"))
      .toEqual({ title: "Intro Call - Daftime Group (Gérald Ghislain)", started_at: "2026-11-18T07:57:00.000Z" });
    expect(parseGeminiTitle("Daftime X Mango SSL : Catch-up projet JV HK - 2026/11/06 16:00 WET - Notes de Gemini").started_at).toBe("2026-11-06T16:00:00.000Z");
    expect(peopleInTitle(parseGeminiTitle("Intro Call - Daftime Hong Kong (20min) between Fabio VIEIRA and Mohand Touazi - 2026/12/03 13:01 GMT+04:00 - Notes par Gemini").title))
      .toEqual(["Fabio VIEIRA", "Mohand Touazi"]);
  });

  it("garde la transcription complète, le résumé, la durée et les e-mails des invités", () => {
    const g = geminiParts(NOTES, TRANSCRIPT);
    expect(g.notesOnly).toBe(false);
    expect(g.transcript).toContain("Niamke rose Miezan: Moi je suis une artiste, je chante.");
    expect(g.transcript).not.toContain("Cette transcription modifiable");
    expect(g.transcript).not.toContain("terminée après");
    expect(g.duration_s).toBe(446);
    expect(g.summary).toContain("Services de gestion demandés");
    expect(g.summary).not.toContain("En accord");
    expect(g.emails).toEqual(["mniamke54@gmail.com"]);
  });

  it("accepte le document en un seul texte", () => {
    const g = geminiParts(`${NOTES}\n${TRANSCRIPT}`);
    expect(g.notesOnly).toBe(false);
    expect(g.transcript.startsWith("📖 Transcription")).toBe(true);
    expect(g.summary).toContain("artiste");
  });

  it("sans transcription, les notes ; sans rien d'utile, rien", () => {
    const notesOnly = geminiParts(NOTES + "\n" + "Détail supplémentaire sur la situation du client. ".repeat(10));
    expect(notesOnly.notesOnly).toBe(true);
    expect(notesOnly.transcript).toContain("Services de gestion");
    const vide = geminiParts([
      "📝 Notes", "Résumé", "Aucun résumé n’a été généré pour cette réunion, car la conversation n'a pas été suffisamment longue.",
      "Détails", "Aucun détail n'a été généré pour cette réunion.",
    ].join("\n"));
    expect(vide.summary).toBeNull();
    expect(vide.transcript).toBe("");
  });
});
