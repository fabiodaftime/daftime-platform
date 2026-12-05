import { describe, it, expect } from "vitest";
import { establishmentFallbacks, ESTABLISHMENT_SOURCE } from "../standardizeCore";

// Heures de service : aucune pièce du mois ne les donne d'ordinaire (elles sont dans la fiche de l'établissement).
describe("heures de service estimées depuis la fiche de l'établissement", () => {
  it("jours d'ouverture lus × heures par jour, marqué estimé", () => {
    const out = establishmentFallbacks({ open_days: 26 }, { service_hours_per_day: 7 });
    const sh = out.find((f) => f.id === "service_hours");
    expect(sh?.value).toBe(182);
    expect(sh?.estimated).toBe(true);
    expect(sh?.source).toContain("26");
    expect(sh?.source).toContain("7 h");
  });
  it("une valeur lue dans un document prime toujours", () => {
    expect(establishmentFallbacks({ open_days: 26, service_hours: 170 }, { service_hours_per_day: 7 }).some((f) => f.id === "service_hours")).toBe(false);
  });
  it("rien sans jours d'ouverture du mois ni réglage", () => {
    expect(establishmentFallbacks({}, { service_hours_per_day: 7 }).some((f) => f.id === "service_hours")).toBe(false);
    expect(establishmentFallbacks({ open_days: 26 }, { seats: 60 }).some((f) => f.id === "service_hours")).toBe(false);
  });
  it("demi-heures et autres paramètres inchangés", () => {
    const out = establishmentFallbacks({ open_days: 25 }, { seats: 60, service_hours_per_day: 6.5 });
    expect(out.find((f) => f.id === "service_hours")?.value).toBe(162.5);
    expect(out.find((f) => f.id === "seats")).toEqual({ id: "seats", value: 60 });
    expect(out.find((f) => f.id === "seats")?.source ?? ESTABLISHMENT_SOURCE).toBe(ESTABLISHMENT_SOURCE);
  });
});
