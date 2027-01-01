import { describe, expect, it } from "vitest";
import { currentStep, filesSinceRead, monthGuide, monthKinds, sectorCoverage, unclassified, type GuideInput } from "../dataGuide";

const f = (id: string, kind: string | null, o: Record<string, unknown> = {}) =>
  ({ id, original_name: `${id}.pdf`, created_at: "2026-12-01T10:00:00Z", detected: kind ? { kind, recognized: true } : null, ...o });

const base: GuideInput = { activity: "restaurant", files: [], hasKinds: true, requests: [], sd: null, missingCount: 0,
  isTemplate: true, validated: false, blocking: [], gaps: [], pendingEdits: 0 };

describe("sectorCoverage", () => {
  it("dit, par grand poste, si la pièce de référence est là, une pièce de repli, ou rien", () => {
    const cov = sectorCoverage("restaurant", ["pos", "purchases", "bank"])!;
    const by = Object.fromEntries(cov.map((c) => [c.key, c]));
    expect(by.sales.state).toBe("ok");
    expect(by.food).toMatchObject({ state: "partial", from: "Achats et frais généraux", best: "Inventaire" });
    expect(by.staff.state).toBe("partial"); // la banque peut donner la paie, en dernier recours
    expect(by.cash.state).toBe("ok");
    expect(by.energy.state).toBe("partial");
  });
  it("n'existe que pour les secteurs dotés d'une table des sources", () => {
    expect(sectorCoverage("ecommerce", ["bank"])).toBeNull();
  });
});

describe("pièces du mois", () => {
  it("écarte les pièces ignorées et les documents de référence des natures du mois", () => {
    expect(monthKinds([f("a", "pos"), f("b", "reference"), f("c", "bank", { doc_role: "ignore" })])).toEqual(["pos"]);
  });
  it("repère les pièces sans nature, et celles arrivées après la lecture", () => {
    expect(unclassified([f("a", "pos"), f("b", null), f("c", null, { doc_role: "ignore" })], true).map((x) => x.id)).toEqual(["b"]);
    expect(filesSinceRead([f("a", "pos"), f("b", "bank", { updated_at: "2026-12-03T00:00:00Z" })], "2026-12-02T00:00:00Z").map((x) => x.id)).toEqual(["b"]);
    expect(filesSinceRead([f("a", "pos")], null)).toEqual([]);
  });
});

