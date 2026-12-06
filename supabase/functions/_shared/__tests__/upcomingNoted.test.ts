// @vitest-environment node
import { describe, expect, it } from "vitest";
import { upcomingNoted } from "../dashboardRender.ts";
import { rhythmLabel } from "../cashEvents.ts";

// Le Pavillon Démo, rapport de novembre : prêt travaux 42 000 le 25 de chaque mois + échéances ponctuelles.
const loan = (date: string) => ({ label: "Échéance du prêt", amount: -42_000, date, every_months: 1 });
const noted = [
  { label: "Profits tax", amount: -186_000, date: "2027-01-04", every_months: 0 },
  loan("2026-12-25"), loan("2027-01-25"), loan("2027-02-25"),
  { label: "Double paie", amount: -443_000, date: "2027-01-25", every_months: 0 },
];
const later = [loan("2027-03-25"), { label: "Complément de dépôt", amount: -46_800, date: "2027-04-01", every_months: 0 }, loan("2027-04-25")];

describe("échéances à venir : une échéance récurrente n'apparaît qu'une fois", () => {
  it("garde la prochaine date du prêt et toutes les ponctuelles", () => {
    const up = upcomingNoted(noted, later);
    expect(up.near.map((o) => `${o.date} ${o.label}`)).toEqual([
      "2026-12-25 Échéance du prêt", "2027-01-04 Profits tax", "2027-01-25 Double paie",
    ]);
    expect(up.far.map((o) => o.label)).toEqual(["Complément de dépôt"]);
  });

  it("compte la mensualité dans le total « Chaque mois »", () => {
    expect(upcomingNoted(noted, later).monthly).toHaveLength(1);
  });

  it("une échéance trimestrielle qui commence au-delà de 13 semaines reste listée une fois", () => {
    const q = (date: string) => ({ label: "Assurance", amount: -9_000, date, every_months: 3 });
    const up = upcomingNoted([], [q("2027-04-01"), q("2027-07-01")]);
    expect(up.far.map((o) => o.date)).toEqual(["2027-04-01"]);
    expect(up.monthly).toHaveLength(0);
  });

  it("libellé du rythme mensuel", () => {
    expect(rhythmLabel(1)).toBe("Tous les mois");
    expect(rhythmLabel(3)).toBe("Tous les trimestres");
  });
});
