import { describe, expect, it } from "vitest";
import { pieceFacts } from "../pieceFacts.ts";
import { chargesAudit, chargesAuxLines, debitKey, splitChargesAux, type ChargesAuditInput, type RentParts } from "../chargesAudit.ts";
import { thresholdsOf, type AuditCarry } from "../auditPlan.ts";
import type { BankMove } from "../parsers.ts";
import type { FileExtract } from "../reconcile.ts";

// Un mois de charges fabriqué de bout en bout (avis de loyer, énergie, grand livre des frais généraux, banque,
// report du mois précédent). Tout concorde au départ ; chaque test abîme UNE chose et vérifie que le bon contrôle la voit.
const PERIOD = "2026-03-01";
const money = (x: number) => `${Math.round(x)} HKD`;

type Oh = { date: string; supplier: string; ref: string; type: string; desc: string; amount: number; paidOn: string };
type Asset = { date: string; supplier: string; ref: string; asset: string; amount: number; paidOn: string };
type World = { oh: Oh[]; assets: Asset[]; moves: BankMove[]; v: Record<string, number | undefined>; prev: Record<string, number | undefined> | null; carry: AuditCarry | null;
  rentParts: (RentParts & { ai?: boolean }) | null; establishment: { rent?: number } | null; rentFromDossier?: boolean };
const RENT = "AUTOPAY HARBOUR PROPERTIES LTD RENT MAR26", LOAN = "LOAN REPAYMENT TL-0098231 RENOVATION LOAN", INSUR = "DIRECT DEBIT ZURICH INSURANCE POLICY 7781 MAR26";
function world(tweak?: (w: World) => void): World {
  const oh: Oh[] = [
    { date: "2026-03-02", supplier: "Studio Lanterne PR & Social", ref: "OH-1", type: "Marketing", desc: "PR & social media retainer MAR26", amount: 10000, paidOn: "2026-03-09" },
    { date: "2026-03-03", supplier: "BrightClean Services", ref: "OH-2", type: "Cleaning & pest control", desc: "Nightly deep clean MAR26", amount: 9500, paidOn: "2026-03-10" },
    { date: "2026-03-16", supplier: "CoolTech Engineering", ref: "OH-3", type: "Repairs & maintenance", desc: "Kitchen & A/C maintenance MAR26", amount: 7800, paidOn: "2026-03-23" },
    { date: "2026-03-02", supplier: "Pacific Shield Insurance", ref: "OH-4", type: "Insurance", desc: "Business & public liability premium MAR26", amount: 5500, paidOn: "2026-03-05" },
    { date: "2026-03-11", supplier: "Lam & Partners CPA", ref: "OH-5", type: "Professional fees", desc: "Bookkeeping MAR26", amount: 9000, paidOn: "2026-03-18" },
    { date: "2026-03-16", supplier: "OrderPoint POS", ref: "OH-6", type: "Software", desc: "POS software subscription MAR26", amount: 3200, paidOn: "2026-03-23" },
    { date: "2026-03-17", supplier: "HoReCa Supplies HK", ref: "OH-7", type: "Consumables", desc: "Smallwares & packaging MAR26", amount: 5000, paidOn: "2026-03-24" },
  ];
  const moves: BankMove[] = [
    ["2026-03-02", -150000, RENT, "current"], ["2026-03-05", 52000, "CARD SETTLEMENT GLOBALPAY", "current"], ["2026-03-05", -30000, "TRANSFER TO SAVINGS A/C 000-123456-002", "current"],
    ["2026-03-05", -5500, "FPS TO PACIFIC SHIELD INSURANCE", "current"], ["2026-03-10", -9500, "FPS TO BRIGHTCLEAN SERVICES", "current"],
    ["2026-03-16", -20000, "AUTOPAY CLP POWER HONG KONG", "current"], ["2026-03-20", -8000, "AUTOPAY TOWNGAS", "current"],
    ["2026-03-25", -42000, LOAN, "current"], ["2026-03-26", -3000, INSUR, "current"], ["2026-03-27", -126000, "AUTOPAY OUT PAYROLL - SALARIES (6 PAYEES) MAR26", "current"],
    ["2026-03-31", -590, "MERCHANT TERMINAL RENTAL & CHARGES MAR26", "current"],
  ];
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((x) => !["hk"].includes(x)).slice(0, 3).join(" ");
  const w: World = { oh, assets: [], moves, v: { ca: 1000000, rent: 150000, energy: 30000, marketing: 10000, other_opex: 40000 }, prev: { ca: 980000, rent: 150000, energy: 28000, marketing: 10000, other_opex: 40000 },
    carry: { period: "2026-02-01", rentBalance: 0, energyDue: 28000, overheads: Object.fromEntries(oh.map((r) => [key(r.supplier), [r.amount, 2] as [number, number]])),
      fixedDebits: { "loan repayment tl renovation": [42000, 3], "direct debit zurich insurance": [3000, 3] } },
    rentParts: { base: 120000, charges: 20000, taxes: 10000, file: "10_Rent.pdf" }, establishment: { rent: 150000 } };
  tweak?.(w);
  return w;
}
function text(w: World): string {
  const o = ["Le Pavillon - Overheads ledger (excl. food & beverage, payroll, rent and utilities) - Mar 2026", "", "Invoice date,Supplier,Invoice no.,Expense type,Description,Amount (HKD),Paid on",
    ...w.oh.map((r) => `${r.date},${r.supplier},${r.ref},${r.type},${r.desc},${r.amount},${r.paidOn}`), `,,,TOTAL OVERHEADS,,${w.oh.reduce((a, r) => a + r.amount, 0)},`];
  const a = ["Le Pavillon - Fixed asset additions - Mar 2026", "", "Invoice date,Supplier,Invoice no.,Asset,Amount (HKD),Paid on,Treatment", ...w.assets.map((r) => `${r.date},${r.supplier},${r.ref},"${r.asset}",${r.amount},${r.paidOn},Capitalised - NOT an operating expense`)];
  return [...(w.oh.length ? [`# Feuille: Overheads\n${o.join("\n")}`] : []), ...(w.assets.length ? [`# Feuille: Fixed assets\n${a.join("\n")}`] : [])].join("\n\n");
}
function run(tweak?: (w: World) => void, over?: Partial<ChargesAuditInput>) {
  const w = world(tweak), t = text(w), facts = t ? pieceFacts("purchases", t) : null;
  const r = chargesAudit({ v: w.v, prev: w.prev, period: PERIOD, pieces: facts ? [{ file: "08_Ledger.xlsx", facts }] : [], moves: w.moves, hasBank: w.moves.length > 0, carry: w.carry, money, t: thresholdsOf(w.v.ca),
    rentParts: w.rentParts, establishment: w.establishment, rentFromDossier: w.rentFromDossier, ...over });
  return { ...r, get: (id: string) => r.controls.find((c) => c.id === id), w };
}
const drop = (w: World, re: RegExp) => { w.moves = w.moves.filter((m) => !re.test(m[2])); };
const OVEN: Asset = { date: "2026-03-12", supplier: "Asia Kitchen Equipment Ltd", ref: "AKE-2291", asset: "Combi oven 10-tray (kitchen equipment, fixed asset)", amount: 85000, paidOn: "2026-03-12" };

