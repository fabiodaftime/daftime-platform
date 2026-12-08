// @vitest-environment node
// Décisions du mois (table month_decisions) : la plus récente fait foi, un retrait l'annule, et une décision dont le
// chiffre a changé depuis revient « à revoir » sans lever la marque de fragilité.
import { describe, expect, it } from "vitest";
import { currentDecisions, engineValue, loadDecisions, markStaleDecisions, overridesFrom, recordDecisions, reviewFrom, stillJudged, type MonthDecision } from "../decisions.ts";
import { openPoints, staleNote, validPost, withJudgedValues, type AuditFile } from "../audit.ts";
import { reportReliability } from "../reliability.ts";
import { needsCheck } from "../dataGuide.ts";

const D = (o: Partial<MonthDecision> & Pick<MonthDecision, "scope" | "target" | "kind">, seq: number): MonthDecision =>
  ({ period: "2026-10-01", author_name: "Fabio", created_at: `2026-12-08T10:00:0${seq}Z`, ...o, seq });

describe("décisions en vigueur", () => {
  it("garde la plus récente par mois, portée et cible ; un retrait l'annule", () => {
    const rows = [
      D({ scope: "value", target: "cogs", kind: "trancher", value: 100 }, 1),
      D({ scope: "value", target: "cogs", kind: "trancher", value: 120 }, 2),
      D({ scope: "value", target: "rent", kind: "trancher", value: 50 }, 3),
      D({ scope: "value", target: "rent", kind: "retrait" }, 4),
      D({ scope: "value", target: "cogs", kind: "trancher", value: 90, period: "2026-09-01" }, 5),
    ];
    const cur = currentDecisions(rows);
    expect(cur.map((d) => [d.period, d.target, d.value])).toEqual([["2026-10-01", "cogs", 120], ["2026-09-01", "cogs", 90]]);
  });

  it("donne au moteur les chiffres tranchés par mois, avec la valeur vue au moment de la décision", () => {
    const o = overridesFrom([
      D({ scope: "value", target: "cogs", kind: "trancher", value: "120.5", seen_value: "118", note: "facture fournisseur" }, 1),
      D({ scope: "post", target: "cogs", kind: "chiffre_justifie", status: "ok", value: 120.5 }, 2),
    ]);
    expect(o).toEqual({ "2026-10-01": { cogs: { value: 120.5, source: "facture fournisseur", by: "Fabio", at: "2026-12-08T10:00:01Z", seen: 118 } } });
  });

  it("rend les notes d'audit du mois avec la valeur jugée", () => {
    const r = reviewFrom([
      D({ scope: "post", target: "cogs", kind: "chiffre_justifie", status: "ok", value: 116_752, note: "coûts confirmés" }, 1),
      D({ scope: "check", target: "cash", kind: "ecart_explique", value: 16_524, note: "virement du 31 arrivé le 2" }, 2),
      D({ scope: "analytic", target: "ads_share", kind: "ratio_explique", note: "soldes" }, 3),
      D({ scope: "materiality", target: "_mois", kind: "seuil", value: 5000 }, 4),
      D({ scope: "conclusion", target: "_mois", kind: "avis", status: "avec_reserves", note: "trésorerie à confirmer" }, 5),
      D({ scope: "post", target: "rent", kind: "chiffre_justifie", status: "ok", period: "2026-09-01" }, 6),
    ], "2026-10-01")!;
    expect(r.posts).toEqual({ cogs: { status: "ok", note: "coûts confirmés", value: 116_752, by: "Fabio", at: "2026-12-08T10:00:01Z" } });
    expect(r.checks?.cash).toMatchObject({ note: "virement du 31 arrivé le 2", value: 16_524 });
    expect(r.analytics?.ads_share).toMatchObject({ note: "soldes" });
    expect(r.analytics?.ads_share.value).toBeUndefined();
    // Le seuil « du mois » ne s'applique plus : un seul seuil par dossier (clients.cost_params.materiality).
    expect((r as Record<string, unknown>).materiality).toBeUndefined();
    expect(r.conclusion).toMatchObject({ opinion: "avec_reserves", note: "trésorerie à confirmer" });
    expect(reviewFrom([], "2026-10-01")).toBeNull();
  });
});

