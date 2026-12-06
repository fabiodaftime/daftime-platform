import { describe, expect, it } from "vitest";
import { applyAuditPatch, materialityOf, monthsIn, openPoints, runAudit, suggestOpinion, type AuditInput } from "../audit";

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
  it("garde le seuil fixé par l'équipe", () => {
    expect(materialityOf(nov, "HKD", 20000)).toMatchObject({ overall: 20000, custom: true });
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
    expect(pr.why.join(" ")).toMatch(/\+8 pts vs la moyenne/);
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
    let r = applyAuditPatch(null, { posts: { ca: { status: "ok", note: "  vu " } }, materiality: 20000 }, { by: "Fabio", at });
    expect(r).toEqual({ materiality: 20000, posts: { ca: { status: "ok", note: "vu", by: "Fabio", at } } });
    r = applyAuditPatch(r, { posts: { ca: null }, analytics: { prime_cost_rate: { note: "saison" } }, conclusion: { opinion: "avec_reserves" } }, { at });
    expect(r.posts).toBeUndefined();
    expect(r.analytics).toEqual({ prime_cost_rate: { note: "saison", at } });
    expect(r.conclusion).toEqual({ opinion: "avec_reserves", at });
    expect(applyAuditPatch(r, { materiality: null, analytics: { prime_cost_rate: { note: " " } }, conclusion: null }, { at })).toEqual({});
  });
  it("décrit un recoupement juste sans jargon", () => {
    const a = runAudit(base);
    expect(a.checks.find((x) => x.id === "ca_bridge")!.detail).toBe("Le CA net se reconstitue exactement depuis les ventes brutes.");
    expect(a.checks.find((x) => x.id === "sales_mix")!.detail).toBe("Les ventes par famille redonnent exactement le CA net.");
  });
});
