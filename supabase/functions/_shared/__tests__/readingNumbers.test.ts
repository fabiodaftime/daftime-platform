// @vitest-environment node
import { describe, expect, it } from "vitest";
import { numbersPreserved } from "../monthPoints.ts";
import { checkReading, factValues, readingCheckNote, ungroundedNumbers, writtenNumbers } from "../readingNumbers.ts";

// Audit de production C36 : les « Lectures » écrites par l'IA ne citent que des chiffres fournis ; les 3 points
// réécrits ne perdent aucun chiffre du fait.
const FACTS = `CHIFFRES :
[Marges]
- ca (CA net): 116752.34 EUR (+12.3% vs M-1)
- cm2_rate (Marge après logistique): 32.4 %
- cm3 (Marge après pub): 10850 EUR (-4.5% vs M-1)
- mer (MER): 3.29
PONT D'ÉCARTS : MARGE APRÈS PUB 11 362 (juillet) → 10 850 ce mois (-512) : Volume +2 100 ; Pub -2 612
TRÉSORERIE 13 SEMAINES : point bas 4 200 le 2026-12-15`;
const f = factValues(FACTS);

describe("lecture de l'IA : seulement des chiffres fournis, arrondis compris", () => {
  it("arrondis et formats usuels acceptés", () => {
    for (const t of [
      "Ton CA net atteint 116 752 € (+12,3 % sur un mois).",
      "Ton CA net atteint 116,8 k€, en hausse de 12 %.",
      "Environ 117 000 € de CA ; la marge après logistique tient à 32 %.",
      "La marge après pub recule de 512 € : la pub coûte 2 612 € de plus, le volume rapporte 2 100 €.",
      "Point bas de trésorerie : 4 200 € le 15 décembre, dans 13 semaines.",
      "Ton MER est à 3,29 ; sur 3 mois, regarde la CM2 et le 1/CM2.",
      "Ta marge après pub recule de 4,5 % ; en 2026, rien d'alarmant.",
    ]) expect(ungroundedNumbers(t, f), t).toEqual([]);
  });
  it("un écart calculé ou un montant inventé est repéré", () => {
    expect(ungroundedNumbers("Ta marge après pub a baissé de 5 300 € depuis juillet.", f)).toEqual(["5 300 €"]);
    expect(ungroundedNumbers("La pub représente 18 % du CA.", f)).toEqual(["18 %"]);
    expect(ungroundedNumbers("Vise 150 000 € de CA.", f)).toEqual(["150 000 €"]);
  });
  it("petits entiers nus et années ne sont pas contrôlés ; un pourcentage ou un montant l'est toujours", () => {
    const w = writtenNumbers("3 canaux, 13 semaines, en 2026, 5 %, 7 €");
    expect(w.map((x) => [x.raw, x.checked])).toEqual([["3", false], ["13", false], ["2026", false], ["5 %", true], ["7 €", true]]);
  });
  it("un entier rond couvre l'arrondi à ses zéros, sans dépasser 5 %", () => {
    const g = factValues("licences 12 400 ; variation de caisse -1 980 ; remises 59 870");
    expect(ungroundedNumbers("Licences : 12 000 HKD ; caisse quasi stable (-2 000 HKD) ; remises 60 000 HKD.", g)).toEqual([]);
    expect(ungroundedNumbers("Licences : 10 000 HKD.", g)).toEqual(["10 000 HKD"]);
  });
  it("seule la phrase qui cite un chiffre introuvable est retirée ; plus rien, la lecture est écartée", () => {
    const r = checkReading("Ton CA net atteint 116 752 €. La pub pèse 18 % du CA. Regarde ta marge après pub.", f);
    expect(r).toEqual({ text: "Ton CA net atteint 116 752 €. Regarde ta marge après pub.", removed: ["18 %"] });
    expect(checkReading("La pub pèse 18 % du CA.", f)).toEqual({ text: null, removed: ["18 %"] });
    expect(checkReading("Ton MER est à 3,29.", f)).toEqual({ text: "Ton MER est à 3,29.", removed: [] });
  });
  it("note pour l'équipe : quelles lectures, quels chiffres", () => {
    expect(readingCheckNote([], 3)).toBeNull();
    expect(readingCheckNote([{ page: "Acquisition", numbers: ["18 %"], whole: false }, { page: "Trésorerie", numbers: ["16 524 €"], whole: true }], 4))
      .toBe("Contrôle des chiffres : 2 lectures sur 4 citaient un chiffre absent des données du mois (calculé ou inventé par l'IA) ; 1 écartée, les phrases en cause sont retirées. « Acquisition » : 18 % ; « Trésorerie » (écartée) : 16 524 €.");
  });
});

describe("3 points réécrits : aucun chiffre ajouté, aucun chiffre perdu", () => {
  const fact = "Ton shop dégage 10 850 € de marge (9,9 % du CA), soit 512 € de moins qu'en juillet.";
  it("réécriture fidèle acceptée", () => {
    expect(numbersPreserved(fact, "Tu gardes 10 850 € de marge, 9,9 % du CA : 512 € de moins qu'en juillet.")).toBe(true);
  });
  it("un chiffre du fait disparu : le fait brut est gardé", () => {
    expect(numbersPreserved(fact, "Tu gardes 10 850 € de marge, un peu moins qu'en juillet.")).toBe(false);
  });
  it("un chiffre ajouté : refusé comme avant", () => {
    expect(numbersPreserved(fact, "Tu gardes 10 850 € de marge (9,9 %), 512 € de moins, soit -4,5 %.")).toBe(false);
  });
});
