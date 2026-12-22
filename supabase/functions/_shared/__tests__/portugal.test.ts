// Connexions du Portugal : Vendus et InvoiceXpress (SAF-T de chaque mois), Qonto, banques par Enable Banking.
import { generateKeyPairSync, createVerify } from "node:crypto";
import { deflateRawSync, gzipSync } from "node:zlib";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { chosenMonths, monthsDown } from "../saftPasses.ts";
import { syncSaft, type MonthFile } from "../saftSync.ts";
import { base64Bytes, cleanApiKey, isPortugal, vendusAccount } from "../vendus.ts";
import { exportStep, keyAccount } from "../invoicexpress.ts";
import { openSaft } from "../saftFile.ts";
import { cleanQontoKey, parseQontoKey, qontoAccounts, qontoBalances, qontoTxRows } from "../qonto.ts";
import { appJwt, bankName, banks, consentUntil, ebAccounts, ebBalance, ebTxRows, needsReconnect, pkcs8Der, replaceFrom } from "../enableBanking.ts";
import { preferDirectBank } from "../registry.ts";
import { bankPattern } from "../bankNames.ts";
import { localDate, monthStartLocal } from "../clientZone.ts";

const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const PKCS8 = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PKCS1 = pair.privateKey.export({ type: "pkcs1", format: "pem" }).toString();
let vendusApi: typeof import("../vendusApi.ts"), ixApi: typeof import("../invoicexpressApi.ts"), eb: typeof import("../enableBankingApi.ts"), qontoApi: typeof import("../qontoApi.ts");
beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: (k: string) => (({ ENABLEBANKING_APP_ID: "appli", ENABLEBANKING_PRIVATE_KEY: PKCS8 }) as Record<string, string>)[k] } });
  [vendusApi, ixApi, eb, qontoApi] = await Promise.all([import("../vendusApi.ts"), import("../invoicexpressApi.ts"), import("../enableBankingApi.ts"), import("../qontoApi.ts")]);
});
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const reply = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
/** Répond à chaque appel par `fn(adresse, options)` et garde la trace des appels. */
const mockFetch = (fn: (url: URL, init?: RequestInit) => Response) => { const calls: { url: URL; init?: RequestInit }[] = []; globalThis.fetch = (async (u: string | URL, init?: RequestInit) => { const url = new URL(String(u)); calls.push({ url, init }); return fn(url, init); }) as typeof fetch; return calls; };

type Row = Record<string, any>;
/** Base simulée : assez de Supabase pour les synchros (filtres simples, upsert, update, rpc notés). */
function fakeAdmin(tables: Record<string, Row[]>, secrets: Record<string, string> = {}) {
  const rpcs: { fn: string; args: Row }[] = [];
  const from = (name: string) => {
    const rows = (tables[name] ??= []), tests: ((r: Row) => boolean)[] = [];
    let act: "select" | "update" | "delete" | "insert" = "select", patch: Row = {}, one = false, range: [number, number] | null = null;
    const run = () => {
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (act === "insert") { const r = { id: `new-${rows.length}`, ...patch }; rows.push(r); return { data: one ? r : [r], error: null }; }
      if (act === "update") hit.forEach((r) => Object.assign(r, structuredClone(patch)));
      if (act === "delete") for (const r of hit) rows.splice(rows.indexOf(r), 1);
      const out = range ? hit.slice(range[0], range[1] + 1) : hit;
      return { data: one ? out[0] ?? null : out, error: null };
    };
    const q: Row = {
      select: () => q, order: () => q, limit: () => q, range: (a: number, b: number) => { range = [a, b]; return q; },
      eq: (k: string, v: unknown) => { tests.push((r) => r[k] === v); return q; }, neq: (k: string, v: unknown) => { tests.push((r) => r[k] !== v); return q; },
      gte: (k: string, v: string) => { tests.push((r) => r[k] >= v); return q; }, lt: (k: string, v: string) => { tests.push((r) => r[k] < v); return q; },
      in: (k: string, v: unknown[]) => { tests.push((r) => v.includes(r[k])); return q; },
      update: (p: Row) => { act = "update"; patch = p; return q; }, delete: () => { act = "delete"; return q; }, insert: (p: Row) => { act = "insert"; patch = p; return q; },
      upsert: (list: Row[]) => { for (const x of list) { const i = rows.findIndex((r) => r.client_id === x.client_id && r.source === x.source && r.sale_id === x.sale_id); if (i < 0) rows.push(x); else rows[i] = x; } return Promise.resolve({ error: null }); },
      maybeSingle: () => { one = true; return q; }, single: () => { one = true; return q; },
      then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, ko),
    };
    return q;
  };
  const rpc = async (fn: string, args: Row) => {
    rpcs.push({ fn, args });
    if (fn === "connector_token_get") return { data: secrets[args._connection_id] ?? null, error: null };
    if (fn === "connector_token_set") { secrets[args._connection_id] = args._token; return { data: null, error: null }; }
    if (fn === "has_client_access") return { data: true, error: null };
    return { data: 0, error: null };
  };
  return { admin: { from, rpc } as any, tables, rpcs, secrets };
}