describe("cycle charges — mois sain", () => {
  const r = run();
  it("quatre tests passent, rien n'est laissé non couvert", () => {
    expect(r.controls.map((c) => [c.id, c.status])).toEqual([["rent_notice", "ok"], ["energy_bills", "ok"], ["overheads", "ok"], ["fixed_debits", "ok"]]);
    expect(r.notCovered).toEqual([]); expect(r.controls.every((c) => c.cycle === "charges")).toBe(true);
  });
  it("le loyer : décomposé, connu au dossier, payé en banque", () => {
    const d = r.get("rent_notice")!.detail;
    expect(d).toContain("Loyer retenu 150000 HKD (15 % du CA)"); expect(d).toContain("l'avis se décompose en loyer de base 120000 HKD, charges locatives 20000 HKD, taxes refacturées 10000 HKD");
    expect(d).toContain("c'est le loyer connu au dossier"); expect(d).toContain("payé en banque le 2 mars");
  });
  it("l'énergie : la banque paie les factures du mois précédent", () => {
    expect(r.get("energy_bills")!.detail).toContain("factures du mois précédent payées en banque (28000 HKD) ; celles du mois restent à payer");
  });
  it("les frais généraux : le grand livre donne les charges retenues, mêmes fournisseurs", () => {
    const d = r.get("overheads")!.detail;
    expect(d).toContain("7 factures de frais généraux, 50000 HKD"); expect(d).toContain("les charges retenues (marketing et autres charges, 50000 HKD) sont celles du grand livre");
    expect(d).toContain("mêmes fournisseurs que le mois précédent, aux mêmes montants");
  });
  it("les prélèvements fixes : ni loyer, ni énergie, ni paie, ni fournisseur du grand livre, ni virement interne", () => {
    const d = r.get("fixed_debits")!.detail;
    expect(d).toContain("2 prélèvements fixes hors loyer, énergie et paie, 45000 HKD"); expect(d).toContain("les mêmes que le mois précédent, aux mêmes montants");
  });
  it("le report pour le mois suivant", () => {
    expect(r.carry).toMatchObject({ rentBalance: 0, energyDue: 30000, fixedDebits: { "loan repayment tl renovation": [42000, 4], "direct debit zurich insurance": [3000, 4] } });
    expect(r.carry.overheads!["lam partners cpa"]).toEqual([9000, 3]);
  });
});

