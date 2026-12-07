// Données attendues d'un dossier, lien de dépôt et relances (phase 59) : lectures et écritures de l'équipe (droits RLS
// staff_can_access). La logique commune (natures de fichier, calendrier, messages) vit dans
// supabase/functions/_shared/docRequests.ts, partagée avec les edge functions.
import { supabase } from '@/integrations/supabase/client';
import { DOC_CHECKLIST } from '@/lib/docChecklist';
import { kindsForLabel, nextReminderAt, type DocRequest as BaseRequest, type DocStatus } from '../../supabase/functions/_shared/docRequests';
import { norm } from '../../supabase/functions/_shared/calls';

/* eslint-disable @typescript-eslint/no-explicit-any */
const requests = () => supabase.from('client_doc_requests' as any);
const links = () => supabase.from('client_upload_links' as any);
const suggestions = () => supabase.from('client_doc_suggestions' as any);

export type { DocStatus };
/** Une donnée attendue telle que lue en base (avec sa provenance une fois reçue). */
export type DocRequest = BaseRequest & { position: number; received_at: string | null; received_via: 'lien' | 'espace' | 'equipe' | 'auto' | null };
export type UploadLink = {
  client_id: string; token: string; created_at: string; revoked_at: string | null; last_upload_at: string | null;
  contact_name: string | null; contact_email: string | null; contact_phone: string | null;
  auto_remind: boolean; reminders_sent: number; last_reminded_at: string | null; next_remind_at: string | null;
};
export type LeadContact = { id: string; name: string | null; email: string | null; phone: string | null; alt_emails?: string[] | null };

export const STATUS_LABEL: Record<DocStatus, string> = { attendu: 'Attendu', recu: 'Reçu', a_refaire: 'À refaire', non_dispo: 'Pas disponible' };
export const depotUrl = (token: string) => `${window.location.origin}/depot/${token}`;

export async function loadRequests(clientId: string): Promise<DocRequest[]> {
  const { data, error } = await requests().select('id, grp, label, note, required, status, kinds, received_at, received_via, position, redo_reason')
    .eq('client_id', clientId).order('position').order('created_at');
  if (error) throw error;
  return (data as any[]) ?? [];
}

/** Copie l'aide-mémoire de l'activité dans le dossier (le directeur financier l'ajuste ensuite librement). */
export async function initFromTemplate(clientId: string, activitySlug: string): Promise<void> {
  const c = DOC_CHECKLIST[activitySlug];
  if (!c) return;
  let position = 0;
  const rows = c.docs.flatMap((g) => g.items.map((it) => ({
    client_id: clientId, position: position++, grp: g.cat, label: it.t, note: it.note ?? null, required: !!it.req, kinds: kindsForLabel(it.t, it.note ?? ''),
  })));
  const { error } = await requests().insert(rows);
  if (error) throw error;
  // Un fichier déjà reconnu dans le dossier coche tout de suite l'élément de même nature.
  const { data: files } = await supabase.from('files' as any).select('detected').eq('client_id', clientId);
  const kinds = new Set(((files as any[]) ?? []).map((f) => f.detected?.kind).filter(Boolean));
  for (const k of kinds) await requests().update({ status: 'recu', received_via: 'auto' }).eq('client_id', clientId).eq('status', 'attendu').contains('kinds', [k]);
}

export async function addRequest(clientId: string, label: string, required: boolean, position: number): Promise<void> {
  const { error } = await requests().insert({ client_id: clientId, label: label.trim(), required, position, grp: 'Ajouté', kinds: kindsForLabel(label) });
  if (error) throw error;
}
/** Groupe des pièces demandées pour justifier un chiffre fragile (lu par le client sur sa page de dépôt). */
export const ASK_GROUP = 'Pour fiabiliser vos chiffres';
/** Une pièce à demander est-elle déjà dans la liste ? (même libellé, à la casse et aux accents près) */
export const askRequest = (items: DocRequest[], label: string) => items.find((r) => norm(r.label) === norm(label)) ?? null;
/**
 * Ajoute à la liste les pièces qui justifieraient un chiffre fragile. Sans nature de fichier : un relevé déjà au dossier
 * ne doit pas cocher la demande d'un relevé complet ; elle se coche au dépôt par le lien ou à la main.
 */
