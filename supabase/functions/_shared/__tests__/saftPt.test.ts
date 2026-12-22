import { describe, expect, it } from "vitest";
import { combineSaft, decodeXml, isSaftPt, readSaftMonth, saftDays, saftHeader, saftWarnings, serviceDay, SAFT_PARSER, type SaftMonth } from "../saftPt.ts";
import { parseFile, type ParsedExtract } from "../parsers.ts";
import { detectSource } from "../detectSource.ts";
import { finalize, mergeParsed } from "../standardizeCore.ts";
import { RESTAURANT_CATALOG } from "../restaurantCatalog.ts";

type Line = { label: string; net: number; discount?: number };
type Doc = { no: string; type?: string; status?: string; date: string; time?: string; lines: Line[]; tax: number; pay?: [string, number][]; net?: number };
const r2 = (x: number) => Math.round(x * 100) / 100;
// Un document de vente comme les logiciels certifiés l'écrivent : lignes au crédit (vente) ou au débit (avoir), montants positifs.
const invoice = (d: Doc) => {
  const type = d.type ?? "FS", nc = type === "NC", net = d.net ?? r2(d.lines.reduce((s, l) => s + l.net, 0));
  return `<Invoice><InvoiceNo>${d.no}</InvoiceNo><ATCUD>0</ATCUD><DocumentStatus><InvoiceStatus>${d.status ?? "N"}</InvoiceStatus><InvoiceStatusDate>${d.date}T10:00:00</InvoiceStatusDate><SourceID>1</SourceID><SourceBilling>P</SourceBilling></DocumentStatus><Hash>x</Hash><HashControl>1</HashControl><Period>3</Period><InvoiceDate>${d.date}</InvoiceDate><InvoiceType>${type}</InvoiceType><SourceID>1</SourceID><SystemEntryDate>${d.time ?? `${d.date}T13:05:00`}</SystemEntryDate><CustomerID>Consumidor final</CustomerID>${d.lines.map((l, i) => `
<Line><LineNumber>${i + 1}</LineNumber><ProductCode>P${i}</ProductCode><ProductDescription>${l.label}</ProductDescription><Quantity>1</Quantity><UnitPrice>${l.net}</UnitPrice><TaxPointDate>${d.date}</TaxPointDate>${nc ? `<References><Reference>FS A/1</Reference></References>` : ""}<Description>${l.label}</Description>${nc ? `<DebitAmount>${l.net}</DebitAmount>` : `<CreditAmount>${l.net}</CreditAmount>`}<Tax><TaxType>IVA</TaxType><TaxPercentage>13</TaxPercentage></Tax>${l.discount ? `<SettlementAmount>${l.discount}</SettlementAmount>` : ""}</Line>`).join("")}
<DocumentTotals><TaxPayable>${d.tax}</TaxPayable><NetTotal>${net}</NetTotal><GrossTotal>${r2(net + d.tax)}</GrossTotal>${(d.pay ?? []).map(([m, a]) => `<Payment><PaymentMechanism>${m}</PaymentMechanism><PaymentAmount>${a}</PaymentAmount><PaymentDate>${d.date}</PaymentDate></Payment>`).join("")}</DocumentTotals></Invoice>`;
};
const saft = (docs: Doc[], o: { from?: string; to?: string; basis?: string; nif?: string; entries?: number; credit?: number; debit?: number; software?: string; cut?: boolean; noSales?: boolean } = {}) => {
  const live = docs.filter((d) => !["A", "F"].includes(d.status ?? "N"));
  const sum = (nc: boolean) => r2(live.filter((d) => (d.type === "NC") === nc).reduce((s, d) => s + d.lines.reduce((x, l) => x + l.net, 0), 0));
  const full = `<?xml version="1.0" encoding="UTF-8"?>
<AuditFile xmlns="urn:OECD:StandardAuditFile-Tax:PT_1.04_01"><Header><AuditFileVersion>1.04_01</AuditFileVersion><CompanyID>${o.nif ?? "500000000"}</CompanyID><TaxRegistrationNumber>${o.nif ?? "500000000"}</TaxRegistrationNumber><TaxAccountingBasis>${o.basis ?? "F"}</TaxAccountingBasis><CompanyName>Tasca &amp; Filhos Lda</CompanyName><FiscalYear>2026</FiscalYear><StartDate>${o.from ?? "2026-03-01"}</StartDate><EndDate>${o.to ?? "2026-03-31"}</EndDate><CurrencyCode>EUR</CurrencyCode><DateCreated>2026-04-02</DateCreated><TaxEntity>Global</TaxEntity><SoftwareCertificateNumber>1</SoftwareCertificateNumber><ProductID>${o.software ?? "Caixa/Empresa Exemplo"}</ProductID><ProductVersion>1</ProductVersion></Header>
<MasterFiles><Product><ProductDescription>Bacalhau</ProductDescription></Product></MasterFiles><SourceDocuments>${o.noSales ? "" : `<SalesInvoices><NumberOfEntries>${o.entries ?? docs.length}</NumberOfEntries><TotalDebit>${o.debit ?? sum(true)}</TotalDebit><TotalCredit>${o.credit ?? sum(false)}</TotalCredit>${docs.map(invoice).join("\n")}</SalesInvoices>`}
<WorkingDocuments><NumberOfEntries>1</NumberOfEntries><WorkDocument><DocumentNumber>CM A/1</DocumentNumber><WorkDate>2026-03-02</WorkDate><DocumentTotals><TaxPayable>13</TaxPayable><NetTotal>999</NetTotal><GrossTotal>1012</GrossTotal></DocumentTotals></WorkDocument></WorkingDocuments>
<Payments><NumberOfEntries>1</NumberOfEntries><Payment><PaymentRefNo>RC A/1</PaymentRefNo><DocumentTotals><NetTotal>888</NetTotal></DocumentTotals></Payment></Payments></SourceDocuments></AuditFile>`;
  return o.cut ? full.slice(0, full.lastIndexOf("<Invoice>") + 200) : full;
};
const MARCH: Doc[] = [
  { no: "FS A/1", date: "2026-03-02", time: "2026-03-02T12:40:00", lines: [{ label: "Bacalhau à Brás", net: 100 }, { label: "Vinho", net: 20, discount: 5 }], tax: 17.6, pay: [["CD", 137.6]] },
  { no: "FS A/2", date: "2026-03-03", time: "2026-03-03T00:35:00", lines: [{ label: "Bacalhau à Brás", net: 50 }], tax: 6.5, pay: [["NU", 56.5]] },
  { no: "FR B/1", type: "FR", date: "2026-03-10", time: "2026-03-10T20:15:00", lines: [{ label: "Menu &amp; café", net: 200 }], tax: 26, pay: [["TR", 100], ["CC", 126]] },
  { no: "NC A/1", type: "NC", date: "2026-03-11", time: "2026-03-11T21:00:00", lines: [{ label: "Vinho", net: 20 }], tax: 4.6 },
  { no: "FS A/3", date: "2026-03-12", status: "A", lines: [{ label: "Bacalhau à Brás", net: 70 }], tax: 9.1 },
  { no: "FT A/4", type: "FT", date: "2026-03-12", status: "F", lines: [{ label: "Bacalhau à Brás", net: 80 }], tax: 10.4 },
];
const ctx = { reporting: "EUR", factor: { EUR: 1 }, period: "2026-03-01", activity: "restaurant" };
const read = (xml: string, name = "saft.xml") => { const p = parseFile(name, xml, ctx)!; p.file = name; return p; };
const monthOf = (p: ParsedExtract) => p.aux!.saft as SaftMonth;

