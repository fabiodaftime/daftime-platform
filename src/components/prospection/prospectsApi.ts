// Onglet Prospection (phase 93) : lecture et gestes de l'équipe sur les tables `prospects` et `prospect_events`.
// La page publique /analyse/<jeton> ne passe jamais par ici (elle parle à l'edge function prospect-analysis).
//
// Chaque geste écrit la fiche puis laisse une ligne dans l'historique. Une fiche non écrite lève une erreur ; un
// historique non noté alors que la fiche est écrite revient dans `warning` : l'écran le dit sans annuler le geste.
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { LINK_DAYS, type EmailDraft, type ProspectRow } from '../../../supabase/functions/_shared/prospects';
import type { CorrectionPatch } from './prospectionView';
import type { KnownMatch } from './knownContacts';

// Tables hors des types générés : accès non typé, résultats recastés (convention du repo).
/* eslint-disable @typescript-eslint/no-explicit-any */
const prospectsTable = () => supabase.from('prospects' as any);
const eventsTable = () => supabase.from('prospect_events' as any);

export type ProspectPatch = Partial<Omit<ProspectRow, 'id' | 'created_at' | 'updated_at' | 'token'>>;
export interface ProspectEvent {
  id: string; prospect_id: string; created_at: string; kind: string;
  detail: Record<string, unknown> | null;
  /** Vide : geste automatique (page publique). */
  author_id: string | null;
}
export interface ActionResult { rows: ProspectRow[]; warning: string | null }

/** Une fiche lue en base : les colonnes JSON vides sont ramenées à leur forme attendue. */
const toRow = (r: any): ProspectRow => ({ ...r, facts: r.facts ?? [], sources: r.sources ?? {}, hypotheses: r.hypotheses ?? {}, followup_count: r.followup_count ?? 0 });

export async function fetchProspects(): Promise<ProspectRow[]> {
  const { data, error } = await prospectsTable().select('*').order('created_at', { ascending: true }).limit(2000);
  if (error) throw new Error(`Lecture des fiches impossible : ${error.message}`);
  return ((data as any[]) ?? []).map(toRow);
}

export async function fetchProspectEvents(id: string): Promise<ProspectEvent[]> {
  const { data, error } = await eventsTable().select('*').eq('prospect_id', id).order('created_at', { ascending: false }).limit(100);
  if (error) throw new Error(`Lecture de l'historique impossible : ${error.message}`);
  return ((data as any[]) ?? []) as ProspectEvent[];
}

export async function updateProspect(id: string, patch: ProspectPatch): Promise<ProspectRow> {
  const { data, error } = await prospectsTable().update(patch).eq('id', id).select('*').maybeSingle();
  if (error) throw new Error(`Fiche non enregistrée : ${error.message}`);
  // Aucune ligne rendue : la fiche n'existe plus, ou la base a refusé l'écriture sans le dire (droits).
  if (!data) throw new Error('Fiche non enregistrée : elle est introuvable, ou tes droits ne permettent pas de la modifier.');
  return toRow(data);
}

async function logEvents(ids: string[], kind: string, detail: Record<string, unknown> | null): Promise<void> {
  if (!ids.length) return;
  const { data: session } = await supabase.auth.getSession();
  const author_id = session.session?.user.id ?? null;
  const { error } = await eventsTable().insert(ids.map((prospect_id) => ({ prospect_id, kind, detail, author_id })));
  if (error) throw new Error(error.message);
}

export function logProspectEvent(id: string, kind: string, detail: Record<string, unknown> | null = null): Promise<void> {
  return logEvents([id], kind, detail);
}

/** La fiche est écrite : l'historique suit, et son échec devient un avertissement. */
async function withEvent(rows: ProspectRow[], kind: string, detail: Record<string, unknown> | null = null, warning: string | null = null): Promise<ActionResult> {
  try {
    await logEvents(rows.map((r) => r.id), kind, detail);
    return { rows, warning };
  } catch (e) {
    const history = `Enregistré, mais l'historique n'a pas été noté : ${e instanceof Error ? e.message : String(e)}`;
    return { rows, warning: warning ? `${warning} ${history}` : history };
  }
}