const saft = (ym: string, docs: { no: string; net: number; tax: number; status?: string; type?: string }[], cut = false) => {
  const day = `${ym}-05`, nc = (d: { type?: string }) => d.type === "NC";
  const sum = (credit: boolean) => docs.filter((d) => d.status !== "A" && nc(d) !== credit).reduce((s, d) => s + d.net, 0);
  const xml = `<?xml version="1.0" encoding="UTF-8"?><AuditFile xmlns="urn:OECD:StandardAuditFile-Tax:PT_1.04_01"><Header><AuditFileVersion>1.04_01</AuditFileVersion><CompanyID>500000000</CompanyID><TaxRegistrationNumber>500000000</TaxRegistrationNumber><TaxAccountingBasis>F</TaxAccountingBasis><CompanyName>Tasca Lda</CompanyName><StartDate>${ym}-01</StartDate><EndDate>${ym}-28</EndDate><CurrencyCode>EUR</CurrencyCode><ProductID>Caixa/X</ProductID></Header><SourceDocuments><SalesInvoices><NumberOfEntries>${docs.length}</NumberOfEntries><TotalDebit>${sum(false)}</TotalDebit><TotalCredit>${sum(true)}</TotalCredit>${docs.map((d) => `<Invoice><InvoiceNo>${d.no}</InvoiceNo><DocumentStatus><InvoiceStatus>${d.status ?? "N"}</InvoiceStatus></DocumentStatus><InvoiceDate>${day}</InvoiceDate><InvoiceType>${d.type ?? "FS"}</InvoiceType><SystemEntryDate>${day}T13:00:00</SystemEntryDate><Line><LineNumber>1</LineNumber><ProductDescription>Menu</ProductDescription>${nc(d) ? `<DebitAmount>${d.net}</DebitAmount>` : `<CreditAmount>${d.net}</CreditAmount>`}</Line><DocumentTotals><TaxPayable>${d.tax}</TaxPayable><NetTotal>${d.net}</NetTotal><GrossTotal>${d.net + d.tax}</GrossTotal></DocumentTotals></Invoice>`).join("")}</SalesInvoices></SourceDocuments></AuditFile>`;
  return cut ? xml.slice(0, xml.indexOf("</SalesInvoices>") - 30) : xml;
};

