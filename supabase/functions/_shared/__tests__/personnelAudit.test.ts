import { describe, expect, it } from "vitest";
import { pieceFacts } from "../pieceFacts.ts";
import { personnelAudit, type PersonnelAuditInput } from "../personnelAudit.ts";
import { thresholdsOf, type AuditCarry } from "../auditPlan.ts";
import type { BankMove } from "../parsers.ts";

// Un mois de paie fabriqué de bout en bout (registre, extras, récapitulatif, banque, report du mois précédent).
// Tout concorde au départ ; chaque test abîme UNE chose et vérifie que le bon contrôle la voit.
const PERIOD = "2026-03-01";
const money = (x: number) => `${Math.round(x)} HKD`;
const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

type Emp = { id: string; name?: string; role: string; basic: number; ot: number; gross: number; ee: number; net: number; er: number; hours: number };
type Casual = { date: string; hours: number; rate: number; amount: number };
type World = { staff: Emp[]; casual: Casual[]; summary: [string, number][]; moves: BankMove[]; totals?: Partial<Record<"gross" | "ee" | "net" | "er", number>>; carry: AuditCarry | null; v: Record<string, number | undefined> };
const emp = (id: string, role: string, basic: number, ot: number, ee: number, er: number, hours = 208): Emp => ({ id, role, basic, ot, gross: basic + ot, ee, net: basic + ot - ee, er, hours });
function world(tweak?: (w: World) => void): World {
  const staff: Emp[] = [
    emp("E01", "Head chef", 40000, 0, 1500, 1500), emp("E02", "Restaurant manager", 30000, 1000, 1500, 1500),   // au plafond
    emp("E03", "Sous-chef", 20000, 500, 1025, 1025), emp("E04", "Waiter", 18000, 0, 900, 900), emp("E05", "Bartender", 16000, 400, 820, 820),
    emp("E06", "Dishwasher (part-time)", 6000, 0, 0, 300, 96),                                                   // sous le seuil : rien côté salarié
  ];
  const casual: Casual[] = [["2026-03-07", 50, 60, 3000], ["2026-03-14", 50, 64, 3200], ["2026-03-21", 40, 70, 2800], ["2026-03-28", 50, 60, 3000]].map(([date, hours, rate, amount]) => ({ date, hours, rate, amount } as Casual));
  const gross = sum(staff.map((e) => e.gross)), net = sum(staff.map((e) => e.net)), er = sum(staff.map((e) => e.er));
  const summary: [string, number][] = [["Basic salaries", sum(staff.map((e) => e.basic))], ["Overtime", sum(staff.map((e) => e.ot))], ["Casual labour", 12000], ["Employer MPF", er], ["Staff benefits (medical)", 2000]];
  summary.push(["TOTAL STAFF COST", sum(summary.map((x) => x[1]))], ["Headcount", 6]);
  const moves: BankMove[] = [
    ["2026-03-05", 52000, "CARD SETTLEMENT GLOBALPAY", "current"], ["2026-03-06", -15000, "FPS TO HARBOUR PRIME MEATS LTD", "current"],
    ["2026-03-10", -11500, "MPF CONTRIBUTION - PEAK TRUSTEES LTD FEB26", "current"],
    ...casual.map((c): BankMove => [c.date, -c.amount, "FPS CASUAL STAFF WAGES (BATCH)", "current"]),
    ["2026-03-27", -net, "AUTOPAY OUT PAYROLL - SALARIES (6 PAYEES) MAR26", "current"], ["2026-03-28", -2000, "AUTOPAY HARBOUR HEALTH - STAFF MEDICAL PLAN", "current"],
  ];
  const w: World = { staff, casual, summary, moves, carry: { period: "2026-02-01", netPayDue: 0, contribDue: 11500, staffIds: staff.map((e) => e.id.toLowerCase()), staffGross: gross - 900 }, v: { ca: 1000000, payroll: 151945 } };
  tweak?.(w);
  return w;
}
function text(w: World): string {
  const named = w.staff.some((e) => e.name), T = (k: "basic" | "ot" | "gross" | "ee" | "net" | "er" | "hours") => (k !== "basic" && k !== "ot" && k !== "hours" ? w.totals?.[k] : undefined) ?? sum(w.staff.map((e) => e[k]));
  const reg = ["Le Pavillon — Payroll register, March 2026", `Staff ID,${named ? "Name," : ""}Position,Team,Basic salary,Overtime,Gross pay,Employee MPF (5%),Net pay,Employer MPF (5%),Hours worked`,
    ...w.staff.map((e) => `${e.id},${named ? `${e.name ?? ""},` : ""}${e.role},FOH,${e.basic},${e.ot},${e.gross},${e.ee},${e.net},${e.er},${e.hours}`),
    `TOTAL,${named ? "," : ""},,${T("basic")},${T("ot")},${T("gross")},${T("ee")},${T("net")},${T("er")},${T("hours")}`, "Salaries paid by autopay on 27 March. MPF remitted by the 10th of the following month."];
  const cas = ["Pay date,Hours,Rate (HKD/h),Amount", ...w.casual.map((c) => `${c.date},${c.hours},${c.rate},${c.amount}`)];
  const sm = ["Component,HKD", ...w.summary.map(([l, a]) => `${l},${a}`)];
  return [`# Feuille: Payroll register\n${reg.join("\n")}`, ...(w.casual.length ? [`# Feuille: Casual labour\n${cas.join("\n")}`] : []), ...(w.summary.length ? [`# Feuille: Staff cost summary\n${sm.join("\n")}`] : [])].join("\n\n");
}
function run(tweak?: (w: World) => void, over?: Partial<PersonnelAuditInput>) {
  const w = world(tweak), facts = pieceFacts("payroll", text(w));
  const r = personnelAudit({ v: w.v, period: PERIOD, pieces: facts ? [{ file: "09_Payroll.xlsx", facts }] : [], moves: w.moves, hasBank: w.moves.length > 0, carry: w.carry, money, t: thresholdsOf(w.v.ca), ...over });
  const get = (id: string) => r.controls.find((c) => c.id === id);
  return { ...r, get, w };
}
const NET = 126155, ER = 6045, EE = 5745;

