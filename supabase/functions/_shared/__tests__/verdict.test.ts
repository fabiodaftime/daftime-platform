// @vitest-environment node
// Verdict unique du mois (audit de production C28, choix n° 5 du 8 déc. 2026) : un seul seuil par dossier, une seule
// notation des contrôles, lue par le Contrôle qualité, la conclusion, l'audit approfondi, l'accueil et le rapport.
import { describe, expect, it } from "vitest";
import { materiality, materialityPct, parsePct } from "../materiality.ts";
import { gradeControl, liveScore, monthVerdict, needsCheck, qcVerdict, scoreOf, gradeControls } from "../verdict.ts";
import { rowChecks } from "../rowChecks.ts";
import type { Control } from "../controls.ts";

const m = materiality({ ca: 1_000_000 })!; // 1 % : 10 000, travail 7 500, négligeable 500
const C = (id: string, status: Control["status"], o: Partial<Control> = {}): Control => ({ id, label: id, status, detail: "…", ...o });
const R = (id: string, value: number | null, o: Record<string, unknown> = {}) => ({ id, label: id, value, unit: "HKD", confidence: "parsed", refs: [{ file: "piece.pdf" }], ...o });

describe("seuil du dossier", () => {
  it("1 % du CA par défaut, réglable entre 0,1 et 5 %", () => {
    expect(m).toMatchObject({ overall: 10_000, performance: 7_500, trivial: 500, custom: false, pct: 1, on: "ca" });
    expect(materiality({ ca: 1_000_000 }, 2)).toMatchObject({ overall: 20_000, custom: true, pct: 2 });
    expect(materiality({ ca: 1_000_000 }, 12)).toMatchObject({ overall: 10_000, custom: false }); // hors bornes : défaut
  });
  it("sur les charges quand le CA n'est pas lu, rien sans l'un ni l'autre", () => {
    expect(materiality({ ca: null, costs: 400_000 })).toMatchObject({ overall: 4_000, on: "charges" });
    expect(materiality({})).toBeNull();
  });
  it("se lit dans clients.cost_params et se saisit en pourcentage", () => {
    expect(materialityPct({ materiality: { pct: 1.5 } })).toBe(1.5);
    expect(materialityPct({ materiality: { pct: "2" } })).toBe(2);
    expect(materialityPct({ materiality: { pct: 40 } })).toBe(1);
    expect(materialityPct(null)).toBe(1);
    expect(parsePct("1,5 %")).toBe(1.5);
    expect(parsePct("0,05")).toBeNull();
  });
});

describe("notation d'un contrôle", () => {
  it("ok, négligeable, mineur, significatif, à trancher, variation, non couvert", () => {
    const g = (c: Control) => gradeControl(c, m).grade;
    expect(g(C("a", "ok"))).toBe("ok");
    expect(g(C("a", "ecart", { gap: 400 }))).toBe("negligible");
    expect(g(C("a", "ecart", { gap: -9_000 }))).toBe("minor");
    expect(g(C("a", "ecart", { gap: 12_000 }))).toBe("material");
    expect(g(C("a", "ecart"))).toBe("open");
    expect(g(C("a", "ecart", { gap: 50_000, soft: true }))).toBe("variation");
    expect(g(C("history", "ecart"))).toBe("variation"); // variation du moteur
    expect(g(C("a", "non_controlable"))).toBe("not_covered");
    expect(gradeControl(C("a", "ecart", { gap: 12_000 }), null).grade).toBe("open"); // pas de seuil : à trancher
  });
  it("une note de l'équipe explique l'écart tant qu'elle porte sur le même montant", () => {
    const review = { checks: { pay_total: { note: "acompte versé en octobre", value: 12_000 } } };
    expect(gradeControl(C("pay_total", "ecart", { gap: 12_000 }), m, review)).toMatchObject({ grade: "material", explained: true, stale: false });
    expect(gradeControl(C("pay_total", "ecart", { gap: 15_000 }), m, review)).toMatchObject({ explained: false, stale: true });
    // Notes rangées avant le 8 déc. sous l'identifiant de l'audit approfondi (« ctl_… ») : toujours lues.
    expect(gradeControl(C("cash", "ecart"), m, { checks: { ctl_cash: { note: "compte absent du relevé" } } }).explained).toBe(true);
  });
});