/** Petite archive ZIP (méthode 8 : compressée, 0 : stockée ; flags 1 : chiffrée). */
const zipOf = (files: [string, Buffer][], method = 8, flags = 0): Buffer => {
  const parts: Buffer[] = [], dir: Buffer[] = []; let at = 0;
  for (const [name, data] of files) {
    const body = method === 8 ? deflateRawSync(data) : data, n = Buffer.from(name), local = Buffer.alloc(30), c = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(flags, 6); local.writeUInt16LE(method, 8); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(flags, 8); c.writeUInt16LE(method, 10); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(local, n, body); dir.push(c, n); at += 30 + n.length + body.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
};

describe("mois à lire (SAF-T mensuel)", () => {
  it("première passe : toute la fenêtre, du plus récent au plus ancien", () => {
    expect(monthsDown("2025-11-01", "2026-02-01")).toEqual(["2026-02-01", "2026-01-01", "2025-12-01", "2025-11-01"]);
    expect(chosenMonths(null, "2025-12-01", "2026-02-10")).toEqual({ pass: ["2026-02-01", "2026-01-01", "2025-12-01"], done: [], day: "2026-02-10", notes: [] });
  });
  it("ensuite : le mois en cours, le précédent, et tout mois jamais lu", () => {
    const done = ["2025-11-01", "2026-01-01", "2026-02-01"];
    expect(chosenMonths({ pass: [], done, day: "2026-02-09", notes: ["vieux"] }, "2025-11-01", "2026-02-10")).toMatchObject({ pass: ["2026-02-01", "2026-01-01", "2025-12-01"], notes: [] });
  });
  it("reprend le même jour là où la passe s'est arrêtée, avec ses remarques ; repart le lendemain", () => {
    const c = { pass: ["2025-12-01"], done: ["2026-01-01", "2026-02-01"], day: "2026-02-10", notes: ["2026-01 non lu"] };
    expect(chosenMonths(c, "2025-12-01", "2026-02-10")).toMatchObject({ pass: ["2025-12-01"], notes: ["2026-01 non lu"] });
    expect(chosenMonths(c, "2025-12-01", "2026-02-11")).toMatchObject({ pass: ["2026-02-01", "2026-01-01", "2025-12-01"], notes: [] });
  });
  it("résiste à un curseur abîmé", () => {
    expect(chosenMonths({ pass: "x", done: [3, "2026-13"], day: 4 }, "2026-01-01", "2026-02-10").pass).toEqual(["2026-02-01", "2026-01-01"]);
  });
});

describe("synchro d'un logiciel portugais", () => {
  const now = new Date(), today = localDate(now, "Europe/Lisbon"), cur = `${today.slice(0, 7)}-01`, prev = monthStartLocal(now, "Europe/Lisbon", 1);
  const setup = (done = monthsDown(monthStartLocal(now, "Europe/Lisbon", 13), cur).slice(2)) => {
    const conn = { id: "k", client_id: "c", provider: "vendus", external_account_id: "7", sync_cursor: { pass: [], done, day: "2000-01-01", notes: [] } as unknown, meta: null as any, last_error: null as any };
    return { ...fakeAdmin({ clients: [{ id: "c", currency: "EUR", location: "Lisboa", timezone: null }], src_connections: [conn], src_pos_sales: [] }), conn };
  };
  const opts = (fetchMonth: (p: string) => Promise<MonthFile>, maxMonths = 3) => ({ client_id: "c", source: "vendus_api", label: "Vendus", until: Date.now() + 60_000, maxMonths, fetchMonth });
  const facts = (rpcs: { fn: string; args: Row }[]) => rpcs.filter((r) => r.fn === "connector_replace_facts");

  it("range les ventes, recalcule le mois et retient où il en est", async () => {
    const t = setup();
    const r = await syncSaft(t.admin, t.conn, opts(async (p) => (p === cur ? { xml: saft(cur.slice(0, 7), [{ no: "FS 1", net: 100, tax: 13 }, { no: "FS 2", net: 50, tax: 6.5, status: "A" }, { no: "NC 1", net: 10, tax: 1.3, type: "NC" }]) } : "vide")));
    expect(r).toMatchObject({ more: false, waiting: false, read: 3, months: [cur, prev], org: "Tasca Lda", checks: { ok: 2, ecart: 0 }, warnings: [] });
    const ca = facts(t.rpcs)[0].args;
    expect(ca).toMatchObject({ _source: "vendus_api", _periods: [cur], _source_doc: null });
    // 100 de vente − 10 d'avoir ; la facture annulée ne compte pas.
    expect((ca._rows as Row[]).filter((f) => f.role === "revenue").map((f) => f.amount)).toContain(90);
    expect(facts(t.rpcs)[1].args).toMatchObject({ _periods: [prev], _rows: [] }); // mois vide : anciens chiffres retirés
    const saved = t.tables.src_connections[0];
    expect(saved).toMatchObject({ last_error: null, meta: { business_name: "Tasca Lda", nif: "500000000", currency: "EUR" }, sync_cursor: { pass: [] } });
    expect(saved.sync_cursor.done).toEqual(expect.arrayContaining([cur, prev]));
  });
  it("s'arrête après quelques mois et demande une suite", async () => {
    const t = setup([]);
    const r = await syncSaft(t.admin, t.conn, opts(async () => "vide", 2));
    expect(r).toMatchObject({ more: true, months: [cur, prev] });
    expect(t.tables.src_connections[0].sync_cursor.pass).toHaveLength(12);
  });
  it("fichier en préparation : rien d'effacé, le mois reste à faire, sans relance immédiate", async () => {
    const t = setup();
    const r = await syncSaft(t.admin, t.conn, opts(async () => "attente"));
    expect(r).toMatchObject({ more: false, waiting: true, months: [] });
    expect(facts(t.rpcs)).toHaveLength(0);
    expect(t.tables.src_connections[0].sync_cursor.pass).toEqual([cur, prev]);
  });
  it("mois refusé : signalé, sauté, redemandé à la passe suivante", async () => {
    const t = setup();
    const r = await syncSaft(t.admin, t.conn, opts(async (p) => (p === prev ? { refus: "période fermée" } : "vide")));
    expect(r.months).toEqual([cur]);
    const saved = t.tables.src_connections[0];
    expect(saved.last_error).toContain(`${prev.slice(0, 7)} non lu (période fermée)`);
    expect(saved.sync_cursor.done).not.toContain(prev);
    expect(facts(t.rpcs)).toHaveLength(1);
  });
  it("export coupé ou illisible : erreur, aucune vente rangée", async () => {
    for (const xml of [saft(cur.slice(0, 7), [{ no: "FS 1", net: 100, tax: 13 }], true), "<html>erreur</html>"]) {
      const t = setup();
      await expect(syncSaft(t.admin, t.conn, opts(async () => ({ xml })))).rejects.toThrow(/coupé|lisible/);
      expect(t.tables.src_pos_sales).toHaveLength(0);
      expect(facts(t.rpcs)).toHaveLength(0);
    }
  });
});

describe("Vendus", () => {
  it("nettoie la clé collée et refuse ce qui n'en est pas une", () => {
    expect(cleanApiKey('  "Bearer abcdef0123456789abcd" ')).toBe("abcdef0123456789abcd");
    for (const bad of ["", null, "court", "clé avec des espaces dedans"]) expect(cleanApiKey(bad)).toBeNull();
  });
  it("reconnaît le compte et les pays hors SAF-T portugais", () => {
    expect(vendusAccount({ id: 12, company: "Tasca", fiscal_id: "PT500000000", country: "pt" })).toEqual({ id: "12", name: "Tasca", nif: "500000000", country: "PT" });
    expect([isPortugal("PT"), isPortugal(""), isPortugal("AO")]).toEqual([true, true, false]);
  });
  it("décode le SAF-T en base64 ; mois sans document, mois refusé, clé refusée", async () => {
    const xml = saft("2026-03", [{ no: "FS 1", net: 1, tax: 0 }]);
    expect(new TextDecoder().decode(base64Bytes(btoa("bonjour")))).toBe("bonjour");
    const calls = mockFetch((u) => ({ "3": reply(200, { xml: btoa(xml) }), "4": reply(200, { xml: "" }), "5": reply(404, { errors: [{ code: "A001", message: "No data" }] }), "6": reply(401, {}) })[u.searchParams.get("month")!]!);
    expect(await vendusApi.vendusMonth("cle", "2026-03-01")).toEqual({ xml });
    expect(await vendusApi.vendusMonth("cle", "2026-04-01")).toBe("vide");
    expect(await vendusApi.vendusMonth("cle", "2026-05-01")).toEqual({ refus: "Vendus 404 : No data" });
    await expect(vendusApi.vendusMonth("cle", "2026-06-01")).rejects.toMatchObject({ status: 401 });
    expect((calls[0].init?.headers as Row).Authorization).toBe("Bearer cle");
    expect(calls[0].url.href).not.toContain("cle"); // la clé voyage dans l'en-tête, pas dans l'adresse
  });
});

describe("InvoiceXpress", () => {
  it("traduit chaque réponse de l'export", () => {
    expect(exportStep(202, {})).toBe("attente");
    expect(exportStep(200, { url: "https://x/f.xml" })).toEqual({ url: "https://x/f.xml" });
    expect(exportStep(200, { message: "no documents" })).toBe("vide");
    expect(exportStep(200, { url: "http://x" })).toHaveProperty("erreur");
    expect(exportStep(422, { errors: [{ error: "période invalide" }] })).toEqual({ erreur: "période invalide" });
  });
  it("identifie le compte par une empreinte, jamais par la clé", async () => {
    const a = await keyAccount("ma-cle-secrete-123");
    expect(a).toMatch(/^cle-[0-9a-f]{16}$/);
    expect(a).toBe(await keyAccount("ma-cle-secrete-123"));
    expect(a).not.toBe(await keyAccount("autre"));
  });
  it("télécharge le fichier prêt sans y envoyer la clé, et rend la main s'il se prépare", async () => {
    const xml = saft("2026-03", [{ no: "FT 1", net: 100, tax: 23 }]);
    const calls = mockFetch((u) => (u.pathname.endsWith("export.json") ? reply(200, { url: "https://fichiers.test/saft.xml" }) : reply(200, xml)));
    expect(await ixApi.invoicexpressMonth("cle-secrete", "2026-03-01", Date.now() + 1000)).toEqual({ xml });
    expect(calls[1].url.href).not.toContain("cle-secrete");
    mockFetch(() => reply(202, {}));
    expect(await ixApi.invoicexpressMonth("cle-secrete", "2026-03-01", Date.now())).toBe("attente");
  });
  it("ouvre le fichier compressé (ZIP, GZIP) ou en UTF-16, sans rien perdre", async () => {
    const xml = saft("2026-03", [{ no: "FT 1", net: 100, tax: 23 }]), raw = Buffer.from(xml, "utf8");
    const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]);
    for (const f of [raw, zipOf([["saft.xml", raw]]), zipOf([["saft.xml", raw]], 0), zipOf([["leia-me.txt", Buffer.from("x")], ["__MACOSX/._saft.xml", Buffer.from("x")], ["2026/SAFT.XML", raw]]), gzipSync(raw), utf16]) {
      expect(await openSaft(new Uint8Array(f))).toEqual({ xml });
    }
  });
  it("dit ce qui a été reçu quand ce n'est pas un SAF-T, sans en montrer le contenu", async () => {
    const xml = Buffer.from(saft("2026-03", [{ no: "FT 1", net: 100, tax: 23 }]));
    const cas: [Buffer, RegExp][] = [
      [Buffer.from("<html><body>Cliente Silva</body></html>"), /^une page web, 1 Ko$/], [Buffer.from('{"nome":"Silva"}'), /^du JSON/], [Buffer.from(""), /^un fichier vide/],
      [Buffer.from("%PDF-1.7 Silva"), /^un PDF/], [Buffer.from("Silva;100"), /^un format inconnu/],
      [Buffer.from('<?xml version="1.0"?><invoices xmlns="urn:x"><name>Silva</name></invoices>'), /^un XML « invoices » \(urn:x\)/],
      [zipOf([["saft.pdf", xml]]), /ZIP sans fichier XML/], [zipOf([["a.xml", Buffer.from("<html>Silva")]]), /^une page web dans une archive ZIP/],
      [zipOf([["a.xml", xml], ["b.xml", xml]]), /archive de 2 fichiers SAF-T/], [zipOf([["a.xml", xml]], 8, 1), /mot de passe/],
      [zipOf([["a.xml", xml]]).subarray(0, 200), /ZIP incomplète/], [gzipSync(xml).subarray(0, 60), /GZIP abîmée/],
    ];
    for (const [f, attendu] of cas) {
      const r = await openSaft(new Uint8Array(f)) as { recu: string };
      expect(r.recu).toMatch(attendu);
      expect(r.recu).not.toContain("Silva");
    }
    mockFetch((u) => (u.pathname.endsWith("export.json") ? reply(200, { url: "https://fichiers.test/f" }) : reply(200, "<html>Silva</html>")));
    await expect(ixApi.invoicexpressMonth("cle-secrete", "2026-03-01", Date.now() + 1000)).rejects.toMatchObject({ status: 502, message: "InvoiceXpress : le fichier de 2026-03 n'est pas un SAF-T (PT) lisible (reçu : une page web, 1 Ko)." });
  });
  it("ne laisse jamais la clé dans un message d'erreur", async () => {
    for (const status of [401, 403, 409, 500]) {
      mockFetch(() => reply(status, { errors: [{ error: "x" }] }));
      await ixApi.checkKey("cle-secrete", "2026-03-01").then(() => { throw new Error("refus attendu"); }, (e) => { expect(e.status).toBe(status); expect(e.message).not.toContain("cle-secrete"); });
    }
    globalThis.fetch = (async (u: string | URL) => { throw new TypeError(`échec sur ${u}`); }) as typeof fetch;
    await expect(ixApi.checkKey("cle-secrete", "2026-03-01")).rejects.toThrow(/injoignable/);
  });
});