describe("cycle personnel — mois sain", () => {
  const r = run();
  it("les trois tests passent, rien n'est laissé non couvert", () => {
    expect(r.controls.map((c) => [c.id, c.status])).toEqual([["pay_register", "ok"], ["pay_bank", "ok"], ["pay_total", "ok"]]);
    expect(r.notCovered).toEqual([]);
    expect(r.controls.every((c) => c.cycle === "personnel")).toBe(true);
  });
  it("le registre : additions, totaux, taux lu dans l'en-tête, plafond et exonération admis", () => {
    const d = r.get("pay_register")!.detail;
    expect(d).toContain("6 salariés"); expect(d).toContain("base + heures supplémentaires = brut"); expect(d).toContain("brut − cotisations = net");
    expect(d).toContain("les lignes redonnent le total"); expect(d).toContain("cotisations salariales à 5 % (1 au plafond de 1500 HKD)");
  });
  it("la banque : salaires du mois, cotisations du mois précédent, extras", () => {
    const d = r.get("pay_bank")!.detail;
    expect(d).toContain(`Salaires nets ${NET} HKD payés en banque dans le mois`); expect(d).toContain("extras 12000 HKD retrouvés en banque (4 paiements)");
    expect(d).toContain(`cotisations du mois précédent versées (11500 HKD) ; celles du mois (${EE + ER} HKD) restent à verser`);
  });
  it("le coût : récapitulatif, registre et valeur retenue se tiennent ; même effectif", () => {
    const d = r.get("pay_total")!.detail;
    expect(d).toContain("récapitulatif 151945 HKD, ses composantes s'additionnent"); expect(d).toContain("il reprend le registre");
    expect(d).toContain("le coût retenu (151945 HKD) est celui du récapitulatif"); expect(d).toContain("même effectif que le mois précédent");
  });
  it("le report pour le mois suivant", () => {
    expect(r.carry).toMatchObject({ netPayDue: 0, contribDue: EE + ER, staffGross: 131900 });
    expect(r.carry.staffIds).toHaveLength(6);
  });
});