describe("cycle charges — loyer", () => {
  it("le loyer retenu oublie une composante de l'avis", () => {
    const c = run((w) => { w.v.rent = 140000; w.establishment = null; w.moves[0][1] = -140000; }).get("rent_notice")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("font 150000 HKD pour 140000 HKD retenus (−10000 HKD)"); expect(c.gap).toBe(-10000);
    expect(c.action).toContain("oublie une composante");
  });
  it("le loyer retenu n'est pas celui connu au dossier", () => {
    const c = run((w) => { w.v.rent = 162000; w.rentParts = null; w.moves[0][1] = -162000; }).get("rent_notice")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Loyer retenu 162000 HKD, loyer connu au dossier 150000 HKD (+12000 HKD)"); expect(c.gap).toBe(12000);
  });
  it("le dossier ne connaît que le loyer de base : pas d'écart", () => {
    const c = run((w) => { w.establishment = { rent: 120000 }; }).get("rent_notice")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("le dossier connaît le loyer de base (120000 HKD)");
  });
  it("le loyer n'est pas payé alors que rien n'est payé d'avance", () => {
    const r = run((w) => drop(w, /RENT MAR26/));
    expect(r.get("rent_notice")!.status).toBe("ecart"); expect(r.get("rent_notice")!.detail).toContain("Loyer du mois non payé en banque (150000 HKD)"); expect(r.get("rent_notice")!.gap).toBe(-150000);
    expect(r.carry.rentBalance).toBe(150000);
  });
  it("pas de paiement et pas de mois précédent : noté, sans écart", () => {
    const c = run((w) => { drop(w, /RENT MAR26/); w.carry = null; }).get("rent_notice")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("Aucun paiement de loyer en banque ce mois-ci : loyer payé au trimestre, d'avance ou en retard");
  });
  it("un trimestre payé d'un coup, puis les mois suivants couverts", () => {
    const q = run((w) => { w.moves[0][1] = -450000; });
    expect(q.get("rent_notice")!.status).toBe("ok"); expect(q.get("rent_notice")!.detail).toContain("3 mois de loyer payés d'un coup (450000 HKD)"); expect(q.carry.rentBalance).toBe(-300000);
    const next = run((w) => { drop(w, /RENT MAR26/); w.carry!.rentBalance = -300000; });
    expect(next.get("rent_notice")!.status).toBe("ok"); expect(next.get("rent_notice")!.detail).toContain("couvert par un paiement d'avance"); expect(next.carry.rentBalance).toBe(-150000);
  });
  it("un paiement partiel", () => {
    const c = run((w) => { w.moves[0][1] = -100000; }).get("rent_notice")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Loyer payé en banque 100000 HKD pour 150000 HKD retenus"); expect(c.gap).toBe(-50000);
  });
  it("le loyer du mois et un arriéré payés ensemble", () => {
    const c = run((w) => { w.carry!.rentBalance = 40000; w.moves[0][1] = -190000; }).get("rent_notice")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("loyer du mois et arriéré de 40000 HKD payés en banque");
  });
  it("un libellé muet : retrouvé au montant exact ; la location du terminal n'est pas un loyer", () => {
    const c = run((w) => { w.moves[0][2] = "FPS OUT 77811204"; }).get("rent_notice")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("payé en banque le 2 mars");
  });
  it("composantes du loyer lues par l'IA dans l'avis : le test le dit (repère à confirmer)", () => {
    expect(run((w) => { w.rentParts = { ...w.rentParts!, ai: true }; }).get("rent_notice")!.ai_read).toEqual(["10_Rent.pdf"]);
    expect(run().get("rent_notice")!.ai_read).toBeUndefined();
  });
  it("une part variable est rapportée au chiffre d'affaires", () => {
    const c = run((w) => { w.rentParts = { base: 120000, charges: 20000, variable: 10000, file: "avis.pdf" }; }).get("rent_notice")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("La part variable (10000 HKD) représente 1 % du CA");
  });
  it("loyer repris du dossier faute d'avis : la banque est testée, l'avis est listé manquant", () => {
    const r = run((w) => { w.rentFromDossier = true; w.rentParts = null; });
    expect(r.get("rent_notice")!.status).toBe("ok"); expect(r.get("rent_notice")!.detail).toContain("repris du loyer connu au dossier, faute d'avis ce mois-ci");
    expect(r.notCovered).toEqual([{ cycle: "charges", test: "Avis de loyer du mois rapproché du loyer connu au dossier", missing: "l'avis de loyer du mois" }]);
  });
  it("aucun loyer lu alors qu'il y en avait un : listé non couvert", () => {
    const r = run((w) => { w.v.rent = undefined; });
    expect(r.get("rent_notice")).toBeUndefined(); expect(r.notCovered[0]).toMatchObject({ cycle: "charges", missing: "l'avis de loyer du mois (ou le bail)" });
  });
});