describe("SAF-T (PT) : reconnaissance", () => {
  it("lit l'en-tête, entités comprises, et ignore un autre XML", () => {
    expect(isSaftPt(saft(MARCH))).toBe(true);
    expect(isSaftPt("<Invoice><ID>1</ID></Invoice>")).toBe(false);
    expect(isSaftPt("date;montant\n2026-03-01;10")).toBe(false);
    expect(saftHeader(saft(MARCH))).toMatchObject({ nif: "500000000", company: "Tasca & Filhos Lda", basis: "F", from: "2026-03-01", to: "2026-03-31", currency: "EUR", software: "Caixa" });
  });
  it("accepte un préfixe d'espace de noms", () => {
    const xml = saft(MARCH).replace(/<(\/?)([A-Za-z])/g, "<$1ns:$2").replace("xmlns=", "xmlns:ns=");
    expect(readSaftMonth(xml, "2026-03-01")!.checks.lus).toBe(4);
  });
  it("décode l'encodage déclaré (Windows-1252)", () => {
    const xml = `<?xml version="1.0" encoding="Windows-1252"?><a>Bacalhau à Brás</a>`;
    expect(decodeXml(Uint8Array.from([...xml].map((c) => c.charCodeAt(0))))).toContain("Bacalhau à Brás");
    expect(decodeXml(new TextEncoder().encode("<a>Brás</a>"))).toBe("<a>Brás</a>");
  });
  it("est reconnu au dépôt comme un rapport de caisse, avec sa période", () => {
    expect(detectSource("export.xml", saft(MARCH), "restaurant")).toMatchObject({ recognized: true, parser: SAFT_PARSER, family: "sales", kind: "pos", kind_by: "contenu", from: "2026-03-01", to: "2026-03-31", label: "SAF-T (PT) · ventes · Caixa" });
    expect(detectSource("compta.xml", saft([], { basis: "C", noSales: true }), "restaurant")).toMatchObject({ family: "other", kind: "accounting" });
    expect(detectSource("export.xml", saft(MARCH), "ecommerce").kind).toBeUndefined();
  });
});