describe("décision « à revoir »", () => {
  it("une valeur jugée tient tant que le chiffre est le même, aux arrondis près ; sans valeur jugée, comme avant", () => {
    expect(stillJudged(100, 100.004)).toBe(true);
    expect(stillJudged(100, 101)).toBe(false);
    expect(stillJudged(100, null)).toBe(false);
    expect(stillJudged(null, 101)).toBe(true);
    expect(stillJudged("116752", 116_752)).toBe(true);
  });

  it("marque un chiffre tranché quand le moteur, seul, ne retient plus la valeur vue au moment de la décision", () => {
    const data = { sections: [{ rows: [
      { id: "cogs", value: 120, auto: 125, confidence: "manual", source: "correction du conseiller : facture" },
      { id: "rent", value: 50, auto: 48, confidence: "manual", source: "correction du conseiller : bail", decision_stale: { seen: 1, now: 2 } },
      { id: "ca", value: 1000, auto: 990, confidence: "manual", source: "correction du conseiller : caisse" },
    ] }] };
    const marked = markStaleDecisions(data, { cogs: { value: 120, source: "facture", seen: 118 }, rent: { value: 50, source: "bail", seen: 48 }, ca: { value: 1000, source: "caisse", seen: null } });
    expect(marked).toEqual(["cogs"]);
    const rows = data.sections[0].rows as { id: string; decision_stale?: unknown }[];
    expect(rows[0].decision_stale).toEqual({ seen: 118, now: 125 });
    expect(rows[1].decision_stale).toBeUndefined();   // ancienne marque effacée : la valeur du moteur est revenue
    expect(rows[2].decision_stale).toBeUndefined();   // décision reprise d'avant le 8 déc. : rien à comparer
    expect(needsCheck(rows[0] as never)).toBe(true);
  });

  it("lit la valeur du moteur telle que l'écran la montre", () => {
    expect(engineValue({ value: 120, auto: 125, confidence: "manual", source: "correction du conseiller : x" })).toBe(125);
    expect(engineValue({ value: 120, confidence: "manual", source: "correction du conseiller : x" })).toBeNull();
    expect(engineValue({ value: 120, confidence: "arbitrated" })).toBe(120);
    expect(engineValue(undefined)).toBeNull();
  });

  // Mois imparfait : coût des marchandises estimé, au-dessus du seuil de travail.
  const R = (id: string, value: number, o: Record<string, unknown> = {}) => ({ id, label: id, value, unit: "EUR", ...o });
  const sd = (cogs: number) => ({ sections: [{ rows: [R("ca", 347_320, { confidence: "parsed", trace: [{ src: "ventes.csv — total" }] }), R("cogs", cogs, { confidence: "estimated" })] }], controls: [] });

  it("« Chiffre justifié » lève la marque du rapport tant que le chiffre est celui qui a été revu", () => {
    const review = { posts: { cogs: { status: "ok" as const, note: "coûts confirmés", value: 116_752 } } };
    expect(reportReliability(sd(116_752), "EUR", review)).toBeNull();
    const after = reportReliability(sd(131_000), "EUR", review)!;
    expect(after.figures.map((f) => f.id)).toEqual(["cogs"]);
    // Revue reprise d'avant le 8 déc. 2026 (sans valeur) : elle lève la marque comme avant.
    expect(reportReliability(sd(131_000), "EUR", { posts: { cogs: { status: "ok", note: "ok" } } })).toBeNull();
  });

  it("l'audit rouvre le poste, le ratio et l'écart dont la valeur a changé depuis la note", () => {
    const file = {
      posts: [{ id: "cogs", value: 131_000, significant: true, weak: true, assertions: [] }],
      analytics: [{ id: "ads_share", value: 0.41, flag: true }],
      checks: [{ id: "cash", gap: 18_000, status: "material" }],
    } as unknown as AuditFile;
    const old = { posts: { cogs: { status: "ok" as const, value: 116_752 } }, analytics: { ads_share: { note: "soldes", value: 0.32 } }, checks: { cash: { note: "décalage", value: 16_524 } } };
    const open = openPoints(file, old);
    expect([open.posts.length, open.analytics.length, open.checks.length, open.weak.length]).toEqual([1, 1, 1, 1]);
    expect(validPost(old, "cogs", 131_000)).toBeNull();
    expect(staleNote(old.checks.cash, 18_000)).toBe(true);
    const now = { posts: { cogs: { status: "ok" as const, value: 131_000 } }, analytics: { ads_share: { note: "soldes", value: 0.41 } }, checks: { cash: { note: "décalage", value: 18_000 } } };
    const closed = openPoints(file, now);
    expect([closed.posts.length, closed.analytics.length, closed.checks.length, closed.weak.length]).toEqual([0, 0, 0, 0]);
  });

  it("joint à chaque note la valeur qu'elle juge, telle que l'écran la montre", () => {
    const file = { posts: [{ id: "cogs", value: 131_000 }], analytics: [{ id: "ads_share", value: 0.41 }], checks: [{ id: "cash", gap: 18_000 }] } as unknown as AuditFile;
    expect(withJudgedValues({ posts: { cogs: { status: "ok", note: "x" }, rent: null }, analytics: { ads_share: { note: "soldes" } }, checks: { cash: { note: "décalage" } }, materiality: 4000 }, file))
      .toEqual({ posts: { cogs: { status: "ok", note: "x", value: 131_000 }, rent: null }, analytics: { ads_share: { note: "soldes", value: 0.41 } }, checks: { cash: { note: "décalage", value: 18_000 } }, materiality: 4000 });
    expect(withJudgedValues({ conclusion: null }, file)).toEqual({ conclusion: null });
  });
});

