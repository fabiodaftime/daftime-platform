// @vitest-environment node
// HÔTELLERIE (v1) : catalogue (cascade jusqu'au GOP, chambres, encaissements), migration phase70, profil de rédaction,
// contrôles et fiabilité de l'hôtel, et lecture de décembre de Hotel X depuis ses journées Cloudbeds.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { HOTEL_CATALOG } from "../hotelCatalog.ts";
import { parseExpr } from "../expr.ts";
import { buildStandardized, getCatalog } from "../templates.ts";
import { flatValues } from "../marginBridge.ts";
import { aggregatePmsDays, pmsFacts } from "../pmsFacts.ts";
import { connectorFactsToExtract } from "../shopifyql.ts";
import { mergeParsed } from "../standardizeCore.ts";
import { completeMerged, finalizeMonth } from "../monthCore.ts";
import { reliabilityIndex, runControls } from "../controls.ts";
import { classifyGap } from "../conceptSources.ts";
import { dejargonFor, doctrineFor, sectorOf, voiceFor } from "../sector.ts";
import { lineSources } from "../docKinds.ts";
import type { ParsedExtract } from "../parsers.ts";

const CAT = getCatalog(JSON.parse(JSON.stringify(HOTEL_CATALOG)))!;

describe("catalogue hôtellerie", () => {
  it("la migration phase70 porte exactement le catalogue du code, en ajout seul", () => {
    const sql = readFileSync(new URL("../../../migrations/20261209150000_phase70_hotellerie.sql", import.meta.url), "utf8");
    const json = sql.slice(sql.indexOf("$cat$") + 5, sql.lastIndexOf("$cat$"));
    expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(HOTEL_CATALOG)));
    expect(sql).toMatch(/INSERT INTO public\.activity_types \(slug, name, description, config, is_active\) VALUES \(\s*'hotel',\s*'Hôtellerie'/);
    expect(sql).toMatch(/ON CONFLICT \(slug\) DO NOTHING;\s*$/); // une ligne déjà là (modifiée depuis l'écran) n'est pas touchée
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|DROP|ALTER|TRUNCATE)\b/);
  });

  it("identifiants uniques, sections connues, formules et contrôles analysables", () => {
    const ids = HOTEL_CATALOG.lines.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    const secs = new Set(HOTEL_CATALOG.sections.map((s) => s.key));
    for (const l of HOTEL_CATALOG.lines) {
      expect(secs.has(l.section), l.id).toBe(true);
      const f = (l as { formula?: string }).formula;
      if (f) expect(() => parseExpr(f), l.id).not.toThrow();
    }
    for (const c of HOTEL_CATALOG.checks) expect(() => parseExpr(c.expr), c.id).not.toThrow();
    // Les indicateurs demandés aux pages du rapport existent dans le catalogue.
    for (const p of HOTEL_CATALOG.dashboard.pages) for (const k of p.must) expect(ids, `${p.title} → ${k}`).toContain(k);
  });

  it("reprend les identifiants que le connecteur Cloudbeds écrit (pmsFacts)", () => {
    const ids = new Set(HOTEL_CATALOG.lines.map((l) => l.id));
    for (const id of ["ca", "room_revenue", "room_nights", "rooms", "available_room_nights", "occupancy", "adr", "revpar", "pms_payments"]) expect(ids.has(id), id).toBe(true);
  });

  it("cascade : CA → après coûts directs → après personnel → GOP → résultat d'exploitation", () => {
    const v = flatValues(buildStandardized(CAT, {
      ca: 500_000, room_revenue: 400_000, fnb_sales: 80_000, room_nights: 1_600, available_room_nights: 2_000, rooms: 67,
      distribution_fees: 60_000, food_cost: 24_000, payroll: 150_000, payment_fees: 8_000, energy: 20_000, marketing: 5_000, other_opex: 40_000, rent: 90_000,
    }, {}, "AED").data);
    expect(v.ancillary_revenue).toBe(100_000);
    expect(v.marge_directe).toBe(416_000);
    expect(v.marge_personnel).toBe(266_000);
    expect(v.gop).toBe(193_000);
    expect(v.ebitda).toBe(103_000);
    expect(v.occupancy).toBe(80);
    expect(v.adr).toBe(250);
    expect(v.revpar).toBe(200);
    expect(v.trevpar).toBe(250);
    expect(v.goppar).toBe(96.5);
    expect(v.gop_margin).toBe(38.6);
    expect(v.distribution_rate).toBe(15);
    expect(v.fnb_cost_rate).toBe(30);
    expect(v.room_share).toBe(80);
  });

  it("un palier dont le poste majeur manque reste inconnu ; commissions et matières absentes valent zéro, signalées", () => {
    const r = buildStandardized(CAT, { ca: 1000, room_revenue: 900, room_nights: 5, available_room_nights: 20 }, {}, "USD");
    const v = flatValues(r.data);
    expect(v.marge_directe).toBe(1000);
    expect(v.marge_personnel).toBeUndefined(); // personnel inconnu
    expect(v.gop).toBeUndefined();
    expect(v.ebitda).toBeUndefined();
    expect(r.flags.map((f) => f.id)).toContain("distribution_connue");
  });

  it("un fait lu prime sur la formule (occupation du logiciel hôtelier, nuit par nuit)", () => {
    const v = flatValues(buildStandardized(CAT, { room_revenue: 1000, room_nights: 10, available_room_nights: 40, occupancy: 27.5, ca: 1000 }, {}, "USD").data);
    expect(v.occupancy).toBe(27.5);
    expect(v.revpar).toBe(25);
  });

  it("contrôles du catalogue : occupation > 100 %, hébergement > CA, restauration > annexes", () => {
    const flags = buildStandardized(CAT, { ca: 1000, room_revenue: 1200, room_nights: 30, available_room_nights: 20, fnb_sales: 500 }, {}, "USD").flags.map((f) => f.id);
    expect(flags).toEqual(expect.arrayContaining(["occupancy_max", "room_le_ca", "fnb_le_ca"]));
  });
});