describe("cycle charges — énergie", () => {
  it("les factures du mois précédent ne sont pas payées", () => {
    const r = run((w) => drop(w, /CLP|TOWNGAS/));
    expect(r.get("energy_bills")!.status).toBe("ecart"); expect(r.get("energy_bills")!.detail).toContain("Factures d'énergie du mois précédent non payées en banque (28000 HKD attendus)");
    expect(r.get("energy_bills")!.gap).toBe(-28000); expect(r.carry.energyDue).toBe(58000);
  });
  it("le paiement est loin de ce qui était dû", () => {
    const c = run((w) => drop(w, /CLP/)).get("energy_bills")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Énergie payée en banque 8000 HKD pour 28000 HKD dus au titre du mois précédent (−20000 HKD)"); expect(c.gap).toBe(-20000);
  });
  it("un petit décalage est noté sans devenir un écart", () => {
    const c = run((w) => { w.moves.find((m) => /TOWNGAS/.test(m[2]))![1] = -7000; }).get("energy_bills")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("27000 HKD d'énergie payés en banque ce mois-ci pour 28000 HKD dus au titre du mois précédent (−1000 HKD)");
  });
  it("un établissement qui paie ses factures dans le mois", () => {
    const r = run((w) => { w.carry!.energyDue = 0; w.moves.find((m) => /TOWNGAS/.test(m[2]))![1] = -10000; });
    expect(r.get("energy_bills")!.detail).toContain("factures du mois payées en banque (30000 HKD)"); expect(r.carry.energyDue).toBe(0);
  });
  it("sans mois précédent : le paiement est noté, rien n'est affirmé", () => {
    const c = run((w) => { w.carry = null; }).get("energy_bills")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("28000 HKD d'énergie payés en banque ce mois-ci, sans doute les factures du mois précédent ; celles du mois (30000 HKD) restent à payer");
  });
  it("une forte hausse par rapport au mois précédent est signalée", () => {
    const c = run((w) => { w.v.energy = 42000; }).get("energy_bills")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("L'énergie monte de 50 % par rapport au mois précédent");
  });
  it("pas de facture d'énergie alors que la banque en paie : listé non couvert, avec ce que la banque montre", () => {
    const r = run((w) => { w.v.energy = undefined; });
    expect(r.get("energy_bills")).toBeUndefined();
    expect(r.notCovered).toContainEqual({ cycle: "charges", test: "Énergie : factures du mois rapprochées de la banque", missing: "les factures d'énergie du mois (la banque montre 28000 HKD de prélèvements d'énergie)" });
  });
});

