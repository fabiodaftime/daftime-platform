import { describe, expect, it } from "vitest";
import { pieceFacts, type PieceFacts } from "../pieceFacts.ts";
import { salesAudit, salesAuxLines, splitSalesAux, type AuditCarry, type SalesAuditInput } from "../salesAudit.ts";
import { thresholdsOf } from "../auditPlan.ts";
import type { BankMove } from "../parsers.ts";
import type { FileExtract } from "../reconcile.ts";

// Un mois de restaurant fabriqué de bout en bout (caisse par jour, terminal, plateformes, banque), fermé le lundi.
// Tout concorde au départ ; chaque test abîme UNE chose et vérifie que le bon contrôle la voit, et lui seul.
const YM = "2026-03", PERIOD = `${YM}-01`;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (date: string, n: number) => iso(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000));
const r2 = (x: number) => Math.round(x * 100) / 100;
const money = (x: number) => `${Math.round(x)} HKD`;

type Day = { date: string; gross: number; disc: number; comps: number; net: number; food: number; bev: number; dinein: number; away: number; fp: number; keeta: number; service: number; total: number; cards: number; octopus: number; cash: number };
function month(): Day[] {
  const out: Day[] = [];
  for (let i = 1; i <= 31; i++) {
    const date = `${YM}-${String(i).padStart(2, "0")}`;
    if (new Date(`${date}T00:00:00Z`).getUTCDay() === 1) continue; // fermé le lundi
    const gross = 10000 + i * 100, disc = 200, comps = 100, net = gross - disc - comps, fp = 500, keeta = 300, away = 400, dinein = net - fp - keeta - away;
    const service = r2(dinein * 0.1), total = r2(net + service), cash = 1000, octopus = 600, cards = r2(total - fp - keeta - cash - octopus);
    out.push({ date, gross, disc, comps, net, food: r2(net * 0.7), bev: r2(net * 0.3), dinein, away, fp, keeta, service, total, cards, octopus, cash });
  }
  return out;
}
const csv = (rows: (string | number)[][]) => rows.map((r) => r.join(",")).join("\n");
const dailyCsv = (days: Day[]) => csv([
  ["Date", "Day", "Gross Sales", "Discounts", "Comps & Voids", "Net Sales", "Food Net Sales", "Beverage Net Sales", "Service Charge", "Total Revenue", "Dine-in Net Sales", "Takeaway", "Delivery Foodpanda", "Delivery Keeta", "Paid Cards", "Paid Octopus", "Paid Cash"],
  ...days.map((d) => [d.date, "x", d.gross, d.disc, d.comps, d.net, d.food, d.bev, d.service, d.total, d.dinein, d.away, d.fp, d.keeta, d.cards, d.octopus, d.cash]),
]);
type Psp = { date: string; scheme: string; gross: number; rate: number; fee: number; net: number; settle: string };
const pspRows = (days: Day[]): Psp[] => days.flatMap((d) => [["Visa/Mastercard", d.cards, 0.018] as const, ["Octopus", d.octopus, 0.015] as const]
  .map(([scheme, gross, rate]) => { const fee = r2(gross * rate); return { date: d.date, scheme, gross, rate, fee, net: r2(gross - fee), settle: plus(d.date, 2) }; }));
const pspCsv = (rows: Psp[]) => csv([["Transaction Date", "Scheme", "Gross Amount", "MDR Rate", "MDR Fee", "Net Settlement", "Settlement Date"],
  ...rows.map((r) => [r.date, r.scheme, r.gross, `${(r.rate * 100).toFixed(2)}%`, r.fee, r.net, r.settle]),
  ["TOTAL", "", r2(rows.reduce((a, r) => a + r.gross, 0)), "", r2(rows.reduce((a, r) => a + r.fee, 0)), r2(rows.reduce((a, r) => a + r.net, 0)), ""]]);
type Del = { date: string; platform: string; gross: number; rate: number; fee: number; net: number; payout: string };
const delRows = (days: Day[]): Del[] => days.flatMap((d) => [["Foodpanda", d.fp, 0.3] as const, ["Keeta", d.keeta, 0.25] as const]
  .map(([platform, gross, rate]) => { const fee = r2(gross * rate); return { date: d.date, platform, gross, rate, fee, net: r2(gross - fee), payout: plus(d.date, 7) }; }));