export async function addAsks(clientId: string, asks: { label: string; note: string }[], items: DocRequest[]): Promise<void> {
  const fresh = asks.filter((a) => !askRequest(items, a.label));
  if (!fresh.length) return;
  let position = Math.max(-1, ...items.map((r) => r.position)) + 1;
  const { error } = await requests().insert(fresh.map((a) => ({ client_id: clientId, label: a.label, note: a.note, required: true, status: 'attendu', position: position++, grp: ASK_GROUP, kinds: [] })));
  if (error) throw error;
}
export async function updateRequest(id: string, patch: Partial<Pick<DocRequest, 'status' | 'required' | 'label' | 'note' | 'received_via' | 'redo_reason'>>): Promise<void> {
  const { error } = await requests().update(patch).eq('id', id);
  if (error) throw error;
}
export async function deleteRequest(id: string): Promise<void> {
  const { error } = await requests().delete().eq('id', id);
  if (error) throw error;
}

export async function loadLink(clientId: string): Promise<UploadLink | null> {
  const { data } = await links().select('*').eq('client_id', clientId).maybeSingle();
  return (data as any) ?? null;
}

/** Prospect du dossier (suivi commercial) : sert à préremplir le contact des relances. */
export async function leadOf(clientId: string): Promise<LeadContact | null> {
  const { data } = await supabase.from('leads' as any).select('id, name, email, phone, alt_emails').eq('client_id', clientId).order('created_at').limit(1).maybeSingle();
  return (data as any) ?? null;
}