describe("cycle charges — frais généraux", () => {
  it("les charges retenues sont sous le grand livre", () => {
    const c = run((w) => { w.v.other_opex = 30000; }).get("overheads")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Charges retenues 40000 HKD pour 50000 HKD de factures au grand livre (−10000 HKD)"); expect(c.gap).toBe(-10000);
  });
  it("les charges retenues dépassent le grand livre : noté, à confirmer", () => {
    const c = run((w) => { w.v.other_opex = 43000; }).get("overheads")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("dépassent le grand livre de 3000 HKD");
  });
  it("un simple classement entre marketing et autres charges n'est pas un écart", () => {
    const c = run((w) => { w.v.marketing = 4000; w.v.other_opex = 46000; }).get("overheads")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("Marketing retenu 4000 HKD pour 10000 HKD au grand livre : question de classement");
  });
  it("un fournisseur habituel manque", () => {
    const c = run((w) => { w.oh = w.oh.filter((r) => !/Lam/.test(r.supplier)); w.v.other_opex = 31000; }).get("overheads")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Fournisseur habituel absent ce mois-ci : Lam Partners Cpa (9000 HKD les mois précédents)"); expect(c.gap).toBe(-9000);
    expect(c.assertions).toContain("exhaustivite");
  });
  it("un fournisseur vu une seule fois puis absent : noté seulement", () => {
    const c = run((w) => { w.oh = w.oh.filter((r) => !/Lam/.test(r.supplier)); w.v.other_opex = 31000; w.carry!.overheads!["lam partners cpa"] = [9000, 1]; }).get("overheads")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("Présent le mois précédent, absent ce mois-ci : Lam Partners Cpa (9000 HKD)");
  });
  it("un montant qui change et un nouveau fournisseur important sont signalés", () => {
    const c = run((w) => { w.oh[2].amount = 12800; w.oh.push({ date: "2026-03-20", supplier: "Dragon Signage Co", ref: "OH-8", type: "Marketing", desc: "New shopfront signage design", amount: 6000, paidOn: "2026-03-27" }); w.v.other_opex = 45000; w.v.marketing = 16000; }).get("overheads")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("CoolTech Engineering passe de 7800 HKD à 12800 HKD"); expect(c.detail).toContain("Nouveau ce mois-ci : Dragon Signage Co (6000 HKD)");
  });
  it("sans grand livre : listé non couvert", () => {
    const r = run((w) => { w.oh = []; });
    expect(r.get("overheads")).toBeUndefined(); expect(r.notCovered.map((n) => n.missing)).toContain("un grand livre des frais généraux en tableau (une ligne par facture)");
  });
});

describe("cycle charges — immobilisations", () => {
  it("un équipement tenu hors charges et payé en banque", () => {
    const c = run((w) => { w.assets = [OVEN]; w.moves.push(["2026-03-12", -85000, "FPS TO ASIA KITCHEN EQUIPMENT LTD INV AKE-2291", "current"]); }).get("capex")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("1 immobilisation du mois, 85000 HKD (Combi oven 10-tray, Asia Kitchen Equipment Ltd), tenue hors des charges du mois");
    expect(c.detail).toContain("payée en banque"); expect(c.detail).toContain("aucune dépense durable repérée dans les charges"); expect(c.assertions).toEqual(["classement"]);
  });
  it("un équipement non retrouvé en banque : noté", () => {
    const c = run((w) => { w.assets = [OVEN]; }).get("capex")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("1 immobilisation non retrouvée en banque ce mois-ci");
  });
  it("un four rangé en entretien dans les charges du mois", () => {
    const c = run((w) => { w.oh.push({ date: "2026-03-12", supplier: "Asia Kitchen Equipment Ltd", ref: "AKE-2291", type: "Repairs & maintenance", desc: "Combi oven 10-tray", amount: 85000, paidOn: "2026-03-12" }); w.v.other_opex = 125000; }).get("capex")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Dépense durable passée en charges du mois : Asia Kitchen Equipment Ltd, Combi oven 10-tray (85000 HKD)"); expect(c.gap).toBe(85000);
  });
  it("un équipement immobilisé et aussi passé en charges", () => {
    const c = run((w) => { w.assets = [OVEN]; w.oh.push({ date: "2026-03-12", supplier: "Asia Kitchen Equipment Ltd", ref: "AKE-2291", type: "Other", desc: "Invoice AKE-2291", amount: 85000, paidOn: "2026-03-12" }); }).get("capex")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Immobilisation aussi passée en charges au grand livre : Asia Kitchen Equipment Ltd (85000 HKD)");
  });
  it("l'entretien courant et les abonnements ne sont pas des immobilisations ; sans rien à dire, pas de contrôle", () => {
    expect(run((w) => { w.oh[2].amount = 30000; w.oh[2].desc = "Kitchen equipment maintenance contract"; w.v.other_opex = 62200; }).get("capex")).toBeUndefined();
  });
});

