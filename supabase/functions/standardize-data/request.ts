// LA DEMANDE ET LE DOSSIER (standardize-data) : ce que chaque usage reçoit, lu une seule fois par l'aiguillage (index.ts).
//  - parseRequest   : le corps de la demande (dossier, mois, mois des pièces, relecture) ;
//  - loadDossier    : la fiche du dossier, sa fiche de contexte courante, l'auteur d'une décision, le mois en base ;
//  - loadMonthFiles : les pièces du mois (sans doublon de contenu) et le profil du dossier (activité, devise, catalogue).

import { json } from "../_shared/cors.ts";
import { insertVersion } from "../_shared/versioning.ts";
import { getCatalog } from "../_shared/templates.ts";
import { clientCurrency, shopCurrency } from "../_shared/clientProfile.ts";
import { contentDuplicates, storageHashes } from "../_shared/duplicates.ts";
import { guessKind, isDocKind, lineSources, type DocKind } from "../_shared/docKinds.ts";
import type { DetectedSource } from "../_shared/detectSource.ts";
import type { GuardResult } from "../_shared/guard.ts";

export type Admin = Parameters<typeof insertVersion>[0];
type Staff = Extract<GuardResult, { ok: true }>;
// Corps de la demande et lignes lues en base : non typés, comme req.json() et le client Supabase les rendent.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = any;

export type FileRow = { id: string; client_id: string | null; original_name: string | null; storage_path: string | null; updated_at: string | null; doc_role?: string | null; doc_note?: string | null; detected?: DetectedSource | null };

export interface StdRequest {
  admin: Staff["admin"];
  user: Staff["user"];
  body: Loose;
  client_id: string;
  period: string;
  filesPeriod: string;
  tStart: number;
  refreshSince: string | null;
  partialOf: (o: Record<string, unknown>) => Response;
}

export function parseRequest(guard: Staff, body: Loose, tStart: number): StdRequest | Response {
  const { admin, user } = guard;
  const client_id: string | undefined = body.client_id;
  const period: string | undefined = body.period;
  const filesPeriod: string = body.files_period ?? period;
  // Relecture demandée (« Relire avec l'IA ») : les lectures IA faites depuis le début de cette relecture sont gardées,
  // les autres refaites. Le début est l'heure du serveur au premier passage, renvoyée au front avec chaque réponse
  // « partial » et repassée aux suivants (refresh_since).
  const refreshSince: string | null = body.refresh !== true ? null
    : typeof body.refresh_since === "string" && /^\d{4}-\d{2}-\d{2}T/.test(body.refresh_since) ? body.refresh_since : new Date(tStart).toISOString();
  const partialOf = (o: Record<string, unknown>) => json({ ok: true, partial: true, ...o, ...(refreshSince ? { refresh_since: refreshSince } : {}) });
  if (!client_id || !period) return json({ error: "client_id et period (YYYY-MM-01) requis" }, 400);
  return { admin, user, body, client_id, period, filesPeriod, tStart, refreshSince, partialOf };
}

export interface Dossier {
  client: Loose;
  ctx: Loose;
  author: () => Promise<string | null>;
  currentMonth: () => Promise<Loose>;
}

export async function loadDossier(r: StdRequest): Promise<Dossier | null> {
  const { admin, user, client_id, period } = r;
  const { data: client } = await admin
    .from("clients")
    .select("id, name, currency, shop_currency, location, activity_type_id, cost_params, activity_types:activity_type_id(slug, name, config)")
    .eq("id", client_id)
    .maybeSingle();
  if (!client) return null;

  const { data: ctx } = await admin
    .from("contexts").select("data").eq("client_id", client_id).eq("is_current", true).maybeSingle();

  // Qui décide (tranche un chiffre, revoit un poste, explique un écart) : repris dans le journal des décisions.
  const author = async () => {
    const { data: prof } = await admin.from("profiles").select("full_name, email").eq("id", user.id).maybeSingle();
    return String((prof as { full_name?: string | null } | null)?.full_name || ((prof as { email?: string | null } | null)?.email ?? "").split("@")[0] || "").slice(0, 80) || null;
  };
  // Chiffres du mois tels qu'ils sont en base : la valeur jugée par une décision se lit ici quand l'écran ne la donne pas.
  const currentMonth = async () => (await admin.from("standardized_data").select("data").eq("client_id", client_id).eq("period", period).eq("is_current", true).maybeSingle()).data?.data ?? null;
  return { client, ctx, author, currentMonth };
}

export async function loadMonthFiles(r: StdRequest, d: Dossier) {
  const { admin, client_id, filesPeriod } = r;
  const { client } = d;
  const { data: filesRaw } = await admin
    .from("files").select("id, client_id, original_name, storage_path, updated_at, doc_role, doc_note, detected").eq("client_id", client_id).eq("period", filesPeriod);
  // Doublons de ligne pour un même objet (anciens ré-uploads du même nom) : une seule lecture,
  // la plus récente — sinon un relevé bancaire déposé deux fois était compté deux fois.
  const byPath = new Map<string, FileRow>();
  for (const f of (filesRaw ?? []) as FileRow[]) {
    const k = f.storage_path ?? f.id; const cur = byPath.get(k);
    if (!cur || (f.updated_at ?? "") > (cur.updated_at ?? "")) byPath.set(k, f);
  }
  // Pièces en double PAR CONTENU (même empreinte du stockage), quel que soit leur nom : une seule est lue, l'autre est
  // dite « en double » dans le mois (audit C33 : une pièce ne se recoupe pas avec sa copie).
  const hashes = await storageHashes(admin.storage.from("client-files"), [...byPath.values()].map((f) => f.storage_path ?? "").filter(Boolean));
  const duplicates = contentDuplicates([...byPath.values()].map((f) => ({ id: f.id, name: f.original_name ?? f.id, ...(hashes.get(f.storage_path ?? "") ?? {}),
    at: f.updated_at, classified: !!(f.doc_role || f.doc_note || f.detected?.kind) })));
  const dupIds = new Set(duplicates.map((d) => d.id));
  const files = [...byPath.values()].filter((f) => !dupIds.has(f.id));

  const at = (client as { activity_types?: { slug?: string; config?: Record<string, unknown> } }).activity_types;
  const activity = at?.slug ?? "inconnu";
  // Devise de reporting du dossier : jamais supposée (audit C21). Sans elle, la lecture s'arrête plus bas, avant
  // toute lecture de pièce (les modes qui ne lisent aucun montant restent possibles).
  const reporting = clientCurrency(client as { currency?: string | null });
  const currency = reporting ?? "";
  // Devise de la boutique quand elle diffère de celle du dossier (exports Shopify convertis à la lecture), sinon null.
  const shopCur = shopCurrency(client as { currency?: string | null; shop_currency?: string | null });
  const tpl = getCatalog(at?.config);
  // NATURE de chaque document (classement) : décidée à la main ou par le bouton « Classer », sinon devinée par le nom.
  const sectorTable = lineSources(activity);
  const kindOf = (f: FileRow): DocKind | null => {
    if (!sectorTable) return null;
    if (isDocKind(f.detected?.kind)) return f.detected!.kind!;
    return guessKind(f.original_name ?? "")?.kind ?? null;
  };
  return { files, duplicates, at, activity, reporting, currency, shopCurrency: shopCur, tpl, sectorTable, kindOf };
}
export type MonthFiles = Awaited<ReturnType<typeof loadMonthFiles>>;
