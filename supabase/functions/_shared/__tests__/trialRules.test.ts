import { describe, expect, it } from "vitest";
import { activitySlugFor, freeSlug, leadEmails, placeFor, safeFileName, slugify, trialName, trialPeriod } from "../trialRules";

describe("dossier essai : règles", () => {
  it("implantation et devise d'après la ville", () => {
    expect(placeFor("Hong kong")).toEqual({ location: "hong_kong", currency: "HKD" });
    expect(placeFor("Kowloon, HK")).toEqual({ location: "hong_kong", currency: "HKD" });
    expect(placeFor("Dubaï")).toEqual({ location: "dubai", currency: "AED" });
    expect(placeFor("Abu Dhabi")).toEqual({ location: "dubai", currency: "AED" });
    expect(placeFor("Lisboa")).toEqual({ location: "portugal", currency: "EUR" });
    expect(placeFor("Paris 11e")).toEqual({ location: "france", currency: "EUR" });
    expect(placeFor("Derra")).toBeNull();
    expect(placeFor("")).toBeNull();
    expect(placeFor(null)).toBeNull();
  });

  it("secteur d'après le type d'activité, puis la landing", () => {
    expect(activitySlugFor("Restaurant", "restauration")).toBe("restaurant");
    expect(activitySlugFor("Bar à cocktails", null)).toBe("restaurant");
    expect(activitySlugFor("Autre", "restauration")).toBe("restaurant");
    expect(activitySlugFor("Boutique Shopify", "dashboard")).toBe("ecommerce");
    expect(activitySlugFor("Vendeur Amazon / marketplace", null)).toBe("ecommerce_marketplace");
    expect(activitySlugFor("Cabinet de conseil", null)).toBe("services");
    expect(activitySlugFor("Autre", "dashboard")).toBeNull();
    expect(activitySlugFor(null, null)).toBeNull();
  });

  it("mois du dashboard test : le dernier mois clos", () => {
    expect(trialPeriod(new Date("2026-12-05T10:00:00Z"))).toBe("2026-11-01");
    expect(trialPeriod(new Date("2027-01-02T10:00:00Z"))).toBe("2026-12-01");
  });

  it("nom du dossier : établissement d'abord", () => {
    expect(trialName({ company: "Le colvert", name: "Sejourne Guillaume" })).toBe("Le colvert");
    expect(trialName({ company: null, name: "Guillaume" }, "Le Colvert HK")).toBe("Le Colvert HK");
    expect(trialName({ name: "ousmane" })).toBe("Ousmane");
    expect(trialName({ email: "contact@exemple.com" })).toBe("Contact");
  });

  it("adresses du prospect, sans doublon", () => {
    expect(leadEmails({ email: "Guija02@hotmail.fr", alt_emails: ["guillaume@lecolverthk.com", "guija02@hotmail.fr"] }))
      .toEqual(["guija02@hotmail.fr", "guillaume@lecolverthk.com"]);
  });

  it("slug et nom de fichier", () => {
    expect(slugify("Le Colvert — Hong Kong")).toBe("le-colvert-hong-kong");
    expect(freeSlug("le-colvert", [])).toBe("le-colvert");
    expect(freeSlug("le-colvert", ["le-colvert", "le-colvert-2"])).toBe("le-colvert-3");
    expect(freeSlug("", [])).toBe("prospect");
    expect(safeFileName("../ventes/octobre.xlsx")).toBe("-ventes-octobre.xlsx");
    expect(safeFileName("..")).toBe("document");
    expect(safeFileName("Relevé d’octobre (2).PDF")).toBe("Releve d-octobre (2).PDF");
    expect(safeFileName("IMG_0001.HEIC")).toBe("IMG_0001.HEIC");
    expect(safeFileName("caisse 香港.xlsx")).toBe("caisse --.xlsx");
  });
});