describe("monthGuide", () => {
  it("mois vide : tout est à faire, en commençant par le dépôt", () => {
    const s = monthGuide(base);
    expect(s.map((x) => x.state)).toEqual(["todo", "todo", "todo", "todo"]);
    expect(currentStep(s)?.key).toBe("gather");
  });

  it("signale les pièces essentielles absentes et les demandes au client non reçues", () => {
    const s = monthGuide({ ...base, files: [f("a", "pos")], requests: [{ required: true, status: "attendu", label: "Paie" }, { required: false, status: "attendu" }] });
    expect(s[0].state).toBe("warn");
    expect(s[0].detail).toContain("coût matière");
    expect(s[0].detail).toContain("1 pièce demandée");
  });

  it("à classer avant de lire", () => {
    const s = monthGuide({ ...base, files: [f("a", "pos"), f("b", "inventory"), f("c", "payroll"), f("d", "bank"), f("x", null)] });
    expect(s[0].state).toBe("done");
    expect(s[1].state).toBe("todo");
    expect(currentStep(s)?.key).toBe("classify");
  });

  it("lecture à relancer si une pièce est arrivée depuis ; puis questions ; puis validation", () => {
    const files = [f("a", "pos"), f("b", "inventory"), f("c", "payroll"), f("d", "bank", { created_at: "2026-12-05T00:00:00Z" })];
    expect(monthGuide({ ...base, files, sd: { created_at: "2026-12-04T00:00:00Z" } })[2].state).toBe("warn");
    const read = { ...base, files, sd: { created_at: "2026-12-06T00:00:00Z" } };
    expect(monthGuide({ ...read, missingCount: 2 })[2].detail).toContain("2 questions");
    const ok = monthGuide(read);
    expect(ok[2].state).toBe("done");
    expect(currentStep(ok)?.key).toBe("review");
    expect(monthGuide({ ...read, pendingEdits: 1 })[3].state).toBe("warn");
    // Le bouton de l'étape dit ce qu'il fait : aller aux chiffres à vérifier, ou valider quand il n'en reste pas.
    expect(monthGuide({ ...read, toCheck: 3 })[3].cta).toBe("Vérifier 3 chiffres");
    expect(monthGuide({ ...read, toCheck: 1 })[3].cta).toBe("Vérifier 1 chiffre");
    expect(monthGuide({ ...read, toCheck: 0 })[3].cta).toBe("Valider le mois");
    expect(monthGuide(read)[3].cta).toBe("Valider le mois");
    // Le détail tient sur une ligne : les écarts sont comptés, pas énumérés (ils ont leur onglet dans Vérifier).
    expect(monthGuide({ ...read, gaps: ["Caisse vs banque", "Loyer : avis, dossier et banque"] })[3].detail).toBe("Vérifie chaque chiffre à côté de sa pièce, traite les 2 écarts (onglet Écarts), puis valide.");
    expect(monthGuide({ ...read, gaps: ["Caisse vs banque"] })[3].detail).toContain("traite l'écart (onglet Écarts)");
    expect(monthGuide(read)[3].detail).toBe("Vérifie chaque chiffre à côté de sa pièce, puis valide.");
    expect(monthGuide({ ...read, blocking: ["Champ clé introuvable : CA"] })[3].state).toBe("blocked");
    expect(currentStep(monthGuide({ ...read, validated: true }))).toBeNull();
  });

  it("dossier sans modèle : pas de validation à faire", () => {
    const s = monthGuide({ ...base, activity: "ecommerce", hasKinds: false, isTemplate: false, files: [f("a", null, { detected: { recognized: true } })], sd: { created_at: "2026-12-06T00:00:00Z" } });
    expect(s.map((x) => x.state)).toEqual(["done", "done", "done", "done"]);
  });
});

describe("page Données en 3 vues", () => {
  it("regroupe rassembler et classer dans Pièces, et ouvre sur l'étape à faire", async () => {
    const { monthViews, defaultView } = await import("../dataGuide");
    const steps = monthGuide({ ...base, files: [f("a", "pos"), f("b", null)] });
    const views = monthViews(steps);
    expect(views.map((v) => v.key)).toEqual(["pieces", "read", "review"]);
    expect(views[0].steps.map((s) => s.key)).toEqual(["gather", "classify"]);
    expect(views[0].state).toBe("warn"); // pièces essentielles manquantes
    expect(defaultView(steps)).toBe("pieces");
  });
  it("ouvre sur Vérifier quand tout est fait", async () => {
    const { defaultView } = await import("../dataGuide");
    const done = monthGuide({ ...base, files: [f("a", "pos"), f("b", "inventory"), f("c", "payroll"), f("d", "bank")],
      sd: { created_at: "2026-12-02T10:00:00Z" }, validated: true });
    expect(defaultView(done)).toBe("review");
  });
  it("signale à vérifier les conflits, arbitrages, estimations et postes vides, jamais les calculés", async () => {
    const { needsCheck } = await import("../dataGuide");
    expect(needsCheck({ value: 10, confidence: "parsed" })).toBe(false);
    expect(needsCheck({ value: 10, confidence: "conflict" })).toBe(true);
    expect(needsCheck({ value: 10, confidence: "estimated" })).toBe(true);
    expect(needsCheck({ value: null })).toBe(true);
    expect(needsCheck({ value: null, derived: true })).toBe(false);
  });
  it("écrit une formule en mots", async () => {
    const { formulaInWords } = await import("../dataGuide");
    expect(formulaInWords("coalesce(food_cost, purchases) / ca * 100", { food_cost: "Coût matière", purchases: "Achats", ca: "CA" }))
      .toBe("le premier disponible parmi (« Coût matière », « Achats ») ÷ « CA » × 100");
  });
});

