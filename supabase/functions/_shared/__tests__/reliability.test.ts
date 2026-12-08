// @vitest-environment node
// Fiabilité des chiffres dans le rapport : quels montants sont signalés au lecteur, et comment.
import { describe, expect, it } from "vitest";
import { fragileCited, piecesToRequest, qualifyReading, reliabilityBrief, reportReliability } from "../reliability.ts";
import { renderDashboard } from "../dashboardRender.ts";

const R = (id: string, value: number, o: Record<string, unknown> = {}) => ({ id, label: id.toUpperCase(), value, unit: "EUR", ...o });
const file = (name: string) => ({ trace: [{ src: `${name} — total` }] });
// Un mois e-commerce aux données imparfaites : coût des marchandises estimé, trésorerie saisie à la main, pub sans pièce.
const sd = {
  sections: [{ rows: [
    R("ca", 347_320, { confidence: "parsed", ...file("ventes.csv") }),
    R("cogs", 116_752, { confidence: "estimated" }),
    R("payment_fees", 10_123, { confidence: "estimated" }),
    R("ads_total", 110_370, { source: "dépense des plateformes du mois" }),
    R("other_opex", 900, { confidence: "estimated" }),                 // sous le seuil de travail : pas signalé
    R("payroll", 25_245, { confidence: "parsed", ...file("banque.xlsx") }),
    R("cash_end", 139_675, { confidence: "manual", source: "trésorerie déclarée par le conseiller" }),
    R("cm1", 230_568, { derived: true }),
    R("orders", 4_282, { unit: "", source: "sans pièce" }),            // pas un montant : pas signalé
  ] }],
  controls: [
    { id: "cash", status: "ecart", detail: "Variation de trésorerie 51 649 € vs flux net du relevé 35 125 € : écart 16 524 €." },
    { id: "psp_payouts", status: "ecart", detail: "Shopify Payments : 44 404 € payés par les clients ce mois — 0 € versés sur les comptes du relevé." },
    { id: "history", status: "ecart", detail: "pub +49 %" },
    { id: "vat", status: "ok", detail: "ok" },
  ],
};

