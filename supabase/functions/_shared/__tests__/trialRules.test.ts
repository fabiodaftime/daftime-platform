import { describe, expect, it } from "vitest";
import { acceptedMonth, activitySlugFor, contentMonth, freeSlug, leadEmails, monthLabelFr, nameMonth, pieceMonth, placeFor, safeFileName, slugify, trialName, trialPeriod } from "../trialRules";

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

describe("mois d'une pièce déposée par le lien (C11)", () => {
  const now = new Date("2026-12-07T10:00:00Z");
  it("mois admis : du mois en cours à 36 mois en arrière", () => {
    expect(acceptedMonth("2026-12", now)).toBe("2026-12-01");
    expect(acceptedMonth("2023-12-01", now)).toBe("2023-12-01");
    expect(acceptedMonth("2023-11", now)).toBeNull();
    expect(acceptedMonth("2027-01", now)).toBeNull();
    expect(acceptedMonth("2026-13", now)).toBeNull();
    expect(acceptedMonth(null, now)).toBeNull();
  });
  it("nom du fichier : formats courants, le plus récent s'il y en a plusieurs", () => {
    expect(nameMonth("Releve_2026-10.pdf", now)).toBe("2026-10-01");
    expect(nameMonth("statement 20260930.csv", now)).toBe("2026-09-01");
    expect(nameMonth("ventes 08.2026.xlsx", now)).toBe("2026-08-01");
    expect(nameMonth("Relevé du 15-07-2026.pdf", now)).toBe("2026-07-01");
    expect(nameMonth("Relevé octobre 2026.pdf", now)).toBe("2026-10-01");
    expect(nameMonth("Bank Statement Sept-26.pdf", now)).toBe("2026-09-01");
    expect(nameMonth("export 2026-01 to 2026-06.csv", now)).toBe("2026-06-01");
    expect(nameMonth("Facture août.pdf", now)).toBe("2026-08-01");
    expect(nameMonth("Paie decembre.pdf", new Date("2026-03-02T10:00:00Z"))).toBe("2025-12-01");
    expect(nameMonth("marketing invoice.pdf", now)).toBeNull();
    expect(nameMonth("scan001.jpg", now)).toBeNull();
    expect(nameMonth("facture 2031-05.pdf", now)).toBeNull();
  });
  it("dates du contenu : mois majoritaire, sinon le plus récent", () => {
    const oct = "date,label,amount\n2026-10-02,a,1\n2026-10-15,b,2\n2026-10-30,c,3\n2026-11-02,export,0\n";
    expect(contentMonth(oct, now)).toBe("2026-10-01");
    expect(contentMonth("02/10/2026;x\n15/10/2026;y\n28/10/2026;z\n", now)).toBe("2026-10-01");
    expect(contentMonth("10/25/2026,x\n10/26/2026,y\n10/27/2026,z\n", now)).toBe("2026-10-01");
    expect(contentMonth("2026-08-01\n2026-08-02\n2026-09-01\n2026-09-02\n2026-10-01\n", now)).toBe("2026-10-01");
    expect(contentMonth("2026-10-01 seulement\n2026-10-02", now)).toBeNull();
    expect(contentMonth("", now)).toBeNull();
  });
  it("choix du client, puis nom, puis dernier mois clos par défaut", () => {
    expect(pieceMonth("Releve 2026-10.pdf", "2026-09", now)).toEqual({ period: "2026-09-01", by: "choix" });
    expect(pieceMonth("Releve 2026-10.pdf", "2031-01", now)).toEqual({ period: "2026-10-01", by: "nom" });
    expect(pieceMonth("scan.pdf", null, now)).toEqual({ period: "2026-11-01", by: "défaut" });
    expect(monthLabelFr("2026-08-01")).toBe("août 2026");
  });
});
