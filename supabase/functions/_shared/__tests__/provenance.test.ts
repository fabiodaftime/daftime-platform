import { describe, expect, it } from "vitest";
import { attachRefs, fileFor, locate, refsFor } from "../provenance";

const files = [
  { id: "f1", original_name: "releve-hsbc-novembre.pdf" },
  { id: "f2", original_name: "caisse.csv" },
  { id: "f3", original_name: "caisse.csv.bak" },
  { id: "f4", original_name: "Paie novembre.xlsx" },
];

describe("origine des chiffres", () => {
  it("lit page, feuille et ligne dans le texte d'origine", () => {
    expect(locate("page 2, ligne « Total des ventes HT »")).toEqual({ page: 2 });
    expect(locate("p. 3 / 5")).toEqual({ page: 3 });
    expect(locate("feuille Salaires, ligne 14")).toEqual({ sheet: "Salaires", line: 14 });
    expect(locate("onglet « Récap » ligne 3")).toEqual({ sheet: "Récap", line: 3 });
    expect(locate("Σ colonne «Amount» · 12 paiement(s)")).toEqual({});
  });

  it("retrouve le fichier par son nom, le plus long d'abord", () => {
    expect(fileFor("caisse.csv.bak — total", files)?.id).toBe("f3");
    expect(fileFor("caisse.csv (pos)", files)?.id).toBe("f2");
    expect(fileFor("paramètres de l'établissement (saisis à l'onboarding)", files)).toBeNull();
  });

  it("références d'une ligne : retenue, contrôle, remplacée, sans doublon", () => {
    const refs = refsFor([
      { src: "releve-hsbc-novembre.pdf — page 2, Total crédits", value: 812000 },
      { src: "caisse.csv — Σ colonne «Net» (contrôle)", value: 809500 },
      { src: "correction du conseiller : chiffre du comptable", value: 810000 },
      { src: "Paie novembre.xlsx — feuille Salaires, ligne 14 (remplacé)", value: 1 },
    ], undefined, files);
    expect(refs).toEqual([
      { file_id: "f1", file: "releve-hsbc-novembre.pdf", role: "retenu", value: 812000, loc: "page 2, Total crédits", page: 2 },
      { file_id: "f2", file: "caisse.csv", role: "controle", value: 809500, loc: "Σ colonne «Net»" },
      { file_id: "f4", file: "Paie novembre.xlsx", role: "remplace", value: 1, loc: "feuille Salaires, ligne 14", sheet: "Salaires", line: 14 },
    ]);
  });

  it("valeurs candidates de plusieurs pièces", () => {
    const refs = refsFor(undefined, [{ file: "caisse.csv", loc: "ligne 31", value: 5, retained: true }, { file: "inconnu.pdf", value: 4 }], files);
    expect(refs).toEqual([{ file_id: "f2", file: "caisse.csv", role: "retenu", value: 5, loc: "ligne 31", line: 31 }]);
  });

  it("ajoute refs aux lignes qui viennent d'un document, et seulement à elles", () => {
    const data = { sections: [{ rows: [
      { id: "ca", trace: [{ src: "caisse.csv — Σ «Net»", value: 10 }] },
      { id: "seats", trace: [{ src: "paramètres de l'établissement (saisis à l'onboarding)", value: 60 }] },
      { id: "marge", derived: true },
    ] }] };
    attachRefs(data, files);
    expect(data.sections[0].rows[0].refs).toHaveLength(1);
    expect("refs" in data.sections[0].rows[1]).toBe(false);
    expect("refs" in data.sections[0].rows[2]).toBe(false);
  });

  it("retire les suffixes empilés de l'emplacement (« (pos) (contrôle) »)", () => {
    const refs = refsFor([{ src: "caisse.csv (pos) (contrôle)", value: 5 }], undefined, files);
    expect(refs[0]).toMatchObject({ role: "controle", value: 5 });
    expect(refs[0].loc).toBeUndefined();
  });
});
