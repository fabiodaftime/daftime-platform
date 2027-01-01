import { describe, expect, it } from "vitest";
import { applyAuditPatch, crossChecksOf, isOpenCheck, materialityOf, monthsIn, openPoints, proofOf, runAudit, suggestOpinion, type AuditInput } from "../audit";
import { monthVerdict } from "../verdict";

const R = (id: string, value: number | null, o: Record<string, unknown> = {}) => ({ id, label: id, value, unit: "HKD", ...o });
const ref = (file: string, loc = "") => ({ refs: [{ file, loc }] });

// Le Pavillon (démo), novembre : les chiffres lus en prod.
const nov = [
  R("gross_sales", 1402182, { confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("discounts", 38000, { confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("comps", 22000, { confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("service_charge", 117818, { confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("ca", 1460000, { confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("food_sales", 993212, { confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("beverage_sales", 348970, { confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("delivery_sales", 120000, { confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("food_cost", 452000, { confidence: "manual", source: "correction du conseiller : choix du moteur confirmé", ...ref("12_Inventory-count_2026-11-30.xlsx") }),
  R("payroll", 482000, { confidence: "single", ...ref("09_Payroll-register_2026-11.xlsx") }),
  R("rent", 232000, { confidence: "single", ...ref("10_Rent_debit-note_2026-11.pdf", "période 01 Nov 2026 - 30 Nov 2026") }),
  R("energy", 38000, { confidence: "single", ...ref("11_Utilities_bills-summary_2026-11.pdf") }),
  R("payment_fees", 21900, { confidence: "single", ...ref("06_Card-terminal_settlement-report_2026-11.csv") }),
  R("delivery_fees", 33600, { confidence: "single", ...ref("07_Delivery-platforms_statement_2026-11.csv") }),
  R("covers", 3640, { unit: "", confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("open_days", 26, { unit: "", confidence: "corroborated", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("seats", 60, { unit: "", confidence: "single", ...ref("01_POS_Z-report_2026-11.pdf") }),
  R("labor_hours", 4300, { unit: "", confidence: "single", ...ref("09_Payroll-register_2026-11.xlsx") }),
  R("cash_start", 792901.92, { confidence: "parsed", source: "« Opening balance » du relevé" }),
  R("cash_end", 946239.39, { confidence: "parsed", ...ref("04_Bank-statement_current-account_2026-11.csv") }),
  { id: "food_cost_rate", label: "Ratio matières", value: 30.96, unit: "%", derived: true },
  { id: "payroll_rate", label: "Ratio personnel", value: 33.01, unit: "%", derived: true },
  { id: "rent_rate", label: "Loyer / CA", value: 15.89, unit: "%", derived: true },
  { id: "prime_cost_rate", label: "Prime cost", value: 63.97, unit: "%", derived: true },
];
const oct = [R("ca", 1450000), R("payroll", 480000), R("labor_hours", 4280), R("rent", 232000), R("energy", 40000), R("marketing", 12000),
  R("cash_end", 792901.92), { id: "food_cost_rate", label: "Ratio matières", value: 30.5, unit: "%", derived: true },
  { id: "payroll_rate", label: "Ratio personnel", value: 25, unit: "%", derived: true }];
const docs = [
  { file: "01_POS_Z-report_2026-11.pdf", kind: "pos" }, { file: "12_Inventory-count_2026-11-30.xlsx", kind: "inventory" },
  { file: "09_Payroll-register_2026-11.xlsx", kind: "payroll" }, { file: "10_Rent_debit-note_2026-11.pdf", kind: "rent" },
  { file: "11_Utilities_bills-summary_2026-11.pdf", kind: "utilities" }, { file: "06_Card-terminal_settlement-report_2026-11.csv", kind: "psp" },
  { file: "07_Delivery-platforms_statement_2026-11.csv", kind: "delivery" }, { file: "04_Bank-statement_current-account_2026-11.csv", kind: "bank" },
];
const base: AuditInput = { rows: nov, period: "2026-11-01", prev: [{ period: "2026-10-01", rows: oct }], activity: "restaurant", currency: "HKD", documents: docs };

describe("seuil de signification", () => {
  it("vaut 1 % du CA, 75 % pour le seuil de travail, 5 % pour les écarts négligeables", () => {
    expect(materialityOf(nov, "HKD")).toMatchObject({ overall: 14600, performance: 11000, trivial: 730, custom: false });
  });
  it("applique le pourcentage réglé pour le dossier", () => {
    expect(materialityOf(nov, "HKD", 1.5)).toMatchObject({ overall: 21900, performance: 16400, trivial: 1100, custom: true, pct: 1.5 });
    // Un réglage hors bornes (0,1 à 5 %) revient au 1 % par défaut.
    expect(materialityOf(nov, "HKD", 20000)).toMatchObject({ overall: 14600, custom: false });
  });
});

describe("dates des pièces", () => {
  it("lit les mois cités dans un nom de fichier ou un libellé", () => {
    expect(monthsIn("12_Inventory-count_2026-11-30.xlsx")).toEqual(["2026-11"]);
    expect(monthsIn("période 01 Nov 2026 - 30 Nov 2026").sort()).toEqual(["2026-11"]);
    expect(monthsIn("facture du 3 octobre 2026 et 2026_11").sort()).toEqual(["2026-10", "2026-11"]);
  });
});

describe("programme de travail par poste", () => {
  const a = runAudit(base);
  const post = (id: string) => a.posts.find((p) => p.id === id)!;
  const st = (id: string, key: string) => post(id).assertions.find((x) => x.key === key)!.status;

  it("teste les cinq assertions depuis les pièces", () => {
    expect(st("ca", "existence")).toBe("ok");
    expect(st("ca", "exactitude")).toBe("ok");        // deux pièces concordent
    expect(st("ca", "periode")).toBe("ok");
    expect(st("ca", "classement")).toBe("ok");        // rapport de caisse : la pièce qui fait foi
    expect(st("payroll", "exactitude")).toBe("warn"); // une seule pièce sur un poste significatif
    expect(st("payroll", "exhaustivite")).toBe("ok");
    expect(st("cash_start", "periode")).toBe("na");   // aucune date lisible
  });
  it("signale un poste des mois précédents absent ce mois", () => {
    expect(post("marketing").value).toBeNull();
    expect(st("marketing", "existence")).toBe("ko");
    expect(st("marketing", "exhaustivite")).toBe("ko");
  });
  it("signale une pièce d'un autre mois et une source qui ne fait pas foi", () => {
    const rows = nov.map((r) => (r.id === "energy" ? { ...r, refs: [{ file: "Facture-CLP_2026-10.pdf", loc: "" }] } : r));
    const b = runAudit({ ...base, rows, documents: [...docs, { file: "Facture-CLP_2026-10.pdf", kind: "bank" }] });
    const e = b.posts.find((p) => p.id === "energy")!;
    expect(e.assertions.find((x) => x.key === "periode")!.status).toBe("warn");
    expect(e.assertions.find((x) => x.key === "classement")!.detail).toMatch(/relevé bancaire, faute de énergie/i);
  });
  it("classe les postes par risque puis par poids", () => {
    expect(a.posts[0].risk).toBe("eleve");
    expect(post("ca").procedures.length).toBeGreaterThan(2);
  });
});

describe("pièces anciennes (trace seule)", () => {
  it("retrouve la pièce, sa date et sa nature depuis la trace « fichier — emplacement »", () => {
    const rows = [R("ca", 1460000), R("payroll", 482000, { confidence: "parsed", trace: [{ src: "09_Payroll-register_2026-11.xlsx — feuille Staff cost summary", value: 482000 }] })];
    const p = runAudit({ ...base, rows, prev: [] }).posts.find((x) => x.id === "payroll")!;
    expect(p.files).toEqual(["09_Payroll-register_2026-11.xlsx"]);
    expect(p.assertions.find((x) => x.key === "periode")!.status).toBe("ok");
    expect(p.assertions.find((x) => x.key === "classement")!.status).toBe("ok");
  });
});

describe("recoupements", () => {
  const a = runAudit(base);
  const c = (id: string) => a.checks.find((x) => x.id === id)!;
  it("reconstitue le CA et les ventes par famille", () => {
    expect(c("ca_bridge")).toMatchObject({ status: "ok", gap: 0 });
    expect(c("sales_mix")).toMatchObject({ status: "ok", gap: 0 });
  });
  it("vérifie la continuité de la trésorerie", () => {
    expect(c("cash_continuity").status).toBe("ok");
    const b = runAudit({ ...base, prev: [{ period: "2026-10-01", rows: oct.map((r) => (r.id === "cash_end" ? { ...r, value: 700000 } : r)) }] });
    expect(b.checks.find((x) => x.id === "cash_continuity")!.status).toBe("material");
  });
  it("rapproche le loyer de l'échéance notée au dossier", () => {
    const b = runAudit({ ...base, cashEvents: [{ label: "Loyer annuel", amount: 2_784_000, direction: "out", first_date: "2026-01-01", every_months: 12, spread_months: 12 }] });
    expect(b.checks.find((x) => x.id === "rent_lease")).toMatchObject({ status: "ok", expected: 232000 });
    expect(b.checks.find((x) => x.id === "rent_stable")).toBeUndefined();
  });
  it("juge la capacité de la salle et le coût horaire", () => {
    expect(c("capacity").status).toBe("ok");       // 2,33 couverts par place et par jour
    expect(c("hourly_cost").status).toBe("ok");
    expect(c("open_days").status).toBe("ok");
  });
});

describe("revue analytique et avis", () => {
  it("compare chaque ratio au secteur et aux mois précédents", () => {
    const a = runAudit(base);
    const pr = a.analytics.find((x) => x.id === "payroll_rate")!;
    expect(pr.flag).toBe(true);                     // +8 pts vs octobre
    expect(pr.why.join(" ")).toMatch(/\+8 pts vs le mois précédent/);   // un seul mois d'historique : pas de « moyenne des 1 mois »
    const pc = a.analytics.find((x) => x.id === "prime_cost_rate")!;
    expect(pc.bench?.level).toBe("warn");          // 64 % : en limite du repère ≤ 60-65 %
  });
  it("propose un avis d'après les points ouverts, et en tient compte une fois revus", () => {
    const a = runAudit(base);
    expect(suggestOpinion(a, null).opinion).toBe("avec_reserves");
    const posts = Object.fromEntries(a.posts.map((p) => [p.id, { status: "ok" as const }]));
    const analytics = Object.fromEntries(a.analytics.map((x) => [x.id, { note: "vu" }]));
    const o = openPoints(a, { posts, analytics });
    expect(o.posts).toHaveLength(0);
    expect(o.missing.map((p) => p.id)).toEqual(["marketing"]);
  });
  it("conclut à l'impossibilité sans CA, défavorable sur un écart au-delà du seuil", () => {
    expect(suggestOpinion(runAudit({ ...base, rows: nov.filter((r) => r.id !== "ca") }), null).opinion).toBe("impossible");
    const b = runAudit({ ...base, prev: [{ period: "2026-10-01", rows: oct.map((r) => (r.id === "cash_end" ? { ...r, value: 700000 } : r)) }] });
    expect(suggestOpinion(b, null).opinion).toBe("defavorable");
  });
});

describe("notes d'audit appliquées à l'écran", () => {
  it("ajoute, remplace et efface comme le serveur", () => {
    const at = "2026-12-06T12:00:00Z";
    let r = applyAuditPatch(null, { posts: { ca: { status: "ok", note: "  vu " } } }, { by: "Fabio", at });
    expect(r).toEqual({ posts: { ca: { status: "ok", note: "vu", by: "Fabio", at } } });
    r = applyAuditPatch(r, { posts: { ca: null }, analytics: { prime_cost_rate: { note: "saison" } }, conclusion: { opinion: "avec_reserves" } }, { at });
    expect(r.posts).toBeUndefined();
    expect(r.analytics).toEqual({ prime_cost_rate: { note: "saison", at } });
    expect(r.conclusion).toEqual({ opinion: "avec_reserves", at });
    expect(applyAuditPatch(r, { analytics: { prime_cost_rate: { note: " " } }, conclusion: null }, { at })).toEqual({});
    // Le seuil n'est plus une note du mois : il se règle pour le dossier (clients.cost_params.materiality), côté serveur.
    expect(applyAuditPatch(null, { materiality_pct: 1.5 }, { at })).toEqual({});
  });
  it("décrit un recoupement juste sans jargon", () => {
    const a = runAudit(base);
    expect(a.checks.find((x) => x.id === "ca_bridge")!.detail).toBe("Le CA net se reconstitue exactement depuis les ventes brutes.");
    expect(a.checks.find((x) => x.id === "sales_mix")!.detail).toBe("Les ventes par famille redonnent exactement le CA net.");
  });
});

// Error Paris (e-commerce Shopify), août 2026 : les chiffres lus en prod, données moins propres que la démo.
const E = (id: string, value: number | null, o: Record<string, unknown> = {}) => ({ id, label: id, value, unit: "EUR", ...o });
const tr = (src: string) => ({ trace: [{ src }] });
const shop = [
  E("gross_sales", 453493.44, { confidence: "corroborated", ...tr("Total sales over time - 2026-01-01 - 2026-08-31.csv — colonne «Gross sales», ligne Month=2026-08") }),
  E("refunds", 60215.09, { confidence: "parsed", ...tr("Total sales over time - 2026-01-01 - 2026-08-31.csv — colonne «Sales reversals», ligne Month=2026-08") }),
  E("ca", 334526.19, { confidence: "parsed", ...tr("Total sales over time - 2026-01-01 - 2026-08-31.csv — colonne «Net sales», ligne Month=2026-08") }),
  E("cogs", 110288.4, { confidence: "estimated", source: "Σ «Cost of goods sold» + complément coûts SKU", ...tr("Cost of goods sold by order - 2026-01-01 - 2026-08-31.csv — Σ «Cost of goods sold»") }),
  E("shipping_cost", 32835.65, { confidence: "parsed", ...tr("FA-ERRO0022-details-3imptycf8t.csv — Σ «Price» des prestations datées de 2026-08") }),
  E("payment_fees", 10953.58, { confidence: "estimated", source: "encaissements du mois par prestataire × tarifs standards (hypothèse)" }),
  E("ads_total", 147659.28, { source: "dépense des plateformes du mois (Triple Whale)" }),
  E("other_opex", 1200, { source: "saisi au dossier" }),
  E("cash_start", 139675.34, { confidence: "manual", source: "trésorerie de fin 2026-07 déclarée par le conseiller" }),
  E("cash_end", 99235.74, { confidence: "manual", source: "correction du conseiller : réponse du conseiller : trésorerie fin de mois août" }),
  E("orders", 4553, { unit: "", confidence: "corroborated", ...tr("Total sales over time - 2026-01-01 - 2026-08-31.csv — colonne «Orders»") }),
];
const controls = [
  { id: "cash", label: "Trésorerie vs flux bancaire", status: "ecart", detail: "écart -13 787 €.", action: "Un compte manque au relevé." },
  { id: "returns", label: "Retours du mois", status: "ecart", detail: "Retours 13,3 % du CA brut (mois précédent 5,5 %)." },
  { id: "history", label: "Mois vs mois précédent", status: "ecart", detail: "pub +49 %" },
  { id: "vat", label: "TVA collectée vs reversée", status: "ok", detail: "ok" },
];
const eshop: AuditInput = { rows: shop, period: "2026-08-01", prev: [{ period: "2026-07-01", rows: [E("ca", 347320.82), E("cash_end", 139675.34)] }], activity: "ecommerce", currency: "EUR", controls };

describe("e-commerce : recoupements adaptés au secteur", () => {
  const a = runAudit(eshop);
  const c = (id: string) => a.checks.find((x) => x.id === id)!;
  it("ne prend pas les remises non lues pour un écart du pont du CA", () => {
    expect(c("ca_bridge")).toMatchObject({ kind: "ratio", status: "ok", label: "Pont du CA : brut − retours − remises = CA net" });
    expect(c("ca_bridge").detail).toMatch(/58.752 EUR de remises implicites \(13 % du brut\)/);
    expect(suggestOpinion(a, null).opinion).toBe("avec_reserves"); // et plus « défavorable »
  });
  it("signale un CA net supérieur au brut moins les retours", () => {
    const b = runAudit({ ...eshop, rows: shop.map((r) => (r.id === "ca" ? { ...r, value: 420000 } : r)) });
    expect(b.checks.find((x) => x.id === "ca_bridge")!.status).toBe("material");
  });
  it("garde le pont au montant près quand les remises sont lues", () => {
    const b = runAudit({ ...eshop, rows: [...shop, E("discounts", 58752.16, { confidence: "parsed" })] });
    expect(b.checks.find((x) => x.id === "ca_bridge")).toMatchObject({ kind: "amount", status: "ok", label: "Pont du CA : brut − remises − retours = CA net" });
  });
  it("parle de vente en ligne pour les frais de paiement", () => {
    expect(c("psp_rate").label).toBe("Frais de paiement / CA net");
    expect(c("psp_rate").detail).toMatch(/vente en ligne/);
  });
  it("sépare les variations des écarts de recoupement", () => {
    expect(c("cash")).toMatchObject({ kind: "engine", status: "material", action: "Un compte manque au relevé." });
    expect(c("returns")).toMatchObject({ kind: "variation", status: "minor" });
    expect(c("history")).toMatchObject({ kind: "variation", status: "minor" });
    // Écart sans montant et variations : tous à traiter, comme au Contrôle qualité (verdict unique).
    expect(openPoints(a, null).checks.map((x) => x.id)).toEqual(["cash", "returns", "history"]);
    expect(c("cash").grade).toBe("open");
    expect(c("returns").grade).toBe("variation");
  });
});

describe("niveau de preuve et réserves automatiques", () => {
  const a = runAudit(eshop);
  const p = (id: string) => a.posts.find((x) => x.id === id)!;
  it("classe chaque chiffre selon ce qui l'appuie", () => {
    expect(p("gross_sales").proof).toBe("recoupe");
    expect(p("ca").proof).toBe("piece");
    expect(p("cogs").proof).toBe("estime");
    expect(p("cash_end").proof).toBe("declare");     // saisi par le conseiller, sans pièce
    expect(p("ads_total").proof).toBe("sans_piece");
    expect(proofOf(nov.find((r) => r.id === "food_cost"))).toBe("tranche"); // décision appuyée sur l'inventaire
  });
  it("pose une réserve sur un montant significatif sans preuve solide, pas sur un petit", () => {
    expect(a.posts.filter((x) => x.weak).map((x) => x.id).sort()).toEqual(["ads_total", "cash_end", "cash_start", "cogs", "payment_fees"]);
    expect(p("other_opex").weak).toBe(false);          // 1 200 EUR : sous le seuil de travail
    expect(suggestOpinion(a, null).reasons[0]).toMatch(/^Preuve insuffisante sur .*cogs \(estimé\)/);
  });
  it("lève la réserve quand la revue justifie le chiffre, la garde si la revue la confirme", () => {
    const o = openPoints(a, { posts: { cogs: { status: "ok", note: "coûts confirmés par le client" }, cash_end: { status: "reserve", note: "relevé manquant" } } });
    expect(o.weak.map((x) => x.id).sort()).toEqual(["ads_total", "cash_start", "payment_fees"]);
    expect(o.reserved.map((x) => x.id)).toEqual(["cash_end"]);
  });
  it("ne pose aucune réserve automatique sur le dossier de démonstration", () => {
    expect(runAudit(base).posts.filter((x) => x.weak)).toHaveLength(0);
  });
});

describe("origine des recoupements : ce qui est comparé, depuis quelles pièces", () => {
  const a = runAudit(base);
  const c = (id: string, f = a) => f.checks.find((x) => x.id === id)!;
  const POS = "01_POS_Z-report_2026-11.pdf";

  it("dit qu'un calcul refait dans une seule pièce n'est confirmé par aucune autre", () => {
    expect(c("ca_bridge").nature).toBe("interne");
    expect(c("ca_bridge").sources).toEqual([{ file: POS, kind: "pos", rowId: "gross_sales" }]);
    expect(c("ca_bridge").rows!.map((r) => r.id)).toEqual(["gross_sales", "discounts", "comps", "service_charge", "ca"]);
  });
  it("parle de sources croisées quand les chiffres sortent de deux systèmes", () => {
    const rows = nov.map((r) => (r.id === "ca" ? { ...r, ...ref("GL_2026-11.csv") } : r));
    const b = runAudit({ ...base, rows, documents: [...docs, { file: "GL_2026-11.csv", kind: "accounting" }] });
    expect(c("ca_bridge", b).nature).toBe("croise");
    expect(c("ca_bridge", b).sources!.map((s) => s.kind)).toEqual(["pos", "accounting"]);
    // Le détail de la caisse et son rapport sortent du même système : pas deux sources indépendantes.
    const same = runAudit({ ...base, rows: nov.map((r) => (r.id === "ca" ? { ...r, ...ref("02_POS_detail.csv") } : r)), documents: [...docs, { file: "02_POS_detail.csv", kind: "pos_detail" }] });
    expect(c("ca_bridge", same).nature).toBe("interne");
  });
  it("distingue la comparaison au mois précédent et la simple vraisemblance", () => {
    expect(c("cash_continuity").nature).toBe("historique");
    expect(c("cash_continuity").sources).toEqual([{ file: "Lecture du mois précédent", kind: "historique" }]);
    expect(c("psp_rate").nature).toBe("plausibilite");
    expect(c("psp_rate").rows!.map((r) => r.id)).toEqual(["payment_fees", "ca", "delivery_sales"]);
  });
  it("retrouve les pièces d'un contrôle du moteur par leur type, et le chiffre qui les porte", () => {
    const b = runAudit({ ...base, controls: [{ id: "sales_cards", label: "Cartes : caisse, terminal, banque", status: "ecart", detail: "écart", gap: 5000, cycle: "ventes" }] });
    const x = c("sales_cards", b);
    expect(x.nature).toBe("croise");
    expect(x.sources).toEqual([
      { file: POS, kind: "pos", rowId: "ca" },
      { file: "06_Card-terminal_settlement-report_2026-11.csv", kind: "psp", rowId: "payment_fees" },
      { file: "04_Bank-statement_current-account_2026-11.csv", kind: "bank" },
    ]);
    expect(x.rows!.map((r) => r.id)).toEqual(["payment_fees", "ca"]);
  });
  it("ne prête pas à un contrôle une pièce qu'il ne lit pas quand la sienne manque", () => {
    // Le grand livre d'achats n'est pas déposé : le coût matières vient de l'inventaire, que ce contrôle ne lit pas.
    const b = runAudit({ ...base, controls: [{ id: "purch_ledger", label: "Grand livre d'achats", status: "ok", detail: "ok", cycle: "achats" }] });
    expect(c("purch_ledger", b).sources).toEqual([]);
    expect(c("purch_ledger", b).rows!.map((r) => r.id)).toEqual(["food_cost"]);
  });
  it("reconnaît les relevés bancaires déposés, lus à part, sans rien changer d'autre à l'audit", () => {
    const controls = [{ id: "cash", label: "Trésorerie vs flux bancaire", status: "ok", detail: "ok", cycle: "tresorerie" },
      { id: "cash_in", label: "Ventes vs encaissements", status: "ok", detail: "ok", cycle: "ventes" }];
    const BANK = "04_Bank-statement_current-account_2026-11.csv", SAV = "05_Bank-statement_savings-account_2026-11.csv";
    const noBank = docs.filter((d) => d.kind !== "bank");
    const without = runAudit({ ...base, documents: noBank, controls });
    expect(c("cash_in", without).sources!.map((x) => x.file)).toEqual([POS]);
    const b = runAudit({ ...base, documents: noBank, controls, pieces: [{ file: BANK, kind: "bank" }, { file: SAV, kind: "bank" }, { file: POS, kind: null }] });
    expect(c("cash_in", b).sources).toEqual([{ file: POS, kind: "pos", rowId: "ca" }, { file: BANK, kind: "bank" }, { file: SAV, kind: "bank" }]);
    expect(c("cash", b).sources).toEqual([{ file: BANK, kind: "bank", rowId: "cash_end" }, { file: SAV, kind: "bank" }]);
    expect(c("cash", b).nature).toBe("interne");   // trésorerie lue sur le relevé lui-même
    expect(b.posts).toEqual(without.posts);
    expect(b.checks.map((x) => [x.id, x.status])).toEqual(without.checks.map((x) => [x.id, x.status]));
  });
  it("dossier ancien : le relevé repéré par son rôle s'ajoute aux pièces qui portent les chiffres", () => {
    const e = runAudit({ ...eshop, pieces: [{ file: "PENNYLANE_transaction_banking.xlsx", kind: "bank" }] });
    // La trésorerie est saisie à la main et comparée au relevé : deux sources, pas un calcul refait dans une pièce.
    expect(c("cash", e).nature).toBe("croise");
    expect(c("cash", e).sources).toEqual([{ file: "PENNYLANE_transaction_banking.xlsx", kind: "bank" },
      { file: "Chiffre saisi à la main", kind: "dossier", rowId: "cash_start" }]);
    // Sans relevé au dossier, rien à croiser : le contrôle garde sa nature.
    expect(c("cash", runAudit(eshop)).nature).toBe("interne");
    expect(c("returns", e).sources!.map((x) => x.file)).toEqual(["Total sales over time - 2026-01-01 - 2026-08-31.csv", "Lecture du mois précédent"]);
  });
  it("sans type de pièce connu, renvoie vers les pièces qui portent les chiffres (e-commerce)", () => {
    const e = runAudit(eshop);
    expect(c("returns", e).sources).toEqual([
      { file: "Total sales over time - 2026-01-01 - 2026-08-31.csv", kind: null, rowId: "refunds" },
      { file: "Lecture du mois précédent", kind: "historique" },
    ]);
    // Trésorerie déclarée à la main : aucune pièce, mais les deux chiffres à ouvrir pour agir.
    expect(c("cash", e).sources).toEqual([]);
    expect(c("cash", e).rows!.map((r) => r.id)).toEqual(["cash_start", "cash_end"]);
  });
  it("un écart significatif expliqué est traité, mais pèse toujours sur l'avis", () => {
    const e = runAudit(eshop);
    const before = openPoints(e, null).checks.map((x) => x.id);
    expect(before).toContain("cash");
    const review = applyAuditPatch(null, { checks: Object.fromEntries(before.map((id) => [id, { note: " compte Qonto absent du relevé " }])) }, { by: "Fabio", at: "2026-12-07T10:00:00Z" });
    expect(review.checks!.cash).toEqual({ note: "compte Qonto absent du relevé", by: "Fabio", at: "2026-12-07T10:00:00Z" });
    expect(openPoints(e, review).checks).toHaveLength(0);
    // L'audit relu avec ces notes : les écarts sont expliqués dans le verdict, et l'avis le dit.
    const e2 = runAudit({ ...eshop, review });
    expect(e2.checks.find((x) => x.id === "cash")!.explained).toBe(true);
    expect(openPoints(e2, review).checks).toHaveLength(0);
    const s = suggestOpinion(e2, review);
    expect(s.opinion).not.toBe("sans_reserve");
    expect(s.reasons.join(" ")).toMatch(/\d+ écarts? expliqués?, non corrigés?/);
    expect(applyAuditPatch(review, { checks: Object.fromEntries(before.map((id) => [id, null])) }, { at: "x" }).checks).toBeUndefined();
  });
});

// Liste unique des contrôles : Vérifier, la relecture et l'audit approfondi montrent la même mise en forme du verdict.
describe("crossChecksOf — la même liste de contrôles sur tous les écrans", () => {
  const data = { sections: [{ rows: shop }], controls, meta: { currency: "EUR" } };
  const inp = { currency: "EUR", period: eshop.period, prev: eshop.prev.map((p) => ({ sections: [{ rows: p.rows }] })) };
  it("la liste tirée du verdict du mois est celle de l'audit approfondi", () => {
    const fromVerdict = crossChecksOf(monthVerdict(data, inp).checks, "EUR");
    expect(fromVerdict.length).toBeGreaterThan(0);
    expect(fromVerdict).toEqual(runAudit(eshop).checks);
  });
  it("« à traiter » : les écarts ouverts de l'audit, et plus rien une fois expliqués", () => {
    const file = runAudit(eshop);
    const open = file.checks.filter(isOpenCheck);
    expect(open.map((c) => c.id).sort()).toEqual(openPoints(file, null).checks.map((c) => c.id).sort());
    expect(open.length).toBeGreaterThan(0);
    const review = { checks: Object.fromEntries(open.map((c) => [c.id, { note: "vu avec le client", ...(c.gap != null ? { value: c.gap } : {}) }])) };
    expect(runAudit({ ...eshop, review }).checks.filter(isOpenCheck)).toEqual([]);
  });
});