const delCsv = (rows: Del[]) => csv([["Order Date", "Platform", "Orders", "Gross Food Sales", "Commission Rate", "Commission & Fees", "Net Payout", "Payout Date"],
  ...rows.map((r) => [r.date, r.platform, 5, r.gross, `${r.rate * 100}%`, r.fee, r.net, r.payout])]);
const inMonth = (d: string) => d.slice(0, 7) === YM;
/** Banque : un versement du terminal par jour de règlement, un dépôt d'espèces par jour, un versement par plateforme. */
function bank(psp: Psp[], del: Del[], days: Day[]): BankMove[] {
  const m: BankMove[] = [];
  for (const r of psp) if (inMonth(r.settle)) m.push([r.settle, r.net, r.scheme === "Octopus" ? "MERCHANT SETTLEMENT EWALLET/OCTOPUS MID 80012345" : "MERCHANT SETTLEMENT CARDS MID 80012345", "current"]);
  for (const d of days) m.push([d.date, d.cash, "CASH DEPOSIT - BRANCH", "current"]);
  for (const r of del) if (inMonth(r.payout)) m.push([r.payout, r.net, `${r.platform.toUpperCase()} HK PAYOUT WEEK ENDING`, "current"]);
  m.push([`${YM}-05`, -250000, "AUTOPAY LANDLORD RENT MAR26", "current"], [`${YM}-10`, 50000, "TRANSFER FROM SAVINGS A/C", "current"]);
  return m;
}
type World = { days: Day[]; psp: Psp[]; del: Del[]; moves: BankMove[] };
function world(tweak?: (w: World) => void): World {
  const days = month(), psp = pspRows(days), del = delRows(days);
  const w = { days, psp, del, moves: bank(psp, del, days) };
  tweak?.(w);
  return w;
}
function run(w: World, over: Partial<SalesAuditInput> = {}) {
  const facts = (kind: "pos_detail" | "psp" | "delivery", text: string) => pieceFacts(kind, text) as PieceFacts;
  const full = month(), sf = (k: keyof Day) => r2(full.reduce((a, d) => a + (d[k] as number), 0));
  // Valeurs retenues du mois : celles du rapport mensuel de la caisse (le mois complet, sans les erreurs injectées).
  const v = { ca: sf("total"), gross_sales: sf("gross"), discounts: sf("disc"), comps: sf("comps"), service_charge: sf("service"), delivery_sales: r2(sf("fp") + sf("keeta")),
    payment_fees: r2(pspRows(full).reduce((a, r) => a + r.fee, 0)), delivery_fees: r2(delRows(full).reduce((a, r) => a + r.fee, 0)) };
  return salesAudit({ v, period: PERIOD, moves: w.moves, hasBank: true, money, t: thresholdsOf(v.ca), establishment: { service_charge_pct: 10 },
    pieces: [{ file: "02_daily.csv", facts: facts("pos_detail", dailyCsv(w.days)) }, { file: "06_psp.csv", facts: facts("psp", pspCsv(w.psp)) }, { file: "07_delivery.csv", facts: facts("delivery", delCsv(w.del)) }],
    ...over });
}
const status = (r: ReturnType<typeof run>) => Object.fromEntries(r.controls.map((c) => [c.id, c.status]));
const ctl = (r: ReturnType<typeof run>, id: string) => r.controls.find((c) => c.id === id)!;
const ALL_OK = { sales_daily: "ok", sales_tenders: "ok", sales_cards: "ok", sales_cash: "ok", sales_delivery: "ok", sales_reductions: "ok" };

