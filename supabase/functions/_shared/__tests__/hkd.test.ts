// @vitest-environment node
// Dollar de Hong Kong de bout en bout : taux (BCE puis repli par la parité USD), lecture des montants « HK$ »,
// affichage et bascule de devise du rapport.
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearEcbCache, convert, PEG_USD_HKD, ratesToReporting } from "../fx.ts";
import { toNum } from "../parsers.ts";
import { fxPairOf, renderDashboard } from "../dashboardRender.ts";

const ECB = `<Cube><Cube time="2026-11-27"><Cube currency="USD" rate="1.0800"/><Cube currency="GBP" rate="0.8500"/><Cube currency="HKD" rate="8.4000"/></Cube></Cube>`;
const stubFetch = (ok: boolean) => vi.stubGlobal("fetch", vi.fn(async () => (ok ? new Response(ECB, { status: 200 }) : new Response("", { status: 503 }))));
afterEach(() => { vi.unstubAllGlobals(); clearEcbCache(); }); // fichiers BCE gardés en mémoire : un test = une réponse

describe("taux vers un dossier en HKD", () => {
  it("BCE disponible : euros, dollars et dirhams convertis en HKD", async () => {
    stubFetch(true);
    const { factor, source } = await ratesToReporting("2026-11-01", "HKD");
    expect(source).toBe("BCE");
    expect(factor.HKD).toBe(1);
    expect(factor.EUR).toBeCloseTo(8.4, 6);                    // 1 EUR = 8,40 HKD
    expect(factor.USD).toBeCloseTo(8.4 / 1.08, 6);             // 1 USD ≈ 7,78 HKD
    expect(factor.AED).toBeCloseTo(8.4 / (1.08 * 3.6725), 6);  // AED via sa parité au dollar
    expect(convert(1000, "EUR", factor)).toBeCloseTo(8400, 6);
  });
  it("BCE indisponible : repli par la parité au dollar, jamais un facteur 1 silencieux", async () => {
    stubFetch(false);
    const { factor, source } = await ratesToReporting("2026-11-01", "HKD");
    expect(source).toBe("repli");
    expect(factor.USD).toBeCloseTo(PEG_USD_HKD, 6);
    expect(factor.EUR).toBeCloseTo(1.08 * PEG_USD_HKD, 6);
  });
  it("devise de reporting sans taux : aucune conversion inventée", async () => {
    stubFetch(false);
    const { factor, source } = await ratesToReporting("2026-11-01", "THB");
    expect(source).toBe("aucun taux pour THB");
    expect(factor).toEqual({ THB: 1 });
    expect(convert(500, "EUR", factor)).toBe(500);             // laissé tel quel (signalé ailleurs), pas multiplié par 1 « au hasard »
  });
  it("un dossier en euros garde ses taux d'avant", async () => {
    stubFetch(true);
    const { factor } = await ratesToReporting("2026-11-01", "EUR");
    expect(factor.USD).toBeCloseTo(1 / 1.08, 6);
    expect(factor.HKD).toBeCloseTo(1 / 8.4, 6);
  });
});

describe("lecture des montants avec symbole ou code de devise", () => {
  it.each([
    ["HK$1,234.50", 1234.5], ["HK$ 12,000", 12000], ["1,234.50 HKD", 1234.5], ["HKD 1,234.50", 1234.5], ["-HKD 80.00", -80],
    ["AED 1,234", 1234], ["US$99.90", 99.9], ["1 234,56 €", 1234.56], ["$1,000.00", 1000], ["£12.5", 12.5], ["1234", 1234],
  ])("%s", (raw, expected) => expect(toNum(raw)).toBe(expected));
  it("un texte qui n'est pas un montant reste illisible", () => {
    expect(toNum("N/A")).toBeNull();
    expect(toNum("HKD")).toBeNull();
    expect(toNum("AB123")).toBeNull();
  });
});

describe("rapport en HKD", () => {
  const M = (id: string, value: number, unit = "HKD") => ({ value, label: id, unit, change_pct: null });
  const render = (currency: string, fxRate?: number, fxPair?: [string, string] | null) => renderDashboard({
    client: "Test", period: "2026-11-01", currency, activity: "restaurant", fxRate, fxPair,
    metrics: { ca: M("Chiffre d'affaires", 1_250_000, currency) }, history: { months: ["nov. 26"], series: {}, labels: {} },
  }, { pages: [{ title: "Le mois", widgets: [{ type: "kpi_row", items: [{ metric: "ca" }] }] }] });

  it("paire de bascule : celle du pays du dossier ; sans pays, la devise décide (plus d'EUR → AED supposé)", () => {
    expect(fxPairOf("HKD")).toBe("HKD");
    expect(fxPairOf("AED")).toBe("AED");
    expect(fxPairOf("EUR")).toBeNull();                       // dossier en euros sans pays : pas de dirham supposé (C41)
    expect(fxPairOf("USD")).toBeNull();
    expect(fxPairOf("EUR", ["AED", "EUR"])).toBe("AED");        // dossier en euros implanté à Dubaï
    expect(fxPairOf("HKD", ["HKD", "EUR"])).toBe("HKD");
    expect(fxPairOf("EUR", null)).toBeNull();                 // Portugal, France : pas de bascule
    expect(fxPairOf("USD", ["AED", "EUR"])).toBeNull();       // devise du dossier hors de la paire
  });
  it("montants en HKD et bascule HKD ⇄ EUR au taux fourni", () => {
    const html = render("HKD", 8.4);
    expect(html).toMatch(/1[\s  ]250[\s  ]000[\s  ]HKD/);
    expect(html).toContain(`<button data-cur="HKD" class="on">HKD</button><button data-cur="EUR">EUR</button>`);
    expect(html).toContain(`var FXR=8.4;var FXO="HKD";`);
    expect(html).toMatch(/1 EUR ≈ 8,4 HKD/);
    expect(html).toContain("Restauration");                    // surtitre du secteur (slug « restaurant »)
  });
  it("dossier en euros implanté à Dubaï : EUR ⇄ AED, comme avant", () => {
    const html = render("EUR", 3.97, ["AED", "EUR"]);
    expect(html).toContain(`<button data-cur="EUR" class="on">EUR</button><button data-cur="AED">AED</button>`);
    expect(html).toContain(`var FXR=3.97;var FXO="AED";`);
  });
  it("devise sans bascule : simple étiquette", () => {
    expect(render("USD")).toContain(`<div class="hero-cur">USD</div>`);
  });
});
