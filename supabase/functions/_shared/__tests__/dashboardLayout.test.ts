// Mise en page du rapport : rangées équilibrées, une cellule seule prend toute la largeur, rapport pleine largeur.
import { describe, expect, it } from "vitest";
import { kpiGridCss, layoutCells, rowSizes } from "../dashboardRender.ts";

const half = (n: number) => Array.from({ length: n }, () => "half");
const classes = (html: string) => [...html.matchAll(/<div class="cell (\w+)">/g)].map((m) => m[1]);

describe("rangées d'une série de graphiques", () => {
  it("une cellule seule occupe sa rangée", () => {
    expect(rowSizes(half(1))).toEqual([1]);
  });
  it("jusqu'à 3 de front, rangées équilibrées (jamais 3 + 1)", () => {
    expect(rowSizes(half(2))).toEqual([2]);
    expect(rowSizes(half(3))).toEqual([3]);
    expect(rowSizes(half(4))).toEqual([2, 2]);
    expect(rowSizes(half(5))).toEqual([3, 2]);
    expect(rowSizes(half(6))).toEqual([3, 3]);
    expect(rowSizes(half(7))).toEqual([3, 2, 2]);
  });
  it("un graphique large ne partage sa rangée qu'avec un seul autre", () => {
    expect(rowSizes(["wide", "wide", "half"])).toEqual([2, 1]);
    expect(rowSizes(["half", "wide", "half", "half"])).toEqual([2, 2]);
    expect(rowSizes(["half", "half", "wide"])).toEqual([2, 1]);
  });
  it("toutes les cellules sont placées, dans l'ordre", () => {
    for (let n = 0; n <= 12; n++) expect(rowSizes(half(n)).reduce((a, b) => a + b, 0)).toBe(n);
  });
});

describe("cellules d'une page", () => {
  const c = (cls: string, html = "<div class=\"card\">x</div>") => ({ cls, html });
  it("un graphique isolé entre deux blocs pleine largeur prend toute la largeur", () => {
    expect(classes(layoutCells([c("full"), c("half"), c("full")]))).toEqual(["full", "r1", "full"]);
  });
  it("les blocs pleine largeur coupent les séries", () => {
    expect(classes(layoutCells([c("half"), c("half"), c("full"), c("wide"), c("half"), c("half"), c("half")])))
      .toEqual(["r2", "r2", "full", "r2", "r2", "r2", "r2"]);
  });
  it("un widget sans contenu ne laisse pas de trou", () => {
    expect(classes(layoutCells([c("half"), c("half", "  "), c("half")]))).toEqual(["r2", "r2"]);
  });
});

describe("rangées de tuiles", () => {
  const css = kpiGridCss(180);
  it("6 tuiles : 6 de front si la place y est, sinon 3 + 3, sinon 2 + 2 + 2", () => {
    expect(css).toContain("@container (min-width:1080px){.report .kpis.k6{grid-template-columns:repeat(6,minmax(0,1fr))}}");
    expect(css).toContain("@container (min-width:540px) and (max-width:1079.98px){.report .kpis.k6{grid-template-columns:repeat(3,minmax(0,1fr))}}");
    expect(css).toContain("@container (min-width:360px) and (max-width:539.98px){.report .kpis.k6{grid-template-columns:repeat(2,minmax(0,1fr))}}");
  });
  it("jamais une colonne unique imposée (l'étroit reste à la grille automatique)", () => {
    expect(css).not.toMatch(/repeat\(1,/);
  });
});