describe("cycle ventes : tout concorde", () => {
  it("les six tests passent, rangés dans le cycle ventes, sans test non couvert", () => {
    const r = run(world());
    expect(status(r)).toEqual(ALL_OK);
    expect(r.notCovered).toEqual([]);
    expect(r.controls.every((c) => c.cycle === "ventes" && c.assertions?.length && c.gap == null && !c.action)).toBe(true);
    expect(ctl(r, "sales_daily").detail).toContain("26 jours de vente");
    expect(ctl(r, "sales_daily").detail).toContain("service charge 10 %");
  });
  it("laisse au mois suivant ce qui est encore en route vers la banque", () => {
    const w = world(), r = run(w);
    const transit = r2(w.psp.filter((x) => !inMonth(x.settle)).reduce((a, x) => a + x.net, 0));
    expect(transit).toBeGreaterThan(0);
    expect(r.carry.pspTransit).toBe(transit);
    expect(r.carry.deliveryTransit?.foodpanda).toBe(r2(w.del.filter((x) => x.platform === "Foodpanda" && !inMonth(x.payout)).reduce((a, x) => a + x.net, 0)));
    expect(r.carry.cashOnHand).toBe(0);
    expect(ctl(r, "sales_cards").detail).toContain("en transit à la fin du mois");
  });
  it("avec le report du mois précédent, la banque est recoupée au montant près", () => {
    const w = world();
    w.moves.push([`${YM}-02`, 20000, "MERCHANT SETTLEMENT CARDS MID 80012345", "current"], [`${YM}-03`, 700, "FOODPANDA HK PAYOUT WEEK ENDING", "current"]);
    const carry: AuditCarry = { period: "2026-02-01", pspTransit: 20000, deliveryTransit: { foodpanda: 700, keeta: 0 }, cashOnHand: 0 };
    const r = run(w, { carry });
    expect(status(r)).toEqual(ALL_OK);
    expect(ctl(r, "sales_cards").detail).toContain("+ 20000 HKD du mois précédent");
    // Le même mois sans ces versements : il manque exactement le report.
    const r2nd = run(world(), { carry });
    expect(ctl(r2nd, "sales_cards").status).toBe("ecart");
    expect(ctl(r2nd, "sales_cards").gap).toBe(-20000);
    expect(ctl(r2nd, "sales_delivery").detail).toContain("Foodpanda : versements en banque");
  });
  it("un report qui n'est pas celui du mois précédent est ignoré", () => {
    const r = run(world(), { carry: { period: "2025-12-01", pspTransit: 999999 } });
    expect(ctl(r, "sales_cards").status).toBe("ok");
  });
});