describe("SAF-T (PT) : ventes du mois", () => {
  it("CA net = factures moins avoirs, sans annulés, sans additions de table ni reçus", () => {
    const p = read(saft(MARCH));
    expect(p.revenueCandidate).toBe(350); // 120 + 50 + 200 − 20
    expect(p.values).toEqual({ discounts: 5, gross_sales: 355, open_days: 2 });
    expect(p.aux).toMatchObject({ salesTTC: 395.5, taxesCollected: 45.5 });
    expect(p.count).toBe(4);
    expect(p.note).toContain("1 avoir(s) déduit(s)");
    expect(p.note).toContain("1 document(s) annulé(s)");
    expect(monthOf(p).checks).toEqual({ lus: 4, ecarts: 0, sans_lignes: 0, exemples: [] });
    expect(saftWarnings(monthOf(p), "saft.xml", ctx.period)).toEqual([]);
  });
  it("une vente d'après minuit compte pour le service de la veille, sauf le 1er du mois", () => {
    expect(serviceDay("2026-03-03", "2026-03-03T00:35:00")).toBe("2026-03-02");
    expect(serviceDay("2026-03-03", "2026-03-03T05:00:00")).toBe("2026-03-03");
    expect(serviceDay("2026-03-01", "2026-03-01T01:00:00")).toBe("2026-03-01");
    expect(serviceDay("2026-03-03", "2026-03-04T01:00:00")).toBe("2026-03-03"); // facture saisie un autre jour
    expect(serviceDay("2026-03-03", "")).toBe("2026-03-03");
    expect(saftDays(monthOf(read(saft(MARCH)))).map((d) => [d.date, d.net])).toEqual([["2026-03-02", 170], ["2026-03-10", 200], ["2026-03-11", -20]]);
  });
  it("donne les meilleures ventes, les moyens de paiement et les services", () => {
    const b = read(saft(MARCH)).breakdowns!;
    expect(b.top_products.rows).toEqual([{ label: "Menu & café", value: 200 }, { label: "Bacalhau à Brás", value: 150 }]);
    expect(b.payments_by_method.rows).toEqual([{ label: "Carte de débit", value: 137.6 }, { label: "Carte de crédit", value: 126 }, { label: "Titres-restaurant", value: 100 }, { label: "Espèces", value: 56.5 }]);
    expect(b.sales_by_service.rows.map((r) => r.value)).toEqual([230, 120]);
  });
  it("ne garde que le mois demandé d'un fichier annuel", () => {
    const xml = saft([...MARCH, { no: "FS A/9", date: "2026-04-01", lines: [{ label: "Sopa", net: 900 }], tax: 117 }], { from: "2026-01-01", to: "2026-12-31" });
    expect(read(xml).revenueCandidate).toBe(350);
    const none = parseFile("a.xml", xml, { ...ctx, period: "2026-06-01" })!;
    expect(none.revenueCandidate).toBeUndefined();
    expect(none.note).toContain("aucune vente pour ce mois");
  });
  it("signale un document dont les montants ne se recoupent pas", () => {
    const p = read(saft([{ ...MARCH[0], net: 130 }]));
    expect(monthOf(p).checks).toMatchObject({ lus: 1, ecarts: 1, exemples: ["FS A/1"] });
  });
});

describe("SAF-T (PT) : fichiers à refuser ou à signaler", () => {
  const ids = (xml: string) => saftWarnings(readSaftMonth(xml, ctx.period)!, "f.xml", ctx.period).map((w) => w.id);
  it("fichier coupé : aucun chiffre, et c'est dit", () => {
    const xml = saft(MARCH, { cut: true });
    expect(read(xml).revenueCandidate).toBeUndefined();
    expect(ids(xml)).toEqual(["_saft_cut"]);
  });
  it("comptabilité et autofacturation : pas de ventes", () => {
    expect(ids(saft([], { basis: "C", noSales: true }))).toEqual(["_saft_basis"]);
    const self = saft(MARCH, { basis: "S" });
    expect(read(self).revenueCandidate).toBeUndefined();
    expect(ids(self)).toEqual(["_saft_basis"]);
  });
  it("nombre de documents, total annoncé et période incomplète", () => {
    expect(ids(saft(MARCH, { entries: 9 }))).toEqual(["_saft_count"]);
    expect(ids(saft(MARCH, { credit: 9000 }))).toEqual(["_saft_net"]);
    expect(ids(saft(MARCH, { from: "2026-03-05", to: "2026-03-20" }))).toEqual(["_saft_partial", "_saft_partial_start"]);
    expect(ids(saft([{ ...MARCH[0], status: "R" }]))).toEqual(["_saft_summary"]);
  });
});

