import { describe, expect, it } from "vitest";
import { contextText, readingKeyText, readingParams } from "../pieceReading";
import type { CatalogLine } from "../templates";

const LINES = [{ id: "ca", label: "CA net", hint: "rapport de caisse" }, { id: "covers", label: "Couverts" }] as CatalogLine[];
const CTX = {
  summary: "Bistrot de 60 places à Hong Kong.",
  fields: { identity: [{ label: "Ville", value: "Hong Kong" }], figures: [{ label: "CA mensuel", value: "1,4 M HKD" }],
    reading_rules: ["Le CA se lit hors service charge."] },
  site: { summary: "site", facts: ["ouvert 7/7"] },
};
const EST = { seats: 60, rent: 180000, service_charge_pct: 10 };
const key = (o: { ctx?: Record<string, unknown>; est?: Record<string, unknown>; lines?: CatalogLine[]; period?: string; note?: string | null; nature?: string }) =>
  readingKeyText({ activity: "restaurant", lines: o.lines ?? LINES, period: o.period ?? "2026-10-01", nature: o.nature ?? "NATURE : rapport de caisse.",
    kind: "pos", params: readingParams(o.ctx ?? CTX, o.est ?? EST), piece: { note: o.note ?? null }, facts: "f1" });

describe("mémoire des lectures : la clé ne dépend que de ce qui change la lecture d'une pièce (audit C17)", () => {
  const base = key({});

  it("retoucher le résumé, l'identité, les chiffres cités ou le site ne fait pas relire", () => {
    expect(key({ ctx: { ...CTX, summary: "Bistrot de 62 places, ouvert en 2024." } })).toBe(base);
    expect(key({ ctx: { ...CTX, fields: { ...CTX.fields, figures: [{ label: "CA mensuel", value: "1,5 M HKD" }] } } })).toBe(base);
    expect(key({ ctx: { ...CTX, site: { summary: "nouveau site" } } })).toBe(base);
  });

  it("changer les places, le loyer ou l'effectif de l'établissement ne fait pas relire", () => {
    expect(key({ est: { ...EST, seats: 64, rent: 190000, headcount: 12 } })).toBe(base);
  });

  it("changer une règle de lecture, la service charge, la note de la pièce, les postes demandés ou le mois fait relire", () => {
    expect(key({ ctx: { ...CTX, fields: { ...CTX.fields, reading_rules: ["Le CA se lit service charge compris."] } } })).not.toBe(base);
    expect(key({ est: { ...EST, service_charge_pct: 0 } })).not.toBe(base);
    expect(key({ note: "Z de clôture du 1er au 31 octobre" })).not.toBe(base);
    expect(key({ lines: [LINES[0]] })).not.toBe(base);
    expect(key({ lines: [{ ...LINES[0], hint: "Z de clôture" }, LINES[1]] })).not.toBe(base);
    expect(key({ period: "2026-11-01" })).not.toBe(base);
    expect(key({ nature: "NATURE : inventaire." })).not.toBe(base);
  });

  it("le contexte envoyé à l'IA, lui, garde le résumé et l'établissement", () => {
    const t = contextText(CTX, EST);
    expect(t).toContain("Bistrot de 60 places");
    expect(t).toContain("PARAMÈTRES DE L'ÉTABLISSEMENT");
  });
});