describe("cycle ventes : jeu avec erreurs volontaires", () => {
  it("une journée absente du détail : la somme des jours ne donne plus le CA", () => {
    const r = run(world((w) => { w.days.splice(10, 1); }));
    const c = ctl(r, "sales_daily");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("ne donne pas le CA retenu");
    expect(c.detail).toContain("Aucune vente le");
    expect(c.gap).toBeLessThan(0);
  });
  it("une journée en double", () => {
    const r = run(world((w) => { w.days.push({ ...w.days[3] }); }));
    expect(ctl(r, "sales_daily").detail).toContain("figure deux fois");
  });
  it("un jour où brut − remises − offerts ne donne pas le net", () => {
    const r = run(world((w) => { w.days[5].comps += 900; }));
    const c = ctl(r, "sales_daily");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Brut − remises − offerts ne donne pas le net le 7 mars (écart de 900 HKD)");
    expect(Math.abs(c.gap!)).toBe(900);
  });
  it("une famille d'articles non classée", () => {
    const r = run(world((w) => { w.days[2].bev -= 400; }));
    expect(ctl(r, "sales_daily").detail).toContain("Nourriture + boissons ne donne pas le net le 4 mars");
  });
  it("le service charge ne suit pas le taux de l'établissement", () => {
    const r = run(world(), { establishment: { service_charge_pct: 12 } });
    expect(ctl(r, "sales_daily").detail).toContain("pour 12 % prévus");
  });
  it("des ventes sans mode de paiement : le jour est nommé", () => {
    const r = run(world((w) => { w.days[7].cash -= 800; w.moves.find((m) => m[0] === w.days[7].date && /CASH/.test(m[2]))![1] -= 800; }));
    const c = ctl(r, "sales_tenders");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("mais pas le 10 mars (−800 HKD)");
    expect(c.action).toContain("Un mode de paiement manque");
    expect(c.gap).toBe(-800);
    expect(ctl(r, "sales_cash").status).toBe("ok");
  });
  it("des ventes sans mode de paiement sur toute une semaine : le mois ne tombe plus", () => {
    const r = run(world((w) => { for (const d of w.days.slice(0, 6)) d.cash -= 900; w.moves = bank(w.psp, w.del, w.days); }));
    const c = ctl(r, "sales_tenders");
    expect(c.detail).toContain("ne couvrent pas les ventes : −5400 HKD");
    expect(c.detail).toContain("surtout le 1 mars");
  });
  it("la caisse et le terminal ne comptent pas les mêmes paiements par carte", () => {
    const r = run(world((w) => { const p = w.psp.find((x) => x.date === w.days[4].date && x.scheme !== "Octopus")!; p.gross -= 3000; p.fee = r2(p.gross * p.rate); p.net = r2(p.gross - p.fee); w.moves = bank(w.psp, w.del, w.days); }));
    const c = ctl(r, "sales_cards");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("La caisse compte");
    expect(c.detail).toContain("surtout le 6 mars");
    expect(c.gap).toBe(3000);
  });
  it("un versement du terminal manque en banque", () => {
    const r = run(world((w) => { const i = w.moves.findIndex((m) => /SETTLEMENT CARDS/.test(m[2]) && m[0] === `${YM}-12`); w.moves.splice(i, 1); }));
    const c = ctl(r, "sales_cards");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Versements du terminal en banque");
    expect(c.action).toContain("Un versement du terminal manque en banque");
    expect(c.gap).toBeLessThan(-5000);
  });
  it("aucun versement du terminal sur les relevés déposés : le test ne conclut pas, il n'invente pas un écart du total (C32)", () => {
    const r = run(world((w) => { w.moves = w.moves.filter((m) => !/SETTLEMENT/.test(m[2])); }));
    const c = ctl(r, "sales_cards");
    expect(c.detail).toContain("Aucun versement du terminal retrouvé sur les relevés, ni par son libellé ni par son montant");
    expect(c.status).toBe("ok"); // la caisse et le terminal concordent ; la banque n'a rien pu dire
    expect(c.gap).toBeUndefined();
    expect(r.notCovered).toContainEqual({ cycle: "ventes", test: "Versements du terminal retrouvés en banque", missing: "le relevé du compte qui reçoit les versements du terminal de paiement" });
  });
  it("versements du terminal sous un libellé inconnu : retrouvés à leur montant", () => {
    const r = run(world((w) => { w.moves = w.moves.map((m) => (/SETTLEMENT/.test(m[2]) ? [m[0], m[1], "FPS IN 77810042 HSBC", m[3]] as BankMove : m)); }));
    const c = ctl(r, "sales_cards");
    expect(c.status).toBe("ok");
    expect(c.detail).toContain("versements retrouvés à leur montant, sous un libellé que le moteur ne reconnaît pas (« FPS IN 77810042 HSBC »");
    expect(r.notCovered.map((n) => n.test)).not.toContain("Versements du terminal retrouvés en banque");
  });
  it("des frais prélevés au-dessus du taux affiché", () => {
    const r = run(world((w) => { for (const p of w.psp) if (p.scheme !== "Octopus") { p.fee = r2(p.gross * 0.025); p.net = r2(p.gross - p.fee); } w.moves = bank(w.psp, w.del, w.days); }));
    const c = ctl(r, "sales_cards");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Les frais recalculés aux taux affichés");
    expect(c.detail).toContain("Frais de paiement retenus");
  });
  it("des espèces vendues qui n'arrivent pas en banque", () => {
    const r = run(world((w) => { w.moves = w.moves.filter((m) => !(/CASH DEPOSIT/.test(m[2]) && m[0] > `${YM}-14`)); }));
    const c = ctl(r, "sales_cash");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("ne sont pas déposées en banque");
    expect(c.gap).toBeGreaterThan(10000);
    expect(r.carry.cashOnHand).toBe(c.gap);
  });
  it("des dépôts d'espèces sans ventes en face", () => {
    const r = run(world((w) => { w.moves.push([`${YM}-20`, 30000, "CASH DEPOSIT - BRANCH", "current"]); }));
    expect(ctl(r, "sales_cash").detail).toContain("Les dépôts d'espèces dépassent de 30000 HKD");
  });
  it("un simple décalage de dépôt d'une semaine n'est pas un écart", () => {
    const r = run(world((w) => { w.moves = w.moves.filter((m) => !(/CASH DEPOSIT/.test(m[2]) && m[0] > `${YM}-27`)); }));
    expect(ctl(r, "sales_cash").status).toBe("ok");
    expect(ctl(r, "sales_cash").detail).toContain("restent à déposer");
  });
  it("une plateforme déclare moins de ventes que la caisse, et un versement manque", () => {
    const r = run(world((w) => { for (const x of w.del) if (x.platform === "Keeta" && x.date < `${YM}-08`) { x.gross -= 100; x.fee = r2(x.gross * x.rate); x.net = r2(x.gross - x.fee); }
      w.moves = bank(w.psp, w.del, w.days).filter((m) => !/FOODPANDA/.test(m[2])); }));
    const c = ctl(r, "sales_delivery");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Keeta : la caisse compte");
    // Aucun versement Foodpanda sur les relevés (C32) : non couvert, et l'écart reste celui de Keeta seul.
    expect(c.detail).toContain("Foodpanda : aucun versement retrouvé sur les relevés, ni par son nom ni par son montant");
    expect(c.gap).toBe(600);
    expect(r.notCovered.map((n) => n.test)).toContain("Versements de Foodpanda retrouvés en banque");
  });
  it("versements d'une plateforme sous un libellé inconnu : retrouvés à leur montant", () => {
    const r = run(world((w) => { w.moves = w.moves.map((m) => (/FOODPANDA/.test(m[2]) ? [m[0], m[1], "FPS IN DELIVERY HERO HK LTD", m[3]] as BankMove : m)); }));
    const c = ctl(r, "sales_delivery");
    expect(c.status).toBe("ok");
    expect(c.detail).toContain("Foodpanda : versements retrouvés à leur montant");
  });
  it("une commission au-dessus du taux affiché", () => {
    const r = run(world((w) => { for (const x of w.del) if (x.platform === "Foodpanda") { x.fee = r2(x.gross * 0.36); x.net = r2(x.gross - x.fee); } w.moves = bank(w.psp, w.del, w.days); }));
    expect(ctl(r, "sales_delivery").detail).toContain("Foodpanda : la commission recalculée au taux affiché");
  });
  it("un jour d'offerts et d'annulations hors norme", () => {
    const r = run(world((w) => { const d = w.days[12]; d.comps += 1500; d.net -= 1500; d.food = r2(d.net * 0.7); d.bev = r2(d.net * 0.3); d.dinein -= 1500; d.service = r2(d.dinein * 0.1); d.total = r2(d.net + d.service); d.cards = r2(d.total - d.fp - d.keeta - d.cash - d.octopus); }));
    const c = ctl(r, "sales_reductions");
    expect(c.status).toBe("ecart");
    expect(c.detail).toContain("Offerts et annulations inhabituels le 15 mars");
    expect(c.action).toContain("fraude en caisse");
  });
  it("un taux de remises qui monte par rapport au mois précédent", () => {
    const base = run(world());
    expect(ctl(base, "sales_reductions").status).toBe("ok");
    const r = run(world(), { prev: { gross_sales: 300000, discounts: 2000, comps: 1000 } });
    expect(ctl(r, "sales_reductions").detail).toContain("Le taux de remises et d'offerts monte de");
  });
});