describe("cycle charges — prélèvements fixes", () => {
  it("l'échéance d'emprunt manque", () => {
    const c = run((w) => drop(w, /LOAN/)).get("fixed_debits")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Prélèvement habituel absent ce mois-ci : Loan Repayment Tl Renovation (42000 HKD les mois précédents)"); expect(c.gap).toBe(-42000);
  });
  it("un prélèvement vu une seule fois puis absent : noté", () => {
    const c = run((w) => { drop(w, /ZURICH/); w.carry!.fixedDebits!["direct debit zurich insurance"] = [3000, 1]; }).get("fixed_debits")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("Présent le mois précédent, absent ce mois-ci : Direct Debit Zurich Insurance (3000 HKD)");
  });
  it("une échéance qui change et un nouveau prélèvement important", () => {
    const c = run((w) => { w.moves.find((m) => m[2] === LOAN)![1] = -46000; w.moves.push(["2026-03-15", -7500, "STANDING ORDER KITCHEN LEASING CO", "current"]); }).get("fixed_debits")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("passe de 42000 HKD à 46000 HKD"); expect(c.detail).toContain("Nouveau ce mois-ci : STANDING ORDER KITCHEN LEASING CO (7500 HKD)");
  });
  it("sans mois précédent : les prélèvements sont listés, rien n'est comparé", () => {
    const r = run((w) => { w.carry = null; });
    expect(r.get("fixed_debits")!.detail).not.toContain("mois précédent"); expect(r.carry.fixedDebits!["loan repayment tl renovation"]).toEqual([42000, 1]);
  });
  it("la clé d'un prélèvement ignore les numéros et les mois", () => {
    expect(debitKey("LOAN REPAYMENT TL-0098231 RENOVATION LOAN")).toBe("loan repayment tl renovation");
    expect(debitKey("PRLV SEPA AXA ASSURANCES MARS 2026")).toBe(debitKey("PRLV SEPA AXA ASSURANCES AVRIL 2026"));
  });
});