describe("cycle personnel — registre abîmé", () => {
  it("un brut qui n'est pas base + heures supplémentaires", () => {
    const c = run((w) => { w.staff[3].gross += 2500; w.staff[3].net += 2500; }).get("pay_register")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Base + heures supplémentaires ne donne pas le brut pour E04"); expect(c.gap).toBe(2500);
  });
  it("un net qui n'est pas brut − cotisations", () => {
    const c = run((w) => { w.staff[4].net -= 1200; }).get("pay_register")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Brut − cotisations ne donne pas le net pour E05");
  });
  it("une ligne de total qui ne reprend pas les salariés", () => {
    const c = run((w) => { w.totals = { net: NET + 9000 }; }).get("pay_register")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("La ligne de total ne reprend pas la somme des salariés pour le net"); expect(c.gap).toBe(9000);
  });
  it("une cotisation hors du taux, ni au plafond ni à zéro", () => {
    const c = run((w) => { w.staff[3].ee = 500; w.staff[3].net = w.staff[3].gross - 500; }).get("pay_register")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Cotisations salariales hors du taux de 5 % pour E04 Waiter (2,8 %)");
    expect(c.detail).toContain("cotisations patronales à 5 %");
  });
  it("un seul salarié sous le taux, au montant le plus haut : plafond plausible, noté sans écart", () => {
    const c = run((w) => { w.staff[1] = emp("E02", "Restaurant manager", 24000, 1000, 1250, 1250); }).get("pay_register")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("E01 Head chef cotise à 3,8 % (cotisations salariales, 1500 HKD) : plafond de cotisation à confirmer");
  });
  it("un salarié en double", () => {
    const c = run((w) => { w.staff.push({ ...w.staff[2] }); }).get("pay_register")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Salarié en double au registre : E03");
  });
  it("un net négatif", () => {
    const c = run((w) => { w.staff[5].ee = 7000; w.staff[5].net = -1000; }).get("pay_register")!;
    expect(c.detail).toContain("Net négatif pour E06");
  });
});