describe("cycle ventes : pièces manquantes, jamais bloquant", () => {
  const v = { ca: 300000 };
  it("sans aucune pièce en tableau : aucun contrôle, aucun écart, les tests sont listés avec la pièce qui manque", () => {
    const r = salesAudit({ v, period: PERIOD, pieces: [], moves: [], hasBank: false, money });
    expect(r.controls).toEqual([]);
    expect(r.notCovered.map((n) => n.test)).toEqual(expect.arrayContaining(["Modes de paiement vs ventes", "Cartes : caisse, terminal de paiement, versements en banque", "Espèces : ventes vs dépôts en banque"]));
    expect(r.notCovered.every((n) => n.cycle === "ventes" && n.missing.length > 10)).toBe(true);
    expect(r.carry).toEqual({ period: PERIOD });
  });
  it("sans relevé bancaire : la caisse et le terminal sont recoupés, la banque est listée non couverte", () => {
    const w = world(), r = run(w, { moves: [], hasBank: false });
    expect(ctl(r, "sales_cards").status).toBe("ok");
    expect(r.controls.find((c) => c.id === "sales_cash")).toBeUndefined();
    expect(r.notCovered.map((n) => n.missing)).toContain("les relevés bancaires du mois");
  });
  it("sans relevé du terminal ni des plateformes : les ventes par jour et les espèces tournent quand même", () => {
    const w = world();
    const r = salesAudit({ v: { ca: r2(w.days.reduce((a, d) => a + d.total, 0)), delivery_sales: 20800 }, period: PERIOD, moves: w.moves, hasBank: true, money,
      pieces: [{ file: "02", facts: pieceFacts("pos_detail", dailyCsv(w.days))! }] });
    expect(status(r)).toEqual({ sales_daily: "ok", sales_tenders: "ok", sales_cash: "ok", sales_reductions: "ok" });
    expect(r.notCovered.map((n) => n.test)).toEqual(["Cartes : caisse, terminal de paiement, versements en banque", "Livraison : caisse, plateformes, versements en banque"]);
  });
  it("un rapport de caisse en PDF : les modes de paiement lus par l'IA suffisent pour les tests d'ensemble", () => {
    const w = world(), full = (k: keyof Day) => r2(w.days.reduce((a, d) => a + (d[k] as number), 0));
    const ca = full("total"), del = full("fp") + full("keeta");
    const r = salesAudit({ v: { ca, delivery_sales: del }, period: PERIOD, moves: w.moves, hasBank: true, money, t: thresholdsOf(ca),
      tenders: { cards: r2(full("cards") + full("octopus")), cash: full("cash") }, pieces: [{ file: "06", facts: pieceFacts("psp", pspCsv(w.psp))! }] });
    expect(status(r)).toEqual({ sales_tenders: "ok", sales_cards: "ok", sales_cash: "ok" });
    const short = salesAudit({ v: { ca, delivery_sales: del }, period: PERIOD, moves: w.moves, hasBank: true, money, tenders: { cards: r2(full("cards") + full("octopus")), cash: full("cash") - 9000 }, pieces: [] });
    expect(short.controls.find((c) => c.id === "sales_tenders")!.status).toBe("ecart");
    // Lus par l'IA : chaque croisement qui s'en sert le dit (repère à confirmer, C33). Lus par le code : rien à dire.
    const ia = salesAudit({ v: { ca, delivery_sales: del }, period: PERIOD, moves: w.moves, hasBank: true, money, t: thresholdsOf(ca),
      tenders: { cards: r2(full("cards") + full("octopus")), cash: full("cash"), file: "01_Z-report.pdf", ai: true }, pieces: [{ file: "06", facts: pieceFacts("psp", pspCsv(w.psp))! }] });
    expect(ia.controls.filter((c) => c.ai_read).map((c) => c.id).sort()).toEqual(["sales_cards", "sales_cash", "sales_tenders"]);
    expect(ia.controls.find((c) => c.id === "sales_tenders")!.ai_read).toEqual(["01_Z-report.pdf"]);
    expect(r.controls.some((c) => c.ai_read)).toBe(false);
  });
  it("modes de paiement jour par jour lus dans un tableau : le repère de l'IA ne sert pas, rien n'est marqué", () => {
    const w = world();
    const r = run(w, { tenders: { cards: 1, cash: 1, file: "01_Z-report.pdf", ai: true } });
    expect(r.controls.some((c) => c.ai_read)).toBe(false);
  });
});

