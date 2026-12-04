import { describe, expect, it } from "vitest";
import { cleanCustom, establishmentSuggestions, toNumber } from "../establishment";

describe("toNumber", () => {
  it("lit les nombres dans du texte", () => {
    expect(toNumber("60 places")).toBe(60);
    expect(toNumber("85 000 HKD")).toBe(85000);
    expect(toNumber("10 %")).toBe(10);
    expect(toNumber("1,5")).toBe(1.5);
    expect(toNumber("85,000.50")).toBe(85000.5);
    expect(toNumber("85.000")).toBe(85000);
    expect(toNumber("déjeuner")).toBeUndefined();
    expect(toNumber(22)).toBe(22);
  });
});

describe("establishmentSuggestions", () => {
  const context = {
    fields: { establishment: { seats: "60 places", services: "déjeuner + dîner", cuisine: "française", rent: 85000 } },
    site: { establishment: { seats: 70, address: "12 Hollywood Road, Central", opening_hours: "mar.–dim. 12h–23h" } },
  };
  it("propose la source la plus fiable pour chaque champ vide", () => {
    const s = establishmentSuggestions({ context, current: {} });
    const seats = s.fields.find((f) => f.key === "seats")!;
    expect(seats.value).toBe(60);
    expect(seats.source).toMatch(/contexte/);
    expect(s.fields.find((f) => f.key === "rent")!.value).toBe(85000);
    expect(s.fields.find((f) => f.key === "services")!.value).toBe("déjeuner + dîner");
    expect(s.custom.map((c) => c.label)).toEqual(expect.arrayContaining(["Cuisine", "Adresse", "Horaires"]));
  });
  it("ne propose rien pour un champ déjà égal, signale un écart sinon", () => {
    const s = establishmentSuggestions({ context, current: { seats: 60, rent: 80000 } });
    expect(s.fields.find((f) => f.key === "seats")).toBeUndefined();
    const rent = s.fields.find((f) => f.key === "rent")!;
    expect(rent.value).toBe(85000);
    expect(rent.current).toBe(80000);
  });
  it("reprend les documents du mois, pas les valeurs issues des paramètres eux-mêmes", () => {
    const SRC = "paramètres de l'établissement (saisis à l'onboarding)";
    const s = establishmentSuggestions({
      current: {}, period: "2026-09", establishmentSource: SRC,
      rows: [{ id: "headcount", value: 22, source: "06_Payroll.pdf" }, { id: "seats", value: 60, source: SRC }, { id: "ca", value: 1452000, source: "x" }],
    });
    expect(s.fields.map((f) => f.key)).toEqual(["headcount"]);
    expect(s.fields[0].source).toBe("documents de 2026-09");
  });
  it("lit la carte des flux : loyer, plateformes, terminal, comptes", () => {
    const s = establishmentSuggestions({
      current: { custom: [{ label: "Adresse", value: "x" }] }, anchors: ["HSBC Current"],
      flowMap: {
        outflows: [{ payee: "Landlord — Wing Tai Properties", category: "autre", amount_month: 85000 }, { payee: "Sysco", amount_month: 300000 }],
        inflows: [{ source: "Deliveroo", channel: "livraison" }, { source: "Foodpanda", channel: "livraison" }, { source: "Clients en salle", channel: "carte" }],
        accounts: [{ name: "HSBC Current", kind: "banque", in_treasury: true }, { name: "HSBC Savings", kind: "banque", in_treasury: true }, { name: "Adyen", kind: "prestataire de paiement", in_treasury: false }],
      },
    });
    expect(s.fields.find((f) => f.key === "rent")).toMatchObject({ value: 85000, source: "carte des flux" });
    expect(s.custom.find((c) => c.label === "Plateformes de livraison")!.value).toBe("Deliveroo, Foodpanda");
    expect(s.custom.find((c) => c.label.startsWith("Terminal"))!.value).toBe("Adyen");
    expect(s.accounts).toEqual(["HSBC Savings"]);
  });
  it("ne repropose pas un champ libre déjà présent", () => {
    const s = establishmentSuggestions({ context, current: { custom: [{ label: "adresse", value: "déjà saisie" }] } });
    expect(s.custom.find((c) => c.label === "Adresse")).toBeUndefined();
  });
});

describe("cleanCustom", () => {
  it("retire les champs incomplets et les doublons", () => {
    expect(cleanCustom([{ label: " Terrasse ", value: "20 places", unit: "" }, { label: "", value: "x" }, { label: "Licence", value: "" }, { label: "terrasse", value: "24 places" }]))
      .toEqual([{ label: "terrasse", value: "24 places" }]);
  });
});