describe("accès base", () => {
  it("lit les décisions en vigueur des mois demandés et enregistre une ligne par décision", async () => {
    const calls: { table: string; op: string; arg?: unknown }[] = [];
    const db = { from: (table: string) => ({
      select: () => ({ eq: (_c: string, v: unknown) => ({ in: (_k: string, ps: unknown) => { calls.push({ table, op: "select", arg: [v, ps] }); return Promise.resolve({ data: [], error: null }); } }) }),
      insert: (rows: unknown) => { calls.push({ table, op: "insert", arg: rows }); return Promise.resolve({ error: null }); },
    }) };
    await loadDecisions(db, "c1", ["2026-10-01", "2026-09-15", "2026-10-01"]);
    await recordDecisions(db, "c1", [{ period: "2026-10-17", scope: "value", target: "cogs", kind: "trancher", value: 1 }]);
    await recordDecisions(db, "c1", []);
    expect(calls).toEqual([
      { table: "month_decisions_current", op: "select", arg: ["c1", ["2026-10-01", "2026-09-01"]] },
      { table: "month_decisions", op: "insert", arg: [{ period: "2026-10-01", scope: "value", target: "cogs", kind: "trancher", value: 1, client_id: "c1" }] },
    ]);
  });

  it("une lecture impossible arrête tout : sans les décisions, le mois sortirait faux sans le dire", async () => {
    const db = { from: () => ({ select: () => ({ eq: () => ({ in: () => Promise.resolve({ data: null, error: { message: "relation absente" } }) }) }) }) };
    await expect(loadDecisions(db, "c1", ["2026-10-01"])).rejects.toThrow(/décisions du mois : relation absente/);
  });
});
