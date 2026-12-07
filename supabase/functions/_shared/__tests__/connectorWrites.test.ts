import { describe, expect, it } from "vitest";
import { mergeBankAnchors, mergeCostParam, replaceBankTransactions, replaceFacts } from "../connectorWrites";

// Client Supabase factice : garde le nom de la fonction SQL appelée et ses arguments.
const fake = (data: unknown = 1, error: unknown = null) => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  return { calls, rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); return { data, error }; } };
};

describe("Écritures des connecteurs : arguments des fonctions SQL", () => {
  it("mouvements bancaires : période, préfixes de clé, lignes sans dossier ni source (fixés côté base)", async () => {
    const a = fake(2);
    const n = await replaceBankTransactions(a, { client_id: "c1", source: "xero_api", from: "2025-11-01", keyPrefixes: [], rows: [
      { account: "Banque", tx_date: "2026-11-02", amount: -10, currency: "AED", label: "x", counterparty: "x", dedup_key: "c1|k1", client_id: "autre", source: "autre" } as never,
    ] });
    expect(n).toBe(2);
    expect(a.calls[0].fn).toBe("connector_replace_bank_transactions");
    expect(a.calls[0].args).toEqual({ _client_id: "c1", _source: "xero_api", _from: "2025-11-01", _key_prefixes: null,
      _rows: [{ account: "Banque", tx_date: "2026-11-02", amount: -10, currency: "AED", label: "x", counterparty: "x", dedup_key: "c1|k1" }] });
  });
  it("faits : mois précis ou à partir d'une date, document facultatif", async () => {
    const a = fake(0);
    await replaceFacts(a, { client_id: "c1", source: "eats365_api", periods: ["2026-11-01"], rows: [] });
    expect(a.calls[0]).toEqual({ fn: "connector_replace_facts", args: { _client_id: "c1", _source: "eats365_api", _from: null, _periods: ["2026-11-01"], _source_doc: null, _rows: [] } });
  });
  it("soldes de référence et réglages : fusion en base", async () => {
    const a = fake([]);
    await mergeBankAnchors(a, { client_id: "c1", anchors: [{ account: "WIO AED", date: "2026-12-07", balance: 1, source: "zoho_books_api" }], dropSource: "zoho_books_api" });
    expect(a.calls[0]).toEqual({ fn: "merge_bank_anchors", args: { _client_id: "c1", _anchors: [{ account: "WIO AED", date: "2026-12-07", balance: 1, source: "zoho_books_api" }],
      _drop_accounts: [], _drop_source: "zoho_books_api", _by_date: false } });
    await mergeCostParam(a, "c1", "psp_rates", { Stripe: { pct: 1.5 } });
    expect(a.calls[1]).toEqual({ fn: "merge_cost_param", args: { _client_id: "c1", _key: "psp_rates", _patch: { Stripe: { pct: 1.5 } } } });
  });
  it("une erreur de la base remonte (la synchro la note dans last_error)", async () => {
    await expect(replaceFacts(fake(null, { message: "boom" }), { client_id: "c1", source: "s", rows: [] })).rejects.toThrow("connector_replace_facts : boom");
  });
});
