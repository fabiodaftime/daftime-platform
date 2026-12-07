import { describe, expect, it } from "vitest";
import {
  airwallexAccountLabel, airwallexAuthorizeUrl, airwallexBalances, airwallexFrom, airwallexHosts, airwallexSince, airwallexTxRows, airwallexWindows,
  accountIdFromJwt, checkWithBalances, isHold, isRevokedGrant, parseSecret, postedDate,
} from "../airwallex";
import { preferDirectBank } from "../registry";

describe("Airwallex : adresses et autorisation", () => {
  it("sandbox, production, adresses remplacées par secret", () => {
    expect(airwallexHosts("sandbox")).toEqual({ api: "https://api.sandbox.airwallex.com", authorize: "https://www.sandbox.airwallex.com/oauth/authorize" });
    expect(airwallexHosts("production").api).toBe("https://api.airwallex.com");
    expect(airwallexHosts("production", { api: "https://api-x.airwallex.com/" }).api).toBe("https://api-x.airwallex.com");
  });
  it("page d'autorisation : code, appli, retour, state, lecture des soldes", () => {
    const u = new URL(airwallexAuthorizeUrl("https://www.sandbox.airwallex.com/oauth/authorize", { clientId: "cid", redirectUri: "https://p.example/connect/airwallex/callback", state: "s1" }));
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("cid");
    expect(u.searchParams.get("redirect_uri")).toBe("https://p.example/connect/airwallex/callback");
    expect(u.searchParams.get("state")).toBe("s1");
    expect(u.searchParams.get("scope")).toBe("balance:read");
    expect(new URL(airwallexAuthorizeUrl("https://a/o", { clientId: "c", redirectUri: "r", state: "s", scope: "balance:read account_details:read" })).searchParams.get("scope")).toBe("balance:read account_details:read");
  });
  it("accès retiré : invalid_grant seulement", () => {
    expect(isRevokedGrant(400, { error: "invalid_grant" })).toBe(true);
    expect(isRevokedGrant(400, { error: "invalid_request" })).toBe(false);
    expect(isRevokedGrant(429, { error: "invalid_grant" })).toBe(false);
  });
});

describe("Airwallex : période et fenêtres de 7 jours", () => {
  const now = new Date("2026-12-06T10:00:00Z");
  it("13 mois la première fois, 14 jours avant la dernière lecture ensuite", () => {
    expect(airwallexSince(now)).toBe("2025-11-01");
    expect(airwallexFrom(now, null)).toBe("2025-11-01");
    expect(airwallexFrom(now, "2026-12-01")).toBe("2026-11-17");
    expect(airwallexFrom(now, "2025-11-05")).toBe("2025-11-01"); // jamais avant le début
    expect(airwallexFrom(now, "n'importe quoi")).toBe("2025-11-01");
  });
  it("fenêtres jointives de 7 jours au plus, la dernière raccourcie", () => {
    const w = airwallexWindows("2026-11-17", "2026-12-07");
    expect(w).toEqual([
      { from_post_at: "2026-11-17T00:00:00+0000", to_post_at: "2026-11-24T00:00:00+0000" },
      { from_post_at: "2026-11-24T00:00:00+0000", to_post_at: "2026-12-01T00:00:00+0000" },
      { from_post_at: "2026-12-01T00:00:00+0000", to_post_at: "2026-12-07T00:00:00+0000" },
    ]);
    expect(airwallexWindows("2025-11-01", "2026-12-07").length).toBe(58);
    expect(airwallexWindows("2026-12-07", "2026-12-07")).toEqual([]);
  });
});

// Historique tel qu'Airwallex le rend : du plus récent au plus ancien, solde après chaque mouvement.
const hist = [
  { id: "t4", currency: "HKD", amount: -1200, balance: 18800, fee: 0, posted_at: "2026-11-20T09:00:00+0000", transaction_type: "PAYOUT", source_type: "PAYOUT", description: "Payout to Fresh Seafood Ltd", reference: "INV-889" },
  { id: "h1", currency: "HKD", amount: -500, balance: 20000, fee: 0, posted_at: "2026-11-19T12:00:00+0000", transaction_type: "ISSUING_AUTHORISATION_HOLD", source_type: "CARD" },
  { id: "t3", currency: "HKD", amount: 15000, balance: 20000, fee: 0, posted_at: "2026-11-18T08:00:00+0000", transaction_type: "DEPOSIT", source_type: "DEPOSIT", description: "Deposit from FOODPANDA HK", reference: "" },
  { id: "t2", currency: "HKD", amount: -3000, balance: 5000, fee: 0, posted_at: "2026-11-10T08:00:00+0000", transaction_type: "PAYOUT", source_type: "PAYOUT", description: "Rent December", reference: "Rent December" },
  { id: "t1", currency: "HKD", amount: 8000, balance: 8000, fee: 0, posted_at: "2026-11-02T08:00:00+0000", transaction_type: "DEPOSIT", source_type: "DEPOSIT", description: "Global account deposit" },
  { id: "u1", currency: "USD", amount: 250.5, balance: 250.5, fee: 0, posted_at: "2026-11-03T08:00:00+0000", transaction_type: "DEPOSIT", source_type: "DEPOSIT", description: "Stripe payout" },
];

