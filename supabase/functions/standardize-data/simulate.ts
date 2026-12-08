// USAGE « SIMULER » (essai à blanc, dry_run, audit C22) : le mois est recalculé à partir de ce qui est DÉJÀ lu, et rien
// n'est écrit (ni version, ni faits du mois, ni registre bancaire, ni cache des lectures, ni fiche de contexte, ni
// dictionnaire commun) ; aucun appel IA n'est fait. Une pièce pas encore lue n'est pas lue : la réponse le dit.

import { json } from "../_shared/cors.ts";
import type { Loose } from "./request.ts";
import type { MonthRead } from "./readMonth.ts";

export type DryRun = { on: boolean; notRead: { name: string; reason: string }[]; unqualified: number };
export const dryRunOf = (body: Loose): DryRun => ({ on: !!body.dry_run, notRead: [], unqualified: 0 });

// Ce que l'essai n'a pas fait, dit en clair : pièces pas encore lues, débits laissés sans qualification par l'IA.
export const dryNotes = (dry: DryRun) => ({ ...(dry.notRead.length ? { dry_run_not_read: dry.notRead } : {}), ...(dry.unqualified ? { dry_run_unqualified_debits: dry.unqualified } : {}) });

export function simulated(read: MonthRead, dry: DryRun): Response {
  const { dataToSave, missing, usage, qualification } = read;
  return json({ ok: true, partial: false, dry_run: true, data: dataToSave, missing_items: missing, usage, qualification, ...dryNotes(dry) });
}