describe("score de fiabilité", () => {
  it("note les contrôles qui ont tourné ; un test non couvert n'a aucun effet", () => {
    const base = [C("a", "ok"), C("b", "ok"), C("c", "ecart", { gap: 12_000 })];
    const s1 = scoreOf(gradeControls(base, m));
    const s2 = scoreOf(gradeControls([...base, C("d", "non_controlable"), C("e", "non_controlable")], m));
    expect(s1.score).toBe(87); // (1 + 1 + 0,6) / 3
    expect(s2.score).toBe(s1.score);
    expect(s2.tested).toBe(3);
    expect(scoreOf(gradeControls([C("d", "non_controlable")], m)).score).toBeNull();
  });
  it("un écart expliqué remonte le score sans le compter comme juste ; une variation expliquée compte pleinement", () => {
    const review = { checks: { c: { note: "décalage de date", value: 12_000 }, h: { note: "soldes" } } };
    const cs = [C("a", "ok"), C("c", "ecart", { gap: 12_000 }), C("h", "ecart", { soft: true })];
    expect(scoreOf(gradeControls(cs, m)).score).toBe(80);          // (1 + 0,6 + 0,8) / 3
    expect(scoreOf(gradeControls(cs, m, review)).score).toBe(97);  // (1 + 0,9 + 1) / 3
  });
});

describe("verdict du mois", () => {
  const rows = [R("ca", 1_000_000), R("payroll", 300_000), R("food_cost", 280_000), R("cash_end", 500_000)];
  const month = (controls: Control[], extra: Record<string, unknown> = {}) => ({ sections: [{ rows }], controls, meta: { currency: "HKD", row_checks: true }, ...extra });

  it("même verdict pour le Contrôle qualité, la conclusion et l'accueil", () => {
    const d = month([C("a", "ok"), C("pay_total", "ecart", { gap: 6_000, cycle: "personnel" }), C("purch_ledger", "ecart", { gap: 5_000, cycle: "achats" })]);
    const v = monthVerdict(d, { currency: "HKD" });
    expect(v.materiality?.overall).toBe(10_000);
    expect(v.conclusion.level).toBe("ecarts_significatifs"); // 11 000 ensemble > 10 000
    expect(v.ready).toBe(false);
    expect(v.issues.join(" ")).toMatch(/écarts au-dessus du seuil/);
    expect(qcVerdict(d, { currency: "HKD" })).toEqual({ ready: v.ready, issues: v.issues });
    // L'accueil ne charge pas les chiffres : la base du seuil rangée avec le mois suffit.
    const home = { controls: d.controls, reliability: { base: { ca: 1_000_000, costs: 580_000 } }, meta: { row_checks: true } };
    expect(liveScore(home, { currency: "HKD" })).toBe(v.score);
  });
  it("les notes de l'équipe et le seuil du dossier comptent", () => {
    const d = month([C("a", "ok"), C("pay_total", "ecart", { gap: 6_000, cycle: "personnel" }), C("purch_ledger", "ecart", { gap: 5_000, cycle: "achats" })]);
    const told = monthVerdict(d, { currency: "HKD", review: { checks: { purch_ledger: { note: "facture du 31 saisie le 2", value: 5_000 } } } });
    expect(told.conclusion.level).toBe("ecarts_mineurs");
    expect(told.conclusion.explained).toMatchObject({ count: 1, total: 5_000 });
    expect(monthVerdict(d, { currency: "HKD", pct: 1.5 }).conclusion.level).toBe("ecarts_mineurs"); // seuil 15 000
  });
  it("la complétude est dite à part : une pièce absente ne baisse pas le score", () => {
    const d = month([C("a", "ok"), C("b", "non_controlable")], { reliability: { classified: 1, missing: ["trésorerie"] }, audit_coverage: { not_covered: [{ cycle: "tresorerie", test: "Relevé", missing: "relevé bancaire" }] } });
    const v = monthVerdict(d, { currency: "HKD" });
    expect(v.score).toBe(100);
    expect(v.completeness).toMatchObject({ missing: ["trésorerie"], notCovered: 1 });
    expect(v.ready).toBe(true);
  });
  it("aucun contrôle n'a pu tourner : pas de score, et le verdict le dit", () => {
    const v = monthVerdict(month([C("b", "non_controlable")]), { currency: "HKD" });
    expect(v.score).toBeNull();
    expect(v.issues).toContain("aucun contrôle n'a pu tourner");
  });
  it("mois lu avant le 8 déc. : les recoupements des chiffres se calculent à l'ouverture, avec la même fonction", () => {
    const old = { sections: [{ rows: [R("gross_sales", 1_100_000), R("discounts", 60_000), R("ca", 1_000_000)] }], controls: [], meta: { currency: "HKD" } };
    const v = monthVerdict(old, { currency: "HKD", period: "2026-11-01" });
    expect(v.checks.find((c) => c.id === "ca_bridge")).toMatchObject({ status: "ecart", grade: "material", gap: -40_000 });
    // Rangés par le moteur : pas recalculés.
    expect(monthVerdict({ ...old, meta: { currency: "HKD", row_checks: true } }, { currency: "HKD", period: "2026-11-01" }).checks).toHaveLength(0);
  });
  it("une avis défavorable de l'équipe empêche l'envoi", () => {
    const v = monthVerdict(month([C("a", "ok")]), { currency: "HKD", review: { conclusion: { opinion: "defavorable" } } });
    expect(v.ready).toBe(false);
  });
});

