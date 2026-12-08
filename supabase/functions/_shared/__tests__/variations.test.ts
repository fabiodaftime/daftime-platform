// @vitest-environment node
// Détecteur unique des variations (audit de production C34) : une règle, trois lecteurs (contrôle « history »,
// revue des ratios de l'audit approfondi, Contrôle qualité).
import { describe, expect, it } from "vitest";
import { driftText, monthDrift } from "../variations.ts";
import { rowChecks } from "../rowChecks.ts";
import { materiality } from "../materiality.ts";
import { describeControls } from "../controlOrigin.ts";

const row = (id: string, value: number | null, unit = "HKD", o: Record<string, unknown> = {}) => ({ id, label: id, unit, value, ...o });

describe("détecteur unique des variations", () => {
  it("base : la moyenne des mois précédents lus (3 au plus), du plus récent au plus ancien", () => {
    const cur = [row("energy", 30_000)];
    const months = [[row("energy", 20_000)], [row("energy", 10_000)], [row("energy", 15_000)], [row("energy", 1)]];
    const [d] = monthDrift(cur, months, { threshold: 5_000 });
    expect(d).toMatchObject({ id: "energy", prev: 15_000, months: 3, delta: 15_000 });
    expect(Math.round(d.pct!)).toBe(100);
    // Face au seul mois précédent (+50 %), la même hausse se lit aussi.
    expect(monthDrift(cur, months.slice(0, 1), { threshold: 5_000 })[0]).toMatchObject({ prev: 20_000, months: 1 });
  });

  it("montant : ±40 % ET au moins le seuil du dossier", () => {
    const prev = [row("rent", 100_000), row("fees", 1_000)];
    const cur = [row("rent", 150_000), row("fees", 2_000)];
    expect(monthDrift(cur, prev, { threshold: 10_000 }).map((d) => d.id)).toEqual(["rent"]); // frais : +100 % mais 1 000 sous le seuil
    expect(monthDrift(cur, prev, { threshold: 60_000 })).toEqual([]);                           // seuil relevé par l'équipe
  });

  it("pourcentage : 3 points ; indicateur unitaire : 15 % ; comptage lu : 40 %", () => {
    const prev = [row("fc_pct", 30, "%"), row("ticket_moyen", 300), row("covers", 2_000, "couverts"), row("labor_pct", 30, "%")];
    const cur = [row("fc_pct", 33.5, "%", { derived: true }), row("ticket_moyen", 350, "HKD", { derived: true }), row("covers", 2_600, "couverts"), row("labor_pct", 32, "%", { derived: true })];
    const d = monthDrift(cur, prev, { threshold: 10_000 });
    expect(d.map((x) => x.id).sort()).toEqual(["fc_pct", "ticket_moyen"]); // couverts +30 % : sous 40 % ; personnel +2 pts
    expect(d.every((x) => x.ratio)).toBe(true);
  });

  it("poste lu le mois précédent et absent ce mois : signalé, avec sa valeur d'alors", () => {
    const [d] = monthDrift([row("rent", null)], [[row("rent", 80_000)], [row("rent", 70_000)]], { threshold: 5_000 });
    expect(d).toMatchObject({ gone: true, prev: 80_000, cur: null });
    expect(driftText(d, (x) => `${x} HKD`)).toBe("rent : lu le mois précédent (80000 HKD), plus lu ce mois");
  });
});

describe("contrôle « Mois vs mois précédent » : le détecteur unique, rangé avec les recoupements", () => {
  const m = materiality({ ca: 1_000_000 })!; // seuil 10 000
  const t = { overall: m.overall, trivial: m.trivial };
  const rows = [row("ca", 1_000_000), row("energy", 60_000), row("fc_pct", 36, "%", { derived: true })];
  const prev = [[row("ca", 980_000), row("energy", 30_000), row("fc_pct", 30, "%")]];

  it("montants et comptages qui bougent : variation à expliquer, avec les chiffres en jeu", () => {
    const h = rowChecks({ rows, period: "2026-11-01", prev, currency: "HKD", t }).find((c) => c.id === "history")!;
    expect(h).toMatchObject({ status: "ecart", soft: true, cycle: "ensemble", rows: [{ id: "energy", label: "energy" }] });
    expect(h.detail).toMatch(/^Face au mois précédent : energy \+100 %/);
    // Le ratio (food cost) se lit dans la revue des ratios, pas ici.
    expect(h.detail).not.toMatch(/fc_pct/);
    const [d] = describeControls([h], { rows: [], documents: [] });
    expect(d).toMatchObject({ nature: "historique", gesture: "expliquer" });
  });
  it("rien ne bouge : concorde ; sans mois précédent : non contrôlable, sans geste", () => {
    const ok = rowChecks({ rows: rows.slice(0, 1), period: "2026-11-01", prev, currency: "HKD", t }).find((c) => c.id === "history")!;
    expect(ok).toMatchObject({ status: "ok" });
    const none = rowChecks({ rows, period: "2026-11-01", prev: [], currency: "HKD", t }).find((c) => c.id === "history")!;
    expect(none.status).toBe("non_controlable");
    expect(describeControls([none], { rows: [], documents: [] })[0].gesture).toBeUndefined();
  });
});