describe("poste tranché et variations du mois", () => {
  it("un poste tranché par le conseiller n'est plus à vérifier", async () => {
    const { isDecided, needsCheck } = await import("../dataGuide");
    const decided = { value: 1200, confidence: "manual", source: "correction du conseiller : facture.pdf (inventaire) — choisi dans la vérification" };
    expect(isDecided(decided)).toBe(true);
    expect(needsCheck(decided)).toBe(false);
    expect(isDecided({ confidence: "manual", source: "saisie manuelle" })).toBe(false);          // tapé, pas encore enregistré
    expect(isDecided({ confidence: "manual", source: "fiche de l'établissement" })).toBe(false); // repris de l'onboarding
    expect(isDecided({ confidence: "arbitrated", source: "correction du conseiller : x" })).toBe(false);
  });

  it("signale les fortes variations qui comptent, la plus forte d'abord", async () => {
    const { monthDrift } = await import("../dataGuide");
    const cur = [
      { id: "ca", label: "CA", unit: "HKD", value: 410000 },
      { id: "cash_end", label: "Trésorerie", unit: "HKD", value: 345000 },
      { id: "food", label: "Matières", unit: "HKD", value: 130000 },
      { id: "petit", label: "Frais bancaires", unit: "HKD", value: 900 },
      { id: "fc_pct", label: "Food cost", unit: "%", value: 41 },
      { id: "covers", label: "Couverts", unit: "nb", value: 2300 },
      { id: "rent", label: "Loyer", unit: "HKD", value: null },
      { id: "res", label: "Résultat", unit: "HKD", value: -20000, derived: true },
    ];
    const prev = [
      { id: "ca", value: 400000 }, { id: "cash_end", value: 100000 }, { id: "food", value: 120000 },
      { id: "petit", value: 300 }, { id: "fc_pct", value: 29 }, { id: "covers", value: 2250 },
      { id: "rent", value: 80000 }, { id: "res", value: 15000 },
    ];
    const d = monthDrift(cur, prev, { ca: 410000 });
    expect(d.map((x) => x.id)).toEqual(["rent", "cash_end", "res", "fc_pct"]);
    expect(d[0].gone).toBe(true);
    expect(Math.round(d[1].pct!)).toBe(245);
    expect(d[3].delta).toBe(12);
  });

  it("base proche de zéro : l'écart en montant, pas un pourcentage (variation de trésorerie du Pavillon)", async () => {
    const { monthDrift } = await import("../dataGuide");
    const cur = [
      { id: "ca", label: "CA", unit: "HKD", value: 1460000 },
      { id: "cash_var", label: "Variation de trésorerie", unit: "HKD", value: 153337 },
      { id: "ebitda", label: "Résultat d'exploitation", unit: "HKD", value: 123500 },
      { id: "fx", label: "Écart de change", unit: "HKD", value: 9000 },
    ];
    const prev = [{ id: "ca", value: 1450000 }, { id: "cash_var", value: -1718 }, { id: "ebitda", value: 210900 }, { id: "fx", value: 200 }];
    const d = monthDrift(cur, prev, { ca: 1460000 });
    expect(d.map((x) => x.id)).toEqual(["cash_var", "ebitda"]);   // fx : +8 800 sous 5 % du CA, pas signalé
    expect(d[0]).toMatchObject({ abs: true, pct: null, delta: 155055 });
    expect(Math.round(d[1].pct!)).toBe(-41);
  });

  it("rien sans mois précédent", async () => {
    const { monthDrift } = await import("../dataGuide");
    expect(monthDrift([{ id: "ca", label: "CA", value: 1 }], [])).toEqual([]);
  });
});

describe("guide du mois : sources connectées sans pièce", () => {
  it("banque connectée sans pièce : la lecture est l'étape à faire", () => {
    const s = monthGuide({ ...base, liveSources: ["Finverse", "Zoho Books"] });
    expect(s.find((x) => x.key === "gather")).toMatchObject({ state: "done", detail: "Aucune pièce déposée · sources connectées : Finverse, Zoho Books." });
    expect(s.find((x) => x.key === "classify")?.state).toBe("done");
    expect(s.find((x) => x.key === "read")).toMatchObject({ state: "todo", detail: "Sources connectées (Finverse, Zoho Books) : lance la lecture." });
  });
  it("sans source ni pièce : rien ne change", () => {
    expect(monthGuide({ ...base, liveSources: [] }).find((x) => x.key === "gather")?.state).toBe("todo");
  });
});