describe("Qonto", () => {
  const org = { bank_accounts: [
    { id: "a1", iban: "FR7612345678901234567890189", currency: "EUR", balance: 1250.4, balance_cents: 125040, status: "active" },
    { id: "a2", iban: "FR76XXXX", currency: "EUR", balance_cents: 5000, status: "closed" },
    { id: "ext", iban: "PT50", currency: "EUR", balance: 9, is_external_account: true },
  ] };
  it("accepte identifiant et clé, séparés ou collés d'un bloc", () => {
    const key = { login: "tasca-1234", secret: "0123456789abcdef0123" };
    expect(cleanQontoKey(" tasca-1234 ", "0123456789abcdef0123")).toEqual(key);
    expect(cleanQontoKey("", "tasca-1234:0123456789abcdef0123")).toEqual(key);
    expect(cleanQontoKey("tasca", "court")).toBeNull();
    expect(parseQontoKey(JSON.stringify(key))).toEqual(key);
    expect(parseQontoKey("pas du json")).toBeNull();
  });
  it("lit les comptes Qonto, pas ceux d'autres banques, ni le solde d'un compte fermé", () => {
    const accounts = qontoAccounts(org);
    expect(accounts.map((a) => a.label)).toEqual(["Qonto EUR ···0189", "Qonto EUR ···a2"]);
    expect(qontoBalances(accounts, "2026-03-31")).toEqual([{ account: "Qonto EUR ···0189", balance: 1250.4, currency: "EUR", date: "2026-03-31" }]);
  });
  it("signe les mouvements, écarte ceux qui ne sont pas réglés, date au jour de Lisbonne", () => {
    const [a] = qontoAccounts(org), base = { currency: "EUR", status: "completed" };
    const rows = qontoTxRows([
      { ...base, id: "t1", side: "debit", amount: 12.5, amount_cents: 1250, label: "MAKRO", reference: "F-88", settled_at: "2026-07-01T23:30:00.000Z" },
      { ...base, id: "t2", side: "credit", amount: 300, label: "SIBS TPA", settled_at: "2026-07-03T10:00:00.000Z" },
      { ...base, id: "t3", side: "debit", amount: 5, status: "declined", label: "x", settled_at: "2026-07-03T10:00:00.000Z" },
      { ...base, id: "t4", side: "debit", amount: 5, label: "ancien", settled_at: "2026-05-03T10:00:00.000Z" },
    ], a, "2026-06-01");
    expect(rows).toEqual([
      { account: a.label, date: "2026-07-02", amount: -12.5, currency: "EUR", label: "MAKRO · F-88", key: "qonto_api|a1|t1" },
      { account: a.label, date: "2026-07-03", amount: 300, currency: "EUR", label: "SIBS TPA", key: "qonto_api|a1|t2" },
    ]);
  });
  it("lit toutes les pages, puis remplace la période et les soldes en une fois", async () => {
    const day = localDate(new Date(), "Europe/Lisbon");
    const calls = mockFetch((u) => {
      if (u.pathname === "/v2/organization") return reply(200, { organization: { slug: "tasca", legal_name: "Tasca Lda", bank_accounts: org.bank_accounts.slice(0, 1) } });
      const page = Number(u.searchParams.get("page"));
      return reply(200, { transactions: [{ id: `t${page}`, side: "credit", amount: page, currency: "EUR", status: "completed", label: "Vente", settled_at: `${day}T12:00:00.000Z` }], meta: { next_page: page < 3 ? page + 1 : null } });
    });
    const t = fakeAdmin({ clients: [{ id: "c", currency: "EUR" }], src_connections: [{ id: "q", client_id: "c" }] }, { q: JSON.stringify({ login: "tasca-1", secret: "0123456789abcdef0123" }) });
    const r = await qontoApi.readQonto(t.admin, { id: "q", client_id: "c", external_account_id: "tasca", meta: null });
    expect(r).toMatchObject({ transactions: 3, org: "Tasca Lda", months: [`${day.slice(0, 7)}-01`] });
    expect(calls.every((c) => (c.init?.method ?? "GET") === "GET")).toBe(true); // lecture seule
    expect(t.rpcs.find((x) => x.fn === "connector_replace_bank_transactions")!.args._rows).toHaveLength(3);
    expect(t.rpcs.find((x) => x.fn === "merge_bank_anchors")!.args._anchors).toEqual([{ account: "Qonto EUR ···0189", date: day, balance: 1250.4, currency: "EUR", source: "qonto_api" }]);
  });
  it("clé refusée : erreur claire, rien d'effacé", async () => {
    mockFetch(() => reply(401, {}));
    const t = fakeAdmin({ clients: [{ id: "c" }] }, { q: JSON.stringify({ login: "tasca-1", secret: "0123456789abcdef0123" }) });
    await expect(qontoApi.readQonto(t.admin, { id: "q", client_id: "c", external_account_id: "tasca", meta: null })).rejects.toMatchObject({ status: 401 });
    expect(t.rpcs.some((x) => x.fn.startsWith("connector_replace"))).toBe(false);
  });
});

