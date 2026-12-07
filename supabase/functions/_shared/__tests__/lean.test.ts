import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { accountLabel, bankName, entityState, leanHosts, leanSince, leanTxRows, pickBalance, readableAccount, verifyLeanSignature } from "../lean";
import { preferDirectBank } from "../registry";

const acc = { account_id: "a1", currency: "AED", account_sub_type: "CURRENT", status: "ENABLED", account: [{ scheme_name: "IBAN", identification: "AE07 0331 2345 6789 0123 456" }] };

describe("Lean : adresses et période", () => {
  it("sandbox et production", () => {
    expect(leanHosts("sandbox")).toEqual({ api: "https://sandbox.leantech.me", auth: "https://auth.sandbox.leantech.me" });
    expect(leanHosts("production")).toEqual({ api: "https://api2.leantech.me", auth: "https://auth.leantech.me" });
    expect(leanHosts("production", { api: "https://api.leantech.me" }).api).toBe("https://api.leantech.me");
  });
  it("13 mois, à partir du premier jour du mois", () => {
    expect(leanSince(new Date("2026-12-06T10:00:00Z"))).toBe("2025-11-01");
  });
});

describe("Lean : banques et comptes", () => {
  it("nom de la banque : celui de Lean, sinon l'identifiant nettoyé", () => {
    expect(bankName("Emirates NBD", "ENBD_UAE")).toBe("Emirates NBD");
    expect(bankName("", "MOCK_OF_UAE")).toBe("MOCK");
    expect(bankName(null, "")).toBe("Banque");
  });
  it("libellé stable : banque, devise, 4 derniers chiffres de l'IBAN", () => {
    expect(accountLabel(acc, "Emirates NBD")).toBe("Emirates NBD AED ···3456");
    expect(accountLabel({ ...acc, account_sub_type: "SAVINGS", currency: "USD" }, "Wio")).toBe("Wio épargne USD ···3456");
    expect(accountLabel({ account_id: "abcdef123", currency: "AED", account: [] }, "FAB")).toBe("FAB AED ···abcdef");
  });
  it("comptes lus : ouverts seulement", () => {
    expect(readableAccount(acc)).toBe(true);
    expect(readableAccount({ ...acc, status: "DELETED" })).toBe(false);
    expect(readableAccount({ ...acc, status: "UNSUPPORTED" })).toBe(false);
  });
});

describe("Lean : mouvements", () => {
  const tx = (over: Record<string, unknown> = {}) => ({ transaction_id: "t1", transaction_information: "POS PURCHASE CARREFOUR DUBAI", credit_debit_indicator: "DEBIT",
    amount: { currency: "AED", amount: 42.7 }, booking_date_time: "2026-10-05T00:00:00Z", status: "BOOKED", ...over });
  it("signés : sortie négative, entrée positive ; clé = compte + identifiant Lean", () => {
    const rows = leanTxRows([tx(), tx({ transaction_id: "t2", credit_debit_indicator: "CREDIT", amount: { currency: "AED", amount: "1,250.50" }, transaction_information: "INWARD TRANSFER",
      debtor_account: { name: "TALABAT GENERAL TRADING" } })], "ENBD AED ···3456", "a1");
    expect(rows).toEqual([
      { account: "ENBD AED ···3456", date: "2026-10-05", amount: -42.7, currency: "AED", label: "POS PURCHASE CARREFOUR DUBAI", key: "lean_api|a1|t1" },
      { account: "ENBD AED ···3456", date: "2026-10-05", amount: 1250.5, currency: "AED", label: "INWARD TRANSFER · TALABAT GENERAL TRADING", key: "lean_api|a1|t2" },
    ]);
  });
  it("mouvements en attente et montants nuls écartés ; marchand ajouté s'il n'est pas dans le libellé", () => {
    const rows = leanTxRows([tx({ status: "PENDING" }), tx({ transaction_id: "t3", amount: { amount: 0 } }),
      tx({ transaction_id: "t4", transaction_information: "CARD 1234", merchant_details: { merchant_name: "Metro Cash" } })], "X", "a1");
    expect(rows.map((r) => r.label)).toEqual(["CARD 1234 · Metro Cash"]);
  });
  it("date de valeur si la date de comptabilisation manque", () => {
    expect(leanTxRows([tx({ booking_date_time: null, value_date_time: "2026-09-30T12:00:00Z" })], "X", "a1")[0].date).toBe("2026-09-30");
  });
});

