// ── REGISTRE (chantier B, étape 1 : double écriture) ───────────────────────────────────────────
// Jamais bloquant : une erreur d'écriture du registre est journalisée, la standardisation continue.

import { pennylaneTransactions, type ParsedExtract } from "../_shared/parsers.ts";
import { bankRows, extractToFacts, readFacts, type Fact } from "../_shared/registry.ts";
import { ENGINE_VERSION } from "./engine.ts";
import type { Admin, FileRow } from "./request.ts";

export async function registerBankFile(admin: Admin, client_id: string, f: FileRow, text: string | (() => Promise<string | null>)): Promise<void> {
  try {
    // Déjà enregistré pour CETTE version du fichier (re-standardisation d'un autre mois) → rien à faire.
    const { data: done } = await admin.from("src_bank_transactions").select("id").eq("file_id", f.id).gte("synced_at", f.updated_at ?? "1970-01-01").limit(1);
    if (done?.length) return;
    const content = typeof text === "string" ? text : await text();
    if (!content) return;
    const txs = pennylaneTransactions(content, f.original_name ?? "");
    if (!txs?.length) return;
    const rows = bankRows(txs, { client_id, source: "pennylane_file", file_id: f.id });
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await admin.from("src_bank_transactions").upsert(rows.slice(i, i + 500), { onConflict: "dedup_key" });
      if (error) throw error;
    }
  } catch (e) { console.warn("registre (transactions) :", e instanceof Error ? e.message : String(e)); }
}
// write = false (essai à blanc, audit C22) : même contrôle « registre = fusion », calculé en mémoire, rien n'est écrit.
export async function registerFacts(admin: Admin, client_id: string, period: string, parsed: ParsedExtract[], files: FileRow[], mergedValues: Record<string, number>, connectorFacts: Fact[] = [], write = true) {
  try {
    const idOf = new Map(files.map((f) => [f.original_name ?? f.id, f.id]));
    const facts = parsed.flatMap((e) => extractToFacts(e, { client_id, period, file_id: idOf.get(e.file ?? "") ?? null, file_name: e.file ?? "" }))
      .map((x) => ({ ...x, engine: ENGINE_VERSION }));
    // Les faits « fichiers » du mois sont entièrement dérivés des fichiers présents : on les remplace
    // (un fichier supprimé ne laisse pas de fait orphelin). Les faits des connecteurs (file_id nul) restent.
    const uniq = [...new Map(facts.map((x) => [x.dedup_key, x])).values()];
    if (write) {
      await admin.from("std_facts").delete().eq("client_id", client_id).eq("period", period).not("file_id", "is", null);
      if (uniq.length) { const { error } = await admin.from("std_facts").upsert(uniq, { onConflict: "dedup_key" }); if (error) throw error; }
    }
    const read = readFacts([...facts, ...connectorFacts.filter((f) => !f.concept.startsWith("_"))]);
    // Validation d'un connecteur : même poste vu par l'API et par un export → écart mesuré.
    const fileRead = readFacts(facts);
    const connRead = readFacts(connectorFacts.filter((f) => !f.concept.startsWith("_")));
    const connector_vs_files = Object.keys(connRead).filter((k) => fileRead[k] != null)
      .map((k) => ({ id: k, api: connRead[k], fichiers: fileRead[k], ecart: Math.round((connRead[k] - fileRead[k]) * 100) / 100 }));
    const diffs = Object.keys({ ...read, ...mergedValues }).filter((k) => Math.abs((read[k] ?? NaN) - (mergedValues[k] ?? NaN)) > 0.005 || (read[k] == null) !== (mergedValues[k] == null))
      .map((k) => ({ id: k, registre: read[k] ?? null, fusion: mergedValues[k] ?? null }));
    return { facts: uniq.length, connector_facts: connectorFacts.length, equal: diffs.length === 0, diffs: diffs.slice(0, 20),
      ...(connector_vs_files.length ? { connector_vs_files } : {}) };
  } catch (e) { console.warn("registre (faits) :", e instanceof Error ? e.message : String(e)); return { error: e instanceof Error ? e.message : String(e) }; }
}
