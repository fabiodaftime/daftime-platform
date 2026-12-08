// @vitest-environment node
// Paramètres par pays (audit de production du 7 déc. 2026, chantier P7, lot 4) : acquéreurs de cartes, organismes
// sociaux, administrations fiscales et paire de change du rapport sortent du code pour la table country_params ; le
// moteur la lit pour le pays du dossier, avec repli sur le code, et un pays inconnu garde les termes de tous les pays.
import { describe, expect, it, vi } from "vitest";
import { ANY_COUNTRY, CODE_PARAMS, countryKey, countryLex, loadCountryLex } from "../countryParams.ts";
import { cashAudit } from "../cashAudit.ts";
import { renderDashboard } from "../dashboardRender.ts";
import { readFileSync } from "node:fs";

describe("listes du pays", () => {
  it("Hong Kong : socle commun + termes de Hong Kong, pas ceux des autres pays", () => {
    const hk = countryLex("hong_kong");
    expect(hk.cards.test("octopus settlement")).toBe(true);
    expect(hk.cards.test("alipayhk 1203")).toBe(true);
    expect(hk.cards.test("stripe payout")).toBe(true);             // socle commun
    expect(hk.cards.test("network international")).toBe(false);    // acquéreur émirien
    expect(hk.social.test("mpf contribution trustee")).toBe(true);
    expect(hk.social.test("urssaf")).toBe(false);
    expect(hk.tax.test("inland revenue dept")).toBe(true);
    expect(hk.tax.test("dgfip")).toBe(false);
    expect(hk.fxPair).toEqual(["HKD", "EUR"]);
    expect(hk.from).toEqual({ card_acquirers: "code", social_bodies: "code", tax_authorities: "code", report_fx_pair: "code" });
  });
  it("PayMe : le mot entier, plus « payment » (ancien faux règlement de cartes)", () => {
    expect(countryLex("hong_kong").cards.test("payme from 9123")).toBe(true);
    expect(countryLex("hong_kong").cards.test("payment received inv 104")).toBe(false);
    expect(ANY_COUNTRY.cards.test("payment received inv 104")).toBe(false);
  });
  it("Émirats et Portugal", () => {
    const ae = countryLex("dubai"), pt = countryLex("portugal");
    expect(ae.cards.test("network international llc")).toBe(true);
    expect(ae.tax.test("fta vat return")).toBe(true);
    expect(ae.fxPair).toEqual(["AED", "EUR"]);
    expect(pt.cards.test("sibs liquidacao tpa")).toBe(true);
    expect(pt.social.test("seguranca social contrib")).toBe(true);
    expect(pt.tax.test("autoridade tributaria iva")).toBe(true);
    expect(pt.fxPair).toBeNull();
  });
  it("pays inconnu : les termes de tous les pays (comme avant), la devise décidera de la bascule", () => {
    for (const l of [null, "", "singapore"]) {
      const any = countryLex(l);
      expect(any.cards.test("telecollecte cb")).toBe(true);
      expect(any.cards.test("octopus")).toBe(true);
      expect(any.social.test("cnss")).toBe(true);
      expect(any.tax.test("zakat")).toBe(true);
      expect(any.fxPair).toBeUndefined();
    }
    expect(countryKey(" Hong Kong ")).toBe("hong_kong");
  });
});