describe("secteur hôtellerie", () => {
  it("profil de rédaction propre à l'hôtel", () => {
    expect(sectorOf("hotel")).toBe("hotel");
    expect(sectorOf("restaurant")).toBe("restaurant");
    expect(doctrineFor("hotel")).toMatch(/HÔTELLERIE/);
    expect(doctrineFor("hotel")).toMatch(/GOP/);
    expect(voiceFor("hotel").business).toBe("hôtel");
    expect(dejargonFor("hotel")("Ton EBITDA et tes OPEX")).toBe("Ton résultat d'exploitation et tes charges");
  });

  it("pas de table des sources par nature de pièce (programme d'audit restauration seulement)", () => {
    expect(lineSources("hotel")).toBeNull();
  });

  it("seul le CA manquant bloque ; le reste se demande au client, pièce nommée", () => {
    expect(classifyGap("ca", "hotel").statut).toBe("missing_bug");
    expect(classifyGap("ca", "hotel").ask).toMatch(/logiciel hôtelier/);
    for (const id of ["room_revenue", "room_nights", "distribution_fees", "payroll", "rent", "cash_end"]) {
      expect(classifyGap(id, "hotel").statut, id).toBe("missing_obtainable");
      expect(classifyGap(id, "hotel").ask, id).toBeTruthy();
    }
  });

  it("contrôles de l'hôtel : rien de la boutique (logistique, coûts par article, 3PL, retours)", () => {
    const ids = runControls({ ca: 1000, room_revenue: 900 }, null, [], "USD", { activity: "hotel" }).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["cash", "cash_in"]));
    for (const id of ["logistics", "cogs_cov", "orders_3pl", "psp_payouts", "returns", "ticket", "payroll"]) expect(ids).not.toContain(id);
  });

  it("séjours facturés vs entrées en banque : écart à expliquer, avec les acomptes et les plateformes", () => {
    const kept = [{ parser: "x", values: {}, sources: {}, aux: { salesTTC: 10_000, inflow: 6_000 } }] as unknown as ParsedExtract[];
    const c = runControls({ ca: 9000 }, null, kept, "USD", { activity: "hotel" }).find((x) => x.id === "cash_in")!;
    expect(c.status).toBe("ecart");
    expect(c.action).toMatch(/acomptes/);
  });

  it("fiabilité : postes clés de l'hôtel, pas ceux de la boutique", () => {
    const r = reliabilityIndex({ ca: 1000, room_revenue: 900, room_nights: 4 }, [], [], "hotel");
    expect(r.missing).toEqual(["personnel", "loyer et redevances", "trésorerie"]);
    expect(r.missing.join(" ")).not.toMatch(/commandes|pub|logistique/);
  });
});