describe("cycle personnel — banque", () => {
  it("aucun virement de salaires retrouvé : le test ne conclut pas, sans écart du net total ni dette supposée (C32)", () => {
    const r = run((w) => { w.moves = w.moves.filter((m) => !/PAYROLL/.test(m[2])); });
    const c = r.get("pay_bank")!;
    expect(c.detail).toContain(`Aucun virement de salaires retrouvé en banque, ni par son libellé ni par son montant (${NET} HKD attendus)`);
    expect(c.gap).toBeUndefined();
    expect(r.carry.netPayDue).toBeUndefined();
    expect(r.notCovered).toContainEqual({ cycle: "personnel", test: "Salaires nets payés en banque", missing: "le relevé du compte qui paie les salaires (ou l'avis de virement de la paie)" });
  });
  it("un virement de salaires plus petit que le registre reste un écart", () => {
    const r = run((w) => { const i = w.moves.findIndex((m) => /PAYROLL/.test(m[2]) && !/MPF|CONTRIB/i.test(m[2])); w.moves[i] = [w.moves[i][0], w.moves[i][1] + 10000, w.moves[i][2], w.moves[i][3]]; });
    const c = r.get("pay_bank")!;
    expect(c.status).toBe("ecart"); expect(c.gap).toBe(-10000);
  });
  it("des salaires payés au-delà du registre", () => {
    const c = run((w) => { w.moves.push(["2026-03-27", -5000, "AUTOPAY OUT PAYROLL - SALARIES (1 PAYEE) MAR26", "current"]); }).get("pay_bank")!;
    expect(c.status).toBe("ecart"); expect(c.gap).toBe(5000); expect(c.action).toContain("au-delà du registre");
  });
  it("un écart de quelques unités reste un accord, dit comme tel", () => {
    const c = run((w) => { const m = w.moves.find((x) => /PAYROLL/.test(x[2]))!; m[1] -= 120; }).get("pay_bank")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("à 120 HKD près");
  });
  it("la banque paie les salaires du mois précédent : ceux du mois sont reportés", () => {
    const r = run((w) => { w.carry!.netPayDue = 124300; w.moves.find((x) => /PAYROLL/.test(x[2]))![1] = -124300; });
    expect(r.get("pay_bank")!.status).toBe("ok"); expect(r.get("pay_bank")!.detail).toContain("La banque paie ce mois-ci les salaires du mois précédent (124300 HKD)");
    expect(r.carry.netPayDue).toBe(NET);
  });
  it("des libellés muets : un virement par salarié, au montant exact de son net", () => {
    const r = run((w) => { w.moves = [...w.moves.filter((m) => !/PAYROLL/.test(m[2])), ...w.staff.map((e): BankMove => ["2026-03-27", -e.net, "FPS OUT 0098231", "current"])]; });
    expect(r.get("pay_bank")!.status).toBe("ok"); expect(r.get("pay_bank")!.detail).toContain("(6 virements)");
  });
  it("les cotisations du mois précédent ne sont pas versées", () => {
    const r = run((w) => { w.moves = w.moves.filter((m) => !/MPF/.test(m[2])); });
    const c = r.get("pay_bank")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Cotisations du mois précédent non versées (11500 HKD attendus)"); expect(c.gap).toBe(-11500);
    expect(r.carry.contribDue).toBe(11500 + EE + ER);
  });
  it("les cotisations versées ne sont pas celles dues", () => {
    const c = run((w) => { w.moves.find((m) => /MPF/.test(m[2]))![1] = -8000; }).get("pay_bank")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Cotisations versées 8000 HKD pour 11500 HKD dus"); expect(c.gap).toBe(-3500);
  });
  it("des cotisations proches de celles du mois ne passent pas pour celles du mois", () => {
    // 11 500 dus au titre de février, 11 790 au titre de mars : la banque verse bien février.
    const r = run();
    expect(r.carry.contribDue).toBe(EE + ER);
  });
  it("un extra payé hors banque", () => {
    const c = run((w) => { w.moves = w.moves.filter((m) => !(m[0] === "2026-03-21" && /CASUAL/.test(m[2]))); }).get("pay_bank")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Extras : 12000 HKD au registre, 9200 HKD en banque"); expect(c.gap).toBe(-2800);
  });
  it("des extras sans libellé parlant : retrouvés au montant près de la date", () => {
    const c = run((w) => { for (const m of w.moves) if (/CASUAL/.test(m[2])) m[2] = "FPS OUT BATCH 7781"; }).get("pay_bank")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("extras 12000 HKD retrouvés en banque");
  });
  it("un virement de salaire à une personne absente du registre", () => {
    const names = ["Chan Tai Man", "Wong Siu Ling", "Lee Ka Ho", "Marie Dubois", "Ravi Kumar", "Ng Mei Yee"];
    const c = run((w) => { w.staff.forEach((e, i) => { e.name = names[i]; });
      w.moves = [...w.moves.filter((m) => !/PAYROLL/.test(m[2])), ...w.staff.map((e): BankMove => ["2026-03-27", -e.net, `SALARY MAR26 ${e.name!.toUpperCase()}`, "current"]), ["2026-03-27", -8000, "SALARY MAR26 JOHN PEREZ", "current"]]; }).get("pay_bank")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Virements de salaire à des personnes absentes du registre : 8000 HKD le 27 mars"); expect(c.gap).toBe(8000);
  });
});

