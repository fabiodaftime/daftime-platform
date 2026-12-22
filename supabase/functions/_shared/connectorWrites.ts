// Écritures des CONNECTEURS en base, « tout ou rien » — une seule façon de faire pour tous (banques, comptabilités,
// caisses, boutiques). Fonctions SQL de la migration 20261207183000_connecteurs_ecritures_atomiques.sql :
//  - replaceBankTransactions / replaceFacts : la période lue est effacée puis réécrite dans la MÊME transaction ;
//    une coupure en route ne laisse plus de mois vide, et ce qui a disparu à la source disparaît ici aussi ;
//  - mergeBankAnchors : fusion des soldes de référence (clients.cost_params.bank_anchors) sur la ligne verrouillée ;
//  - mergeCostParam : fusion d'une autre clé de cost_params (tarifs des prestataires de paiement…).
// Appelées avec le client « service » des fonctions (jamais depuis le navigateur).

import type { Fact } from "./registry.ts";

type Admin = any; // client Supabase (rôle service)

export type BankRow = { account: string; tx_date: string; amount: number; currency: string | null; label: string | null; counterparty: string | null; dedup_key: string };
/** currency : devise du solde (celle du compte). Absente : solde saisi à la main, dans la devise du dossier. */
export type Anchor = { account: string; date: string; balance: number; currency?: string | null; source?: string };

async function rpc<T>(admin: Admin, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin.rpc(fn, args);
  if (error) throw new Error(`${fn} : ${error.message ?? error}`);
  return data as T;
}

const bankPayload = (rows: BankRow[]) => rows.map((r) => ({ account: r.account, tx_date: r.tx_date, amount: r.amount, currency: r.currency,
  label: r.label, counterparty: r.counterparty, dedup_key: r.dedup_key }));

// Remplace les mouvements d'une source à partir de `from` (null : tout l'historique de la source), limités aux clés qui
// commencent par l'un des `keyPrefixes` (un compte, une banque reliée) s'il est donné. Renvoie le nombre de lignes écrites.
export function replaceBankTransactions(admin: Admin, o: { client_id: string; source: string; from: string | null; keyPrefixes?: string[] | null; rows: BankRow[] }): Promise<number> {
  return rpc<number>(admin, "connector_replace_bank_transactions", {
    _client_id: o.client_id, _source: o.source, _from: o.from, _key_prefixes: o.keyPrefixes?.length ? o.keyPrefixes : null, _rows: bankPayload(o.rows),
  });
}

// Remplace les faits d'une source : les mois de `periods` s'il est donné, sinon tous les mois depuis `from` (null : tout),
// limités au document `sourceDoc` s'il est donné. Un fait absent des lignes (valeur revenue à zéro, supprimée à la
// source, mois sans activité) disparaît.
export function replaceFacts(admin: Admin, o: { client_id: string; source: string; from?: string | null; periods?: string[] | null; sourceDoc?: string | null; rows: Fact[] }): Promise<number> {
  return rpc<number>(admin, "connector_replace_facts", {
    _client_id: o.client_id, _source: o.source, _from: o.from ?? null, _periods: o.periods ?? null, _source_doc: o.sourceDoc ?? null,
    _rows: o.rows.map((f) => ({ period: f.period, concept: f.concept, amount: f.amount, source_doc: f.source_doc, role: f.role, exclusive: f.exclusive,
      priority: f.priority, basis: f.basis, dedup_key: f.dedup_key })),
  });
}

// Soldes de référence : retire ceux de `dropSource`, ceux des comptes `dropAccounts` et ceux des comptes reçus (par
// compte, ou par compte ET date si `byDate`), puis ajoute les soldes reçus. Renvoie la liste obtenue.
export function mergeBankAnchors(admin: Admin, o: { client_id: string; anchors: Anchor[]; dropAccounts?: string[]; dropSource?: string | null; byDate?: boolean }): Promise<Anchor[]> {
  return rpc<Anchor[]>(admin, "merge_bank_anchors", {
    _client_id: o.client_id, _anchors: o.anchors, _drop_accounts: o.dropAccounts ?? [], _drop_source: o.dropSource ?? null, _by_date: !!o.byDate,
  });
}

// Fusionne `patch` dans l'objet cost_params[key] sans réécrire le reste de cost_params.
export function mergeCostParam(admin: Admin, client_id: string, key: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  return rpc<Record<string, unknown>>(admin, "merge_cost_param", { _client_id: client_id, _key: key, _patch: patch });
}