describe("cycle ventes : tickets d'une caisse lue ticket par ticket (Eats365, Loyverse, C10)", () => {
  const base = { v: { ca: 100000 }, period: PERIOD, pieces: [], moves: [], hasBank: false, money };
  it("chaque ticket se recoupe : le test tourne et concorde, cohérence d'une pièce", () => {
    const c = salesAudit({ ...base, posChecks: [{ source: "Eats365", lus: 812, ecarts: 0, sans_lignes: 0, exemples: [] }] }).controls.find((x) => x.id === "pos_tickets")!;
    expect(c).toMatchObject({ status: "ok", cycle: "ventes", nature: "interne", sources: [{ file: "Caisse Eats365 (connecteur)", kind: "pos" }] });
    expect(c.detail).toMatch(/812 tickets lus un par un, chaque total se recoupe avec ses lignes/);
  });
  it("des tickets ne se recoupent pas : à expliquer (pas un écart chiffré), avec des exemples et la piste de la règle de calcul", () => {
    const c = salesAudit({ ...base, posChecks: [{ source: "Loyverse", lus: 400, ecarts: 3, sans_lignes: 2, exemples: ["R-1", "R-2", "R-3", "R-4"] }] }).controls.find((x) => x.id === "pos_tickets")!;
    expect(c).toMatchObject({ status: "ecart", soft: true });
    expect(c.gap).toBeUndefined();
    expect(c.detail).toMatch(/3 tickets sur 400 dont le total ne se recoupe pas avec ses lignes \(par exemple R-1, R-2, R-3\)/);
    expect(c.detail).toMatch(/2 tickets sans lignes d'articles/);
    expect(c.action).toMatch(/règle de calcul du CA de la caisse/);
  });
  it("aucun ticket lu ce mois : pas de test", () => {
    expect(salesAudit({ ...base, posChecks: [{ source: "Eats365", lus: 0, ecarts: 0, sans_lignes: 0, exemples: [] }] }).controls.find((x) => x.id === "pos_tickets")).toBeUndefined();
  });
});

describe("repères des modes de paiement", () => {
  it("demandés aux rapports de caisse et aux documents non classés, pas aux autres", () => {
    expect(salesAuxLines("pos").map((l) => l.id)).toEqual(["_tender_cards", "_tender_cash", "_tender_other"]);
    expect(salesAuxLines(null)).toHaveLength(3);
    expect(salesAuxLines("inventory")).toEqual([]);
    expect(salesAuxLines("bank")).toEqual([]);
  });
  it("retirés des pièces ; gardés seulement pour un rapport de caisse, convertis dans la devise du dossier", () => {
    const ex = (file: string, kind: FileExtract["kind"], values: Record<string, number>, currency = "HKD"): FileExtract => ({ file, type: "other", kind, currency, values, sources: Object.fromEntries(Object.keys(values).map((k) => [k, "p. 1"])) });
    const { docs, tenders } = splitSalesAux([
      ex("z.pdf", "pos", { ca: 1000, _tender_cards: 700, _tender_cash: 200 }),
      ex("stock.xlsx", "inventory", { food_cost: 300, _tender_cash: 999999 }),
      ex("z-usd.pdf", "pos", { ca: 10, _tender_cards: 10 }, "USD"),
    ], { HKD: 1, USD: 7.8 });
    expect(docs.map((d) => Object.keys(d.values))).toEqual([["ca"], ["food_cost"], ["ca"]]);
    expect(docs[0].sources).toEqual({ ca: "p. 1" });
    expect(tenders).toEqual({ cards: 700, cash: 200, other: undefined, file: "z.pdf" });
    expect(splitSalesAux([ex("a.pdf", "purchases", { food_cost: 1 })], {}).tenders).toBeNull();
  });
});

describe("cycle ventes : une erreur vue sous plusieurs angles", () => {
  it("un net faux un jour : les trois recalculs décrochent, le montant n'est compté qu'une fois", () => {
    const r = run(world((w) => { w.days[5].net += 8000; }));
    const c = ctl(r, "sales_daily");
    expect(c.status).toBe("ecart"); expect(c.detail).toContain("Brut − remises − offerts ne donne pas le net le 7 mars (écart de 8000 HKD)"); expect(c.detail).toContain("Nourriture + boissons ne donne pas le net le 7 mars (écart de 8000 HKD)");
    expect(Math.abs(c.gap!)).toBe(8000); expect(c.gap_parts).toBeUndefined(); expect(c.detail).not.toContain("..");
  });
});