describe("cycle personnel — coût retenu", () => {
  it("la valeur retenue n'est pas celle du récapitulatif", () => {
    const c = run((w) => { w.v.payroll = 139945; }).get("pay_total")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Coût du personnel retenu 139945 HKD, récapitulatif de paie 151945 HKD"); expect(c.gap).toBe(-12000);
    expect(c.assertions).toContain("exhaustivite");
  });
  it("un récapitulatif dont les composantes ne s'additionnent pas", () => {
    const c = run((w) => { w.summary[5][1] = 155000; w.v.payroll = 155000; }).get("pay_total")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Le récapitulatif affiche 155000 HKD pour 151945 HKD de composantes");
  });
  it("un récapitulatif qui ne reprend pas le registre", () => {
    const c = run((w) => { w.summary[1][1] = 900; w.summary[4][1] = 3000; }).get("pay_total")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("les heures supplémentaires (900 HKD au récapitulatif, 1900 HKD au registre)");
  });
  it("sans récapitulatif : un coût retenu sous le registre est un écart", () => {
    const c = run((w) => { w.summary = []; w.v.payroll = 131900; }).get("pay_total")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("est inférieur à ce que donne le registre"); expect(c.gap).toBe(131900 - (131900 + ER + 12000));
  });
  it("sans récapitulatif : un coût retenu un peu au-dessus est admis, la part hors registre est dite", () => {
    const c = run((w) => { w.summary = []; }).get("pay_total")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("dont 2000 HKD hors registre");
  });
  it("entrées et sorties depuis le mois précédent", () => {
    const c = run((w) => { w.carry!.staffIds = ["e01", "e02", "e03", "e04", "e05", "e09"]; }).get("pay_total")!;
    expect(c.detail).toContain("1 entrée, 1 sortie depuis le mois précédent");
  });
  it("à effectif constant, un brut qui bouge fort est signalé sans devenir un écart", () => {
    const c = run((w) => { w.carry!.staffGross = 118000; }).get("pay_total")!;
    expect(c.status).toBe("ok"); expect(c.detail).toContain("À effectif constant, le brut monte de 11,8 %");
  });
});