describe("Lean : soldes et accords", () => {
  it("solde comptabilisé préféré au disponible ; DEBIT = négatif", () => {
    const b = pickBalance([
      { type: "CLOSING_AVAILABLE", credit_debit_indicator: "CREDIT", amount: { currency: "AED", amount: 900 }, date_time: "2026-12-05T00:00:00Z" },
      { type: "INTERIM_BOOKED", credit_debit_indicator: "CREDIT", amount: { currency: "AED", amount: 1000.555 }, date_time: "2026-12-06T08:00:00Z" },
    ], "ENBD");
    expect(b).toEqual({ account: "ENBD", balance: 1000.56, currency: "AED", date: "2026-12-06" });
    expect(pickBalance([{ type: "CLOSING_BOOKED", credit_debit_indicator: "DEBIT", amount: { currency: "AED", amount: 50 } }], "Carte")?.balance).toBe(-50);
    expect(pickBalance([], "X")).toBeNull();
  });
  it("accord actif tant qu'il n'a pas expiré ni été retiré", () => {
    const now = new Date("2026-12-06T00:00:00Z");
    expect(entityState({ consents: [{ consent_type: "ACCOUNT_ACCESS", standard_consent_status: "AUTHORISED", expiration_date_time: "2027-12-01T00:00:00Z" }] }, now))
      .toEqual({ status: "active", expires: "2027-12-01T00:00:00Z" });
    expect(entityState({ consents: [{ consent_status: "ACTIVE", expiration_date_time: "2026-11-01T00:00:00Z" }] }, now).status).toBe("revoked");
    expect(entityState({ consents: [{ consent_status: "REVOKED" }] }, now).status).toBe("revoked");
    expect(entityState({}, now).status).toBe("active");
  });
});

describe("Lean : signature des avis", () => {
  const body = JSON.stringify({ type: "entity.created", payload: { id: "e1" } });
  const hex = createHmac("sha512", "s3cret").update(body).digest("hex");
  it("HMAC-SHA512 du corps brut, en hexadécimal ou base64", async () => {
    expect(await verifyLeanSignature(body, `sha512=${hex}`, "s3cret")).toBe(true);
    expect(await verifyLeanSignature(body, `sha512=${createHmac("sha512", "s3cret").update(body).digest("base64")}`, "s3cret")).toBe(true);
  });
  it("refusée : autre secret, corps modifié, en-tête absent", async () => {
    expect(await verifyLeanSignature(body, `sha512=${hex}`, "autre")).toBe(false);
    expect(await verifyLeanSignature(body + " ", `sha512=${hex}`, "s3cret")).toBe(false);
    expect(await verifyLeanSignature(body, null, "s3cret")).toBe(false);
  });
});

describe("Banque : Lean préféré aux logiciels comptables", () => {
  it("avec Lean : seuls les comptes de la MÊME banque lus ailleurs sont écartés ; sans Lean, rien ne change", () => {
    const txs = [
      { source: "lean_api", account: "Emirates NBD AED ···3456", currency: "AED" },
      { source: "xero_api", account: "ENBD Current Account", currency: "AED" },        // même banque, même devise → écarté
      { source: "xero_api", account: "Emirates NBD USD", currency: "USD" },             // même banque, devise non lue en direct → gardé
      { source: "zoho_books_api", account: "Emirates Islamic Business", currency: "AED" }, // autre banque → gardé
      { source: "xero_api", account: "Mashreq Neo", currency: "AED" },                  // autre banque → gardé
      { source: "pennylane_file", account: "Emirates NBD", currency: "AED" },           // relevé déposé de la même banque → écarté
    ];
    expect(preferDirectBank(txs).map((t) => t.account)).toEqual(["Emirates NBD AED ···3456", "Emirates NBD USD", "Emirates Islamic Business", "Mashreq Neo"]);
    const sans = [{ source: "zoho_books_api", account: "ENBD" }, { source: "pennylane_file", account: "FAB" }];
    expect(preferDirectBank(sans)).toBe(sans);
  });
  it("Lean : banques proches mais distinctes ne se confondent pas", () => {
    const keep = (lean: string, other: string) => preferDirectBank([{ source: "lean_api", account: lean }, { source: "xero_api", account: other }]).length === 2;
    expect(keep("United Arab Bank AED ···1", "Arab Bank current")).toBe(true);
    expect(keep("Arab Bank AED ···1", "United Arab Bank current")).toBe(true);
    expect(keep("Abu Dhabi Islamic Bank AED ···1", "ADCB current")).toBe(true);
    expect(keep("First Abu Dhabi Bank AED ···1", "FAB current")).toBe(false);
    expect(keep("Wio AED ···1", "Wio Business")).toBe(false);
  });
});
