// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildProposal, groundOf, hasNumber, numbersIn, proposalText, sign } from "../chatProposal";

// Audit de production C19 : l'assistant de standardisation propose, le conseiller confirme ; un chiffre absent du
// message et des pièces est refusé.
describe("chiffres écrits par le conseiller", () => {
  it("formats français et anglais, milliers, k et M, listes", () => {
    const n = numbersIn("le CA d'août = 334 526, Klarna 3,29 % + 0,35 €, Meta 44 019, 27 146 ; 12,4 k€ ; 1,234,567.89 ; 12.400,50 ; 1,2 M");
    for (const v of [334526, 3.29, 0.35, 44019, 27146, 12400, 1234567.89, 12400.5, 1_200_000]) expect(hasNumber(n, v), String(v)).toBe(true);
    expect(hasNumber(n, 44019.27146)).toBe(true); // lecture large, sans risque : un chiffre proposé doit seulement s'y retrouver
    expect(hasNumber(n, 52000)).toBe(false);
  });
  it("un entier écrit par le conseiller couvre l'arrondi au centime près de l'IA", () => {
    expect(hasNumber(numbersIn("trésorerie fin juillet 12 400"), 12400.3)).toBe(true);
    expect(hasNumber(numbersIn("trésorerie fin juillet 12 400"), 12401)).toBe(false);
  });
  it("où se retrouve le chiffre : le message d'abord, puis une pièce lisible", () => {
    const docs = [{ name: "scan.pdf", text: null }, { name: "export.csv", text: "Month,Net sales\n2026-08,139675.20" }];
    expect(groundOf(334526, "CA d'août = 334 526", docs)).toBe("ton message");
    expect(groundOf(139675.2, "prends la colonne Net sales", docs)).toBe("export.csv");
    expect(groundOf(150000, "prends la colonne Net sales", docs)).toBeNull();
  });
});

describe("proposition à confirmer", () => {
  const label = (id: string) => ({ ca: "CA net", cash_end: "Trésorerie de fin de mois" }[id] ?? id);
  it("chaque chiffre est contrôlé ; un chiffre introuvable est écarté avec la raison ; une règle sans chiffre est proposée", () => {
    const items = buildProposal({
      bank_rules: [{ match: "paypal", category: "ads", label: "pub Meta via PayPal" }],
      overrides: [{ id: "ca", value: 334526, source: "réponse du conseiller", period: "2026-08-01" }, { id: "cash_end", value: 52000, source: "estimé", period: "2026-08-01" }],
      psp_rates: [{ psp: "Klarna", pct: 3.29, fixed: 0.35 }],
    }, "PayPal = pub Meta. CA d'août = 334 526. Klarna 3,29 % + 0,35 €", [{ name: "releve.pdf", text: null }], label);
    const by = Object.fromEntries(items.map((x) => [x.key, x]));
    expect(by["rule:0"].label).toBe("Contrepartie « paypal » rangée en publicité (pub Meta via PayPal), pour tous les mois");
    expect(by["rule:0"].refused).toBeUndefined();
    expect(by["value:0"].found).toBe("ton message");
    expect(by["value:0"].label.replace(/\s/g, " ")).toBe("CA net d'août 2026 : 334 526 (réponse du conseiller)");
    expect(by["value:0"].refused).toBeUndefined();
    expect(by["value:1"].refused?.replace(/\s/g, " ")).toMatch(/^chiffre 52 000 introuvable dans ton message et dans les pièces jointes \(releve\.pdf : pièce en PDF ou image/);
    expect(by["psp:0"].found).toBe("ton message");
    const oct = buildProposal({ overrides: [{ id: "cash_end", value: 12, source: "x", period: "2026-10-01" }, { id: "cash_end", value: 12, source: "x", period: "2026-03-01" }] }, "12", [], label);
    expect(oct.map((x) => x.label.split(" : ")[0])).toEqual(["Trésorerie de fin de mois d'octobre 2026", "Trésorerie de fin de mois de mars 2026"]);
  });

  it("la signature couvre la proposition : une valeur retouchée ou une proposition écartée réactivée ne passe plus", async () => {
    const items = buildProposal({ overrides: [{ id: "ca", value: 100, source: "x", period: "2026-08-01" }] }, "CA = 100", [], (i) => i);
    const sig = await sign(proposalText("c1", "2026-08-01", items), "secret");
    expect(await sign(proposalText("c1", "2026-08-01", items), "secret")).toBe(sig);
    const changed = [{ ...items[0], data: { ...items[0].data, value: 999 } }];
    expect(await sign(proposalText("c1", "2026-08-01", changed), "secret")).not.toBe(sig);
    const bad = buildProposal({ overrides: [{ id: "ca", value: 999, source: "x", period: "2026-08-01" }] }, "CA = 100", [], (i) => i);
    expect(bad[0].refused).toBeTruthy();
    const badSig = await sign(proposalText("c1", "2026-08-01", bad), "secret");
    expect(await sign(proposalText("c1", "2026-08-01", [{ ...bad[0], refused: undefined }]), "secret")).not.toBe(badSig);
    expect(await sign(proposalText("c2", "2026-08-01", items), "secret")).not.toBe(sig);
  });
});