describe("cycle personnel — pièces manquantes : rien ne bloque", () => {
  it("sans relevé bancaire : le registre et le coût sont testés, la banque est listée non couverte", () => {
    const r = run((w) => { w.moves = []; });
    expect(r.controls.map((c) => c.id)).toEqual(["pay_register", "pay_total"]);
    expect(r.notCovered).toEqual([{ cycle: "personnel", test: "Salaires nets, cotisations et extras retrouvés en banque", missing: "les relevés bancaires du mois" }]);
    expect(r.carry.netPayDue).toBeUndefined(); expect(r.carry.contribDue).toBe(EE + ER);
  });
  it("sans registre : aucun contrôle, le test est listé avec la pièce à demander", () => {
    const r = personnelAudit({ v: { ca: 1000000, payroll: 150000 }, period: PERIOD, pieces: [], moves: world().moves, hasBank: true, carry: null, money, t: thresholdsOf(1000000) });
    expect(r.controls).toEqual([]); expect(r.notCovered).toHaveLength(1); expect(r.notCovered[0].missing).toContain("registre de paie");
  });
  it("sans paie du tout : rien n'est listé", () => {
    const r = personnelAudit({ v: { ca: 1000000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, carry: null, money });
    expect(r.controls).toEqual([]); expect(r.notCovered).toEqual([]);
  });
  it("sans mois précédent : les cotisations versées sont notées, sans écart", () => {
    const r = run((w) => { w.carry = null; });
    expect(r.get("pay_bank")!.status).toBe("ok"); expect(r.get("pay_bank")!.detail).toContain("11500 HKD de cotisations versés ce mois-ci, sans doute celles du mois précédent");
    expect(r.get("pay_total")!.detail).not.toContain("mois précédent");
  });
  it("un report qui ne vient pas du mois précédent est ignoré", () => {
    const r = run((w) => { w.carry!.period = "2026-01-01"; });
    expect(r.get("pay_bank")!.detail).toContain("sans doute celles du mois précédent");
  });
  it("un registre sans colonnes de base ni de cotisations : seuls les tests possibles tournent", () => {
    const t = "Employee,Position,Gross pay,Net pay\nAlice,Chef,30000,28500\nBob,Waiter,18000,17100\nTOTAL,,48000,45600";
    const facts = pieceFacts("payroll", t)!;
    const r = personnelAudit({ v: { ca: 500000, payroll: 50000 }, period: PERIOD, pieces: [{ file: "paie.csv", facts }], moves: [["2026-03-28", -45600, "SALARIES MARCH", "c"]], hasBank: true, carry: null, money, t: thresholdsOf(500000) });
    expect(r.controls.map((c) => [c.id, c.status])).toEqual([["pay_register", "ok"], ["pay_bank", "ok"], ["pay_total", "ok"]]);
  });
});

describe("lecteur du registre de paie", () => {
  it("lit le registre, les extras et le récapitulatif d'un classeur", () => {
    const p = pieceFacts("payroll", text(world()))!.payroll!;
    expect(p.staff).toHaveLength(6); expect(p.staff[0]).toMatchObject({ id: "E01", role: "Head chef", basic: 40000, gross: 40000, ee: 1500, net: 38500, er: 1500 });
    expect(p.totals).toMatchObject({ gross: 131900, net: NET, ee: EE, er: ER }); expect(p.rates).toEqual({ ee: 0.05, er: 0.05 });
    expect(p.casual).toHaveLength(4); expect(p.summary!.find((x) => /TOTAL/.test(x.label))!.amount).toBe(151945);
  });
  it("lit un journal de paie français en points-virgules, et l'audit suit sans règle de pays", () => {
    const t = ["Journal de paie;mars 2026", "Matricule;Nom;Poste;Salaire de base;Heures sup;Salaire brut;Cotisations salariales;Net à payer;Cotisations patronales;Heures",
      "001;Durand Paul;Chef de cuisine;3 200,00;150,00;3 350,00;737,00;2 613,00;1 407,00;169", "002;Martin Léa;Serveuse;1 900,00;0,00;1 900,00;418,00;1 482,00;798,00;151,67",
      "003;Petit Hugo;Commis;1 800,00;100,00;1 900,00;418,00;1 482,00;798,00;151,67", "Total;;;6 900,00;250,00;7 150,00;1 573,00;5 577,00;3 003,00;472,34"].join("\n");
    const facts = pieceFacts("payroll", t)!;
    expect(facts.payroll!.staff).toHaveLength(3); expect(facts.payroll!.totals).toMatchObject({ gross: 7150, net: 5577, er: 3003 });
    const r = personnelAudit({ v: { ca: 60000, payroll: 10153 }, period: PERIOD, pieces: [{ file: "journal.csv", facts }], hasBank: true, carry: { period: "2026-02-01", contribDue: 4490 }, money: (x) => `${Math.round(x)} €`, t: thresholdsOf(60000),
      moves: [["2026-03-31", -5577, "VIR SALAIRES MARS 2026", "c"], ["2026-03-15", -4490, "PRLV URSSAF", "c"]] });
    expect(r.controls.map((c) => [c.id, c.status])).toEqual([["pay_register", "ok"], ["pay_bank", "ok"], ["pay_total", "ok"]]);
    expect(r.controls[0].detail).toContain("cotisations salariales à 22 %"); expect(r.controls[0].detail).toContain("cotisations patronales à 42 %");
    expect(r.controls[1].detail).toContain("cotisations du mois précédent versées (4490 €)");
  });
});

describe("cycle personnel — une erreur vue sous plusieurs angles", () => {
  it("un net gonflé sur une ligne : la ligne et le total décrochent, le montant n'est compté qu'une fois", () => {
    const c = run((w) => { w.staff[0].net += 12000; w.totals = { net: NET }; }).get("pay_register")!;
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Brut − cotisations ne donne pas le net pour E01"); expect(c.detail).toContain("La ligne de total ne reprend pas la somme des salariés pour le net");
    expect(c.gap).toBe(-12000); expect(c.gap_parts).toBeUndefined();
  });
  it("deux erreurs de montants différents s'additionnent", () => {
    const c = run((w) => { w.staff[0].net += 12000; w.staff[3].net -= 700; }).get("pay_register")!;
    expect(c.gap).toBe(-11300);
  });
});