// Hotel X - Al Hamra Beachfront (dossier de test, Cloudbeds 321637, devise du dossier AED), décembre 2026 tel que lu le
// 9 déc. : journées de src_pms_days, montants en USD. 1 272 USD d'hébergement du 6 au 8 décembre, exact au centime face
// à Cloudbeds (6 nuitées × 159 + 318). Le 9, la nuit n'est pas encore postée (audit de nuit) ; 4 527 USD encaissés.
const USD_AED = 3.6725;
const HOTEL_X_DEC = [
  ...["01", "02", "03", "04", "05"].map((d) => ({ day: `2026-12-${d}`, room_revenue: 0, item_revenue: 0, fee_revenue: 0, taxes: 0, payments: 0, rooms_available: 20, rooms_sold: 0 })),
  { day: "2026-12-06", room_revenue: 318, item_revenue: 0, fee_revenue: 0, taxes: 0, payments: 0, rooms_available: 20, rooms_sold: 2 },
  { day: "2026-12-07", room_revenue: 477, item_revenue: 6, fee_revenue: 0, taxes: 0.6, payments: 0, rooms_available: 20, rooms_sold: 3 },
  { day: "2026-12-08", room_revenue: 477, item_revenue: 0, fee_revenue: 0, taxes: 0, payments: 0, rooms_available: 20, rooms_sold: 3 },
  { day: "2026-12-09", room_revenue: 0, item_revenue: 0, fee_revenue: 0, taxes: 0, payments: 4527, rooms_available: 20, rooms_sold: 0 },
];

describe("Hotel X, décembre 2026 : lecture du mois depuis les journées Cloudbeds (sans IA ni base)", () => {
  const facts = pmsFacts(aggregatePmsDays(HOTEL_X_DEC), { client_id: "ade3d9c4", source: "cloudbeds_api", doc: "cloudbeds:321637", factor: USD_AED });
  const extracts = connectorFactsToExtract(facts) as unknown as ParsedExtract[];
  const merged = mergeParsed(extracts, new Map(), (id) => CAT.lines.find((l) => l.id === id)?.label ?? id, "AED");
  completeMerged(merged, { costParams: null, currency: "AED", period: "2026-12-01", ctx: {} });
  const fin = finalizeMonth({ tpl: CAT, activity: "hotel", currency: "AED", period: "2026-12-01", entity: "Hotel X - Al Hamra Beachfront", merged,
    llmExtracts: [], accountingDocs: [], accountingNotes: [], accountingConn: [], factor: {}, fxSource: "", skipped: [], sectorTable: false, files: [], prev: null });
  const v = fin.cur;

  it("le mois porte l'hébergement de Cloudbeds : 1 272 USD = 4 671,42 AED", () => {
    expect(v.room_revenue).toBe(4671.42);
    expect(Math.round(v.room_revenue / USD_AED * 100) / 100).toBe(1272);
    expect(v.ca).toBe(4693.46);                 // + 6 USD d'article ; taxe (0,60) hors CA
    expect(v.ancillary_revenue).toBe(22.04);
  });

  it("chambres : nuitées, capacité réelle, occupation, ADR et RevPAR du logiciel", () => {
    expect(v.room_nights).toBe(8);
    expect(v.rooms).toBe(20);
    expect(v.available_room_nights).toBe(180); // 20 chambres × 9 nuits lues (mois en cours)
    expect(v.occupancy).toBe(4.44);
    expect(v.adr).toBe(583.93);
    expect(v.revpar).toBe(25.95);
  });

  it("encaissements du mois dans la trésorerie, pas dans le CA", () => {
    expect(v.pms_payments).toBe(16625.41);
    const rows = (fin.out.data as { sections: { key: string; rows: { id: string }[] }[] }).sections;
    expect(rows.find((s) => s.key === "tresorerie")!.rows.map((r) => r.id)).toContain("pms_payments");
    expect(rows.find((s) => s.key === "ventes")!.rows.map((r) => r.id)).not.toContain("pms_payments");
  });

  it("rien ne bloque : le CA est là, le reste se demande au client", () => {
    expect(fin.out.blocking).toEqual([]);
    const flags = ((fin.out.data as { flags: { id: string; label: string }[] }).flags);
    expect(flags.map((f) => f.id)).not.toContain("_invalid");
    expect(flags.find((f) => f.id === "_ask_client")?.label).toMatch(/Trésorerie fin de mois/);
    expect(flags.map((f) => f.id)).toContain("distribution_connue");
  });

  it("la provenance dit Cloudbeds", () => {
    const row = (fin.out.data as { sections: { rows: { id: string; source?: string }[] }[] }).sections.flatMap((s) => s.rows).find((r) => r.id === "room_revenue")!;
    expect(row.source).toMatch(/Cloudbeds/);
  });
});