describe("fil du mois du dossier", () => {
  const files = [f("a", "pos"), f("b", "inventory"), f("c", "payroll"), f("d", "bank")];
  const read = { ...base, files, sd: { created_at: "2026-12-06T00:00:00Z" } };
  const thread = async (g: GuideInput, o: Record<string, unknown> = {}) => {
    const { monthThread } = await import("../dataGuide");
    return monthThread({ steps: monthGuide(g), qc: null, report: null, published: false, ...o });
  };

  it("six étapes, les mêmes mots partout", async () => {
    const t = await thread(base);
    expect(t.steps.map((s) => s.title)).toEqual(["Pièces", "Lecture", "Vérifier et valider", "Contrôle qualité", "Rapport", "Publication"]);
    expect(t.next).toMatchObject({ key: "pieces", cta: "Déposer les pièces du mois" });
  });

  it("une pièce manquante ne retient plus le fil une fois la lecture faite", async () => {
    const g = { ...read, files: [f("a", "pos")], requests: [{ required: true, status: "attendu", label: "Paie" }, { required: true, status: "attendu", label: "Banque" }] };
    expect(monthGuide(g)[0].detail).toContain("2 pièces demandées au client pas encore reçues");
    const t = await thread(g);
    expect(t.steps[0].state).toBe("warn");
    expect(t.next?.key).toBe("review");
    // lecture faite mais questions ouvertes : on y répond d'abord, la pièce manquante ne retient plus le fil
    expect((await thread({ ...g, missingCount: 2 })).next).toMatchObject({ key: "read", cta: "Répondre aux questions" });
  });

  it("des questions laissées de côté ne retiennent pas un mois validé ; des pièces arrivées depuis la lecture, si", async () => {
    expect((await thread({ ...read, missingCount: 2, validated: true })).next?.key).toBe("report");
    const fresh = [...files, f("e", "bank", { created_at: "2026-12-07T00:00:00Z" })];
    expect((await thread({ ...read, files: fresh, validated: true })).next).toMatchObject({ key: "read", cta: "Relancer la lecture" });
  });

  it("le contrôle qualité signale sans retenir le fil", async () => {
    const t = await thread({ ...read, validated: true }, { qc: { ready: false, issues: ["2 chiffres à vérifier"] } });
    expect(t.steps[3]).toMatchObject({ state: "warn", detail: "Pas encore prêt à envoyer : 2 chiffres à vérifier." });
    expect(t.next).toMatchObject({ key: "report", cta: "Générer le rapport" });
  });

  it("rapport généré avant les derniers chiffres : à régénérer ; puis publication ; puis rien", async () => {
    const ok = { ...read, validated: true };
    expect((await thread(ok, { report: { version: 3, stale: true } })).next).toMatchObject({ key: "report", cta: "Régénérer le rapport" });
    expect((await thread(ok, { report: { version: 4, stale: false }, liveVersion: 3 })).next)
      .toMatchObject({ key: "publish", detail: "Le client voit encore la version 3 ; la nouvelle reste à publier." });
    expect((await thread(ok, { report: { version: 4, stale: false }, published: true })).next).toBeNull();
  });

  it("mois non validé : le rapport attend la validation", async () => {
    const t = await thread(read);
    expect(t.dataDone).toBe(false);
    expect(t.steps[4].detail).toBe("Après la validation des chiffres.");
  });
});

describe("dossier groupe", () => {
  it("pas de pièces à déposer : la première chose à faire est de consolider le mois", () => {
    const s = monthGuide({ ...base, group: true });
    expect(s.map((x) => x.state)).toEqual(["done", "done", "todo", "todo"]);
    expect(currentStep(s)?.cta).toBe("Consolider le mois");
  });
  it("mois consolidé : reste à vérifier et valider", () => {
    const s = monthGuide({ ...base, group: true, sd: { created_at: "2026-12-01T10:00:00Z" }, isTemplate: true });
    expect(s[2].state).toBe("done");
    expect(currentStep(s)?.key).toBe("review");
  });
});