describe("montants fragiles du rapport", () => {
  const rel = reportReliability(sd, "EUR")!;
  it("retient les montants estimés, déclarés ou sans pièce au-dessus du seuil de travail, du plus gros au plus petit", () => {
    expect(rel.figures.map((f) => [f.id, f.proof])).toEqual([["cash_end", "declare"], ["cogs", "estime"], ["ads_total", "sans_piece"], ["payment_fees", "estime"]]);
    expect(rel.figures.find((f) => f.id === "cogs")!.why).toMatch(/coût d'achat/);
  });
  it("dit les écarts de trésorerie, sans tiret long, et laisse les autres contrôles à l'audit", () => {
    expect(rel.cash).toHaveLength(2);
    expect(rel.cash[0]).toBe("Écart avec les relevés bancaires : Variation de trésorerie 51 649 € vs flux net du relevé 35 125 € : écart 16 524 €.");
    expect(rel.cash.join(" ")).not.toMatch(/[—–]/);
  });
  it("lève la marque quand la revue d'audit justifie le chiffre, la garde si elle confirme la réserve", () => {
    const r = reportReliability(sd, "EUR", { posts: { cogs: { status: "ok", note: "coûts confirmés" }, cash_end: { status: "reserve" } } })!;
    expect(r.figures.map((f) => f.id)).toEqual(["cash_end", "ads_total", "payment_fees"]);
  });
  it("ne signale rien sur des données propres", () => {
    const clean = { sections: [{ rows: [R("ca", 100_000, { confidence: "corroborated" }), R("payroll", 30_000, { confidence: "parsed", ...file("paie.pdf") })] }], controls: [{ id: "cash", status: "ok", detail: "ok" }] };
    expect(reportReliability(clean, "EUR")).toBeNull();
  });
});

describe("rendu de la fiabilité", () => {
  const M = (id: string, value: number, unit = "EUR") => ({ value, label: id.toUpperCase(), unit, change_pct: null });
  const ctx = { client: "Test", period: "2026-07-01", currency: "EUR", activity: "ecommerce", fxRate: 3.97, fxSource: "BCE",
    metrics: { ca: M("ca", 347_320), cogs: M("cogs", 116_752), payroll: M("payroll", 25_245), cash_end: M("cash_end", 139_675), ads_total: M("ads_total", 110_370) },
    history: { months: ["juil. 26"], series: {}, labels: {} } };
  const plan = { pages: [
    { title: "Le mois", widgets: [{ type: "kpi_row" as const, items: [{ metric: "ca" }, { metric: "cogs" }] }] },
    { title: "Trésorerie", widgets: [{ type: "kpi_row" as const, items: [{ metric: "cash_end" }] }] },
    { title: "Équipe", widgets: [{ type: "table" as const, title: "Charges", metrics: ["payroll", "ca"] }] },
  ] };
  const html = renderDashboard({ ...ctx, reliability: reportReliability(sd, "EUR") }, plan);
  const page = (i: number) => html.split('<section class="page')[i + 1];
  it("marque le chiffre fragile, pas les autres", () => {
    expect(page(0)).toContain('COGS <span class="fra" title="estimé, des articles vendus n&#39;ont pas de coût d&#39;achat renseigné">estimé</span>');
    expect(page(0)).not.toContain('CA <span class="fra"');
  });
  it("note en pied de page ce que la page montre, et rien sur une page sans montant fragile", () => {
    expect(page(0)).toMatch(/Fiabilité des chiffres<\/div><div>COGS \(116.752.€\) : estimé/);
    expect(page(0)).toContain("portent la même incertitude");
    expect(page(0)).not.toContain("Écart avec les relevés");
    expect(page(1)).toMatch(/CASH_END \(139.675.€\) : déclarée, non rapprochée des relevés bancaires\./);
    expect(page(1)).toContain("Écart avec les relevés bancaires");
    expect(page(2)).not.toContain('class="rel"');
  });
  it("sort le même rapport qu'avant quand rien n'est à signaler", () => {
    const h = renderDashboard(ctx, plan);
    expect(h).not.toContain('class="fra"');
    expect(h).not.toContain('class="rel"');
  });
});

describe("fourchette des montants estimés", () => {
  const withTrace = { ...sd, flags: [{ id: "_cogs_gap", label: "COGS : 259 ligne(s) de vente sans coût" }], sections: [{ rows: sd.sections[0].rows.map((r) => r.id !== "cogs" ? r : { ...r, trace: [
    { src: "cogs.csv — Σ «Cost of goods sold» · 8631 ligne(s) de vente", value: 106_447.45 },
    { src: "complément coûts SKU (onboarding) : 1085 ligne(s) sans coût Shopify × coût de revient, 1 unité par ligne (estimation)", value: 10_304.55 },
  ] }) }] };
  const rel = reportReliability(withTrace, "EUR")!;
  const cogs = rel.figures.find((f) => f.id === "cogs")!;
  it("donne la fourchette du montant dont la trace dit la part estimée, pas des autres", () => {
    expect(cogs.range).toMatchObject({ low: 114_176, high: 123_111 });
    expect(cogs.range!.swing).toBeCloseTo(1.83, 1);
    expect(rel.figures.find((f) => f.id === "payment_fees")!.range).toBeUndefined();
    expect(rel.figures.find((f) => f.id === "cash_end")!.range).toBeUndefined();
  });
  it("la dit au lecteur (survol et note de page) et à l'IA", () => {
    const M = (id: string, value: number) => ({ value, label: id.toUpperCase(), unit: "EUR", change_pct: null });
    const ctx = { client: "Test", period: "2026-07-01", currency: "EUR", activity: "ecommerce",
      metrics: { ca: M("ca", 347_320), cogs: M("cogs", 116_752) }, history: { months: ["juil. 26"], series: {}, labels: {} } };
    const html = renderDashboard({ ...ctx, reliability: rel }, { pages: [{ title: "Marge", widgets: [{ type: "kpi_row" as const, items: [{ metric: "cogs" }] }] }] });
    expect(html).toMatch(/title="estimé, des articles vendus n&#39;ont pas de coût d&#39;achat renseigné\. Fourchette : 114.176.€ à 123.111.€, soit jusqu&#39;à 1,8 % du chiffre d&#39;affaires"/);
    expect(html).toMatch(/COGS \(116.752.€\) : estimé, des articles vendus n&#39;ont pas de coût d&#39;achat renseigné\. Fourchette : 114.176.€ à 123.111.€, soit jusqu&#39;à 1,8 % du chiffre d&#39;affaires\./);
    expect(reliabilityBrief(rel)).toMatch(/- cogs \(COGS\) : estimé, des articles vendus n'ont pas de coût d'achat renseigné\. Fourchette : 114.176 à 123.111, soit jusqu'à 1,8 % du chiffre d'affaires/);
  });
});

describe("textes écrits par l'IA", () => {
  const rel = reportReliability(sd, "EUR")!;
  it("donne à l'IA la liste des montants fragiles et la règle, rien sur des données propres", () => {
    const brief = reliabilityBrief(rel);
    expect(brief).toMatch(/^FIABILITÉ DES CHIFFRES/);
    expect(brief).toMatch(/- cogs \(COGS\) : estimé, des articles vendus/);
    expect(brief).toMatch(/- trésorerie : Écart avec les relevés bancaires/);
    expect(brief).toMatch(/pas de ton "good"/);
    expect(brief).not.toMatch(/[—–]/);
    expect(reliabilityBrief(null)).toBe("");
    expect(reliabilityBrief({ figures: [], cash: [] })).toBe("");
  });
  it("repère un montant fragile cité, en entier ou abrégé, et ignore les petits nombres", () => {
    expect(fragileCited("Ton coût des marchandises pèse 116 752 € ce mois.", rel).map((f) => f.id)).toEqual(["cogs"]);
    expect(fragileCited("La pub monte à 110,4 k€ et la trésorerie finit à 139\u202f675 €.", rel).map((f) => f.id)).toEqual(["cash_end", "ads_total"]);
    expect(fragileCited("Le CA atteint 347 320 € (+12 %), la paie 25 245 €, sur 13 semaines et 110 kg.", rel)).toEqual([]);
    expect(fragileCited("Peu importe.", null)).toEqual([]);
  });
  it("ajoute la réserve quand la lecture cite un montant fragile sans le dire, et retire le ton « bon »", () => {
    const q = qualifyReading("Ta marge tient : le coût des marchandises reste à 116 752 €", "good", rel);
    expect(q.tone).toBe("info");
    expect(q.text).toBe("Ta marge tient : le coût des marchandises reste à 116 752 €. À lire avec prudence, COGS : estimé, des articles vendus n'ont pas de coût d'achat renseigné.");
  });
  it("laisse le texte qui dit déjà la réserve, mais pas le ton « bon »", () => {
    const t = "Le coût des marchandises, estimé à 116 752 €, reste à confirmer.";
    expect(qualifyReading(t, "good", rel)).toEqual({ text: t, tone: "info" });
    expect(qualifyReading(t, "warn", rel)).toEqual({ text: t, tone: "warn" });
  });
  it("ne touche pas une lecture qui ne cite aucun montant fragile", () => {
    const t = "Ton CA atteint 347 320 €, en hausse de 12 %.";
    expect(qualifyReading(t, "good", rel)).toEqual({ text: t, tone: "good" });
    expect(qualifyReading(t, "good", null)).toEqual({ text: t, tone: "good" });
  });
  it("cite au plus deux montants dans la réserve ajoutée", () => {
    const q = qualifyReading("Trésorerie 139 675 €, marchandises 116 752 €, pub 110 370 €.", "warn", rel);
    expect(q.text).toMatch(/À lire avec prudence, CASH_END : déclarée, non rapprochée des relevés bancaires ; COGS : estimé, des articles vendus n'ont pas de coût d'achat renseigné\.$/);
    expect(q.text).not.toMatch(/ADS_TOTAL/);
  });
});

describe("pièces à demander au client", () => {
  const asks = piecesToRequest(sd, "EUR", null, "juillet 2026");
  it("donne une pièce par besoin, la plus utile d'abord, sans doublon", () => {
    expect(asks.map((a) => a.key)).toEqual(["bank", "cogs", "ads", "psp"]);
  });
  it("dit à l'équipe ce que chaque pièce justifierait, écarts de trésorerie compris", () => {
    const by = Object.fromEntries(asks.map((a) => [a.key, a]));
    expect(by.bank.lifts).toEqual(["CASH_END (déclaré)", "Écart avec les relevés bancaires", "Encaissements absents des relevés"]);
    expect(by.psp.lifts).toEqual(["PAYMENT_FEES (estimé)", "Encaissements absents des relevés"]);
    expect(by.cogs.lifts).toEqual(["COGS (estimé)"]);
  });
  it("écrit pour le client : le mois, pas de tiret long, tutoiement (jamais de vouvoiement)", () => {
    expect(asks.find((a) => a.key === "bank")!.label).toBe("Relevés bancaires de tous les comptes, du premier au dernier jour de juillet 2026");
    expect(asks.find((a) => a.key === "ads")!.label).toBe("Factures publicitaires de juillet 2026");
    for (const a of asks) { expect(`${a.label} ${a.note}`).not.toMatch(/[—–]/); expect(`${a.label} ${a.note}`).not.toMatch(/\b(vous|votre|vos)\b/i); }
  });
  it("nomme les plateformes publicitaires quand le détail existe", () => {
    const withAds = { sections: [{ rows: [R("ca", 300_000, { confidence: "parsed", ...file("v.csv") }), R("ads_meta", 44_000, { source: "plateforme" }), R("ads_google", 22_000, { source: "plateforme" })] }] };
    expect(piecesToRequest(withAds, "EUR", null, "août 2026").map((a) => a.label)).toEqual(["Factures publicitaires d'août 2026 (Meta, Google)"]);
  });
  it("demande un justificatif générique pour un poste sans règle, et rien quand la revue justifie le chiffre", () => {
    const other = { sections: [{ rows: [R("ca", 300_000, { confidence: "parsed", ...file("v.csv") }), R("rent", 40_000, { confidence: "estimated" })] }] };
    const a = piecesToRequest(other, "EUR", null, "mai 2026");
    expect(a).toHaveLength(1);
    expect(a[0].key).toBe("fig:rent");
    expect(a[0].label).toBe("Justificatif de « RENT » pour mai 2026 (facture, relevé ou export)");
    expect(piecesToRequest(other, "EUR", { posts: { rent: { status: "ok" } } }, "mai 2026")).toEqual([]);
  });
  it("ne demande rien sur des données propres", () => {
    const clean = { sections: [{ rows: [R("ca", 100_000, { confidence: "corroborated" })] }], controls: [{ id: "cash", status: "ok", detail: "ok" }] };
    expect(piecesToRequest(clean, "EUR", null, "mai 2026")).toEqual([]);
  });
});

describe("« Demander cette pièce » : les contrôles qui n'ont pas pu tourner (C31)", () => {
  const clean = { sections: [{ rows: [R("ca", 100_000, { confidence: "corroborated" })] }] };
  it("propose la pièce d'un test non réalisé, même quand aucun chiffre n'est fragile", () => {
    const sd = { ...clean, audit_coverage: { not_covered: [
      { cycle: "charges", test: "Loyer : avis, loyer connu au dossier, paiement en banque", missing: "l'avis de loyer du mois (ou le bail)" },
      { cycle: "ventes", test: "Espèces : ventes vs dépôts en banque", missing: "les relevés bancaires du mois" },
      { cycle: "tresorerie", test: "Relevé du compte épargne", missing: "le relevé de l'autre compte (épargne, second compte)" },
      { cycle: "achats", test: "Stock d'ouverture", missing: "l'inventaire du mois précédent" },
    ] } };
    const asks = piecesToRequest(sd, "HKD", null, "novembre 2026");
    expect(asks.map((a) => a.label)).toEqual([
      "L'avis de loyer de novembre 2026 (ou le bail)",
      "Relevés bancaires de tous les comptes, du premier au dernier jour de novembre 2026",
      "L'inventaire du mois précédent",
    ]);
    // Les relevés du mois, quel que soit le compte, ne font qu'une demande ; elle dit les contrôles qu'elle ferait tourner.
    expect(asks[1]).toMatchObject({ key: "bank", lifts: [], tests: ["Espèces : ventes vs dépôts en banque", "Relevé du compte épargne"] });
  });
  it("propose la pièce qu'un contrôle non contrôlable nomme, pas une simple consigne ni un mois déjà lu", () => {
    const sd = { ...clean, controls: [
      { id: "ticket", label: "Ticket moyen", status: "non_controlable", action: "Dépose le rapport de caisse avec le nombre de couverts du mois." },
      { id: "history", label: "Variations", status: "non_controlable", nature: "historique", action: "Dépose le relevé du mois précédent." },
      { id: "cash", label: "Trésorerie", status: "non_controlable", action: "Renseigne un solde de référence par compte (Paramètres shop) ou la trésorerie de fin de mois." },
    ] };
    expect(piecesToRequest(sd, "HKD", null, "août 2026")).toEqual([{ key: expect.stringMatching(/^nc:/), label: "Le rapport de caisse avec le nombre de couverts d'août 2026",
      note: "Pour vérifier les chiffres du mois qui en dépendent.", lifts: [], tests: ["Ticket moyen"] }]);
  });
});

// Programme d'audit (restauration) : un test en écart rend son poste « à confirmer » dans le rapport.
describe("postes en écart du programme d'audit", () => {
  const H = (id: string, value: number, o: Record<string, unknown> = {}) => ({ id, label: id.toUpperCase(), value, unit: "HKD", confidence: "parsed", ...file("piece.xlsx"), ...o });
  const resto = (controls: unknown[], level = "ecarts_mineurs") => ({
    sections: [{ rows: [H("ca", 1_000_000), H("food_cost", 300_000), H("payroll", 320_000), H("rent", 150_000), H("cash_end", 640_000)] }],
    controls, audit_coverage: { cycles: [], not_covered: [], conclusion: { level } },
  });
  const payGap = { id: "pay_total", status: "ecart", detail: "…", gap: 12_000 };

  it("écart qui pèse : le poste est marqué « à confirmer », avec le montant de l'écart", () => {
    const rel = reportReliability(resto([payGap]), "HKD")!;
    expect(rel.figures).toEqual([{ id: "payroll", label: "PAYROLL", value: 320_000, unit: "HKD", proof: "ecart", why: "un contrôle du mois relève un écart de 12\u202f000 HKD qui reste à éclaircir" }]);
    expect(reliabilityBrief(rel)).toContain("- payroll (PAYROLL) : un contrôle du mois relève un écart");
    const q = qualifyReading("La masse salariale atteint 320 000 HKD, bien tenue.", "good", rel);
    expect(q.tone).toBe("info"); expect(q.text).toContain("À lire avec prudence, PAYROLL : un contrôle du mois relève un écart de");
  });
  it("petit écart : rien, sauf quand les écarts du mois passent ensemble le seuil", () => {
    const small = { id: "stock_count", status: "ecart", detail: "…", gap: -2_000 };
    expect(reportReliability(resto([small]), "HKD")).toBeNull();
    // Le verdict du mois se recalcule (seuil du dossier, 10 000 HKD ici) : 2 000 + 9 000 passent ensemble le seuil, quel
    // que soit le niveau rangé avec le mois. Le test de paiement compte dans le cumul sans marquer de poste.
    const big = { id: "pay_bank", status: "ecart", detail: "…", gap: 9_000 };
    expect(reportReliability(resto([small, big]), "HKD")!.figures.map((f) => [f.id, f.proof])).toEqual([["food_cost", "ecart"]]);
    expect(reportReliability(resto([small], "ecarts_significatifs"), "HKD")).toBeNull();
    // Un seuil réglé plus haut pour le dossier (1,5 % du CA) : le cumul reste dessous.
    expect(reportReliability(resto([small, big]), "HKD", null, 1.5)).toBeNull();
  });
  it("plusieurs tests sur le même poste : le plus gros écart est dit ; un test de paiement ne marque rien", () => {
    const rel = reportReliability(resto([payGap, { id: "pay_register", status: "ecart", detail: "…", gap: -20_000 }, { id: "pay_bank", status: "ecart", detail: "…", gap: 50_000 }]), "HKD")!;
    expect(rel.figures).toHaveLength(1); expect(rel.figures[0].why).toContain("20\u202f000 HKD");
  });
  it("revue « chiffre justifié », contrôle revenu OK, ou dossier hors programme d'audit : pas de marque", () => {
    expect(reportReliability(resto([payGap]), "HKD", { posts: { payroll: { status: "ok", note: "écart expliqué" } } })).toBeNull();
    expect(reportReliability(resto([{ ...payGap, status: "ok" }]), "HKD")).toBeNull();
    const { audit_coverage: _a, ...plainSd } = resto([payGap]);
    expect(reportReliability(plainSd, "HKD")).toBeNull();
  });
  it("le rapport montre la marque, et aucune pièce n'est demandée au client pour un écart", () => {
    const sdR = resto([payGap]);
    const html = renderDashboard({ client: "Test", period: "2026-03-01", currency: "HKD", metrics: { payroll: { value: 320_000, unit: "HKD", label: "Personnel", change_pct: null } }, history: { months: ["mars 26"], series: {}, labels: {} }, reliability: reportReliability(sdR, "HKD") } as never,
      { pages: [{ title: "Synthèse", widgets: [{ type: "kpi_row", items: [{ metric: "payroll" }] }] }] } as never);
    expect(html).toContain('Personnel <span class="fra" title="un contrôle du mois relève un écart de 12\u202f000 HKD qui reste à éclaircir">à confirmer</span>');
    expect(piecesToRequest(sdR, "HKD", null, "mars")).toEqual([]);
  });
});