/**
 * Validation en un clic : la fiche passe de « à valider » à « validé », et partira seule. Une fiche déjà validée ou
 * écartée par quelqu'un d'autre entre-temps n'est pas touchée. `emails` : le mail relu, figé avec la validation
 * (une fiche sans texte enregistré part ainsi avec le texte proposé qu'on avait sous les yeux).
 */
export async function validateProspects(ids: string[], userId: string | null | undefined, emails: Record<string, EmailDraft | null | undefined> = {}): Promise<ActionResult> {
  if (!ids.length) return { rows: [], warning: null };
  const base = { status: 'valide', validated_at: new Date().toISOString(), validated_by: userId ?? null };
  const rows: ProspectRow[] = [];
  const failures: string[] = [];
  const plain = ids.filter((id) => !emails[id]);
  if (plain.length) {
    const { data, error } = await prospectsTable().update(base).in('id', plain).eq('status', 'a_valider').select('*');
    if (error) failures.push(error.message); else rows.push(...((data as any[]) ?? []).map(toRow));
  }
  for (const id of ids.filter((x) => emails[x])) {
    const mail = emails[id]!;
    const { data, error } = await prospectsTable().update({ ...base, email_subject: mail.subject, email_body: mail.body }).eq('id', id).eq('status', 'a_valider').select('*');
    if (error) failures.push(error.message); else rows.push(...((data as any[]) ?? []).map(toRow));
  }
  const missed = ids.length - rows.length;
  if (!rows.length) throw new Error(`Aucune fiche validée : ${failures[0] ?? 'elles ne sont plus à valider, ou tes droits ne permettent pas de les modifier.'}`);
  const warning = missed > 0
    ? `${missed} fiche${missed > 1 ? 's' : ''} sur ${ids.length} non validée${missed > 1 ? 's' : ''} : ${failures[0] ?? 'déjà validées ou écartées entre-temps.'}`
    : null;
  return withEvent(rows, 'valide', null, warning);
}

export async function discardProspect(id: string): Promise<ActionResult> {
  return withEvent([await updateProspect(id, { status: 'ecarte' })], 'ecarte');
}

/** Corrections avant validation : hypothèses, provenances, faits, mail, patron et adresse. */
export async function saveCorrections(id: string, patch: CorrectionPatch): Promise<ActionResult> {
  return withEvent([await updateProspect(id, patch)], 'corrige', { champs: Object.keys(patch) });
}

/** La demande du patron (rappel, Z déposé) est traitée. */
export async function markHandled(id: string, userId: string | null | undefined): Promise<ActionResult> {
  return withEvent([await updateProspect(id, { handled_at: new Date().toISOString(), handled_by: userId ?? null })], 'traite');
}

/** Analyse imprimée remise en main propre : le lien vaut alors LINK_DAYS jours, s'il ne courait pas déjà. */
export async function markPaperGiven(id: string): Promise<ActionResult> {
  const now = new Date();
  let row = await updateProspect(id, { paper_given_at: now.toISOString() });
  const expires_at = new Date(now.getTime() + LINK_DAYS * 86_400_000).toISOString();
  const { data, error } = await prospectsTable().update({ expires_at }).eq('id', id).is('expires_at', null).select('*').maybeSingle();
  if (error) return withEvent([row], 'papier', null, `Remise notée, mais la fin de validité du lien n'a pas été posée : ${error.message}`);
  if (data) row = toRow(data);
  return withEvent([row], 'papier');
}

/**
 * Le mail est parti de la boîte Gmail de l'équipe (rien n'est envoyé d'ici) : la fiche passe « envoyée », et le lien
 * de l'analyse vaut LINK_DAYS jours, s'il ne courait pas déjà. Seule une fiche validée et pas encore partie est
 * touchée : un second clic, ou une fiche écartée entre-temps, ne réécrit pas la date d'envoi.
 */
