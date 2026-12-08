// @vitest-environment node
// UN GARDE-FOU PAR CYCLE D'AUDIT (audit de production C30) : si un cycle plante, les autres restent, avec leurs tests
// non couverts et la conclusion, et le mois dit lequel n'a pas tourné. Rejoué sur Le Pavillon Démo, cycle des achats
// mis en panne exprès.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { replayCase, type CaseBase, type CaseTexts } from "./restaurantCases/replay.ts";
import { auditFailedFlag } from "../monthCore.ts";
import { qcVerdict } from "../dataGuide.ts";

vi.mock("../purchasesAudit.ts", async (orig) => ({ ...(await orig<typeof import("../purchasesAudit.ts")>()), purchasesAudit: () => { throw new Error("panne simulée"); } }));

const load = <T>(f: string): T => JSON.parse(readFileSync(new URL(`./restaurantCases/${f}`, import.meta.url), "utf8")) as T;
beforeAll(() => { vi.stubGlobal("fetch", () => Promise.reject(new Error("pas de réseau dans les cas de test"))); });
afterAll(() => { vi.unstubAllGlobals(); });

describe("garde-fou par cycle d'audit", () => {
  it("un cycle en panne n'efface pas les autres, et le mois le dit", async () => {
    const { months } = await replayCase(load<CaseBase>("pavillon-demo.base.json"), load<CaseTexts>("pavillon-demo.texts.json"));
    const m = months[1]; // septembre : mois précédent lu, tous les cycles ont de quoi tourner
    expect(m.audited.failed).toEqual([{ cycle: "achats", error: "panne simulée" }]);
    const cycles = new Set(m.audited.controlsOut.map((c) => c.cycle).filter(Boolean));
    for (const c of ["ventes", "personnel", "charges", "tresorerie"]) expect(cycles.has(c as never), c).toBe(true);
    // Les tests du cycle des achats manquent ; les autres contrôles du mois restent.
    const ids = m.audited.controlsOut.map((c) => c.id);
    for (const id of ["purch_ledger", "purch_bank", "stock_count", "cost_family"]) expect(ids).not.toContain(id);
    const cov = m.audited.coverage!;
    expect(cov.failed).toEqual([{ cycle: "achats", error: "panne simulée" }]);
    expect(cov.cycles.find((c) => c.cycle === "achats")?.failed).toBe("panne simulée");
    expect(cov.not_covered.length).toBeGreaterThan(0);
    expect(cov.conclusion?.text).toMatch(/Le cycle « Achats, fournisseurs et stock » n'a pas tourné \(erreur du moteur\)/);
    expect(cov.conclusion?.failed).toEqual(["achats"]);
    expect(auditFailedFlag(m.audited.failed).label).toMatch(/le cycle « Achats, fournisseurs et stock » n'a pas tourné \(erreur du moteur : panne simulée\)/);
    const qc = qcVerdict(m.data);
    expect(qc.ready).toBe(false);
    expect(qc.issues).toContain("1 cycle d'audit non tourné");
  });
});