describe("Enable Banking", () => {
  const acc = { uid: "u1", identification_hash: "h1", account_id: { iban: "PT50000201231234567890154" }, currency: "EUR", cash_account_type: "CACC" };
  const [a] = ebAccounts({ accounts: [acc] }, "BPI");
  const tx = (o: Row) => ({ transaction_amount: { amount: "10.00", currency: "EUR" }, status: "BOOK", credit_debit_indicator: "DBIT", booking_date: "2026-03-05", entry_reference: "r1", remittance_information: ["COMPRA MAKRO"], ...o });

  it("signe le jeton de l'appli, clé au format PKCS#8, PKCS#1 ou collée sur une ligne", async () => {
    expect(Buffer.from(pkcs8Der(PKCS1))).toEqual(Buffer.from(pkcs8Der(PKCS8)));
    for (const pem of [PKCS8, PKCS1, PKCS8.replace(/\n/g, "\\n")]) {
      const [h, p, s] = (await appJwt("appli", pem, Date.UTC(2026, 11, 22))).split(".");
      expect(createVerify("RSA-SHA256").update(`${h}.${p}`).verify(pair.publicKey, Buffer.from(s, "base64url"))).toBe(true);
      expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ typ: "JWT", alg: "RS256", kid: "appli" });
      const claims = JSON.parse(Buffer.from(p, "base64url").toString());
      expect(claims).toMatchObject({ iss: "enablebanking.com", aud: "api.enablebanking.com" });
      expect(claims.exp - claims.iat).toBe(3600);
    }
    expect(() => pkcs8Der("n'importe quoi")).toThrow(/illisible/);
  });
  it("propose les banques à comptes professionnels, accord de 180 jours au plus", () => {
    expect(banks([{ name: "Millennium BCP", psu_types: ["personal", "business"], maximum_consent_validity: 15552000, beta: true }, { name: "BPI", psu_types: ["business"], maximum_consent_validity: 7776000 }, { name: "Perso", psu_types: ["personal"] }]))
      .toEqual([{ name: "BPI", days: 90, beta: false }, { name: "Millennium BCP", days: 180, beta: true }]);
    expect(consentUntil(new Date("2026-01-01T00:00:00Z"), 400)).toBe("2026-06-29T23:00:00.000Z");
    expect([bankName("Caixa Geral de Depósitos, S.A."), bankName("Banco Santander Totta"), bankName("novobanco")]).toEqual(["Caixa Geral de Depósitos", "Santander", "novobanco"]);
    expect([needsReconnect("EXPIRED_SESSION"), needsReconnect("ASPSP_ERROR"), needsReconnect(undefined)]).toEqual([true, false, false]);
  });
  it("signe et date les mouvements comptabilisés, sans doubler le nom", () => {
    expect(a.label).toBe("BPI EUR ···0154");
    const rows = ebTxRows([tx({}), tx({ entry_reference: "r2", credit_debit_indicator: "CRDT", debtor: { name: "SIBS" }, remittance_information: ["TPA 01"] }), tx({ entry_reference: "r3", status: "PDNG" }),
      tx({ entry_reference: null, creditor: { name: "Makro" }, remittance_information: ["DD MAKRO PORTUGAL"] })], a, "2026-01-01");
    expect(rows.map((r) => [r.amount, r.label, r.key])).toEqual([[-10, "COMPRA MAKRO", "enablebanking_api|h1:EUR|r1"], [10, "SIBS · TPA 01", "enablebanking_api|h1:EUR|r2"], [-10, "DD MAKRO PORTUGAL", "enablebanking_api|h1:EUR|2026-03-05|-10|DD MAKRO PORTUGAL"]]);
    expect([replaceFrom(rows), replaceFrom([])]).toEqual(["2026-03-05", null]);
  });
  it("préfère le solde de clôture, jamais daté dans le futur", () => {
    const b = (t: string, amount: string, d?: string) => ({ balance_type: t, balance_amount: { amount, currency: "EUR" }, reference_date: d });
    expect(ebBalance([b("ITAV", "90"), b("CLBD", "100.5", "2026-03-30")], a, "2026-03-31")).toEqual({ account: a.label, balance: 100.5, currency: "EUR", date: "2026-03-30" });
    expect(ebBalance([b("ITAV", "90", "2027-01-01")], a, "2026-03-31")).toMatchObject({ balance: 90, date: "2026-03-31" });
    expect(ebBalance([], a, "2026-03-31")).toBeNull();
    expect(ebBalance([{ balance_type: "CLBD", balance_amount: { amount: "80", currency: "USD" } }], a, "2026-03-31")).toBeNull(); // jamais des dollars dans un compte en euros
  });

  const secret = JSON.stringify({ session_id: "s1", accounts: [a] });
  const conn = (o: Row = {}) => ({ id: "e", client_id: "c", provider: "enablebanking", external_account_id: "s1", status: "active", meta: { bank_name: "BPI", valid_until: "2099-01-01T00:00:00Z", accounts: [{ id: "h1:EUR", label: a.label }] }, ...o });
  const today = localDate(new Date(), "Europe/Lisbon");

  it("banque limitée à 90 jours : relit moins loin et garde l'historique déjà lu", async () => {
    const calls = mockFetch((u) => {
      if (u.pathname.endsWith("/balances")) return reply(200, { balances: [{ balance_type: "CLBD", balance_amount: { amount: "42", currency: "EUR" } }] });
      if (u.searchParams.get("strategy") === "longest") return reply(422, { code: 422, message: "période refusée", error: "WRONG_TRANSACTIONS_PERIOD" });
      return u.searchParams.get("continuation_key") ? reply(200, { transactions: [tx({ entry_reference: "r2", booking_date: today })] }) : reply(200, { transactions: [tx({ booking_date: today })], continuation_key: "suite" });
    });
    const t = fakeAdmin({ clients: [{ id: "c", currency: "EUR" }], src_connections: [conn()] }, { e: secret });
    const r = await eb.readBank(t.admin, conn() as any);
    expect(r).toMatchObject({ transactions: 2, accounts: [a.label], warnings: [`${a.label} : la banque n'a rendu que les 90 derniers jours`] });
    expect(t.rpcs.find((x) => x.fn === "connector_replace_bank_transactions")!.args).toMatchObject({ _from: today, _key_prefixes: ["c|enablebanking_api|h1:EUR|"] });
    expect(calls.every((c) => c.init?.method === "GET")).toBe(true);
  });
  it("même IBAN pour plusieurs comptes (Revolut, un par devise) : chacun garde ses mouvements et son solde", async () => {
    const pocket = (uid: string, currency: string) => ({ ...acc, uid, currency });
    const accounts = ebAccounts({ accounts: [pocket("e", "EUR"), pocket("u", "USD"), pocket("g", "GBP"), pocket("e2", "EUR"), pocket("e3", "EUR")] }, "Revolut");
    expect(accounts.map((x) => [x.hash, x.label])).toEqual([["h1:EUR", "Revolut EUR ···0154"], ["h1:USD", "Revolut USD ···0154"], ["h1:GBP", "Revolut GBP ···0154"],
      ["h1:EUR#2", "Revolut EUR ···0154 (2)"], ["h1:EUR#3", "Revolut EUR ···0154 (3)"]]);
    const cur: Record<string, string> = { e: "EUR", u: "USD", g: "GBP", e2: "EUR", e3: "EUR" }, sum: Record<string, string> = { e: "100", u: "200", g: "300", e2: "100", e3: "50" };
    mockFetch((u) => {
      const id = u.pathname.split("/")[2], money = (amount: string, currency = cur[id]) => ({ amount, currency });
      if (u.pathname.endsWith("/balances")) return reply(200, { balances: [...(id === "g" ? [{ balance_type: "CLBD", balance_amount: money("7", "CHF") }] : []), { balance_type: "ITAV", balance_amount: money(sum[id]) }] });
      // « e2 » est le même compte que « e », rendu deux fois ; « e3 » est un autre compte de même IBAN. Un change garde la même référence des deux côtés.
      return reply(200, { transactions: [tx({ transaction_amount: money(id === "e3" ? "33.00" : "10.00"), booking_date: today, entry_reference: "change-1" })] });
    });
    const c = conn({ meta: { bank_name: "Revolut", accounts: [] } }), t = fakeAdmin({ clients: [{ id: "c", currency: "EUR" }], src_connections: [c] }, { e: JSON.stringify({ session_id: "s1", accounts }) });
    const r = await eb.readBank(t.admin, c as any), labels = ["Revolut EUR ···0154", "Revolut USD ···0154", "Revolut GBP ···0154", "Revolut EUR ···0154 (3)"];
    expect(r).toMatchObject({ transactions: 4, accounts: labels, warnings: ["Revolut GBP ···0154 : solde en CHF non compté"] });
    const writes = t.rpcs.filter((x) => x.fn === "connector_replace_bank_transactions").map((x) => x.args as any), prefixes = writes.map((w) => w._key_prefixes[0] as string);
    expect(prefixes).toEqual(["h1:EUR", "h1:USD", "h1:GBP", "h1:EUR#3"].map((h) => `c|enablebanking_api|${h}|`));
    // Aucune écriture n'efface les lignes d'une autre.
    for (const w of writes) for (const row of w._rows) expect(prefixes.filter((p) => row.dedup_key.startsWith(p))).toHaveLength(1);
    expect((t.rpcs.find((x) => x.fn === "merge_bank_anchors")!.args as any)._anchors.map((x: any) => [x.account, x.balance, x.currency])).toEqual([[labels[0], 100, "EUR"], [labels[1], 200, "USD"], [labels[2], 300, "GBP"], [labels[3], 50, "EUR"]]);
  });
  it("aucun mouvement rendu : rien n'est effacé", async () => {
    mockFetch((u) => reply(200, u.pathname.endsWith("/balances") ? { balances: [] } : { transactions: [] }));
    const t = fakeAdmin({ clients: [{ id: "c" }], src_connections: [conn()] }, { e: secret });
    await eb.readBank(t.admin, conn() as any);
    expect(t.rpcs.map((x) => x.fn)).toEqual(["connector_token_get"]);
  });
  it("accord expiré : banque « à reconnecter », rien n'est effacé", async () => {
    mockFetch(() => reply(401, { code: 401, message: "Session expired", error: "EXPIRED_SESSION" }));
    const t = fakeAdmin({ clients: [{ id: "c" }], src_connections: [conn()] }, { e: secret });
    await expect(eb.readBank(t.admin, conn() as any)).rejects.toMatchObject({ status: 401 });
    expect(t.tables.src_connections[0].status).toBe("revoked");
    expect(t.rpcs.some((x) => x.fn.startsWith("connector_replace"))).toBe(false);
  });
  it("retour de la banque : « state » à usage unique, lié à l'utilisateur ; même banque renouvelée sans doublon", async () => {
    mockFetch(() => reply(200, { session_id: "s2", accounts: [{ ...acc, uid: "u2" }], aspsp: { name: "BPI", country: "PT" }, access: { valid_until: "2027-06-01T00:00:00Z" } }));
    const state = (o: Row = {}) => ({ state: "st", provider: "enablebanking", client_id: "c", user_id: "moi", created_at: new Date().toISOString(), ...o });
    const t = fakeAdmin({ src_oauth_states: [state()], src_connections: [conn({ status: "revoked" })] }, { e: secret });
    expect(await eb.finishAuth(t.admin, "code", "st", "moi")).toEqual({ client_id: "c", bank: "BPI", connection_id: "e" });
    expect(t.tables.src_connections).toHaveLength(1);
    expect(t.tables.src_connections[0]).toMatchObject({ status: "active", meta: { aspsp: "BPI", valid_until: "2027-06-01T00:00:00Z" } });
    expect(JSON.parse(t.secrets.e)).toMatchObject({ session_id: "s2", accounts: [{ uid: "u2", hash: "h1:EUR" }] });
    await expect(eb.finishAuth(t.admin, "code", "st", "moi")).rejects.toThrow(/déjà utilisé/);
    for (const [s, msg] of [[state({ user_id: "autre" }), /autre compte/], [state({ created_at: "2026-01-01T00:00:00Z" }), /expiré/]] as const) {
      const x = fakeAdmin({ src_oauth_states: [s], src_connections: [] });
      await expect(eb.finishAuth(x.admin, "code", "st", "moi")).rejects.toThrow(msg);
      expect(x.tables.src_connections).toHaveLength(0);
    }
  });
});

describe("pas de double comptage entre banque en direct et comptabilité", () => {
  const t = (source: string, account: string) => ({ source, account, currency: "EUR" });
  it("écarte la même banque lue ailleurs, garde les autres", () => {
    const kept = preferDirectBank([t("enablebanking_api", "Millennium BCP EUR ···0154"), t("qonto_api", "Qonto EUR ···0189"), t("xero_api", "Banco BCP"), t("xero_api", "Qonto"), t("xero_api", "BPI")]);
    expect(kept.map((x) => `${x.source}:${x.account}`)).toEqual(["enablebanking_api:Millennium BCP EUR ···0154", "qonto_api:Qonto EUR ···0189", "xero_api:BPI"]);
  });
  it("« Caixa » seule est la caisse en espèces, pas la banque Caixa Geral", () => {
    expect(bankPattern("Caixa Geral de Depósitos EUR ···1")!.test("Caixa")).toBe(false);
    expect(bankPattern("Caixa Geral de Depósitos EUR ···1")!.test("CGD conta à ordem")).toBe(true);
  });
});