describe("la table prime sur le code, sans jamais bloquer", () => {
  it("ligne de la table : remplace la liste du pays (le socle commun reste)", () => {
    const hk = countryLex("hong_kong", [{ key: "card_acquirers", value: ["kpay"] }]);
    expect(hk.cards.test("kpay settlement 12")).toBe(true);
    expect(hk.cards.test("octopus 12")).toBe(false);
    expect(hk.cards.test("merchant deposit")).toBe(true);
    expect(hk.from.card_acquirers).toBe("table");
    expect(hk.from.social_bodies).toBe("code");
  });
  it("fragment illisible ignoré ; valeur inutilisable → le code", () => {
    const hk = countryLex("hong_kong", [{ key: "social_bodies", value: ["(mpf", "orso"] }, { key: "tax_authorities", value: "ird" }]);
    expect(hk.social.test("orso scheme")).toBe(true);
    expect(hk.from.tax_authorities).toBe("code");
    expect(hk.tax.test("inland revenue")).toBe(true);
  });
  it("paire : null = pas de bascule ; paire sans euro refusée (le cours est celui de la BCE)", () => {
    expect(countryLex("dubai", [{ key: "report_fx_pair", value: null }]).fxPair).toBeNull();
    expect(countryLex("dubai", [{ key: "report_fx_pair", value: ["AED", "USD"] }]).fxPair).toEqual(["AED", "EUR"]);
    expect(countryLex("singapore", [{ key: "report_fx_pair", value: ["sgd", "eur"] }]).fxPair).toEqual(["SGD", "EUR"]);
  });
  it("lecture en échec : repli sur le code, sans erreur", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { from: () => ({ select: () => ({ eq: async () => ({ data: null, error: { message: "relation does not exist" } }) }) }) };
    expect((await loadCountryLex(broken, "dubai")).from.card_acquirers).toBe("code");
    const throws = { from: () => { throw new Error("réseau"); } };
    expect((await loadCountryLex(throws, "dubai")).fxPair).toEqual(["AED", "EUR"]);
    expect(await loadCountryLex(throws, null)).toBe(ANY_COUNTRY);
    warn.mockRestore();
  });
  it("graines de la migration = repli du code", () => {
    const sql = readFileSync(new URL("../../../migrations/20261208045339_pays_devise_parametres_pays.sql", import.meta.url), "utf8");
    for (const [country, p] of Object.entries(CODE_PARAMS)) for (const [key, value] of Object.entries(p)) {
      const row = new RegExp(`\\('${country}', '${key}', '([^']*)'::jsonb`).exec(sql);
      expect(row, `${country}.${key}`).not.toBeNull();
      expect(JSON.parse(row![1]), `${country}.${key}`).toEqual(value);
    }
  });
});

describe("dans le cycle trésorerie", () => {
  const money = (x: number) => `${Math.round(x)}`;
  const base = { v: { ca: 100_000, payroll: 30_000 }, period: "2026-11-01", pieces: [], hasBank: true, money };
  it("impôts : le libellé de l'administration du pays est reconnu", () => {
    const moves: [string, number, string, string][] = [["2026-11-10", -12_000, "AUTORIDADE TRIBUTARIA DUC 123", "acc"], ["2026-11-02", 50_000, "SIBS LIQUIDACAO", "acc"]];
    const pt = cashAudit({ ...base, moves, country: countryLex("portugal") });
    const hk = cashAudit({ ...base, moves, country: countryLex("hong_kong") });
    expect(pt.flows?.tax).toBe(12_000);
    expect(hk.flows?.tax).toBe(0);
    const receipts = (r: typeof pt) => r.controls.find((c) => c.id === "bank_receipts")?.detail ?? "";
    expect(receipts(pt)).toContain("cartes 50000");                 // SIBS : règlement de cartes au Portugal
    expect(receipts(hk)).toContain("sans origine identifiée");       // inconnu à Hong Kong
  });
});

describe("bascule de devise du rapport", () => {
  const ctx = (currency: string, fxPair?: [string, string] | null) => ({ client: "T", period: "2026-11-01", currency, fxRate: 3.97, fxSource: "BCE", fxPair,
    metrics: { ca: { value: 100_000, label: "CA", unit: currency, change_pct: null } }, history: { months: [], series: {}, labels: {} } });
  const plan = { pages: [{ title: "Le mois", widgets: [{ type: "kpi_row" as const, items: [{ metric: "ca" }] }] }] };
  it("dossier portugais en euros : pas de bascule vers le dirham", () => {
    const h = renderDashboard(ctx("EUR", countryLex("portugal").fxPair), plan);
    expect(h).not.toContain(`data-cur="AED"`);
    expect(h).toContain(`<div class="hero-cur">EUR</div>`);
  });
  it("dossier en euros implanté à Dubaï : EUR ⇄ AED", () => {
    expect(renderDashboard(ctx("EUR", countryLex("dubai").fxPair), plan)).toContain(`<button data-cur="AED">AED</button>`);
  });
  it("paire d'une devise sans taux de secours connu et sans cours lu : pas de bascule plutôt qu'un taux inventé", () => {
    const h = renderDashboard({ ...ctx("SGD", ["SGD", "EUR"]), fxRate: undefined }, plan);
    expect(h).not.toContain(`class="cur-switch"`);
  });
});
