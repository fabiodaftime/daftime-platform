import { describe, expect, it } from "vitest";
import { baselineFor, baselineText, cleanSuggestions, clientText, wantsDocSuggestions } from "../docSuggestions";

const reqs = [
  { id: "r1", label: "Relevés des plateformes de livraison", note: null, required: true, status: "attendu" },
  { id: "r2", label: "Inventaire de fin de mois", note: null, required: false, status: "attendu" },
];

describe("données proposées à partir d'un call", () => {
  it("référence : la liste du dossier, sinon l'aide-mémoire de l'activité", () => {
    const b = baselineFor(reqs, "restaurant");
    expect(b.source).toBe("liste");
    expect(b.items.map((x) => x.ref)).toEqual(["D1", "D2"]);
    expect(b.items[0].request_id).toBe("r1");
    const m = baselineFor([], "restaurant");
    expect(m.source).toBe("modele");
    expect(m.items[0]).toMatchObject({ ref: "M1", request_id: null, label: "Rapport de caisse du mois", required: true });
    expect(baselineFor([], "inconnue")).toEqual({ source: "aucune", items: [] });
    expect(baselineText(b)).toContain("D1 | Relevés des plateformes de livraison [obligatoire] [attendue]");
  });

  it("garde les propositions valides et les rattache à la bonne donnée", () => {
    const b = baselineFor(reqs, "restaurant").items;
    const rows = cleanSuggestions([
      { action: "preciser", ref: "d1", label: "Relevés Foodpanda et Deliveroo du mois", required: true, quote: "On est sur Foodpanda et Deliveroo.", at: "03:12" },
      { action: "pas_dispo", ref: "D2", label: "Inventaire de fin de mois", quote: "On ne fait pas d'inventaire." },
      { action: "ajouter", label: "Export de caisse par service — midi / soir", required: false, quote: "Je peux sortir midi et soir de Lightspeed." },
    ], b);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ action: "preciser", request_id: "r1", target_label: "Relevés des plateformes de livraison", at_s: 192, required: true });
    expect(rows[1]).toMatchObject({ action: "pas_dispo", request_id: "r2", required: false });
    expect(rows[2]).toMatchObject({ action: "ajouter", request_id: null, label: "Export de caisse par service : midi / soir" });
  });

  it("écarte l'inutile : référence inconnue, déjà attendu, sans changement, déjà décidé, doublon", () => {
    const b = baselineFor(reqs, "restaurant").items;
    const rows = cleanSuggestions([
      { action: "pas_dispo", ref: "D9", label: "Paie", quote: "x" },                                   // cible inconnue
      { action: "preciser", ref: "D9", label: "Relevé du compte en HKD", quote: "x" },                // devient un ajout
      { action: "ajouter", label: "relevés des plateformes de livraison", quote: "x" },              // déjà attendu
      { action: "preciser", ref: "D1", label: "Relevés des plateformes de livraison", quote: "x" },  // rien de plus précis
      { action: "ajouter", label: "Planning du personnel", quote: "x" },                              // déjà écarté
      { action: "ajouter", label: "Relevé du compte en HKD", quote: "x" },                            // doublon
      { action: "autre", label: "Truc", quote: "x" },
      { action: "ajouter", label: "  ", quote: "x" },
    ], b, [{ action: "ajouter", label: "Planning du personnel" }]);
    expect(rows.map((r) => [r.action, r.label])).toEqual([["ajouter", "Relevé du compte en HKD"]]);
  });

  it("textes vus par le prospect sans tiret long", () => {
    expect(clientText("Bail — dernier avis   de loyer", 300)).toBe("Bail : dernier avis de loyer");
  });

  it("lu pour un dossier essai ou un call d'onboarding seulement", () => {
    expect(wantsDocSuggestions("essai", "autre")).toBe(true);
    expect(wantsDocSuggestions("production", "onboarding")).toBe(true);
    expect(wantsDocSuggestions("production", "mensuel")).toBe(false);
  });
});