const newToken = () => {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Crée le lien du dossier, ou en donne un nouveau (l'ancien cesse de marcher). */
export async function createLink(clientId: string, userId: string | null, contact?: LeadContact | null): Promise<UploadLink> {
  const existing = await loadLink(clientId);
  const row = existing
    ? { token: newToken(), revoked_at: null, created_at: new Date().toISOString(), created_by: userId }
    : { client_id: clientId, token: newToken(), created_by: userId, contact_name: contact?.name ?? null, contact_email: contact?.email ?? null, contact_phone: contact?.phone ?? null };
  const q = existing ? links().update(row).eq('client_id', clientId) : links().insert(row);
  const { data, error } = await q.select('*').single();
  if (error) throw error;
  return data as any;
}

export async function updateLink(clientId: string, patch: Partial<UploadLink>): Promise<UploadLink> {
  const { data, error } = await links().update(patch).eq('client_id', clientId).select('*').single();
  if (error) throw error;
  return data as any;
}

/** Relances automatiques : activées → première dans deux jours (ou reprise du calendrier) ; coupées → plus rien. */
export function autoRemindPatch(link: UploadLink, on: boolean): Partial<UploadLink> {
  return on ? { auto_remind: true, next_remind_at: link.next_remind_at ?? nextReminderAt(link.reminders_sent) } : { auto_remind: false, next_remind_at: null };
}

/** Relance faite à la main par l'équipe : notée dans l'historique du prospect. */
export async function noteManualReminder(clientId: string, channel: 'whatsapp' | 'email' | 'copie', userId: string | null): Promise<void> {
  const now = new Date().toISOString();
  await links().update({ last_reminded_at: now }).eq('client_id', clientId);
  const { data: leads } = await supabase.from('leads' as any).select('id').eq('client_id', clientId);
  const how = { whatsapp: 'WhatsApp', email: 'e-mail', copie: 'message copié' }[channel];
  for (const l of (leads as any[]) ?? []) {
    await supabase.from('lead_events' as any).insert({ lead_id: l.id, kind: 'relance', detail: `Relance documents manquants (${how})`, author_id: userId });
    await supabase.from('leads' as any).update({ last_event_at: now }).eq('id', l.id);
  }
}

// ─────────────────────────────────────────── proposées par l'IA d'après un call (phase 61) ──
export type SuggestionAction = 'ajouter' | 'preciser' | 'pas_dispo';
export type DocSuggestion = {
  id: string; call_id: string | null; action: SuggestionAction; request_id: string | null; target_label: string | null;
  label: string; note: string | null; required: boolean; quote: string | null; at_s: number | null; created_at: string;
  call?: { title: string | null; started_at: string | null } | null;
};
export const SUGGESTED_GROUP = 'Entendu au call';

export async function loadSuggestions(clientId: string): Promise<DocSuggestion[]> {
  const { data, error } = await suggestions()
    .select('id, call_id, action, request_id, target_label, label, note, required, quote, at_s, created_at, call:client_calls(title, started_at)')
    .eq('client_id', clientId).eq('status', 'propose').order('created_at');
  if (error) throw error;
  return (data as any[]) ?? [];
}

/** La donnée de la liste visée par une précision ou un « pas disponible » : par son id, sinon par son libellé. */
const targetOf = (s: Pick<DocSuggestion, 'request_id' | 'target_label'>, items: DocRequest[]) =>
  items.find((r) => r.id === s.request_id) ?? (s.target_label ? items.find((r) => norm(r.label) === norm(s.target_label!)) : undefined);

/** Le directeur financier accepte (au besoin après avoir retouché le libellé) : la liste du dossier change.
 *  Liste encore vide : elle part d'abord de l'aide-mémoire de l'activité, sur lequel l'IA a fait ses propositions. */
export async function acceptSuggestion(
  s: DocSuggestion, ctx: { clientId: string; activitySlug?: string | null; userId: string | null },
  edit?: { label?: string; required?: boolean },
): Promise<void> {
  const label = (edit?.label ?? s.label).trim();
  const required = edit?.required ?? s.required;
  let items = await loadRequests(ctx.clientId);
  if (!items.length && ctx.activitySlug) { await initFromTemplate(ctx.clientId, ctx.activitySlug); items = await loadRequests(ctx.clientId); }
  const target = s.action === 'ajouter' ? undefined : targetOf(s, items);
  const position = (items.at(-1)?.position ?? items.length) + 1;
  let requestId: string | null = target?.id ?? null;
  if (s.action === 'preciser' && target) {
    const { error } = await requests().update({ label, note: s.note ?? target.note, required: required || target.required, kinds: kindsForLabel(label, s.note ?? target.note ?? '') }).eq('id', target.id);
    if (error) throw error;
  } else if (s.action === 'pas_dispo' && target) {
    const { error } = await requests().update({ status: 'non_dispo' }).eq('id', target.id);
    if (error) throw error;
  } else {
    // Un ajout, ou une cible qui n'est plus dans la liste : la donnée y entre (déjà « pas disponible » si c'est ce qui a été dit).
    const { data, error } = await requests().insert({
      client_id: ctx.clientId, position, grp: SUGGESTED_GROUP, label, note: s.note, required: s.action === 'pas_dispo' ? false : required,
      kinds: kindsForLabel(label, s.note ?? ''), ...(s.action === 'pas_dispo' ? { status: 'non_dispo' } : {}),
    }).select('id').single();
    if (error) throw error;
    requestId = (data as any).id;
  }
  const { error } = await suggestions().update({ status: 'accepte', request_id: requestId, label, required, decided_by: ctx.userId, decided_at: new Date().toISOString() }).eq('id', s.id);
  if (error) throw error;
}

export async function rejectSuggestion(id: string, userId: string | null): Promise<void> {
  const { error } = await suggestions().update({ status: 'ecarte', decided_by: userId, decided_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}
