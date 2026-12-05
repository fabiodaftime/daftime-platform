// Données attendues d'un dossier, lien de dépôt et relances (phase 59) : lectures et écritures de l'équipe (droits RLS
// staff_can_access). La logique commune (natures de fichier, calendrier, messages) vit dans
// supabase/functions/_shared/docRequests.ts, partagée avec les edge functions.
import { supabase } from '@/integrations/supabase/client';
import { DOC_CHECKLIST } from '@/lib/docChecklist';
import { kindsForLabel, nextReminderAt, type DocRequest as BaseRequest, type DocStatus } from '../../supabase/functions/_shared/docRequests';

/* eslint-disable @typescript-eslint/no-explicit-any */
const requests = () => supabase.from('client_doc_requests' as any);
const links = () => supabase.from('client_upload_links' as any);

export type { DocStatus };
/** Une donnée attendue telle que lue en base (avec sa provenance une fois reçue). */
export type DocRequest = BaseRequest & { position: number; received_at: string | null; received_via: 'lien' | 'equipe' | 'auto' | null };
export type UploadLink = {
  client_id: string; token: string; created_at: string; revoked_at: string | null; last_upload_at: string | null;
  contact_name: string | null; contact_email: string | null; contact_phone: string | null;
  auto_remind: boolean; reminders_sent: number; last_reminded_at: string | null; next_remind_at: string | null;
};
export type LeadContact = { id: string; name: string | null; email: string | null; phone: string | null; alt_emails?: string[] | null };

export const STATUS_LABEL: Record<DocStatus, string> = { attendu: 'Attendu', recu: 'Reçu', non_dispo: 'Pas disponible' };
export const depotUrl = (token: string) => `${window.location.origin}/depot/${token}`;

export async function loadRequests(clientId: string): Promise<DocRequest[]> {
  const { data, error } = await requests().select('id, grp, label, note, required, status, kinds, received_at, received_via, position')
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
export async function updateRequest(id: string, patch: Partial<Pick<DocRequest, 'status' | 'required' | 'label' | 'note' | 'received_via'>>): Promise<void> {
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