export async function markSent(id: string): Promise<ActionResult> {
  const now = new Date();
  const at = now.toISOString();
  const sent = await prospectsTable().update({ status: 'envoye', sent_at: at, last_email_at: at }).eq('id', id).eq('status', 'valide').is('sent_at', null).select('*').maybeSingle();
  if (sent.error) throw new Error(`Envoi non noté : ${sent.error.message}`);
  if (!sent.data) throw new Error('Envoi non noté : la fiche n’est plus « validée, prête à partir » (déjà notée comme envoyée, ou écartée entre-temps).');
  let row = toRow(sent.data);
  const expires_at = new Date(now.getTime() + LINK_DAYS * 86_400_000).toISOString();
  const { data, error } = await prospectsTable().update({ expires_at }).eq('id', id).is('expires_at', null).select('*').maybeSingle();
  if (error) return withEvent([row], 'envoi', { canal: 'gmail' }, `Envoi noté, mais la fin de validité du lien n'a pas été posée : ${error.message}`);
  if (data) row = toRow(data);
  return withEvent([row], 'envoi', { canal: 'gmail' });
}

/** Bucket privé des dépôts (phase 46) : les Z d'un prospect sont sous prospection/<id du prospect>/. */
const DEPOSIT_BUCKET = 'prospect-uploads';

/**
 * Liens d'ouverture (10 minutes) des fichiers déposés par un patron depuis sa page d'analyse, le plus récent
 * d'abord. Lecture du bucket réservée à l'équipe tous dossiers (politiques des phases 46 et 50).
 */
export async function depositLinks(id: string): Promise<{ name: string; url: string }[]> {
  const folder = `prospection/${id}`;
  const { data, error } = await supabase.storage.from(DEPOSIT_BUCKET).list(folder, { limit: 100, sortBy: { column: 'created_at', order: 'desc' } });
  if (error) throw new Error(error.message);
  const out: { name: string; url: string }[] = [];
  for (const f of data ?? []) {
    const signed = await supabase.storage.from(DEPOSIT_BUCKET).createSignedUrl(`${folder}/${f.name}`, 600);
    if (signed.error || !signed.data?.signedUrl) throw new Error(signed.error?.message ?? 'Fichier illisible.');
    out.push({ name: f.name.replace(/^\d+-/, ''), url: signed.data.signedUrl });
  }
  return out;
}

/**
 * « Déjà connu de Daftime ? » (phase 94) : la base rapproche chaque fiche non close des contacts qu'on a déjà
 * (leads, e-books, formulaires, dossiers, leads Hong Kong, désinscriptions, autres fiches). Une ligne par
 * rapprochement ; aucune fiche rapprochée = liste vide. L'échec de ce contrôle ne bloque aucun geste : l'écran le dit.
 */
export async function fetchKnownMatches(): Promise<KnownMatch[]> {
  const { data, error } = await supabase.rpc('prospect_known_matches' as never);
  if (error) throw new Error(error.message);
  return (data as unknown as KnownMatch[] | null) ?? [];
}

export const PROSPECTS_KEY = ['prospection', 'prospects'] as const;
export const KNOWN_KEY = ['prospection', 'deja-connu'] as const;
export const eventsKey = (id: string) => ['prospection', 'events', id] as const;

export function useProspects(enabled: boolean) {
  return useQuery({ queryKey: PROSPECTS_KEY, queryFn: fetchProspects, enabled });
}
/** Relu à chaque retour sur l'onglet : un patron peut avoir téléchargé un e-book depuis la préparation de sa fiche. */
export function useKnownMatches(enabled: boolean) {
  return useQuery({ queryKey: KNOWN_KEY, queryFn: fetchKnownMatches, enabled, staleTime: 30_000, retry: 1 });
}
export function useProspectEvents(id: string | null) {
  return useQuery({ queryKey: eventsKey(id ?? ''), queryFn: () => fetchProspectEvents(id!), enabled: !!id });
}