describe("Airwallex : mouvements", () => {
  it("blocages écartés, un compte par devise, libellé sans doublon, clé stable", () => {
    const rows = airwallexTxRows(hist, "acct_9");
    expect(rows.map((r) => r.key)).toEqual(["airwallex_api|acct_9|t4", "airwallex_api|acct_9|t3", "airwallex_api|acct_9|t2", "airwallex_api|acct_9|t1", "airwallex_api|acct_9|u1"]);
    expect(rows[0]).toEqual({ account: "Airwallex HKD", date: "2026-11-20", amount: -1200, currency: "HKD", label: "Payout to Fresh Seafood Ltd · INV-889", key: "airwallex_api|acct_9|t4" });
    expect(rows[2].label).toBe("Rent December");
    expect(rows[4]).toMatchObject({ account: "Airwallex USD", amount: 250.5, currency: "USD" });
    expect(isHold(hist[1])).toBe(true);
  });
  it("réserve de paiement : montant inversé ; sans libellé : le type", () => {
    const [r] = airwallexTxRows([{ id: "r1", currency: "HKD", amount: 300, posted_at: "2026-11-05T00:00:00+0000", transaction_type: "PAYMENT_RESERVE_ADJUSTMENT", source_type: "PAYMENT_RESERVE" }], "a");
    expect(r.amount).toBe(-300);
    expect(r.label).toBe("Airwallex payment reserve adjustment");
  });
  it("lignes inutilisables ignorées (montant nul, date ou devise absente)", () => {
    expect(airwallexTxRows([{ id: "x", currency: "HKD", amount: 0, posted_at: "2026-11-05T00:00:00+0000" }, { id: "y", currency: "HKD", amount: 5, posted_at: "" }, { id: "z", amount: 5, posted_at: "2026-11-05T00:00:00+0000" }], "a")).toEqual([]);
    expect(postedDate("2017-04-01T03:52:34+0000")).toBe("2017-04-01");
  });
});

describe("Airwallex : sens des montants vérifié sur les soldes", () => {
  it("montants cohérents avec les soldes : lecture de la doc confirmée", () => {
    expect(checkWithBalances(hist)).toEqual({ invert: false, feeOnTop: false, checked: 3, verdict: "ok" });
  });
  it("signes inversés par rapport aux soldes : on retourne", () => {
    const inv = hist.map((h) => ({ ...h, amount: -h.amount }));
    const c = checkWithBalances(inv);
    expect(c).toMatchObject({ invert: true, verdict: "inverted" });
    expect(airwallexTxRows(inv, "a", c).find((r) => r.key.endsWith("|t4"))?.amount).toBe(-1200);
  });
  it("frais prélevés en plus du montant : ligne de frais à part", () => {
    const withFee = [
      { id: "f3", currency: "HKD", amount: -1000, fee: 15, balance: 7970, posted_at: "2026-11-04T00:00:00+0000", description: "Payout A" },
      { id: "f2", currency: "HKD", amount: -1000, fee: 15, balance: 8985, posted_at: "2026-11-03T00:00:00+0000", description: "Payout B" },
      { id: "f1", currency: "HKD", amount: -1000, fee: 15, balance: 10000, posted_at: "2026-11-02T00:00:00+0000", description: "Payout C" },
      { id: "f0", currency: "HKD", amount: 11015, fee: 0, balance: 11015, posted_at: "2026-11-01T00:00:00+0000", description: "Deposit" },
    ];
    const c = checkWithBalances(withFee);
    expect(c).toMatchObject({ invert: false, feeOnTop: true, verdict: "ok" });
    const rows = airwallexTxRows(withFee, "a", c);
    expect(rows.filter((r) => r.key.endsWith(":fee")).map((r) => r.amount)).toEqual([-15, -15, -15]);
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(7970, 2); // la somme retombe sur le dernier solde
  });
  it("trop peu de lignes ou soldes incohérents : pas de décision", () => {
    expect(checkWithBalances(hist.slice(0, 2)).verdict).toBe("unclear");
    expect(checkWithBalances(hist.map((h, i) => ({ ...h, balance: i * 7 }))).verdict).toBe("unclear");
  });
});

