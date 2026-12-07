import { describe, expect, it } from "vitest";
import { clientTimeZone, dayBefore, localDate, localDay, monthStartLocal, validZone } from "../clientZone.ts";
import { airwallexSince, airwallexTxRows } from "../airwallex.ts";
import { leanTxRows } from "../lean.ts";
import { foodicsWindow } from "../foodics.ts";

describe("fuseau du dossier", () => {
  it("colonne du dossier, puis fuseau de la source, puis pays, puis devise, sinon UTC", () => {
    expect(clientTimeZone({ timezone: "Europe/Lisbon", location: "hong_kong" }, "Asia/Dubai")).toBe("Europe/Lisbon");
    expect(clientTimeZone({ timezone: null, location: "dubai" }, "Asia/Hong_Kong")).toBe("Asia/Hong_Kong");
    expect(clientTimeZone({ location: "hong_kong", currency: "EUR" })).toBe("Asia/Hong_Kong");
    expect(clientTimeZone({ location: "portugal" })).toBe("Europe/Lisbon");
    expect(clientTimeZone({ location: null, currency: "AED" })).toBe("Asia/Dubai");
    expect(clientTimeZone({ location: null, currency: "EUR" })).toBe("UTC");
    expect(clientTimeZone(null)).toBe("UTC");
  });
  it("un fuseau invalide est ignoré", () => {
    expect(validZone("Mars/Olympus")).toBe(false);
    expect(clientTimeZone({ timezone: "Mars/Olympus", location: "dubai" }, "")).toBe("Asia/Dubai");
  });
});

describe("jour et mois locaux", () => {
  it("un instant est ramené au jour local ; une date seule ou un minuit UTC restent tels quels", () => {
    // 1er avril, 2 h 52 à Hong Kong = 31 mars 18 h 52 UTC.
    expect(localDay("2026-03-31T18:52:34+0000", "Asia/Hong_Kong")).toBe("2026-04-01");
    expect(localDay("2026-03-31T18:52:34+0000", "UTC")).toBe("2026-03-31");
    expect(localDay("2026-03-31T18:52:34Z", "Asia/Dubai")).toBe("2026-03-31");
    expect(localDay("2026-04-01", "America/New_York")).toBe("2026-04-01");
    expect(localDay("2026-04-01T00:00:00Z", "America/New_York")).toBe("2026-04-01");
    expect(localDay("pas une date", "UTC")).toBe("");
  });
  it("le mois en cours et la fenêtre de 13 mois se comptent en mois locaux", () => {
    const now = new Date("2026-11-30T17:00:00Z"); // 1er décembre, 1 h du matin à Hong Kong
    expect(localDate(now, "Asia/Hong_Kong")).toBe("2026-12-01");
    expect(monthStartLocal(now, "Asia/Hong_Kong")).toBe("2026-12-01");
    expect(monthStartLocal(now, "UTC")).toBe("2026-11-01");
    expect(monthStartLocal(now, "Asia/Hong_Kong", 13)).toBe("2025-11-01");
    expect(dayBefore("2026-03-01")).toBe("2026-02-28");
  });
});

describe("connecteurs : le bon mois en heure locale", () => {
  it("Airwallex : un mouvement de 2 h du matin le 1er (Hong Kong) tombe le 1er", () => {
    const items = [{ id: "a1", amount: 100, currency: "HKD", posted_at: "2026-03-31T18:00:00+0000", transaction_type: "DEPOSIT" }];
    expect(airwallexTxRows(items, "acc", undefined, "Asia/Hong_Kong")[0].date).toBe("2026-04-01");
    expect(airwallexTxRows(items, "acc")[0].date).toBe("2026-03-31");
    expect(airwallexSince(new Date("2026-11-30T17:00:00Z"), "Asia/Hong_Kong")).toBe("2025-11-01");
  });
  it("Lean : un horodatage est ramené au jour local, une date de comptabilisation gardée", () => {
    const tx = (booking: string) => ({ transaction_id: "t", status: "BOOKED", amount: { amount: 10, currency: "AED" }, credit_debit_indicator: "CREDIT", booking_date_time: booking });
    expect(leanTxRows([tx("2026-04-30T21:30:00Z")], "ENBD", "x", "Asia/Dubai")[0].date).toBe("2026-05-01");
    expect(leanTxRows([tx("2026-05-01T00:00:00Z")], "ENBD", "x", "Asia/Dubai")[0].date).toBe("2026-05-01");
  });
  it("Foodics : fenêtre en jours locaux du restaurant", () => {
    const w = foodicsWindow(new Date("2026-11-30T21:00:00Z"), null, null, "Asia/Dubai"); // 1er décembre, 1 h à Dubaï
    expect(w.to).toBe("2026-12-01");
    expect(w.from).toBe("2025-11-01");
  });
});
