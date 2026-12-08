// @vitest-environment node
// Profil du dossier (chantier P7, constat C21) : plus d'euro supposé quand la devise du dossier manque.
import { describe, expect, it, vi } from "vitest";
import { clientCurrency, moneyIn, NO_CURRENCY_SYNC } from "../clientProfile.ts";
import { monthFactors, ratesForMonths } from "../fx.ts";
import { monthVerdict } from "../verdict.ts";

describe("devise du dossier", () => {
  it("lit un code ISO, sinon rien (jamais EUR par défaut)", () => {
    expect(clientCurrency({ currency: "hkd" })).toBe("HKD");
    expect(clientCurrency({ currency: " AED " })).toBe("AED");
    expect(clientCurrency({ currency: null })).toBeNull();
    expect(clientCurrency({ currency: "" })).toBeNull();
    expect(clientCurrency({ currency: "Euro" })).toBeNull();
    expect(clientCurrency(null)).toBeNull();
  });

  it("formate un montant dans la devise, ou le nombre seul sans devise", () => {
    expect(moneyIn("HKD")(1234.4)).toMatch(/1\s?234\s?HK\$|1\s?234\s?HKD/);
    expect(moneyIn("")(1234.4)).toBe((1234).toLocaleString("fr-FR"));
    expect(moneyIn(null)(-50)).toBe("-50");
  });

  it("sans devise du dossier, aucun taux et aucun enregistrement par un connecteur", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const fx = await monthFactors(["2026-11-01"], "USD", "");
    expect(fx.problem).toBe(NO_CURRENCY_SYNC);
    expect(() => fx.factorOf("2026-11-01")).toThrow(NO_CURRENCY_SYNC);
    // Même une devise source vide ne passe plus pour « même devise » (facteur 1).
    expect((await monthFactors(["2026-11-01"], "", "")).problem).toBe(NO_CURRENCY_SYNC);
    const r = await ratesForMonths(["2026-11-01"], "");
    expect(r["2026-11-01"]).toEqual({ factor: {}, source: "aucune devise du dossier" });
    expect(fetchSpy).not.toHaveBeenCalled(); // rien n'est demandé à la BCE
    fetchSpy.mockRestore();
  });

  it("le verdict reprend la devise rangée avec le mois quand l'écran n'en donne pas", () => {
    const data = { meta: { currency: "HKD" }, sections: [{ rows: [{ id: "ca", value: 1_000_000, unit: "HKD" }] }], controls: [] };
    const v = monthVerdict(data, { currency: "" });
    expect(v.materiality?.overall).toBe(10_000);
  });
});