describe("SAF-T (PT) : plusieurs fichiers pour un mois", () => {
  const all = () => true;
  const total = (list: ParsedExtract[]) => combineSaft(list, ctx, all).parsed.filter((e) => e.parser === SAFT_PARSER);
  it("deux exports qui se chevauchent ne comptent qu'une fois", () => {
    const r = total([read(saft(MARCH), "mois.xml"), read(saft(MARCH.slice(0, 2)), "semaine1.xml")]);
    expect(r).toHaveLength(1);
    expect(r[0].revenueCandidate).toBe(350);
    expect(r[0].values.open_days).toBe(2);
  });
  it("deux moitiés de mois ou deux caisses s'additionnent", () => {
    const half = total([read(saft(MARCH.slice(0, 2)), "s1.xml"), read(saft(MARCH.slice(2)), "s2.xml")])[0];
    expect(half.revenueCandidate).toBe(350);
    expect(half.breakdowns!.top_products.rows[0]).toEqual({ label: "Menu & café", value: 200 });
    const bar: Doc[] = [{ no: "FS BAR/1", date: "2026-03-02", lines: [{ label: "Imperial", net: 30 }], tax: 6.9 }];
    expect(total([read(saft(MARCH), "sala.xml"), read(saft(bar), "bar.xml")])[0].revenueCandidate).toBe(380);
  });
  it("deux sociétés : additionnées, et signalées", () => {
    const c = combineSaft([read(saft(MARCH), "a.xml"), read(saft(MARCH, { nif: "510000000" }), "b.xml")], ctx, all);
    expect(c.warnings.map((w) => w.id)).toEqual(["_saft_nif"]);
    expect(c.parsed[0].revenueCandidate).toBe(700);
  });
  it("une pièce dont le rôle est réglé à la main n'est pas touchée", () => {
    const list = [read(saft(MARCH), "a.xml"), read(saft(MARCH), "b.xml")];
    expect(combineSaft(list, ctx, () => false).parsed).toEqual(list);
  });
});

describe("SAF-T (PT) dans le mois d'un restaurant", () => {
  const month = (parsed: ParsedExtract[]) => finalize({ tpl: RESTAURANT_CATALOG as never, activity: "restaurant", currency: "EUR", period: ctx.period, entity: null,
    merged: mergeParsed(parsed, new Map(), (x) => x, "EUR"), llmExtracts: [], factor: { EUR: 1 }, fxSource: "BCE", skipped: [] });
  const row = (d: Record<string, unknown>, id: string) => (d.sections as { rows: Record<string, unknown>[] }[]).flatMap((s) => s.rows).find((r) => r.id === id)!;
  it("fait foi pour le CA comme un rapport de caisse, lu par le code", () => {
    const { data } = month([read(saft(MARCH))]);
    expect(row(data, "ca")).toMatchObject({ value: 350, origin: "code" });
    expect(row(data, "open_days").value).toBe(2);
    expect(JSON.stringify(data.flags)).toContain("Rapport de caisse : saft.xml");
  });
  it("à côté d'une caisse connectée : la caisse est retenue, le SAF-T reste en contrôle, sans se dire recoupement", () => {
    const pos: ParsedExtract = { parser: "vendus_api", role: "revenue", source_type: "sales_export", currency: "EUR", values: { open_days: 2 }, revenueCandidate: 350, sources: { ca: "Caisse Vendus · 2026-03" }, exclusive: true, priority: 110, file: "Caisse Vendus · ventes", aux: { connector: true } };
    const ca = row(month([read(saft(MARCH)), pos]).data, "ca") as { value: number; origin: string; confidence: string; candidates: { file: string; retained: boolean }[] };
    expect(ca).toMatchObject({ value: 350, origin: "connecteur", confidence: "single" });
    expect(ca.candidates.map((c) => [c.file, c.retained])).toEqual([["Caisse Vendus", true], ["saft.xml", false]]);
  });
});
