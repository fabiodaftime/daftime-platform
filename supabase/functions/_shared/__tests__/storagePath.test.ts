import { describe, expect, it } from "vitest";
import { OUTSIDE_CLIENT_REASON, pathBelongsToClient } from "../storagePath.ts";

const A = "ba19c40e-194d-47af-95f9-b452e6d2edc5";
const B = "69f0b401-f0a5-43a1-ad2c-ff96ba5d5be3";

describe("pathBelongsToClient — une pièce ne se lit que dans le dossier de son client (C47)", () => {
  it("accepte un chemin rangé dans le dossier du client", () => {
    expect(pathBelongsToClient(`${A}/2026-11/releve.pdf`, A)).toBe(true);
    expect(pathBelongsToClient(`${A}/_derived/x-1.csv`, A)).toBe(true);
  });

  it("ignore la casse de l'identifiant", () => {
    expect(pathBelongsToClient(`${A.toUpperCase()}/2026-11/releve.pdf`, A)).toBe(true);
    expect(pathBelongsToClient(`${A}/2026-11/releve.pdf`, A.toUpperCase())).toBe(true);
  });

  it("refuse le chemin d'un autre dossier", () => {
    expect(pathBelongsToClient(`${B}/2026-11/ventes.xlsx`, A)).toBe(false);
  });

  it("refuse un identifiant qui n'est qu'un début de chemin (pas de « / » juste après)", () => {
    expect(pathBelongsToClient(`${A}x/2026-11/releve.pdf`, A)).toBe(false);
    expect(pathBelongsToClient(`${A}2026-11/releve.pdf`, A)).toBe(false);
  });

  it("refuse une remontée de dossier", () => {
    expect(pathBelongsToClient(`${A}/../${B}/2026-11/ventes.xlsx`, A)).toBe(false);
    expect(pathBelongsToClient(`${A}/./releve.pdf`, A)).toBe(false);
  });

  it("refuse quand le dossier ou le chemin manque, ou que le chemin s'arrête au dossier", () => {
    expect(pathBelongsToClient(`${A}/2026-11/releve.pdf`, null)).toBe(false);
    expect(pathBelongsToClient(`${A}/2026-11/releve.pdf`, "")).toBe(false);
    expect(pathBelongsToClient(null, A)).toBe(false);
    expect(pathBelongsToClient(`${A}/`, A)).toBe(false);
    expect(pathBelongsToClient(`2026-11/releve.pdf`, A)).toBe(false);
  });

  it("donne une raison lisible par l'équipe", () => {
    expect(OUTSIDE_CLIENT_REASON).toMatch(/non lue/);
    expect(OUTSIDE_CLIENT_REASON).toMatch(/dossier/);
  });
});