describe("cycle charges — pièces manquantes : rien ne bloque", () => {
  it("sans relevé bancaire : avis et grand livre testés, la banque listée non couverte", () => {
    const r = run((w) => { w.moves = []; });
    expect(r.controls.map((c) => [c.id, c.status])).toEqual([["rent_notice", "ok"], ["overheads", "ok"]]);
    expect(r.notCovered.map((n) => n.test)).toEqual(["Loyer payé retrouvé en banque", "Factures d'énergie retrouvées en banque", "Prélèvements fixes suivis d'un mois sur l'autre (emprunt, assurances, abonnements)"]);
    expect(r.carry.rentBalance).toBeUndefined();
  });
  it("sans rien du tout : aucun contrôle, rien de listé", () => {
    const r = chargesAudit({ v: { ca: 500000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, carry: null, money });
    expect(r.controls).toEqual([]); expect(r.notCovered).toEqual([]);
  });
  it("un report qui ne vient pas du mois précédent est ignoré", () => {
    const r = run((w) => { w.carry!.period = "2026-01-01"; });
    expect(r.get("energy_bills")!.detail).toContain("sans doute les factures du mois précédent"); expect(r.get("overheads")!.detail).not.toContain("mêmes fournisseurs");
  });
  it("un loyer en euros payé par prélèvement, un journal français : même programme", () => {
    const t = ["Frais généraux mars 2026", "Date;Fournisseur;N° facture;Nature;Libellé;Montant HT;Date de paiement", "02/03/2026;Agence Lumière;F-101;Publicité;Campagne locale;1 200,00;10/03/2026",
      "05/03/2026;Propreté Service;F-102;Nettoyage;Entretien des locaux;850,00;12/03/2026", "09/03/2026;Cabinet Martin;F-103;Honoraires;Comptabilité;600,00;20/03/2026", ";;;TOTAL;;2 650,00;"].join("\n");
    const facts = pieceFacts("purchases", t)!;
    const r = chargesAudit({ v: { ca: 80000, rent: 6000, energy: 1900, marketing: 1200, other_opex: 1450 }, period: PERIOD, pieces: [{ file: "frais.csv", facts }], hasBank: true, carry: { period: "2026-02-01", energyDue: 2100 }, money: (x) => `${Math.round(x)} €`, t: thresholdsOf(80000),
      moves: [["2026-03-05", -6000, "PRLV SEPA SCI DU PORT LOYER MARS", "c"], ["2026-03-12", -2100, "PRLV EDF ENTREPRISES", "c"], ["2026-03-06", -480, "PRLV SEPA AXA ASSURANCES MARS 2026", "c"]], establishment: { rent: 6000 } });
    expect(r.controls.map((c) => [c.id, c.status])).toEqual([["rent_notice", "ok"], ["energy_bills", "ok"], ["overheads", "ok"], ["fixed_debits", "ok"]]);
    expect(r.controls[1].detail).toContain("factures du mois précédent payées en banque (2100 €)");
  });
});

describe("repères du loyer et lecteur des immobilisations", () => {
  it("repères demandés pour un avis de loyer ou un document de nature inconnue", () => {
    expect(chargesAuxLines("rent").map((l) => l.id)).toEqual(["_rent_base", "_rent_charges", "_rent_taxes", "_rent_variable"]);
    expect(chargesAuxLines(null)).toHaveLength(4); expect(chargesAuxLines("pos")).toEqual([]); expect(chargesAuxLines("utilities")).toEqual([]);
  });
  it("retirés des pièces ; gardés seulement pour un avis de loyer, convertis dans la devise du dossier", () => {
    const ex = (file: string, kind: FileExtract["kind"], values: Record<string, number>, currency = "HKD"): FileExtract => ({ file, type: "other", kind, currency, values, sources: Object.fromEntries(Object.keys(values).map((k) => [k, "p. 1"])) });
    const { docs, rentParts } = splitChargesAux([ex("avis.pdf", "rent", { rent: 232000, _rent_base: 195000, _rent_charges: 25000, _rent_taxes: 12000 }), ex("z.pdf", "pos", { ca: 1000, _rent_base: 999 }), ex("bail-usd.pdf", "rent", { _rent_base: 100 }, "USD")], { HKD: 1, USD: 7.8 });
    expect(docs.map((d) => Object.keys(d.values))).toEqual([["rent"], ["ca"], []]); expect(docs[0].sources).toEqual({ rent: "p. 1" });
    expect(rentParts).toEqual({ base: 195000, charges: 25000, taxes: 12000, variable: undefined, file: "avis.pdf" });
    expect(splitChargesAux([ex("a.pdf", "purchases", { food_cost: 1 })], {}).rentParts).toBeNull();
  });
  it("la feuille des immobilisations est lue à part, pas comme des charges ; la description des factures est gardée", () => {
    const f = pieceFacts("purchases", text(world((w) => { w.assets = [OVEN]; })))!;
    expect(f.ledgers).toHaveLength(1); expect(f.ledgers![0].rows[2]).toMatchObject({ supplier: "CoolTech Engineering", cat: "Repairs & maintenance", desc: "Kitchen & A/C maintenance MAR26" });
    expect(f.assets).toEqual([{ date: "2026-03-12", supplier: "Asia Kitchen Equipment Ltd", ref: "AKE-2291", label: "Combi oven 10-tray (kitchen equipment, fixed asset)", amount: 85000, paidOn: "2026-03-12" }]);
  });
  it("un tableau d'immobilisations en français", () => {
    const t = "# Feuille: Achats\nDate;Fournisseur;N° facture;Famille;Montant HT\n02/03/2026;Boucherie Dupont;B-1;Viande;900,00\n03/03/2026;Cave du Port;C-1;Vins;700,00\n\n# Feuille: Immobilisations\nImmobilisations du mois\nDate;Fournisseur;N° facture;Désignation;Montant HT;Date de paiement\n12/03/2026;Froid Pro;FP-88;Chambre froide;12 500,00;15/03/2026";
    const f = pieceFacts("purchases", t)!;
    expect(f.ledgers).toHaveLength(1); expect(f.assets).toEqual([{ date: "2026-03-12", supplier: "Froid Pro", ref: "FP-88", label: "Chambre froide", amount: 12500, paidOn: "2026-03-15" }]);
  });
});
