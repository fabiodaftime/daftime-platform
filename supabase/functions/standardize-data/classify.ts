// USAGE « CLASSER » : l'IA regarde les documents que ni le nom ni le contenu n'ont permis de classer (PDF, images,
// noms neutres) et enregistre leur nature. Aucun chiffre n'est lu ici ; un classement manuel n'est jamais écrasé.

import { json } from "../_shared/cors.ts";
import { callAnthropicTool, MODELS, type AnthropicMessage } from "../_shared/anthropic.ts";
import { readOneFile, filesToContentBlocks } from "../_shared/readFiles.ts";
import { DOC_KINDS, KIND_LABELS, KIND_TREATMENT, isDocKind, type DocKind } from "../_shared/docKinds.ts";
import { withKind, type DetectedSource } from "../_shared/detectSource.ts";
import { mapLimit } from "./engine.ts";
import type { MonthFiles, StdRequest } from "./request.ts";

// Classement d'UN document par l'IA (bouton « Classer les fichiers ») quand ni le nom ni le contenu ne tranchent.
const KIND_TOOL = {
  name: "emit_kind",
  description: "Classe le document par nature. Ne lis aucun montant : dis seulement ce qu'est le document.",
  input_schema: {
    type: "object",
    properties: {
      kind: { type: "string", enum: DOC_KINDS },
      reason: { type: "string", description: "En une phrase courte : ce que tu as vu qui justifie ce classement (titre, colonnes, émetteur)." },
    },
    required: ["kind", "reason"],
    additionalProperties: false,
  },
};
const KIND_SYSTEM = (activity: string) => `Tu classes UN document déposé par un client "${activity}" pour préparer la lecture de ses chiffres du mois.
Choisis la nature qui décrit le mieux le document :
${DOC_KINDS.map((k) => `- ${k} : ${KIND_LABELS[k]} — ${KIND_TREATMENT[k]}`).join("\n")}
Un document qui ne porte pas les chiffres d'UN mois précis (bail, contrat, prévisionnel, échéancier d'emprunt, fiche de présentation) est "reference".
Si tu hésites vraiment, réponds "other".`;

export async function classifyMode(r: StdRequest, m: MonthFiles): Promise<Response> {
  const { admin, body } = r;
  const { files, activity } = m;
  const only: string[] | null = Array.isArray(body.file_ids) ? body.file_ids : null;
  const targets = files.filter((f) => (only ? only.includes(f.id) : !isDocKind(f.detected?.kind)) && f.detected?.kind_by !== "manuel");
  const batch = targets.slice(0, 8);
  const done = (await mapLimit(batch, 3, async (f) => {
    try {
      // Début du fichier seulement : la nature d'un export se lit sur ses premières lignes, pas sur ses 28 Mo.
      const r = await readOneFile(admin, f, { allowEdgeXlsx: false, headChars: 200_000 });
      if ("kind" in r || r.item.kind === "skipped") return null;
      const content: unknown[] = [...filesToContentBlocks([r.item]), { type: "text", text: `Nom du fichier : ${f.original_name ?? ""}. Classe ce document via l'outil.` }];
      const { input } = await callAnthropicTool<{ kind?: string; reason?: string }>({ model: MODELS.fast, system: KIND_SYSTEM(activity),
        messages: [{ role: "user", content } as AnthropicMessage], tool: KIND_TOOL, max_tokens: 300, signal: AbortSignal.timeout(60_000) });
      if (!isDocKind(input?.kind)) return null;
      const base: DetectedSource = f.detected ?? { recognized: false, family: "other", label: "Non reconnu → lu par l'IA" };
      const det = withKind(base, input!.kind as DocKind, "ia", (input!.reason ?? "").slice(0, 240));
      const { error } = await admin.from("files").update({ detected: det }).eq("id", f.id);
      return error ? null : { id: f.id, kind: det.kind, note: det.kind_note ?? null };
    } catch (e) { console.warn("classement IA :", e instanceof Error ? e.message : String(e)); return null; }
  })).filter(Boolean);
  // Les fichiers du lot que l'IA n'a pas su lire ne sont pas redemandés : le front s'arrête quand rien n'avance.
  return json({ ok: true, classified: done, remaining: Math.max(0, targets.length - batch.length), unreadable: batch.length - done.length });
}