describe("recoupements des chiffres", () => {
  it("ne refont pas un test des cycles qui a tourné", () => {
    const rows = [R("rent", 232_000), R("cash_start", 100_000)];
    const prev = [[R("rent", 200_000), R("cash_end", 90_000)]];
    const all = rowChecks({ rows, period: "2026-11-01", prev, currency: "HKD", t: m });
    expect(all.map((c) => c.id).sort()).toEqual(["cash_continuity", "history", "rent_stable"]);
    const done = rowChecks({ rows, period: "2026-11-01", prev, currency: "HKD", t: m, engine: [{ id: "rent_notice", status: "ok" }, { id: "bank_roll", status: "ecart" }] });
    expect(done.map((c) => c.id)).toEqual(["history"]);
    // Un mois rangé avant le détecteur unique garde son ancien contrôle « history » : pas de second.
    expect(rowChecks({ rows, period: "2026-11-01", prev, currency: "HKD", t: m, engine: [{ id: "rent_notice", status: "ok" }, { id: "bank_roll", status: "ok" }, { id: "history", status: "non_controlable" }] })).toHaveLength(0);
  });
  it("un ratio hors bornes est une variation à expliquer, jamais cumulée dans les écarts", () => {
    const rows = [R("ca", 1_000_000), R("payment_fees", 80_000)];
    const c = rowChecks({ rows, period: "2026-11-01", prev: [], currency: "HKD", t: m }).find((x) => x.id === "psp_rate")!;
    expect(c).toMatchObject({ status: "ecart", soft: true, measure: "ratio" });
    expect(gradeControl(c, m).grade).toBe("variation");
  });
});

describe("chiffres à vérifier", () => {
  it("un montant lu par l'IA au-dessus du seuil de travail, pas encore confirmé", () => {
    const ia = R("payroll", 300_000, { origin: "ia", confidence: "single" });
    expect(needsCheck(ia)).toBe(false);
    expect(needsCheck(ia, { currency: "HKD", performance: 7_500 })).toBe(true);
    expect(needsCheck({ ...ia, value: 5_000 }, { currency: "HKD", performance: 7_500 })).toBe(false);
    expect(needsCheck({ ...ia, read_twice: true }, { currency: "HKD", performance: 7_500 })).toBe(false);
  });
});