describe("Airwallex : soldes de référence", () => {
  it("total par devise ; devise à zéro sans mouvement ignorée ; total recomposé à défaut", () => {
    const cur = [
      { currency: "HKD", total_amount: 18800, available_amount: 18300, pending_amount: 0, reserved_amount: 500 },
      { currency: "USD", total_amount: 0, available_amount: 0 },
      { currency: "EUR", total_amount: 0 },
      { currency: "CNY", available_amount: 100, pending_amount: 20 },
    ];
    expect(airwallexBalances(cur, "2026-12-06", new Set(["HKD", "USD"]))).toEqual([
      { account: "Airwallex HKD", balance: 18800, currency: "HKD", date: "2026-12-06" },
      { account: "Airwallex USD", balance: 0, currency: "USD", date: "2026-12-06" },
      { account: "Airwallex CNY", balance: 120, currency: "CNY", date: "2026-12-06" },
    ]);
    expect(airwallexAccountLabel("hkd")).toBe("Airwallex HKD");
  });
});

describe("Banque en direct : Airwallex préféré aux comptes Airwallex du logiciel comptable", () => {
  it("compte Airwallex de Xero écarté, HSBC de Xero gardé", () => {
    const txs = [
      { source: "airwallex_api", account: "Airwallex HKD" }, { source: "xero_api", account: "Airwallex HKD" },
      { source: "xero_api", account: "AirWallex - USD" }, { source: "xero_api", account: "HSBC Business 001" }, { source: "hsbc_pdf", account: "HSBC" },
    ];
    expect(preferDirectBank(txs).map((t) => `${t.source}:${t.account}`)).toEqual(["airwallex_api:Airwallex HKD", "xero_api:HSBC Business 001", "hsbc_pdf:HSBC"]);
  });
  it("Lean et Airwallex ensemble : les deux relevés en direct restent, les autres banques aussi", () => {
    const txs = [{ source: "lean_api", account: "ENBD AED ···3456" }, { source: "airwallex_api", account: "Airwallex AED" }, { source: "zoho_books_api", account: "Mashreq" },
      { source: "zoho_books_api", account: "Airwallex AED" }, { source: "zoho_books_api", account: "Emirates NBD" }, { source: "pennylane_file", account: "x" }];
    expect(preferDirectBank(txs).map((t) => `${t.source}:${t.account}`)).toEqual(["lean_api:ENBD AED ···3456", "airwallex_api:Airwallex AED", "zoho_books_api:Mashreq", "pennylane_file:x"]);
  });
  it("sans banque en direct, rien ne change", () => {
    const sans = [{ source: "xero_api", account: "Airwallex HKD" }];
    expect(preferDirectBank(sans)).toBe(sans);
  });
});

describe("Airwallex : secret gardé et compte de la clé", () => {
  it("clé API, jeton OAuth, anciennes formes", () => {
    expect(parseSecret(JSON.stringify({ mode: "api_key", client_id: "cid", api_key: "k".repeat(30) }))).toEqual({ mode: "api_key", client_id: "cid", api_key: "k".repeat(30) });
    expect(parseSecret(JSON.stringify({ mode: "oauth", refresh_token: "r1", refresh_expires_at: null }))).toEqual({ mode: "oauth", refresh_token: "r1" });
    expect(parseSecret(JSON.stringify({ refresh_token: "r2" }))).toEqual({ mode: "oauth", refresh_token: "r2" });
    expect(parseSecret("brut")).toEqual({ mode: "oauth", refresh_token: "brut" });
  });
  it("identifiant du compte lu dans le jeton, sinon rien", () => {
    const jwt = (o: unknown) => `h.${Buffer.from(JSON.stringify(o)).toString("base64url")}.s`;
    expect(accountIdFromJwt(jwt({ account_id: "acct_123" }))).toBe("acct_123");
    expect(accountIdFromJwt(jwt({ data: { account_id: "acct_456" } }))).toBe("acct_456");
    expect(accountIdFromJwt(jwt({ sub: "user" }))).toBeNull();
    expect(accountIdFromJwt("pas-un-jeton")).toBeNull();
  });
});
