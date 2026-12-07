import { describe, expect, it } from "vitest";
import { proofOf, type Row } from "../audit";
import { isDecided, needsCheck } from "../dataGuide";
import { contentDuplicates } from "../duplicates";
import { completeMerged } from "../monthCore";
import { reconcile, type FileExtract } from "../reconcile";
import { reportReliability } from "../reliability";
import type { Merged } from "../standardizeCore";

// Audit de production C33 : chaque chiffre dit qui l'a lu ; un conflit, un arbitrage ou une lecture de l'IA dans une
// seule pièce ne comptent plus comme « une pièce » ; une copie ne se recoupe pas avec l'original.
const label = (id: string) => id;
const ex = (file: string, kind: FileExtract["kind"], values: Record<string, number>, by?: FileExtract["by"]): FileExtract =>
  ({ file, type: "other", kind, values, sources: {}, ...(by ? { by } : {}) });

describe("recoupement : seulement par une pièce d'une autre nature", () => {
  it("une caisse et son propre détail de ventes ne se recoupent pas", () => {
    const r = reconcile([ex("z.pdf", "pos", { ca: 1000 }, "ia"), ex("ventes.csv", "pos", { ca: 1000 }, "ia")], label, { activity: "restaurant" });
    expect(r.confidence.ca).toBe("single");
    expect(r.agree.ca).toBe(1);
    expect(r.origin.ca).toBe("ia");
    expect(r.sources.ca).toMatch(/même source, pas un recoupement/);
    expect(r.candidates.ca.map((c) => c.by)).toEqual(["ia", "ia"]);
  });

  it("une caisse et la comptabilité qui concordent se recoupent", () => {
    const r = reconcile([ex("z.pdf", "pos", { ca: 1000 }, "ia"), ex("Zoho", "accounting", { ca: 1005 }, "connecteur")], label, { activity: "restaurant" });
    expect(r.confidence.ca).toBe("corroborated");
    expect(r.origin.ca).toBe("ia");
  });

  it("qui a lu : connecteur si tout en vient, code par défaut", () => {
    const r = reconcile([ex("Foodics", "pos", { ca: 1000 }, "connecteur"), ex("relevé", "bank", { cash_end: 5 })], label, { activity: "restaurant" });
    expect(r.origin.ca).toBe("connecteur");
    expect(r.origin.cash_end).toBe("code");
  });
});

describe("niveau de preuve", () => {
  const R = (o: Partial<Row>): Row => ({ id: "ca", label: "CA", value: 1000, unit: "HKD", refs: [{ file: "z.pdf" }], ...o });
  it("conflit et arbitrage ne comptent plus comme « une pièce »", () => {
    expect(proofOf(R({ confidence: "conflict" }))).toBe("conflit");
    expect(proofOf(R({ confidence: "arbitrated", origin: "code" }))).toBe("arbitre");
  });
  it("lu par l'IA dans une seule pièce : fragile, sauf si une autre pièce donne le même montant", () => {
    expect(proofOf(R({ confidence: "single", origin: "ia" }))).toBe("lu_ia");
    expect(proofOf(R({ confidence: "arbitrated", origin: "ia" }))).toBe("lu_ia");
    expect(proofOf(R({ confidence: "single", origin: "ia", read_twice: true }))).toBe("piece");
    expect(proofOf(R({ confidence: "corroborated", origin: "ia", read_twice: true }))).toBe("recoupe");
    expect(proofOf(R({ confidence: "single", origin: "code" }))).toBe("piece");
  });
  it("une lecture de l'IA confirmée par le conseiller est tranchée", () => {
    expect(proofOf(R({ confidence: "manual", origin: "saisie", source: "correction du conseiller : lecture de l'IA confirmée à la vérification" }))).toBe("tranche");
  });
});

describe("rapport : lecture de l'IA et conflit marqués", () => {
  const sd = (rows: Partial<Row>[]) => ({ sections: [{ rows: rows.map((r) => ({ label: r.id, unit: "HKD", ...r })) }] });
  it("au-dessus du seuil de travail : « lu par l'IA » sans fourchette, « à trancher » avec les montants des pièces", () => {
    const rel = reportReliability(sd([
      { id: "ca", value: 1_000_000, confidence: "corroborated", origin: "ia", read_twice: true, refs: [{ file: "z.pdf" }] },
      { id: "payroll", value: 300_000, confidence: "single", origin: "ia", refs: [{ file: "paie.xlsx" }] },
      { id: "rent", value: 200_000, confidence: "conflict", origin: "ia", candidates: [{ value: 200_000, file: "a.pdf" }, { value: 232_000, file: "b.pdf" }] },
    ]), "HKD");
    const by = Object.fromEntries((rel?.figures ?? []).map((f) => [f.id, f]));
    expect(by.payroll?.proof).toBe("lu_ia");
    expect(by.payroll?.range).toBeUndefined();
    expect(by.rent?.proof).toBe("conflit");
    expect(by.rent?.range).toMatchObject({ low: 200_000, high: 232_000 });
    expect(by.ca).toBeUndefined();
  });
});

describe("pièces en double, par contenu et non par nom", () => {
  it("même empreinte et même taille : une seule lue, la pièce classée ou la plus ancienne gardée", () => {
    const d = contentDuplicates([
      { id: "1", name: "Z octobre.pdf", hash: "\"abc\"", size: 2000, at: "2026-11-02" },
      { id: "2", name: "z-report-copie.pdf", hash: "\"abc\"", size: 2000, at: "2026-11-01", classified: true },
      { id: "3", name: "Z octobre.pdf", hash: "\"def\"", size: 2000, at: "2026-11-03" },
      { id: "4", name: "vide.pdf", hash: "\"e0\"", size: 0 }, { id: "5", name: "vide2.pdf", hash: "\"e0\"", size: 0 },
    ]);
    expect(d).toEqual([{ id: "1", file: "Z octobre.pdf", same_as: "z-report-copie.pdf" }]);
  });
});

describe("estimation confirmée d'un clic : elle reste une estimation, avec sa fourchette", () => {
  const merged = (): Merged => ({ values: { service_hours: 182 }, sources: { service_hours: "26 j × 7 h (hypothèse)" }, traces: {}, confidence: { service_hours: "estimated" },
    flags: [], breakdowns: {}, kept: [], revenueDocs: [], effRoleOf: () => "", questions: [] });
  it("la confirmation est notée sans transformer le chiffre en saisie", () => {
    const m = merged();
    completeMerged(m, { costParams: null, currency: "HKD", period: "2026-09-01",
      ctx: { value_overrides: { "2026-09-01": { service_hours: { value: 182, source: "estimation confirmée à la vérification", by: "Clément" } } } } });
    expect(m.confidence.service_hours).toBe("estimated");
    expect(m.sources.service_hours).toMatch(/hypothèse/);
    expect(m.confirmed?.service_hours).toEqual({ value: 182, by: "Clément" });
  });
  it("une ligne confirmée est décidée et sort de « à vérifier » ; une lecture confirmée reste une correction", () => {
    const row = { value: 182, confidence: "estimated", estimate_confirmed: { by: "Clément" } };
    expect(isDecided(row)).toBe(true);
    expect(needsCheck(row)).toBe(false);
    expect(needsCheck({ value: 182, confidence: "estimated" })).toBe(true);
  });
});
