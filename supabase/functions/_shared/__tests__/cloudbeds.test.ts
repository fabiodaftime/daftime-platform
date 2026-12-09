import { describe, expect, it } from "vitest";
import {
  bearerOf, codeBucket, daysBetween, grantedProperties, monthsToRead, needsRefresh, nextMonth, parseStoredToken, physicalRoomCount, readRedirect,
  serializeToken, serviceDateFilter, tokenFromResponse, transactionsToDays, txDay, type CbTransaction,
} from "../cloudbeds";

describe("codes de transaction Cloudbeds", () => {
  it("classe chaque famille comme la formule officielle des rapports Cloudbeds", () => {
    for (const c of ["1000", "1000A", "1000V", "1000R", "1100", "1200V"]) expect(codeBucket(c)).toBe("room");
    for (const c of ["2000", "2900A", "3000R", "4000", "5000V"]) expect(codeBucket(c)).toBe("other");
    expect(codeBucket("8000A")).toBe("tax");
    expect(codeBucket("8100")).toBe("fee");
    for (const c of ["9000", "9000A", "9100V", "9200R", "9300"]) expect(codeBucket(c)).toBe("payment");
    for (const c of ["6000", "7000", "", null, "ABC", "10000"]) expect(codeBucket(c)).toBe("ignored");
  });

  it("date une transaction par sa date de service, sinon d'exploitation, sinon de saisie", () => {
    expect(txDay({ serviceDate: "2026-11-03", businessDate: "2026-11-04" })).toBe("2026-11-03");
    expect(txDay({ businessDate: "2026-11-04" })).toBe("2026-11-04");
    expect(txDay({ transactionDatetimePropertyTime: "2026-11-05T23:10:00" })).toBe("2026-11-05");
    expect(txDay({})).toBeNull();
  });
});

