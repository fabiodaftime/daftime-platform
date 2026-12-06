// @vitest-environment node
// Éditions d'un dashboard : un statut déjà validé ne survit jamais à une modification (repasse en revue).
import { describe, expect, it } from "vitest";
import { revalidationNotice, statusAfterEdit } from "../versioning.ts";

describe("statut après édition", () => {
  it("un rapport publié, validé ou en supervision repasse en revue", () => {
    for (const s of ["publie", "valide", "supervision"]) expect(statusAfterEdit(s)).toEqual({ status: "revue", revalidate: true });
  });
  it("avant validation, le statut est conservé", () => {
    for (const s of ["a_traiter", "draft_ia", "revue"]) expect(statusAfterEdit(s)).toEqual({ status: s, revalidate: false });
  });
  it("statut absent : brouillon IA", () => {
    expect(statusAfterEdit(null)).toEqual({ status: "draft_ia", revalidate: false });
    expect(statusAfterEdit("")).toEqual({ status: "draft_ia", revalidate: false });
  });
  it("le conseiller est prévenu que le client ne voit plus le rapport", () => {
    expect(revalidationNotice("publie", true)).toMatch(/le client garde la version publiée/);
    expect(revalidationNotice("valide", true)).toMatch(/à revalider/);
    expect(revalidationNotice("draft_ia", false)).toBe("");
  });
});