describe("transactions → journées de l'hôtel", () => {
  const tx = (o: Partial<CbTransaction>): CbTransaction => ({ currency: "AED", sourceKind: "RESERVATION", ...o });
  const days = daysBetween("2026-11-01", "2026-11-04");

  it("additionne par jour, compte les nuitées vendues et met chaque jour à jour, même sans transaction", () => {
    const { rows, foreign, undated } = transactionsToDays([
      tx({ internalTransactionCode: "1000", amount: 500, serviceDate: "2026-11-01", sourceId: "r1", subSourceId: "r1-1" }),
      tx({ internalTransactionCode: "1000", amount: 400, serviceDate: "2026-11-01", sourceId: "r2", subSourceId: "r2-1" }),
      tx({ internalTransactionCode: "1000V", amount: -400, serviceDate: "2026-11-01", sourceId: "r2", subSourceId: "r2-1" }), // nuit annulée
      tx({ internalTransactionCode: "1000A", amount: -50, serviceDate: "2026-11-01", sourceId: "r1", subSourceId: "r1-1" }),  // remise
      tx({ internalTransactionCode: "8000", amount: 45, serviceDate: "2026-11-01" }),
      tx({ internalTransactionCode: "8100", amount: 20, serviceDate: "2026-11-01" }),
      tx({ internalTransactionCode: "3000", amount: 60, serviceDate: "2026-11-01" }),
      tx({ internalTransactionCode: "9300", amount: -300, serviceDate: "2026-11-01" }),
      tx({ internalTransactionCode: "9300A", amount: 25, serviceDate: "2026-11-01" }), // remboursement
      tx({ internalTransactionCode: "7000", amount: -63, serviceDate: "2026-11-01" }),  // transfert : ignoré
      tx({ internalTransactionCode: "1000", amount: 0, serviceDate: "2026-11-02", sourceId: "r3", subSourceId: "r3-1" }), // chambre offerte
      tx({ internalTransactionCode: "1000", amount: 200, serviceDate: "2026-11-02", currency: "USD", subSourceId: "x" }), // autre devise
      tx({ internalTransactionCode: "1000", amount: 999, serviceDate: "2026-10-31", subSourceId: "y" }), // hors période
      tx({ internalTransactionCode: "1000", amount: 999 }), // sans date
    ], { client_id: "c1", property_id: "321637", currency: "AED", capacity: 12, days });
    expect(foreign).toBe(1);
    expect(undated).toBe(1);
    expect(rows.map((r) => r.day)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03"]);
    expect(rows[0]).toMatchObject({ client_id: "c1", source: "cloudbeds_api", property_id: "321637", currency: "AED",
      room_revenue: 450, item_revenue: 60, fee_revenue: 20, taxes: 45, payments: 275, rooms_available: 12, rooms_sold: 1 });
    expect(rows[0].detail).toMatchObject({ transactions: 10, ignored: -63 });
    expect(rows[1]).toMatchObject({ room_revenue: 0, rooms_sold: 0, detail: { transactions: 1 } });
    expect(rows[2]).toMatchObject({ room_revenue: 0, payments: 0, rooms_sold: 0, rooms_available: 12, detail: null });
  });
});

describe("lecture et autorisation", () => {
  it("filtre par date de service, borne de fin exclue", () => {
    expect(serviceDateFilter("2026-11-01", "2026-12-01")).toEqual({ and: [
      { field: "service_date", operator: "greater_than_or_equal", value: "2026-11-01" },
      { field: "service_date", operator: "less_than", value: "2026-12-01" },
    ] });
    expect(nextMonth("2026-12-01")).toBe("2027-01-01");
    expect(daysBetween("2026-02-27", "2026-03-02")).toEqual(["2026-02-27", "2026-02-28", "2026-03-01"]);
  });

  it("lit 13 mois un par un à la première lecture, puis le mois précédent et le mois en cours", () => {
    const first = monthsToRead(null, "2025-11-01", "2026-12-01");
    expect(first.backfill).toBe(true);
    expect(first.months).toHaveLength(14);
    expect(monthsToRead({ next: "2026-11-01" }, "2025-11-01", "2026-12-01").months).toEqual(["2026-11-01", "2026-12-01"]);
    expect(monthsToRead({ backfilled: true }, "2025-11-01", "2026-12-01")).toEqual({ months: ["2026-11-01", "2026-12-01"], backfill: false });
  });

  it("lit le code et le state du retour, avec l'ancien nom du code", () => {
    const q = new URLSearchParams("authorization_code=abc&state=s1");
    expect(readRedirect((k) => q.get(k))).toEqual({ code: "abc", state: "s1", error: null });
    const e = new URLSearchParams("error=access_denied");
    expect(readRedirect((k) => e.get(k))).toEqual({ code: null, state: null, error: "access_denied" });
  });

  it("garde les établissements donnés par la clé et les chambres physiques", () => {
    expect(grantedProperties([{ type: "property", id: "321637" }, { type: "association", id: "9" }, { type: "property", id: "321637" }])).toEqual(["321637"]);
    expect(grantedProperties(undefined)).toEqual([]);
    expect(physicalRoomCount([{ isVirtual: false }, { isVirtual: true }, { isVirtual: false, archivedAt: "2026-01-01" }, {}])).toBe(2);
  });
});

describe("accès d'un hôtel : clé API ou OAuth 2.0", () => {
  const now = Date.parse("2026-12-09T10:00:00Z");
  it("reconnaît une clé API et la range telle quelle", () => {
    const t = tokenFromResponse({ access_token: "cbat_abc", resources: [] }, now);
    expect(t).toEqual({ mode: "key", key: "cbat_abc" });
    expect(serializeToken(t!)).toBe("cbat_abc");
    expect(parseStoredToken("cbat_abc")).toEqual(t);
    expect(needsRefresh(t!, now)).toBe(false);
  });
  it("garde les jetons OAuth avec leur échéance et les renouvelle avant la fin", () => {
    const t = tokenFromResponse({ access_token: "eyJ.a", refresh_token: "r1", expires_in: 3600 }, now)!;
    expect(t).toEqual({ mode: "oauth", access_token: "eyJ.a", refresh_token: "r1", expires_at: "2026-12-09T11:00:00.000Z" });
    expect(parseStoredToken(serializeToken(t))).toEqual(t);
    expect(bearerOf(t)).toBe("eyJ.a");
    expect(needsRefresh(t, now)).toBe(false);
    expect(needsRefresh(t, now + 56 * 60_000)).toBe(true);
  });
  it("garde l'ancien jeton de renouvellement si Cloudbeds n'en renvoie pas de nouveau", () => {
    expect(tokenFromResponse({ access_token: "eyJ.b", expires_in: 3600 }, now, "r1")?.mode === "oauth" &&
      (tokenFromResponse({ access_token: "eyJ.b", expires_in: 3600 }, now, "r1") as { refresh_token: string }).refresh_token).toBe("r1");
    expect(tokenFromResponse({}, now)).toBeNull();
  });
});
